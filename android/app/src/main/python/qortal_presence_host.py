"""
Android host adapter for the Qortal Hub Reticulum presence bridge.

The desktop Hub runs ``presence_bridge.py`` as a *subprocess* and talks to it
over stdin/stdout (newline-delimited JSON), while a separate ``rnsd`` daemon
owns the TCP interfaces to the Qortal hubs. On Android there is no subprocess
and no separate daemon: Chaquopy runs CPython *in-process*, so this adapter

  * writes an RNS config that connects directly to the Qortal community hubs
    (TCPClientInterface + IFAC ``network_name = qortal-hub``), making the
    bridge its own standalone Reticulum instance (no shared rnsd);
  * forces ``RNS.Reticulum(require_shared_instance=False)`` since there is no
    shared instance to attach to;
  * replaces ``sys.stdin`` / ``sys.stdout`` with in-memory shims (Chaquopy maps
    real stdio to Logcat / EOF), so Kotlin drives the bridge by calling
    :func:`feed` and reads frames by calling :func:`poll`;
  * disables the call-audio FD3 threads, which assume Unix pipe file
    descriptors that do not exist in the embedded interpreter, and carries
    call audio-link frames as JSON instead: ``group_audio_packet`` events
    out, ``send_group_audio`` commands in (see :func:`_install_json_audio_io`).

Kotlin lifecycle:
    start(config_dir, anchor) # once; the anchor corrects the clock (set_clock)
    set_clock(anchor)         # the phone's clock was set, or found to be wrong
    feed('{"type":"cmd",...}')# send a command (start / publish_presence / ...)
    line = poll(timeout_ms)   # read one outbound JSON frame ("" when idle)
    pause_network()           # hub sockets down, bridge stays up (no GO screen)
    resume_network()          # redial the hubs after pause_network()
    refresh_network(reason)   # redial the hubs after a switch of default network
    revive_hubs(reason) # dial those that are offline, or silent, now
"""

import base64
import inspect
import io
import json
import math
import os
import queue
import struct
import sys
import threading
import time
import traceback
import types
import zlib
from collections import deque

try:
    import fcntl
    import termios
except ImportError:  # only _hub_reader_backlog_bytes needs them
    fcntl = termios = None

# Must mirror the desktop Hub's BackboneInterface hub set (electron
# DEFAULT_RETICULUM_HUBS) so mobile joins the SAME Reticulum mesh. The desktop
# community is anchored on phantom.mobilefabrik.com (its primary Backbone hub);
# connecting only to the reticulum.qortal.link TCP hubs lands on a different
# population, so mobile and Hub never see each other.
APP_HUBS = (
    ("Backbone Client Qortal Hub", "phantom.mobilefabrik.com", 4400),
    ("Crowetic Reticulum Hub", "reticulum.qortal.link", 4444),
    ("Crowetic Reticulum Hub 2", "reticulum2.qortal.link", 4444),
    ("Crowetic Reticulum Hub 3", "reticulum3.qortal.link", 4444),
)
NETWORK_NAME = "qortal-hub"

_started = False
_lock = threading.RLock()
_stdin_shim = None
_out_queue: "queue.Queue[str]" = queue.Queue()
_main_thread = None

# Kotlin stops polling while no Activity is attached (GO swiped away), so the
# backlog must not grow for hours. Matches the bridge socket's client queue.
_OUT_QUEUE_MAX_FRAMES = 8192
# Copy diagnostics: the deepest the queue to Kotlin got, and the frames
# dropped at the cap (both since the bridge started; plain int updates).
_out_queue_high_water = 0
_out_queue_drops = 0
# /proc/self/stat utime+stime and the monotonic time at the last detail
# read, for the process CPU share between two Copy diagnostics.
_process_cpu_prev = None

# Network pause (see pause_network). The generation changes on every pause and
# resume so a reconnect loop from an earlier phase notices it is stale; a redial
# of one hub does the same for that hub (_generation_of). Each resume, and each
# refresh that redials a hub, begins a round.
_network_paused = False
_network_generation = 0
_dial_round = 0
_paused_interfaces = []  # [(interface, IN, OUT)]; None = leave as is
_resume_kick_round = 0

# The phone's own clock, whatever time.time() is (see set_clock). Files carry it.
if not hasattr(time, "_go_phone_time"):
    time._go_phone_time = time.time
# What time.time() stood on when it was last told: its seconds minus those
# since the phone started.
_clock_anchor = 0.0


class _StdinShim(io.TextIOBase):
    """Blocking, line-oriented stdin fed by Kotlin via :func:`feed`."""

    def __init__(self):
        self._q: "queue.Queue" = queue.Queue()

    def feed(self, line):
        self._q.put(line)

    def readable(self):
        return True

    def readline(self, size=-1):
        item = self._q.get()
        if not item.endswith("\n"):
            item = item + "\n"
        return item

    def __iter__(self):
        return self

    def __next__(self):
        line = self.readline()
        if line == "":
            raise StopIteration
        return line


class _StdoutShim(io.TextIOBase):
    """Collects the bridge's newline-delimited JSON frames for Kotlin to poll."""

    def __init__(self):
        self._buf = ""

    def writable(self):
        return True

    def write(self, s):
        if not s:
            return 0
        if "\n" not in s:
            self._buf += s
            return len(s)
        *lines, self._buf = (self._buf + s).split("\n")
        for line in lines:
            if line:
                _put_out_frame(line)
        return len(s)

    def flush(self):
        pass


def _put_out_frame(line):
    """Queue one frame for Kotlin, dropping the oldest once nobody drains."""
    global _out_queue_high_water, _out_queue_drops
    while _out_queue.qsize() >= _OUT_QUEUE_MAX_FRAMES:
        try:
            _out_queue.get_nowait()
        except queue.Empty:
            break
        _out_queue_drops += 1
    _out_queue.put(line)
    size = _out_queue.qsize()
    if size > _out_queue_high_water:
        _out_queue_high_water = size


def _write_reticulum_config(config_dir):
    """Write an RNS config that dials the Qortal hubs directly (no shared rnsd)."""
    os.makedirs(config_dir, exist_ok=True)
    config_path = os.path.join(config_dir, "config")
    lines = [
        "[reticulum]",
        "  enable_transport = No",
        "  share_instance = No",
        "  panic_on_interface_error = No",
        "",
        "[logging]",
        # NOTICE: RNS reopens and re-stats its log file on every line, and at
        # INFO it wrote one per inbound announce and link event.
        "  loglevel = 3",
        "",
        "[interfaces]",
        "",
        "  [[Default Interface]]",
        "    type = AutoInterface",
        "    enabled = no",
    ]
    for name, host, port in APP_HUBS:
        lines += [
            "",
            f"  [[{name}]]",
            "    type = BackboneInterface",
            "    enabled = yes",
            f"    remote = {host}",
            f"    target_port = {port}",
            f"    network_name = {NETWORK_NAME}",
        ]
    for host, port in _read_found_hubs(config_dir):
        lines += [
            "",
            f"  [[{_found_hub_name(host, port)}]]",
            "    type = BackboneInterface",
            "    enabled = yes",
            f"    remote = {host}",
            f"    target_port = {port}",
        ]
    with open(config_path, "w") as fh:
        fh.write("\n".join(lines) + "\n")
    return config_path


def _patch_rns_standalone():
    """Force a standalone Reticulum instance (the desktop attaches to rnsd).

    ``presence_bridge.ensure_started`` calls ``RNS.Reticulum(..., require_
    shared_instance=True)`` because the desktop has a separate ``rnsd`` daemon
    to attach to. On Android there is none, so we must run standalone
    (``require_shared_instance=False``) with our own TCP interfaces.

    This MUST be a *subclass*, not a wrapper function: RNS internals reference
    class members such as ``RNS.Reticulum.get_instance()`` and ``RNS.Reticulum.
    MTU`` (e.g. ``Interface.__init__``), so replacing the class with a plain
    function raises ``AttributeError: 'function' object has no attribute
    'get_instance'`` the moment an interface is created.
    """
    import RNS

    original = RNS.Reticulum

    class _StandaloneReticulum(original):
        def __init__(self, *args, **kwargs):
            kwargs["require_shared_instance"] = False
            super().__init__(*args, **kwargs)

    RNS.Reticulum = _StandaloneReticulum


def _patch_signal_main_thread_safe():
    """Allow RNS to initialise from a non-main thread.

    ``RNS.Reticulum.__init__`` calls ``signal.signal(SIGINT/SIGTERM, ...)`` near
    the end of startup. CPython only permits ``signal.signal`` on the *main*
    thread of the main interpreter, but the bridge initialises Reticulum from a
    scheduler worker thread under Chaquopy, so the call raises
    ``ValueError: signal only works in main thread`` — which aborts ``__init__``
    *after* the singleton (``Reticulum.__instance``) is set and Transport has
    started, leaving the bridge half-initialised (RNS connected, but no presence
    destination). Android owns the process lifecycle, so these POSIX handlers are
    unnecessary here; swallow the off-main-thread failure so startup completes.
    """
    import signal as _signal

    original_signal = _signal.signal

    def _safe_signal(signalnum, handler):
        try:
            return original_signal(signalnum, handler)
        except (ValueError, OSError, RuntimeError) as exc:
            try:
                sys.stderr.write(
                    "[presence_bridge] signal.signal(%r) skipped off main thread: %s\n"
                    % (signalnum, exc)
                )
                sys.stderr.flush()
            except Exception:
                pass
            return None

    _signal.signal = _safe_signal


def _patch_rns_no_exit():
    """Stop RNS from killing the whole Android app.

    RNS ``panic()``/``exit()`` call ``os._exit()`` — designed for the desktop's
    standalone RNS subprocess, but here CPython is embedded in the app process,
    so ``os._exit`` tears down the entire UI. Replace them with exceptions and
    log the originating stack to ``sys.stderr`` (which Chaquopy routes to
    Logcat as ``python.stderr``) so a panic is contained and diagnosable.
    """
    import RNS

    def _safe_panic():
        try:
            sys.stderr.write(
                "[presence_bridge] RNS.panic() suppressed (embedded). Stack:\n"
                + "".join(traceback.format_stack())
                + "\n"
            )
            sys.stderr.flush()
        except Exception:
            pass
        raise RuntimeError("RNS.panic suppressed (embedded interpreter)")

    def _safe_exit(code=0):
        try:
            sys.stderr.write(
                "[presence_bridge] RNS.exit(%r) suppressed (embedded). Stack:\n"
                % (code,)
                + "".join(traceback.format_stack())
                + "\n"
            )
            sys.stderr.flush()
        except Exception:
            pass
        raise SystemExit(code)

    RNS.panic = _safe_panic
    RNS.exit = _safe_exit


# ---------------------------------------------------------------------------
# Thread stacks without frame references
#
# ``sys._current_frames()`` returns the live frame objects of every thread,
# the Kotlin-owned ones that are inside ``callAttr`` included. While Chaquopy
# converts their arguments, Python code on that thread
# (``WeakValueDictionary.get``) has a JNI *local* reference in its ``key``.
# Once such a function has returned, the frame we hold is the last owner of
# its locals, so dropping it runs ``LocalRef.__dealloc__`` here: a
# ``DeleteLocalRef`` with the other thread's JNIEnv, which JNI forbids.
# CheckJNI (debuggable builds) aborts GO for it; without CheckJNI, ART changes
# the state of a thread that is running and edits its reference table
# unlocked. The bridge takes frames for its two-minute thread report (five
# times, over 0.6 s) and for stall dumps, and the S8+ aborted there four times
# on 2026-11-24.
#
# So Python code never gets to see the frames: one C-level iterator chain
# takes them, copies (code, position) of each and lets them go again. No
# bytecode runs in between, so the interpreter cannot switch threads, no frame
# can end while it is held, and giving it back is a plain reference count.
# What callers get are stand-ins with the attributes ``traceback`` reads. They
# carry no locals and, deliberately, no globals.
#
# That no thread switch is possible inside the chain was checked for CPython
# 3.13 with a GIL. Anywhere else the stacks are left out (the counts and CPU
# numbers of the report do not need them) until the stress test
# (test_presence_host_thread_stacks.py) has passed there.
# ---------------------------------------------------------------------------
_THREAD_STACK_PYTHON_VERSIONS = ((3, 13),)
# Innermost frames kept per thread. The bridge prints 14 at most.
_THREAD_STACK_MAX_FRAMES = 16
_real_current_frames = None


class _DetachedFrame:
    """What ``traceback`` needs of a frame, and nothing it could keep alive.

    Everything is worked out when asked for: of some 130 threads, the report
    prints a dozen. Decoding all their line numbers and building all their
    frames first cost 9 ms of CPU per snapshot on the S8+.
    """

    __slots__ = ("_stack", "_depth")
    f_globals = {}
    f_locals = {}

    def __init__(self, stack, depth=0):
        self._stack = stack  # ((code, lasti), ...innermost first)
        self._depth = depth

    @property
    def f_code(self):
        return self._stack[self._depth][0]

    @property
    def f_lineno(self):
        code, lasti = self._stack[self._depth]
        if lasti < 0:
            return code.co_firstlineno
        for start, end, line in code.co_lines():
            if start <= lasti < end:
                return line
        return None

    @property
    def f_back(self):
        depth = self._depth + 1
        return _DetachedFrame(self._stack, depth) if depth < len(self._stack) else None


def _thread_stack_support_problem():
    """Why stacks cannot be taken safely on this interpreter ("" = they can)."""
    if sys.implementation.name != "cpython":
        return f"unchecked interpreter {sys.implementation.name}"
    if tuple(sys.version_info[:2]) not in _THREAD_STACK_PYTHON_VERSIONS:
        return "unchecked Python %d.%d" % tuple(sys.version_info[:2])
    if not getattr(sys, "_is_gil_enabled", lambda: True)():
        return "Python without a GIL"
    try:
        # The C versions: operator falls back to Python ones.
        from _operator import attrgetter, truth  # noqa: F401
    except ImportError:
        return "no C operator module"
    return ""


def _thread_stack_rows(current_frames):
    """Iterator of (((code, lasti), ...innermost first), thread ident).

    Nothing is taken before the first item is asked for. Must be drained by
    one C call that holds the only reference to it, ``list(...)``: that call
    takes the frames, walks them and frees them without running bytecode.
    Do not add a Python function, a lambda or a local variable to it.
    """
    from _operator import attrgetter, truth
    from itertools import accumulate, chain, islice, repeat, takewhile, tee

    for_values, for_idents = tee(islice(iter(current_frames, None), 1))
    frames = chain.from_iterable(map(dict.values, for_values))
    # Per frame: frame, getattr(frame, "f_back"), getattr(that, "f_back") ...
    # until None (or the cap).
    backs = ("f_back",) * (_THREAD_STACK_MAX_FRAMES - 1)
    walks = map(
        takewhile,
        repeat(truth),
        map(accumulate, map(chain, zip(frames), repeat(backs)), repeat(getattr)),
    )
    positions = map(map, repeat(attrgetter("f_code", "f_lasti")), walks)
    return zip(map(tuple, positions), chain.from_iterable(for_idents))


def _detached_current_frames():
    """``sys._current_frames()`` for GO: stand-ins, no frame references."""
    rows = list(_thread_stack_rows(_real_current_frames))
    own = threading.get_ident()
    out = {}
    for stack, ident in rows:
        # The caller's frame comes first, as with the original.
        innermost = 1 if ident == own else 0
        if len(stack) > innermost:
            out[ident] = _DetachedFrame(stack, innermost)
    return out


def _no_current_frames():
    """Stands in where stacks cannot be taken safely: reports go without."""
    return {}


def _patch_current_frames():
    """No Python code in GO gets frames of other threads. Idempotent."""
    global _real_current_frames
    if sys._current_frames in (_detached_current_frames, _no_current_frames):
        return
    _real_current_frames = sys._current_frames
    sys._current_frames = (
        _no_current_frames if _thread_stack_support_problem() else _detached_current_frames
    )


def _thread_stack_problems(pb):
    """Why a thread report could still hold frames, or lacks its stacks."""
    problems = []
    current = getattr(sys, "_current_frames", None)
    if current not in (_detached_current_frames, _no_current_frames):
        problems.append("sys._current_frames is not GO's")
    if getattr(pb, "sys", sys) is not sys or hasattr(pb, "_current_frames"):
        problems.append("presence_bridge does not use sys._current_frames")
    unsupported = _thread_stack_support_problem()
    if unsupported:
        problems.append(f"stacks left out: {unsupported}")
    if problems or current is not _detached_current_frames:
        return problems
    frame = sys._getframe()
    before = sys.getrefcount(frame)
    snapshot = current()
    if sys.getrefcount(frame) != before:
        problems.append("a frame is still referenced after the snapshot")
    own = snapshot.get(threading.get_ident())
    if own is None or own.f_code is not frame.f_code:
        problems.append("the snapshot misses the calling thread")
    return problems


def _run_thread_stack_self_check(pb):
    try:
        problems = _thread_stack_problems(pb)
    except Exception as exc:  # noqa: BLE001 - diagnostics must not stop GO
        problems = [f"self-check failed: {str(exc)[:120]}"]
    if problems:
        _log_host("THREAD STACK SELF-CHECK FAILED: " + "; ".join(problems[:6]))
    else:
        _log_host("thread stacks ready (no frame references)")
    return not problems


_LINK_COST_HOOK_FLAG = "_qortal_link_cost"


def _install_stamps():
    """GO stamps what it sends, and still hears those who don't.

    Since 1.6 Reticulum asks for a stamp, some work done for it, on every
    announcement, question for a way and link. A hub of that version passes on no
    announcement without one. GO's own instance would drop them just the same,
    and turn down each link without a stamp: everybody with an older Hub or GO
    would be shut out here, also over the hubs that do pass them on. So GO asks
    nobody for a stamp. Once everybody has one these two go back to True.

    Its announcements say so too: a desktop would search a second or two before
    each link to GO, for a stamp that nobody looks at.
    """
    import RNS
    import qortal_stamps

    RNS.Transport.STAMPS_ENFORCED = False
    RNS.Transport.LR_STAMPS_ENFORCED = False
    asked = RNS.Destination.get_link_cost
    if not getattr(asked, _LINK_COST_HOOK_FLAG, False):

        def get_link_cost(self):
            return asked(self) if RNS.Transport.LR_STAMPS_ENFORCED else 0.0

        setattr(get_link_cost, _LINK_COST_HOOK_FLAG, True)
        RNS.Destination.get_link_cost = get_link_cost
    qortal_stamps.install(RNS, log=_log_host)


class _AtOnce(list):
    """Threads that begin when they are added. RNS lets those that tell of an
    announcement wait for its next job loop, which GO makes a second long."""

    def append(self, thread):
        thread.start()


def _tune_rns_for_battery():
    """Relax RNS transport timers that were sized for a mains-powered desktop.

    The Backbone client keeps every hub socket alive with a kernel TCP probe
    after 5 s of silence, then every 2 s: across three hubs that is a packet
    roughly every 1.7 s, which never lets the phone's radio leave its
    high-power state. Probing after 45 s (15 s apart, four probes) still
    detects a dead hub in about two minutes; the bridge's own overlay pings
    and the JS presence heartbeat notice peer loss well before that. RNS's
    250 ms job loop and 5 s per-link watchdogs are desktop-sized: 1 s / 30 s
    only add jitter to timeout detection, not to delivery. The same goes for
    how often it looks whether a hub sends more than it can keep up with.
    """
    try:
        import RNS
        from RNS.Interfaces.BackboneInterface import (
            BackboneClientInterface,
            BackboneInterface,
        )

        BackboneClientInterface.TCP_PROBE_AFTER = 45
        BackboneClientInterface.TCP_PROBE_INTERVAL = 15
        BackboneClientInterface.TCP_PROBES = 4
        BackboneClientInterface.TCP_USER_TIMEOUT = 120
        _install_reconnect_backoff(BackboneClientInterface)
        _install_hub_socket_guards(BackboneInterface, BackboneClientInterface)
        BackboneInterface.DP_IC_INTERVAL = 1.0
        RNS.Transport.job_interval = 1.0
        RNS.Transport.pending_callbacks = _AtOnce()
        RNS.Link.WATCHDOG_MAX_SLEEP = 30
    except Exception as exc:  # noqa: BLE001 - tuning is best effort
        try:
            sys.stderr.write(f"[presence_bridge] rns battery tuning skipped: {exc}\n")
        except Exception:
            pass


_RECONNECT_BACKOFF_MAX_SECONDS = 60

# Packet mix counters: key -> [count, bytes]. Keys are
# "<dir>:<packet_type>/<destination_type>/<context>" using RNS' numeric
# codes (packet: 0 data, 1 announce, 2 linkrequest, 3 proof; destination:
# 0 single, 1 group, 2 plain, 3 link; context: 0 none, 1 resource,
# 2 resource_adv, 3 resource_req, 4 resource_hmu, 5 resource_prf, 9 request,
# 10 response, 11 path_response, 250 keepalive, 253 linkproof, 255 lrproof).
_packet_mix = {}
_packet_mix_lock = threading.Lock()


def _count_packet(direction, packet_type, destination_type, context, size):
    key = f"{direction}:{packet_type}/{destination_type}/{context}"
    with _packet_mix_lock:
        entry = _packet_mix.get(key)
        if entry is None:
            _packet_mix[key] = [1, int(size)]
        else:
            entry[0] += 1
            entry[1] += int(size)


def _install_packet_mix_counters():
    """Tally inbound/outbound RNS packets by type so a field status snapshot
    can say *what* the hub sockets carry, not just how many bytes."""
    import RNS

    original_unpack = RNS.Packet.unpack

    def unpack(self):
        result = original_unpack(self)
        try:
            if result is not False and self.raw is not None:
                _count_packet(
                    "rx",
                    self.packet_type,
                    self.destination_type,
                    self.context,
                    len(self.raw),
                )
        except Exception:
            pass
        return result

    RNS.Packet.unpack = unpack

    original_outbound = RNS.Transport.outbound

    def outbound(packet):
        result = original_outbound(packet)
        try:
            raw = getattr(packet, "raw", None)
            if raw is not None:
                _count_packet(
                    "tx",
                    packet.packet_type,
                    getattr(packet.destination, "type", -1),
                    packet.context,
                    len(raw),
                )
        except Exception:
            pass
        return result

    RNS.Transport.outbound = staticmethod(outbound)


class _HubSockets(dict):
    """Socket number -> hub, as the Backbone I/O loop keeps it."""

    def pop(self, fileno, *default):
        interface = self.get(fileno)
        sock = getattr(interface, "socket", None)
        if not default and not _is_closed(sock) and sock.fileno() == fileno:
            return interface  # a new connection has the number already
        found = super().pop(fileno, *default)
        if not default and found is not interface:
            self[fileno] = found  # it came in between
        return found


def _install_hub_socket_guards(backbone_cls, client_cls):
    """Keep the Backbone I/O loop from taking a new connection for an old one.

    The loop closes a socket that has ended, and only then takes its number
    out of its table and tells the hub. A dial on another thread may get that
    very number in between. Its connection was taken out instead: the hub
    counted as online for good, nobody read from it, and the loop went round
    and round, as epoll goes on reporting it. Idempotent.
    """
    if not isinstance(backbone_cls.spawned_interface_filenos, _HubSockets):
        backbone_cls.spawned_interface_filenos = _HubSockets(
            backbone_cls.spawned_interface_filenos
        )
    original = client_cls.receive
    if getattr(original, "_qortal_socket_guard", False):
        return
    deregister = backbone_cls.deregister_fileno

    def deregister_fileno(fileno):
        # The loop does this right before it closes a socket that has ended,
        # which is the last moment the kernel can say how (Copy diagnostics).
        hub = backbone_cls.spawned_interface_filenos.get(fileno)
        if getattr(hub, "initiator", False):
            hub._qortal_ended_how = _how_it_ended(getattr(hub, "socket", None))
        deregister(fileno)

    backbone_cls.deregister_fileno = staticmethod(deregister_fileno)

    def receive(self, data_in):
        # Empty: a connection has ended, and its socket is closed. An open one
        # is the next connection.
        if len(data_in) == 0 and self.initiator and not _is_closed(self.socket):
            return
        original(self, data_in)

    receive._qortal_socket_guard = True
    receive.__wrapped__ = original
    client_cls.receive = receive


def _install_reconnect_backoff(client_cls):
    """Back off reconnect attempts to a hub that stays down.

    Upstream retries every ``RECONNECT_WAIT`` (5 s) forever: a DNS lookup plus
    a TCP SYN to an offline hub, twelve times a minute, from every phone on the
    mesh, which keeps the radio out of its low-power state. Double the wait
    after each failure up to a minute; the other hubs' keepalives already wake
    the radio at that cadence, and network recovery is still noticed within
    ``_RECONNECT_BACKOFF_MAX_SECONDS``.

    The loop also ends when the network is paused (see pause_network) or a
    later pause/resume made it stale, so a sleeping retry never reopens a hub
    socket behind a pause or races the redial of resume_network.

    When GO comes to the front, or Android gives it the network back, a hub
    that is offline is dialled at once (dial_offline_hubs).

    In a call, and right after a redial in one, _CALL_RETRY_WAITS come before
    that backoff, and no wait is longer than _CALL_REDIAL_SECONDS. A hub whose
    connections keep ending young is left alone for longer each time, as long
    as another one is up: up to a quarter of an hour when it closes them at once.
    """
    import RNS

    def reconnect(self):
        if not self.initiator:
            RNS.log(
                "Attempt to reconnect on a non-initiator TCP interface. This should not happen.",
                RNS.LOG_ERROR,
            )
            raise IOError("Attempt to reconnect on a non-initiator TCP interface")
        with _lock:
            if self.reconnecting:
                return
            self.reconnecting = True
            generation = _generation_of(self)
        attempts = 0
        wait = float(client_cls.RECONNECT_WAIT)
        # GO often comes to the front before it notices that Android has ended
        # its connections: a call for a dial shortly before this counts too.
        soon_seen, soon_waits = time.monotonic() - _SOON_SECONDS, []
        first_waits = []
        young_ends = _note_connection_end(self)
        patience = 0.0
        if young_ends > 1 and _another_is_up(self):
            # One after the other did not last, and it is not the network: no
            # hurry (_HUB_YOUNG_SECONDS). Its links do not wait for that.
            patience = _HUB_YOUNG_SECONDS * 2.0 ** min(young_ends - 2, 8)
            longest = float(_RECONNECT_BACKOFF_MAX_SECONDS)
            if _turns_away(self):
                longest = _TURNED_AWAY_WAIT_SECONDS
            patience = max(wait, min(patience, longest))
            _after_failed_dial(self, generation)
        elif _call_redial_is_recent(self) or _in_call():
            first_waits = list(_CALL_RETRY_WAITS)[max(0, young_ends - 1):]
        if _call_redial_is_recent(self):
            self._qortal_call_drops = getattr(self, "_qortal_call_drops", 0) + 1
            if self._qortal_call_drops > 1:
                # Gone again: the call does not wait for this hub any longer.
                _after_failed_dial(self, generation)
        sock = None
        while True:
            while not self.online and not self.detached:
                urgent = bool(first_waits)
                may_dial_soon = _may_dial_soon(self)
                if _soon_at > soon_seen:
                    soon_seen = _soon_at
                    if may_dial_soon:
                        soon_waits = list(_SOON_WAITS)
                        wait = float(client_cls.RECONNECT_WAIT)
                soon = bool(soon_waits) and not urgent and not patience
                if urgent:
                    time.sleep(first_waits.pop(0))
                elif patience:
                    _wait_while_another_is_up(self, patience, generation)
                    patience = 0.0
                    urgent = _in_call()
                elif soon:
                    time.sleep(soon_waits.pop(0))
                    urgent = _in_call()
                elif may_dial_soon:
                    urgent = _wait_for_next_dial(wait, soon_seen)
                    if not urgent and _soon_at > soon_seen:
                        continue
                else:
                    urgent = _wait_for_next_dial(wait)
                if _is_stale(self, generation):
                    return
                if self.online:
                    # A refresh or resume dialled meanwhile (and tunnelled):
                    # dialling again would leave two sockets on one interface.
                    if _end_reconnect(self):
                        return
                    continue
                attempts += 1
                if self.max_reconnect_tries is not None and attempts > self.max_reconnect_tries:
                    RNS.log("Max reconnection attempts reached for " + str(self), RNS.LOG_WARNING)
                    self.teardown()
                    return
                try:
                    sock = _connect_current(self, generation, urgent=urgent) or sock
                except Exception as exc:  # noqa: BLE001 - mirrors upstream
                    RNS.log(
                        "Connection attempt for " + str(self) + " failed: " + str(exc),
                        RNS.LOG_DEBUG,
                    )
                if not self.online:
                    _after_failed_dial(self, generation)
                if not urgent and not soon:
                    wait = min(wait * 2.0, float(_RECONNECT_BACKOFF_MAX_SECONDS))

            if not self.online and self.detached:
                return
            if _is_stale(self, generation):
                # Connected while a pause was applied or a newer resume took
                # over: close only what this loop opened.
                with _interface_lock(self):
                    if sock is not None:
                        _drop_stale_socket(self, sock)
                    elif _network_paused:
                        _detach_for_pause(self)
                if _network_paused:
                    self.reconnecting = False
                return
            if _end_reconnect(self):
                break
        if not self.never_connected:
            RNS.log("Reconnected socket for " + str(self) + ".", RNS.LOG_INFO)
        closed = _after_redial(self)
        if closed:
            _after_network_resumed(closed)

    client_cls.reconnect = reconnect

    def initial_connect(self):
        # RNS creates the hub interfaces while it boots; a pause that landed
        # first must keep them closed until resume_network().
        with _lock:
            generation = _generation_of(self)
            dial_round = _dial_round
            if _network_paused:
                self.detached = True
                _paused_interfaces.append((self, None, None))
                return
        # Upstream initial_connect, with the dial serialised against the
        # reattach threads of a pause/resume that lands meanwhile.
        sock = None
        try:
            sock = _connect_current(self, generation, initial=True)
        except Exception as exc:  # noqa: BLE001 - connect(initial) returns False
            _log_host(f"initial connect failed for {self}: {exc}")
        if _network_paused:
            # A pause landed while RNS was still building this interface,
            # so pause_network() did not see it: park it here so that
            # resume_network() redials it.
            if sock is not None:
                with _interface_lock(self):
                    _drop_stale_socket(self, sock)
            with _lock:
                self.detached = True
                if not any(item[0] is self for item in _paused_interfaces):
                    _paused_interfaces.append((self, None, None))
            return
        if dial_round != _dial_round:
            # A refresh (or a pause and resume) landed during the dial;
            # neither knew this interface yet. Dial for the current one.
            if sock is not None:
                with _interface_lock(self):
                    _drop_stale_socket(self, sock)
            generation = _generation_of(self)
            try:
                sock = _connect_current(self, generation, initial=True)
            except Exception as exc:  # noqa: BLE001 - as above
                _log_host(f"initial connect retry failed for {self}: {exc}")
                sock = None
        if sock is None:
            threading.Thread(target=self.reconnect, daemon=True).start()

    def initial_connect_or_later(self):
        wait = _wait_at_start(self)

        def later():
            time.sleep(wait)
            initial_connect(self)

        # A found hub may not be there any more: the start does not wait.
        if wait or _is_found(self):
            threading.Thread(target=later, daemon=True).start()
        else:
            initial_connect(self)

    client_cls.initial_connect = initial_connect_or_later
    client_cls.usable_addresses = _usable_addresses


def _disable_audio_fd_threads(pb):
    """The call-audio path uses Unix pipe FD3/FD4, absent in embedded CPython."""
    noop = lambda *a, **k: None
    for attr in ("_audio_fd3_reader_loop", "_audio_binary_out_writer_loop"):
        if hasattr(pb, attr):
            setattr(pb, attr, noop)


def _apply_mobile_overlay_limits(pb):
    """Fewer overlay neighbours on a phone.

    The bridge defaults (12 outbound + 8 inbound links) suit an always-on
    desktop that relays for others. Every overlay link costs a keepalive
    schedule, an RNS watchdog thread and a copy of every gossiped group digest
    (measured: ~220 forwarded digests a minute across 11 links). A leaf that
    no longer relays needs redundancy, not breadth.

    Gossip is flooded: every neighbour forwards every group digest, sub and
    typing wire to us, so the phone decrypts and JSON-decodes one copy per
    link and keeps one. Measured with 12 links: 3 250 inbound overlay packets
    a minute, of which ~440 were new (7.4 copies each), ~10 KB/s downstream
    around the clock and the single largest Python CPU item. Copies scale
    with link count, so 6 + 6 takes ~40 % off that against the old 12 + 8
    while keeping several independent routes for our own sends. The healthy-
    fanout floor drops with it so the bootstrap does not fight the cap.

    The inbound cap is deliberately not lower: desktops seeking fanout keep
    dialling an advertised phone, and every refused Link still costs a full
    handshake on both ends. Measured: 4 inbound slots -> ~150 refused links a
    minute (2.5/s); 6 slots -> ~18 a minute.
    """
    _apply_overlay_profile(pb, OVERLAY_PROFILE_LEAF)


# Overlay profiles (bridge command ``configure_overlay_profile``). "leaf" is
# the phone default above; "full" restores the desktop sizes while GO is on
# the charger and an unmetered network (native relayProfileChanged), when the
# extra copies cost neither battery nor data. "metered" is for mobile data: the
# engine then hands out less to others, but the neighbours are as many as in
# "leaf". Only a Hub passes on who else is there, a phone never does, and nobody
# says beforehand which one a neighbour is. With two or three, all of them can
# be phones or Hubs that know nobody: the links are fine, so nothing looks for
# others, and GO sees nobody for as long as they last.
OVERLAY_PROFILE_LEAF = "leaf"
OVERLAY_PROFILE_FULL = "full"
OVERLAY_PROFILE_METERED = "metered"
_OVERLAY_PROFILE_CAPS = {
    OVERLAY_PROFILE_LEAF: (6, 6, 4),
    OVERLAY_PROFILE_FULL: (12, 8, 8),
    OVERLAY_PROFILE_METERED: (6, 6, 4),
}
_overlay_profile = None


def _apply_overlay_profile(pb, profile):
    """Set the overlay caps for ``profile``; returns True when they changed.

    The bridge reads these module globals at call time, so a change applies
    to the next admission and maintenance pass. Going back to "leaf" closes
    nothing here: it only stops new admissions above the smaller caps, and
    when the total drops below the open links the bridge's own pressure trim
    closes the least useful ones first (pinned chat/call peers, which include
    own devices, sort last and fit within the smaller total). "metered" does
    not wait for that (_close_surplus_neighbors).
    """
    global _overlay_profile
    outbound, inbound, fanout_floor = _OVERLAY_PROFILE_CAPS[profile]
    changed = _overlay_profile != profile
    pb._OVERLAY_MAX_OUTBOUND_NEIGHBORS = outbound
    pb._OVERLAY_MAX_INBOUND_NEIGHBORS = inbound
    pb._OVERLAY_BOOTSTRAP_MAX_OUTBOUND_NEIGHBORS = outbound
    pb._OVERLAY_MIN_HEALTHY_FANOUT = fanout_floor
    pb._OVERLAY_MAX_TOTAL_LINKS = (
        outbound
        + inbound
        + pb._OVERLAY_MAX_PINNED_CHAT_PEERS
        + pb._OVERLAY_MAX_PINNED_CALL_PEERS
        + 4
    )
    _overlay_profile = profile
    if changed and profile == OVERLAY_PROFILE_METERED:
        _close_surplus_neighbors(pb)
    return changed


def _close_surplus_neighbors(pb):
    """Close the least useful neighbour links above the caps, in each direction.

    Links of own devices and of the people in a call stay and don't count.
    """
    links = getattr(pb, "_overlay_links_by_id", None)
    if not links:
        return
    with pb._state_lock:
        # A call holds on to its neighbour link only for its first minutes.
        pinned = set(pb._prune_pinned_overlay_peers()) | {
            str(state.get("peerPresenceHash") or "").strip().lower()
            for state in list(getattr(pb, "_audio_links_by_id", {}).values())
        }
        surplus = []
        for incoming, neighbors, most in (
            (False, pb._active_overlay_neighbors, pb._OVERLAY_MAX_OUTBOUND_NEIGHBORS),
            (True, pb._inbound_overlay_neighbors, pb._OVERLAY_MAX_INBOUND_NEIGHBORS),
        ):
            ordinary = {}  # peer: its links; the most useful peer comes first
            for link_id, state in sorted(
                list(links.items()),
                key=pb._overlay_link_pressure_sort_key,
                reverse=True,
            ):
                peer = str(state.get("peerPresenceHash") or "").strip().lower()
                # One that hasn't said yet who it is meets the caps when it does.
                if (state.get("incoming") is True) is incoming and peer:
                    if peer not in pinned:
                        ordinary.setdefault(peer, []).append(link_id)
            leaving = list(ordinary.items())[most:]
            for _peer, all_of_it in reversed(leaving):
                surplus.extend(reversed(all_of_it))
            # Whoever has no link now would get one again: the list is kept to
            # those that stay.
            staying = pinned | (set(ordinary) - {peer for peer, _links in leaving})
            # A copy: others add to it without holding the lock.
            for peer in neighbors.copy():
                if peer not in staying:
                    neighbors.pop(peer, None)
    for link_id in surplus:
        pb._overlay_enqueue_close(link_id, "link_pressure")
    if surplus:
        _log_host(f"closing {len(surplus)} neighbour links for mobile data")


def _install_overlay_profile_command(pb):
    """Answer ``configure_overlay_profile`` {profile: "full", "leaf", "metered"}.

    Handled here rather than in the shared bridge so the caps stay in one
    place. The wrapper runs on the bridge's command lane like any command,
    so the caps change between overlay passes. Idempotent.
    """
    original = getattr(pb, "handle_command", None)
    if original is None or getattr(original, "_qortal_overlay_profile", False):
        return

    def handle_command(message):
        if not isinstance(message, dict) or message.get("action") != "configure_overlay_profile":
            return original(message)
        req_id = str(message.get("id") or "")
        payload = message.get("payload")
        profile = payload.get("profile") if isinstance(payload, dict) else None
        if profile not in _OVERLAY_PROFILE_CAPS:
            if req_id:
                pb.emit_resp(req_id, False, error=f"Unknown overlay profile: {profile}")
            return None
        changed = _apply_overlay_profile(pb, profile)
        if changed:
            _log_host(
                "overlay profile %s (%d outbound + %d inbound)"
                % (
                    profile,
                    pb._OVERLAY_MAX_OUTBOUND_NEIGHBORS,
                    pb._OVERLAY_MAX_INBOUND_NEIGHBORS,
                )
            )
        if req_id:
            pb.emit_resp(
                req_id,
                True,
                payload={
                    "profile": profile,
                    "changed": changed,
                    "outbound": pb._OVERLAY_MAX_OUTBOUND_NEIGHBORS,
                    "inbound": pb._OVERLAY_MAX_INBOUND_NEIGHBORS,
                },
            )
        return None

    handle_command._qortal_overlay_profile = True
    handle_command.__wrapped__ = original
    pb.handle_command = handle_command


# Pre-signed presence heartbeats (GO only, wire-neutral).
#
# GO signs presence with the account key in the WebView page. Off screen on
# battery Chromium freezes that page, so heartbeats stop and after ~90 s every
# other device shows the phone offline: friends cannot call it any more,
# although a call request would still reach Python and ring natively. When GO
# goes off screen the page signs the coming heartbeats in advance (ordinary
# PRESENCE_HEARTBEAT envelopes, one per 25 s) and hands them over with
# ``schedule_presence_heartbeats``. This scheduler publishes each one at its
# own timestamp through the normal ``publish_presence`` command, so receivers
# see a normal, fresh, correctly signed heartbeat (desktop Hubs accept a
# heartbeat up to 60 s old / 30 s ahead). Nothing is published while the page
# still sends its own heartbeats, while the network is paused, or once the
# page cancels (back on screen, sign-out, status change). A PRESENCE_OFFLINE
# publish also clears the schedule.
_SCHEDULED_HEARTBEAT_ID_PREFIX = "go-scheduled-heartbeat:"
_SCHEDULED_HEARTBEAT_MAX = 400
_SCHEDULED_HEARTBEAT_MAX_BYTES = 4096
# A live heartbeat this recent makes a scheduled one redundant. Longer than
# the page's own 25-30 s heartbeat spacing, so a pre-signed (idle) heartbeat
# never slips in between two live ones while the page still runs off screen.
_SCHEDULED_HEARTBEAT_LIVE_GRACE_SECONDS = 35.0
# A scheduled heartbeat more than this late is dropped (desktops refuse
# heartbeats older than 60 s; keep a margin for transit).
_SCHEDULED_HEARTBEAT_MAX_LATE_SECONDS = 20.0
# Not accepted further ahead than this (2 h of heartbeats plus slack).
_SCHEDULED_HEARTBEAT_MAX_AHEAD_SECONDS = 3 * 60 * 60

_scheduled_heartbeat_cond = threading.Condition()
_scheduled_heartbeats = []  # [(timestamp_seconds, envelope)] sorted
_scheduled_heartbeat_generation = 0
_scheduled_heartbeat_thread = None
_scheduled_heartbeat_seq = 0
_last_live_presence_publish_at = 0.0
_scheduled_heartbeat_stats = {"sent": 0, "skippedLive": 0, "skippedLate": 0, "skippedPaused": 0}


def _validate_scheduled_heartbeats(envelopes, address=None, now=None):
    """The envelopes to keep, sorted by time; raises ValueError on bad input."""
    if not isinstance(envelopes, list):
        raise ValueError("envelopes must be a list")
    if len(envelopes) > _SCHEDULED_HEARTBEAT_MAX:
        raise ValueError("too many envelopes")
    now = time.time() if now is None else now
    kept = []
    sender = None
    for env in envelopes:
        if not isinstance(env, dict) or env.get("type") != "PRESENCE_HEARTBEAT":
            raise ValueError("only PRESENCE_HEARTBEAT envelopes can be scheduled")
        if len(json.dumps(env, separators=(",", ":"))) > _SCHEDULED_HEARTBEAT_MAX_BYTES:
            raise ValueError("envelope too large")
        ts = env.get("timestamp")
        if not isinstance(ts, (int, float)) or isinstance(ts, bool) or not math.isfinite(ts):
            raise ValueError("envelope timestamp missing")
        payload = env.get("payload")
        env_sender = payload.get("address") if isinstance(payload, dict) else None
        if not isinstance(env_sender, str) or not env_sender:
            raise ValueError("envelope address missing")
        if sender is None:
            sender = env_sender
        elif env_sender != sender:
            raise ValueError("envelopes of more than one account")
        if address and env_sender != address:
            raise ValueError("envelope address does not match")
        if not isinstance(env.get("signature"), str) or not env.get("signature"):
            raise ValueError("envelope signature missing")
        seconds = float(ts) / 1000.0
        if seconds < now - _SCHEDULED_HEARTBEAT_MAX_LATE_SECONDS:
            continue
        if seconds > now + _SCHEDULED_HEARTBEAT_MAX_AHEAD_SECONDS:
            continue
        kept.append((seconds, env))
    kept.sort(key=lambda item: item[0])
    return kept


def _replace_scheduled_heartbeats(items):
    global _scheduled_heartbeat_generation
    with _scheduled_heartbeat_cond:
        _scheduled_heartbeats[:] = items
        _scheduled_heartbeat_generation += 1
        _scheduled_heartbeat_cond.notify_all()


def _scheduled_heartbeat_loop(pb):
    global _scheduled_heartbeat_seq
    while True:
        with _scheduled_heartbeat_cond:
            while not _scheduled_heartbeats:
                _scheduled_heartbeat_cond.wait()
            due_at, env = _scheduled_heartbeats[0]
            delay = due_at - time.time()
            if delay > 0:
                _scheduled_heartbeat_cond.wait(timeout=min(delay, 30.0))
                continue
            _scheduled_heartbeats.pop(0)
        now = time.time()
        if now - due_at > _SCHEDULED_HEARTBEAT_MAX_LATE_SECONDS:
            _scheduled_heartbeat_stats["skippedLate"] += 1
            continue
        if now - _last_live_presence_publish_at < _SCHEDULED_HEARTBEAT_LIVE_GRACE_SECONDS:
            _scheduled_heartbeat_stats["skippedLive"] += 1
            continue
        if _network_paused or _stdin_shim is None:
            _scheduled_heartbeat_stats["skippedPaused"] += 1
            continue
        _scheduled_heartbeat_seq += 1
        frame = {
            "type": "cmd",
            "id": f"{_SCHEDULED_HEARTBEAT_ID_PREFIX}{_scheduled_heartbeat_seq}",
            "action": "publish_presence",
            "payload": {"envelope": env},
        }
        try:
            _stdin_shim.feed(json.dumps(frame, separators=(",", ":")))
            _scheduled_heartbeat_stats["sent"] += 1
        except Exception as exc:  # noqa: BLE001 - never kill the scheduler
            _log_host(f"scheduled heartbeat feed failed: {str(exc)[:120]}")


def _install_scheduled_presence_heartbeats(pb):
    """Commands ``schedule_presence_heartbeats`` {envelopes, address} and
    ``cancel_presence_heartbeats``; see the comment above. Idempotent."""
    global _scheduled_heartbeat_thread
    original = getattr(pb, "handle_command", None)
    if original is None or getattr(original, "_qortal_scheduled_heartbeats", False):
        return
    original_emit_resp = pb.emit_resp

    def emit_resp(req_id, *args, **kwargs):
        # Answers to our own scheduled publishes are not for the page.
        if isinstance(req_id, str) and req_id.startswith(_SCHEDULED_HEARTBEAT_ID_PREFIX):
            return None
        return original_emit_resp(req_id, *args, **kwargs)

    emit_resp.__wrapped__ = original_emit_resp
    pb.emit_resp = emit_resp

    def handle_command(message):
        global _last_live_presence_publish_at
        if not isinstance(message, dict):
            return original(message)
        action = message.get("action")
        req_id = str(message.get("id") or "")
        payload = message.get("payload") if isinstance(message.get("payload"), dict) else {}
        if action == "publish_presence" and not req_id.startswith(_SCHEDULED_HEARTBEAT_ID_PREFIX):
            env = payload.get("envelope") if isinstance(payload.get("envelope"), dict) else {}
            env_type = env.get("type")
            if env_type == "PRESENCE_OFFLINE":
                _replace_scheduled_heartbeats([])
            elif env_type in ("PRESENCE_HEARTBEAT", "PRESENCE_ANNOUNCE"):
                _last_live_presence_publish_at = time.time()
            return original(message)
        if action == "schedule_presence_heartbeats":
            try:
                address = payload.get("address")
                items = _validate_scheduled_heartbeats(
                    payload.get("envelopes"),
                    address if isinstance(address, str) else None,
                )
            except ValueError as exc:
                if req_id:
                    pb.emit_resp(req_id, False, error=str(exc))
                return None
            if payload.get("append") is True:
                with _scheduled_heartbeat_cond:
                    current = list(_scheduled_heartbeats)
                senders = {
                    (env.get("payload") or {}).get("address") for _, env in current
                }
                if current and senders != {(items[0][1].get("payload") or {}).get("address")} and items:
                    if req_id:
                        pb.emit_resp(req_id, False, error="append for another account")
                    return None
                seen = {env.get("timestamp") for _, env in current}
                merged = current + [item for item in items if item[1].get("timestamp") not in seen]
                if len(merged) > _SCHEDULED_HEARTBEAT_MAX:
                    if req_id:
                        pb.emit_resp(req_id, False, error="too many envelopes")
                    return None
                merged.sort(key=lambda item: item[0])
                items = merged
            _replace_scheduled_heartbeats(items)
            _log_host(
                "scheduled %d presence heartbeats (until %s)"
                % (
                    len(items),
                    time.strftime("%H:%M:%S", time.localtime(items[-1][0])) if items else "-",
                )
            )
            if req_id:
                pb.emit_resp(req_id, True, payload={"scheduled": len(items)})
            return None
        if action == "cancel_presence_heartbeats":
            with _scheduled_heartbeat_cond:
                dropped = len(_scheduled_heartbeats)
            _replace_scheduled_heartbeats([])
            if req_id:
                pb.emit_resp(
                    req_id,
                    True,
                    payload={"dropped": dropped, "stats": dict(_scheduled_heartbeat_stats)},
                )
            return None
        return original(message)

    handle_command._qortal_scheduled_heartbeats = True
    handle_command.__wrapped__ = original
    pb.handle_command = handle_command
    if _scheduled_heartbeat_thread is None:
        _scheduled_heartbeat_thread = threading.Thread(
            target=_scheduled_heartbeat_loop,
            args=(pb,),
            name="go-scheduled-heartbeats",
            daemon=True,
        )
        _scheduled_heartbeat_thread.start()


def _install_network_pause_gates(pb):
    """Skip the bridge's own periodic dialling and announcing while paused.

    The overlay maintenance loop keeps running during a pause; without these
    gates it would build a Link to every neighbour candidate every 20 s, each
    with its own watchdog thread, only for it to time out on a closed socket.
    Names are looked up as module globals at call time, so every caller inside
    presence_bridge goes through the gate.
    """

    def gate(name, paused_result=None):
        original = getattr(pb, name, None)
        if original is None or getattr(original, "_qortal_pause_gate", False):
            return

        def gated(*args, **kwargs):
            if _network_paused:
                return paused_result
            return original(*args, **kwargs)

        gated._qortal_pause_gate = True
        gated.__wrapped__ = original
        setattr(pb, name, gated)

    gate("announce_local_destination")
    gate("_run_overlay_sync_maintenance")
    gate("_ping_established_overlay_links", 0)


# Meeting the first Hub or GO.
#
# The public hubs pass on three to five announces a second, nearly all of them
# from programs that are not Qortal's. RNS limits a connection that carries more
# than three (ten once it is two hours old): from then on no announce of a
# destination it does not know gets through. For a phone that has met nobody yet
# that was every Hub and GO there is. What an announce is for stands in it, so
# theirs are let through before anything has to be checked, the community STUN
# ones wait until it is quieter, and the rest is dropped: GO talks to none of
# those programs. Anybody can put the name on an announce, so there is a limit
# to these as well. It leaves room for all that announce themselves to a phone
# that starts, and a known one does not count. Each connection has its own, so a
# hub that uses it up for nothing does so for itself alone.
_ANNOUNCE_NAME_AT = 64  # after the announcer's public key
_HEARD_PEERS_MAX = 20_000
_LOST_ANNOUNCE_WAIT_SECONDS = 2.0
_FIRST_CONTACT_HOOK_FLAG = "_qortal_first_contact"

_first_contact_lock = threading.Lock()
_heard_peers = set()  # destination hashes announced since the start
_announce_was_lost = False


class _Allowance:
    """So many at once, and so many a second after that."""

    def __init__(self, burst, a_second):
        self.burst, self.a_second = float(burst), float(a_second)
        self.left, self.at = self.burst, time.monotonic()
        self.lock = threading.Lock()

    def take(self):
        with self.lock:
            now = time.monotonic()
            left = self.left + (now - self.at) * self.a_second
            self.left, self.at = min(self.burst, left), now
            if self.left < 1.0:
                return False
            self.left -= 1.0
            return True


_PEER_ANNOUNCES = (60, 1.0)
_HUB_ANNOUNCES = (10, 0.1)  # see _look_for_people


def _allowance_of(interface, kind):
    """That of one connection for one kind of announce."""
    with _first_contact_lock:
        allowances = getattr(interface, "_qortal_allowances", None)
        if allowances is None:
            allowances = interface._qortal_allowances = {}
        if kind not in allowances:
            allowances[kind] = _Allowance(*kind)
        return allowances[kind]


def _install_announce_exemption(pb):
    """Tell RNS which announces a busy hub connection lets through anyway."""
    import RNS

    length = RNS.Identity.NAME_HASH_LENGTH // 8

    def name_hash(*parts):
        name = ".".join(parts)
        return RNS.Identity.full_hash(name.encode("utf-8"))[:length]

    stun = name_hash(
        pb.APP_NAMESPACE, pb.COMMUNITY_STUN_ASPECT, pb.COMMUNITY_STUN_VERSION
    )
    kinds = {
        name_hash(
            pb.APP_NAMESPACE, pb.PRESENCE_ASPECT, pb.PRESENCE_VERSION
        ): _PEER_ANNOUNCES,
        name_hash(_HUB_ANNOUNCE_NAME): _HUB_ANNOUNCES,
    }

    def exemption(packet):
        name = packet.data[_ANNOUNCE_NAME_AT : _ANNOUNCE_NAME_AT + length]
        kind = kinds.get(name)
        if kind is None:
            return None if name == stun else False
        return True if _allowance_of(packet.receiving_interface, kind).take() else None

    RNS.Transport.ingress_limit_exemption = staticmethod(exemption)


def _peer_links(pb):
    """GO's links to Hubs and GOs that can be used now. Takes no bridge lock."""
    return [
        state
        for state in list(pb._overlay_links_by_id.values())
        if pb._overlay_link_is_fanout_usable(state)
    ]


# Looking for somebody who does not answer.
#
# While GO is linked to nobody, the bridge asks the hubs for the way to those it
# knows every 17 seconds, and announces GO each time. For somebody who is not
# there that went on for hours. It also kept GO from being heard: hubs pass on
# six announces of an address in a row, and after that one an hour. So the waits
# get longer, for each of them and for the announces of all of them together,
# until something is new: somebody was heard, a hub has come up and stays, or
# the last link is gone.
_LOOK_AGAIN_WAITS = (16.0, 60.0, 120.0, 300.0, 900.0)  # the bridge: 15 s
_LOOK_ANNOUNCE_WAITS = (60.0, 120.0, 300.0, 900.0)
_LOOK_ANNOUNCES = ("overlay_hard_path_refresh ", "hard_path_refresh ")
_LOOKED_FOR_MAX = 500


class _Tries:
    """How often something was tried, and whether it is time again."""

    def __init__(self, waits):
        self.waits, self.count, self.at = waits, 0, float("-inf")

    def is_time(self, now):
        count = max(1, min(self.count, len(self.waits)))
        return now - self.at >= self.waits[count - 1]

    def note(self, now):
        self.count, self.at = self.count + 1, now


_looked_for = {}  # destination hash in hex -> _Tries
_look_announces = _Tries(_LOOK_ANNOUNCE_WAITS)
_newest_hub_at = 0.0


def _look_quickly_again(announce=True):
    """Something is new: begin with the short waits."""
    _looked_for.clear()
    if announce:
        _look_announces.count = min(_look_announces.count, 1)


def _is_time_to_look_for(peer, now):
    global _newest_hub_at
    stays = [
        (hub._qortal_connected_at, _is_found(hub))
        for hub in _hub_interfaces()
        if getattr(hub, "online", False)
        and getattr(hub, "_qortal_connected_at", None) is not None
        and _newest_hub_at < hub._qortal_connected_at <= now - _HUB_YOUNG_SECONDS
    ]
    if stays:
        _newest_hub_at = max(stays)[0]
        # A found hub has been told already (_announce_over).
        _look_quickly_again(announce=not all(found for _at, found in stays))
    tries = _looked_for.get(peer)
    return tries is None or tries.is_time(now)


def _note_looked_for(peer, now):
    if len(_looked_for) >= _LOOKED_FOR_MAX and peer not in _looked_for:
        _looked_for.pop(next(iter(_looked_for)), None)
    _looked_for.setdefault(peer, _Tries(_LOOK_AGAIN_WAITS)).note(now)


def _install_first_contact(pb):
    """Dial at once what is heard while GO is linked to nobody, and repeat an
    announce that went out while no hub was up. Idempotent."""
    global _announce_was_lost
    handler_cls = pb.PresenceAnnounceHandler
    received = handler_cls.received_announce
    if getattr(received, _FIRST_CONTACT_HOOK_FLAG, False):
        return

    def received_announce(self, destination_hash, announced_identity, app_data):
        result = received(self, destination_hash, announced_identity, app_data)
        if destination_hash == self.local_hash:
            return result
        if len(_heard_peers) < _HEARD_PEERS_MAX:
            _heard_peers.add(bytes(destination_hash))
        _note_peer_heard_over(destination_hash)
        # The way has just come with it: the next look for another one can wait.
        _looked_for.pop(destination_hash.hex(), None)
        if not _peer_links(pb):
            _note_looked_for(destination_hash.hex(), time.monotonic())
            # The bridge dials in its maintenance pass, up to 20 s from now.
            pb._enqueue_scheduler_task(
                "overlay-control",
                "overlay-first-contact",
                pb._run_overlay_sync_maintenance,
                "peer_heard",
                drop_oldest=True,
            )
        return result

    announce = pb.announce_local_destination

    def announce_local_destination(*args, **kwargs):
        global _announce_was_lost
        now = time.monotonic()
        reason = str(args[0] if args else kwargs.get("reason", ""))
        if reason.startswith(_LOOK_ANNOUNCES):
            if not _look_announces.is_time(now):
                return None
            _look_announces.note(now)
        _look_announces.at = now  # whatever for, the hubs have it
        _announce_was_lost = not _any_is_online()
        return announce(*args, **kwargs)

    look_for = pb._overlay_enqueue_peer_recovery

    def enqueue_peer_recovery(peer_hash, *args, **kwargs):
        peer, now = str(peer_hash or "").strip().lower(), time.monotonic()
        if not _is_time_to_look_for(peer, now):
            return False
        queued = look_for(peer_hash, *args, **kwargs)
        if queued:
            _note_looked_for(peer, now)
        return queued

    enqueue_peer_recovery.__wrapped__ = look_for
    pb._overlay_enqueue_peer_recovery = enqueue_peer_recovery
    setattr(received_announce, _FIRST_CONTACT_HOOK_FLAG, True)
    received_announce.__wrapped__ = received
    announce_local_destination.__wrapped__ = announce
    handler_cls.received_announce = received_announce
    pb.announce_local_destination = announce_local_destination
    _announce_was_lost = False


def _announce_when_up(hub):
    """``hub`` is up. When GO announced itself while none was, nobody heard it,
    and the next time would be minutes away. A found hub has not heard it yet."""
    if not _announce_was_lost and not _is_found(hub):
        return

    def run():
        global _announce_was_lost
        # A hub that hangs up at once has not passed anything on either.
        if _network_paused or not getattr(hub, "online", False):
            return
        import presence_bridge as pb

        with _first_contact_lock:
            lost, _announce_was_lost = _announce_was_lost, False
        if lost:
            hub._qortal_announced_at = time.monotonic()
            task = (pb.announce_local_destination, "hub_up")
        elif _is_found(hub):
            task = (_announce_over, pb, hub)
        else:
            return
        pb._enqueue_scheduler_task("control-send", "announce-again", *task)

    timer = threading.Timer(_LOST_ANNOUNCE_WAIT_SECONDS, run)
    timer.daemon = True
    timer.start()


# Finding hubs over which there is somebody.
#
# A hub in GO's own list can be up, pass on thousands of strangers, and still
# carry nothing from one Hub or GO to another: a phone that knows only such hubs
# meets nobody, however long it waits. Other hubs of the Reticulum network
# announce that they can be used (RNS: discover_interfaces). So while GO is
# linked to nobody it connects to a few of those, announces itself there, and
# keeps the ones over which it hears Hubs or GOs; the others it lets go. The
# good ones are in the configuration of the next start.
#
# RNS's own search never lets go of a hub that is up, and leaves GO no say in
# what it connects to: here only addresses on the internet.
_HUB_ANNOUNCE_NAME = "rnstransport.discovery.interface"
_FOUND_HUB_NAME = "found hub "
_FOUND_HUBS_FILE = "found_hubs.json"
_SEARCH_AFTER_SECONDS = 20.0  # linked to nobody for so long
_FOUND_HUBS_AT_ONCE = 3  # each one costs about 38 KB a minute
_FOUND_HUBS_KEPT = 2
_FOUND_HUB_DIAL_SECONDS = 30.0
_FOUND_HUB_DOWN_SECONDS = 600.0  # one that was good
_FOUND_HUB_QUIET_SECONDS = 300.0
_FOUND_HUB_GOOD_QUIET_SECONDS = 2100.0  # Hubs and GOs announce every 15 min
_FOUND_HUB_NO_LINK_SECONDS = 900.0  # somebody is heard, nobody answers
_LONG_ALONE_SECONDS = 900.0  # from then on one hub at a time
_OWN_HUBS_ENOUGH_LINKS = 3
_FOUND_HUB_AGAIN_SECONDS = 3600.0
_FOUND_HUB_ANNOUNCE_SECONDS = 900.0
_FOUND_CANDIDATES_MAX = 40
_HUB_SEARCH_HOOK_FLAG = "_qortal_hub_search"

_found_lock = threading.Lock()
_found_candidates = {}  # host announced -> its port, oldest first
_found_hubs_left = {}  # host or address -> when it was tried or let go
_found_hubs_asked = set()  # those whose name is being looked up
_found_hubs_saved = []
_alone_since = None
_own_hubs_enough_since = None


def _is_found(hub):
    return str(getattr(hub, "name", "") or "").startswith(_FOUND_HUB_NAME)


def _found_hub_name(host, port):
    """Without the address, which is somebody's. RNS knows the paths over a hub
    by its name, so it stays the same."""
    import hashlib

    return _FOUND_HUB_NAME + hashlib.sha256(f"{host}:{port}".encode()).hexdigest()[:6]


def _is_public_address(host):
    """An address on the internet, not one of the phone or of its home."""
    import ipaddress

    try:
        address = ipaddress.ip_address(host)
    except ValueError:
        return False
    address = getattr(address, "ipv4_mapped", None) or address
    if address.version == 6 and address in ipaddress.IPv6Network("200::/7"):
        return False  # Yggdrasil
    return address.is_global and not address.is_multicast


def _is_usable_endpoint(host, port):
    import re

    if not isinstance(host, str) or not isinstance(port, int):
        return False
    if not 0 < port < 65536 or not re.fullmatch(r"[A-Za-z0-9.:-]{4,253}", host):
        return False
    if _is_public_address(host):
        return True
    labels = host.lower().rstrip(".").split(".")
    return (
        len(labels) > 1
        and labels[-1].isalnum()
        and not labels[-1].isdigit()
        and labels[-1] not in ("onion", "i2p", "local", "localhost", "internal")
        and all(part.replace("-", "").isalnum() and part.isascii() for part in labels)
    )


def _usable_addresses(hub, found):
    """Of the addresses ``found`` for a hub, those that GO may connect to."""
    if not _is_found(hub):
        return found
    found = [entry for entry in found if _is_public_address(entry[4][0])]
    if not found:
        raise OSError("no address on the internet")
    return found


def _addresses_outside(host, port):
    """What the name of a hub that announced itself stands for, unless one of
    it is no address on the internet."""
    import socket

    try:
        found = socket.getaddrinfo(host, port, proto=socket.IPPROTO_TCP)
    except Exception:  # noqa: BLE001 - not found
        return set()
    addresses = {entry[4][0] for entry in found}
    return addresses if all(map(_is_public_address, addresses)) else set()


def _read_found_hubs(config_dir):
    """The found hubs that were good when GO last ran."""
    global _found_hubs_saved
    saved = []
    try:
        with open(os.path.join(config_dir, _FOUND_HUBS_FILE), encoding="utf-8") as fh:
            for host, port in json.load(fh)[:_FOUND_HUBS_KEPT]:
                if _is_usable_endpoint(host, port):
                    saved.append((host, port))
    except (OSError, ValueError, TypeError, LookupError):
        pass
    _found_hubs_saved = saved
    return list(saved)


def _save_found_hubs():
    global _found_hubs_saved
    hubs = [hub for hub in _hub_interfaces() if _is_found(hub)]
    hubs.sort(key=_peer_heard, reverse=True)
    saved = [
        endpoint
        for hub in hubs
        for endpoint in [(hub.target_ip, hub.target_port)]
        # One of the last start stays until it is let go.
        if _peer_heard(hub) or endpoint in _found_hubs_saved
    ][:_FOUND_HUBS_KEPT]
    folder = os.environ.get("QORTAL_RETICULUM_CONFIG_DIR")
    if not folder or sorted(saved) == sorted(_found_hubs_saved):
        return
    path = os.path.join(folder, _FOUND_HUBS_FILE)
    try:
        with open(path + ".new", "w", encoding="utf-8") as fh:
            json.dump(saved, fh)
        os.replace(path + ".new", path)
        _found_hubs_saved = saved
    except OSError as exc:
        _log_host(f"found hubs not saved: {exc}")


def _peer_heard(hub):
    """When a Hub or GO was last heard over ``hub``; 0.0 for never."""
    return getattr(hub, "_qortal_peer_heard_at", 0.0)


def _note_peer_heard_over(destination_hash):
    import RNS

    # The path is the one of the announce that has just come in.
    hub = RNS.Transport.next_hop_interface(destination_hash)
    if hub is not None:
        hub._qortal_peer_heard_at = time.monotonic()
        peers = getattr(hub, "_qortal_peers", None)
        if peers is None:
            peers = hub._qortal_peers = set()
        if len(peers) < _HEARD_PEERS_MAX:
            peers.add(bytes(destination_hash))
        hub._qortal_peers_heard = len(peers)


def _note_found_hub(pb, info):
    """A hub has announced itself: remember it, and use it if GO is alone."""
    # Both speak the same.
    if info.get("type") not in ("BackboneInterface", "TCPServerInterface"):
        return
    if info.get("transport") is not True or "ifac_netname" in info or "ifac_netkey" in info:
        return
    if not _is_worth(info):
        return
    host, port = info.get("reachable_on"), info.get("port")
    if not _is_usable_endpoint(host, port):
        return
    host = _one_spelling(host)
    with _first_contact_lock:
        _found_candidates.pop(host, None)
        _found_candidates[host] = port
        while len(_found_candidates) > _FOUND_CANDIDATES_MAX:
            _found_candidates.pop(next(iter(_found_candidates)))
    _look_for_people(pb)


def _is_worth(info):
    """Whether the work GO puts into its stamps is enough for this hub: it passes
    on nothing of what has too little in it, and doesn't say so."""
    import RNS

    asked = {"dst_cost": RNS.Transport.DESTINATION_VALUE, "pr_cost": RNS.Transport.PR_VALUE}
    # In steps of 1/256, as it was announced: 15.8 is a little more there.
    steps = RNS.Stamps.quantize_cost
    return all(steps(info.get(name) or 0) <= steps(value) for name, value in asked.items())


def _one_spelling(host):
    import ipaddress

    try:
        return str(ipaddress.ip_address(host))
    except ValueError:
        return host.lower().rstrip(".")


def _look_for_people(pb):
    """Let go of found hubs that are no use, and dial new ones while GO is linked
    to nobody. Runs with every look at the transport state, every 5 to 20 s."""
    global _alone_since
    if not _found_lock.acquire(blocking=False):
        return
    try:
        if _network_paused:
            _alone_since = None
            return
        now = time.monotonic()
        links = _peer_links(pb)
        if links:
            _alone_since = None
        elif _alone_since is None:
            _alone_since = now
            _look_quickly_again()
        hubs = [hub for hub in _hub_interfaces() if _is_found(hub)]
        if not _in_call():
            if _own_hubs_are_enough(links, now):
                leave = [hub for hub in hubs if not _is_young(hub, now)]
            else:
                leave = _found_hubs_to_leave(hubs, bool(links), now)
            for hub in leave:
                hubs.remove(hub)
                _leave_found_hub(hub)
        # Whom GO met before may still answer; with nobody to wait for, now.
        waited = not links and (
            now - _alone_since >= _SEARCH_AFTER_SECONDS
            or not (pb._known_peers or pb._candidate_peers)
        )
        if waited:
            at_once = _FOUND_HUBS_AT_ONCE
            if now - _alone_since >= _LONG_ALONE_SECONDS:
                at_once = 1
            for _ in range(at_once - len(hubs) - len(_found_hubs_asked)):
                if not _dial_found_hub(now):
                    break
        _save_found_hubs()
    finally:
        _found_lock.release()


def _is_young(hub, now):
    since = getattr(hub, "_qortal_connected_at", None)
    return since is not None and now - since < _HUB_YOUNG_SECONDS


def _own_hubs_are_enough(links, now):
    """Whether GO has been linked over its own hubs for a while: each hub more
    costs battery and data for nothing."""
    global _own_hubs_enough_since
    over = [getattr(state.get("link"), "attached_interface", None) for state in links]
    own = [hub for hub in over if hub is not None and not _is_found(hub)]
    if len(own) < _OWN_HUBS_ENOUGH_LINKS:
        _own_hubs_enough_since = None
        return False
    if _own_hubs_enough_since is None:
        _own_hubs_enough_since = now
    return now - _own_hubs_enough_since > _FOUND_HUB_QUIET_SECONDS


def _found_hubs_to_leave(hubs, linked, now):
    leave, useful = [], []
    # Since when the phone has had a network that leads to a hub.
    network_since = min(
        (
            hub._qortal_connected_at
            for hub in _hub_interfaces()
            if getattr(hub, "online", False)
            and getattr(hub, "_qortal_connected_at", None) is not None
            and not _is_silent(hub)
        ),
        default=None,
    )
    for hub in hubs:
        heard = _peer_heard(hub)
        good = heard or (hub.target_ip, hub.target_port) in _found_hubs_saved
        since = getattr(hub, "_qortal_connected_at", None)
        if not getattr(hub, "online", False) or since is None:
            down_since = getattr(hub, "_qortal_offline_since", None) or now
            if good:
                if network_since is None:
                    continue
                down_since = max(down_since, network_since)
                patience = _FOUND_HUB_DOWN_SECONDS
            else:
                failed = getattr(hub, "_qortal_last_dial_failed", None) or ("",)
                if network_since is None and failed[0] in ("name not found", "no route"):
                    continue  # it is the phone that has no network
                patience = _FOUND_HUB_DIAL_SECONDS
            if _refuses(hub) or now - down_since > patience:
                leave.append(hub)
            continue
        if _links_over(hub, unrouted=False):
            useful.append((float("inf"), id(hub), hub))
            continue
        if _is_young(hub, now):
            continue
        if linked and good:
            useless = now - max(since, heard) > _FOUND_HUB_GOOD_QUIET_SECONDS
        elif not heard:
            useless = now - since > _FOUND_HUB_QUIET_SECONDS
        else:
            alone_since = now if _alone_since is None else _alone_since
            useless = now - max(since, alone_since) > _FOUND_HUB_NO_LINK_SECONDS
        if useless:
            leave.append(hub)
        else:
            useful.append((heard, id(hub), hub))
    if linked:
        useful.sort(reverse=True)
        leave += [
            hub for at, _id, hub in useful[_FOUND_HUBS_KEPT:] if at != float("inf")
        ]
    return leave


def _dial_found_hub(now):
    """Connect to one of the hubs that announced themselves; False if none is
    left. Any of them: phones that look at the same time spread out."""
    import random

    in_use = {getattr(hub, "target_ip", None) for hub in _hub_interfaces()}
    with _first_contact_lock:
        for tried, at in list(_found_hubs_left.items()):
            if now - at > _FOUND_HUB_AGAIN_SECONDS:
                del _found_hubs_left[tried]
        choice = [
            host
            for host in _found_candidates
            if host not in in_use and host not in _found_hubs_left
        ]
        if not choice:
            return False
        host = random.choice(choice)
        port = _found_candidates[host]
        _found_hubs_left[host] = now  # not this one again if it is no good
        _found_hubs_asked.add(host)
    threading.Thread(
        target=_add_found_hub, args=(host, port), name="presence-host-found-hub", daemon=True
    ).start()
    return True


def _add_found_hub(host, port):
    try:
        addresses = _addresses_outside(host, port) - {host}
        with _first_contact_lock:
            if not addresses.isdisjoint(_found_hubs_left):
                return  # the same one under another name
            _found_hubs_left.update(dict.fromkeys(addresses, time.monotonic()))
        if not addresses and not _is_public_address(host):
            return
        import RNS
        from RNS.Interfaces.BackboneInterface import BackboneClientInterface

        name = _found_hub_name(host, port)
        hub = BackboneClientInterface(
            RNS.Transport, {"name": name, "target_host": host, "target_port": port}
        )
        RNS.Reticulum.get_instance()._add_interface(hub, configured_bitrate=5e6)
        _log_host(f"trying {name}: linked to nobody yet")
    except Exception as exc:  # noqa: BLE001 - the next one is tried later
        _log_host(f"a found hub could not be added: {exc!r}")
    finally:
        _found_hubs_asked.discard(host)


def _leave_found_hub(hub):
    """Take a found hub out of RNS and close its connection, once it is old."""
    import RNS

    with _first_contact_lock:
        _found_hubs_left[hub.target_ip] = time.monotonic()
    _log_host(f"leaving {hub.name}: peers heard {getattr(hub, '_qortal_peers_heard', 0)}")
    hub.detached = hub._qortal_left = True
    RNS.Transport.remove_interface(hub)

    def close():
        with _interface_lock(hub):  # a dial under way holds it
            _drop_stale_socket(hub, hub.socket)

    threading.Thread(target=close, name="presence-host-leave-hub", daemon=True).start()


def _announce_over(pb, hub):
    """Announce GO over a found hub alone: the others have heard it."""
    now = time.monotonic()
    if now - getattr(hub, "_qortal_announced_at", float("-inf")) < _FOUND_HUB_ANNOUNCE_SECONDS:
        return
    if pb._destination is None:
        return
    hub._qortal_announced_at = now
    full = len(pb._inbound_overlay_neighbors) >= pb._OVERLAY_MAX_INBOUND_NEIGHBORS
    pb._destination.announce(
        app_data=pb._PRESENCE_ANNOUNCE_APP_DATA_FULL
        if full
        else pb._PRESENCE_ANNOUNCE_APP_DATA_OPEN,
        attached_interface=hub,
    )
    _log_host(f"announced over {hub.name}")


def _install_hub_search(pb):
    """Listen for hubs that announce themselves, and look at those in use
    whenever the bridge looks at its transport state. Idempotent."""
    import RNS
    from RNS.Discovery import InterfaceAnnounceHandler

    if any(
        getattr(handler, _HUB_SEARCH_HOOK_FLAG, False)
        for handlers in RNS.Transport.announce_handlers.values()
        for handler in handlers
    ):
        return

    handler = InterfaceAnnounceHandler(callback=lambda info: _note_found_hub(pb, info))
    setattr(handler, _HUB_SEARCH_HOOK_FLAG, True)
    RNS.Transport.register_announce_handler(handler)

    original = pb.collect_transport_state

    def collect_transport_state():
        try:
            _look_for_people(pb)
        except Exception as exc:  # noqa: BLE001 - the state is still wanted
            _log_host(f"looking for people failed: {exc!r}")
        return original()

    collect_transport_state.__wrapped__ = original
    pb.collect_transport_state = collect_transport_state


# Community STUN discovery query (bridge command get_community_stun_endpoints).
# The bridge answers with its live endpoint list and also sends one
# {"v":1,"q":true} announce from its community-STUN destination, which lives
# 24 h. RNS transport nodes rate-limit announces per destination (default
# announce_rate_target 3600 s, grace 5): after about 6 the hubs drop GO's
# queries for an hour. GO asks for ICE servers at every bridge `ready` and
# whenever a call wants them (a call that finds the pool empty asks every
# 750 ms for 12 s, directVoiceWebRtcTransport.ts), which spent that allowance
# in seconds. So the query goes out at most once per interval, and only while
# a hub interface is online; every other call gets the same pruned reply
# without the announce. GO never contributes an endpoint itself (no
# configure_community_stun), so nothing else announces from that destination.
_COMMUNITY_STUN_QUERY_MIN_INTERVAL_SECONDS = 10 * 60
_community_stun_query_lock = threading.Lock()
_community_stun_last_query_at = None  # _community_stun_clock() of the last query
_community_stun_query_stats = {"sent": 0, "throttled": 0, "offline": 0}


def _pick_community_stun_clock():
    """Seconds that keep counting while the phone sleeps.

    time.monotonic() is CLOCK_MONOTONIC on Linux/Android, which stops in
    suspend (Doze): after hours asleep it could still hold back the first
    query. The hubs' announce rate limit runs on wall time. CLOCK_BOOTTIME
    counts suspend and never jumps back; monotonic only where it is missing.
    """
    clock_id = getattr(time, "CLOCK_BOOTTIME", None)
    if clock_id is not None:
        try:
            time.clock_gettime(clock_id)
            return lambda: time.clock_gettime(clock_id)
        except (AttributeError, OSError):
            pass
    return time.monotonic


_community_stun_clock = _pick_community_stun_clock()


def _community_stun_query_reachable():
    """True when a query announce can reach a hub (best effort)."""
    if _network_paused:
        return False
    try:
        import RNS

        return any(
            getattr(iface, "online", False)
            and (getattr(iface, "IN", False) or getattr(iface, "OUT", False))
            for iface in list(getattr(RNS.Transport, "interfaces", []) or [])
        )
    except Exception:  # noqa: BLE001 - unknown: let the bridge send it
        return True


def _install_community_stun_query_throttle(pb):
    """Send the bridge's community-STUN query announce at most every 10 min.

    ``handle_command`` looks ``handle_get_community_stun_endpoints`` up as a
    module global at call time, so replacing it covers every caller.
    Idempotent; skipped (bridge unchanged) if the names it needs are gone.
    """
    original = getattr(pb, "handle_get_community_stun_endpoints", None)
    if original is None or getattr(original, "_qortal_query_throttle", False):
        return
    required = (
        "_state_lock",
        "_community_stun_recent_endpoints",
        "_community_stun_seen_endpoints",
        "emit_resp",
    )
    missing = [name for name in required if not hasattr(pb, name)]
    if missing:
        _log_host(
            "community stun query throttle skipped, bridge names changed: "
            + ",".join(missing)
        )
        return

    def handle_get_community_stun_endpoints(req_id, *args, **kwargs):
        global _community_stun_last_query_at
        with _community_stun_query_lock:
            now = _community_stun_clock()
            last = _community_stun_last_query_at
            due = (
                last is None
                or now < last
                or now - last >= _COMMUNITY_STUN_QUERY_MIN_INTERVAL_SECONDS
            )
            reachable = due and _community_stun_query_reachable()
            if reachable:
                _community_stun_last_query_at = now
                _community_stun_query_stats["sent"] += 1
            elif due:
                _community_stun_query_stats["offline"] += 1
            else:
                _community_stun_query_stats["throttled"] += 1
        if reachable:
            return original(req_id, *args, **kwargs)
        # The bridge handler's pruning and reply, without the query announce.
        now_ms = int(time.time() * 1000)
        with pb._state_lock:
            recent = pb._community_stun_recent_endpoints
            expired = [
                key
                for key, value in recent.items()
                if int(value.get("expiresAt") or 0) <= now_ms
            ]
            for key in expired:
                recent.pop(key, None)
                pb._community_stun_seen_endpoints.pop(key, None)
            endpoints = list(recent.values())[:128]
        pb.emit_resp(req_id, True, payload={"endpoints": endpoints})
        return None

    handle_get_community_stun_endpoints._qortal_query_throttle = True
    handle_get_community_stun_endpoints.__wrapped__ = original
    pb.handle_get_community_stun_endpoints = handle_get_community_stun_endpoints


# ---------------------------------------------------------------------------
# Call audio-link I/O for the WebView
#
# On the desktop the Electron main process exchanges call audio-link frames
# with the bridge over two binary pipes: FD3 carries outbound QAUD batches
# into ``_process_audio_input_frames`` and FD4 carries every inbound frame,
# media *and* link control (link-auth GC_JOIN, GC_KEY, GC_KEY_REQUEST, the
# GO0/GO1 fragments of WebRTC signals and DM hang-ups), out of
# ``_emit_binary_audio``. Embedded CPython has no such pipes, so GO carries
# the same frames as JSON:
#
#   * inbound: ``_emit_binary_audio`` is replaced. Each QAUD batch it is
#     handed is split back into frames and every frame becomes one
#     ``group_audio_packet`` event {linkId, roomId, peerPresenceHash,
#     peerDestinationHash, receivedAtWallMs, data(base64)}, the shape
#     capacitorBridge.handleGroupAudioPacket reads. The bridge's call sites
#     look the name up as a module global at call time, so they all go
#     through the replacement.
#   * outbound: the ``send_group_audio`` command {linkId, roomId,
#     peerPresenceHash, peerDestinationHash, receivedAtWallMs, data(base64)}
#     is answered here in feed(), before the stdin queue, so a voice frame
#     never waits behind chat sends on the bridge's command lanes. It enters
#     the bridge exactly where an FD3 frame would. ``receivedAtWallMs`` 0
#     (used for link-control frames) skips the 320 ms live-audio deadline.
#
# GO lost this path once already when an upstream bridge merge replaced
# presence_bridge.py (Hub 3.0.1, 8f029ab4), which is why it lives here and
# start() checks it: a merge that renames the hooked functions shows up in
# logcat and Copy diagnostics instead of as silent calls.
# ---------------------------------------------------------------------------

_SEND_GROUP_AUDIO_ACTION = "send_group_audio"
# Kotlin serialises commands with org.json: `"action":"send_group_audio"`.
# The closing quote keeps send_group_audio_link_control/_heartbeat out.
_SEND_GROUP_AUDIO_MARKER = '"' + _SEND_GROUP_AUDIO_ACTION + '"'
# presenceCommandWithResult (capacitorBridge.ts) ids; Kotlin's own are UUIDs.
# Only a caller that waits for an answer gets one: a resp per voice frame
# would double the JNI and WebView traffic of a call.
_CORRELATED_COMMAND_ID_PREFIX = "cmd-"
_GROUP_AUDIO_PACKET_EVENT = "group_audio_packet"
_GC_LINK_CONTROL_MAGIC = b"QGCCTL1\x00"
# Shares of the bridge's priority event queue (512) that inbound audio may
# fill; the rest stays free for link lifecycle events. Half is ~5 s of one
# peer's media at 50 frames/s, far more than is worth playing late.
_JSON_AUDIO_MEDIA_PRIORITY_SHARE = 0.5
_JSON_AUDIO_CONTROL_PRIORITY_SHARE = 0.875
_JSON_AUDIO_HOOK_FLAG = "_qortal_json_audio_io"
_JSON_AUDIO_REQUIRED_ATTRS = (
    "AUDIO_MAGIC",
    "AUDIO_HEADER_BYTES",
    "AUDIO_MAX_PAYLOAD",
    "AUDIO_MAX_LINK_ID_LEN",
    "AUDIO_MAX_ROOM_ID_LEN",
    "AUDIO_MAX_HASH_LEN",
    "_parse_audio_batch_body",
    "_encode_audio_batch_binary",
    "_process_audio_input_frames",
    "_json_priority_event_queue",
    "_json_event_queue",
    "emit_resp",
)

# Counters for Copy diagnostics (transport_status detail). Plain ints under
# the GIL; an occasional lost increment does not matter for diagnostics.
_json_audio_stats = {
    "rxFrames": 0,
    "rxControl": 0,
    "rxDropped": 0,
    "rxMediaShed": 0,
    "rxBadBatch": 0,
    "txFrames": 0,
    "txControl": 0,
    "txNotQueued": 0,
    "txRejected": 0,
}
_json_audio_last_error = ""
_json_audio_self_check = None  # {"ok": bool, "problems": [...]} after start()


class _SendGroupAudioError(ValueError):
    """A send_group_audio command that cannot become an audio frame."""


def _audio_chunk_frames(pb, chunk):
    """Split one QAUD batch (as given to ``_emit_binary_audio``) into frames.

    Returns ``[(linkId, roomId, peerPresenceHash, peerDestinationHash,
    receivedAtWallMs, raw)]``; raises ValueError for a malformed batch.
    """
    data = bytes(chunk)
    header = int(pb.AUDIO_HEADER_BYTES)
    if len(data) < header or data[:4] != pb.AUDIO_MAGIC:
        raise ValueError("not a QAUD batch")
    body_len = int.from_bytes(data[5:9], "big")
    body = data[header:]
    if body_len != len(body):
        raise ValueError("QAUD length mismatch")
    return pb._parse_audio_batch_body(body)


def _priority_headroom_limit(q, fraction_of_max):
    """How deep ``q`` may get before audio frames stop using it."""
    maxsize = int(getattr(q, "maxsize", 0) or 0)
    if maxsize <= 0:
        return None  # unbounded
    return max(1, int(maxsize * fraction_of_max))


def _queue_json_audio_event(pb, frame, is_control):
    """Queue one ``group_audio_packet`` ahead of ordinary events.

    Never blocks the RNS callback that delivered the packet. The bridge's
    priority queue also carries link lifecycle events
    (group_audio_link_established / _closed, error, ready) that cannot be
    coalesced and are lost when it is full, and the call code depends on
    them (a lost "closed" leaves a ghost link, a lost "established" skips
    link-auth). So audio frames never fill it: live media uses at most half
    of it and is dropped beyond that (it would be stale by the time it
    played); link control may go deeper but leaves a reserve, then falls
    back to the ordinary event queue, because a lost link-auth or room key
    stalls the whole call.
    """
    priority = pb._json_priority_event_queue
    limit = _priority_headroom_limit(
        priority,
        _JSON_AUDIO_CONTROL_PRIORITY_SHARE if is_control else _JSON_AUDIO_MEDIA_PRIORITY_SHARE,
    )
    queued = False
    if limit is None or priority.qsize() < limit:
        try:
            priority.put_nowait(frame)
            queued = True
        except queue.Full:
            queued = False
    if not queued:
        if not is_control:
            _json_audio_stats["rxDropped"] += 1
            _json_audio_stats["rxMediaShed"] += 1
            return False
        try:
            pb._json_event_queue.put_nowait(frame)
        except queue.Full:
            _json_audio_stats["rxDropped"] += 1
            return False
    available = getattr(pb, "_json_out_available", None)
    if available is not None:
        available.set()
    return True


def _emit_json_audio_chunk(pb, chunk):
    """``_emit_binary_audio`` replacement: QAUD batch -> group_audio_packet."""
    try:
        frames = _audio_chunk_frames(pb, chunk)
    except Exception:  # noqa: BLE001 - a bad batch must not break the RNS callback
        _json_audio_stats["rxBadBatch"] += 1
        return False
    queued_all = True
    for link_id, room_id, pph, pch, received_at_wall_ms, raw in frames:
        raw = bytes(raw)
        is_control = raw[: len(_GC_LINK_CONTROL_MAGIC)] == _GC_LINK_CONTROL_MAGIC
        # `type` and `event` first: Kotlin reads the event name off the
        # frame prefix without parsing (BridgeSocketServer).
        frame = {
            "type": "event",
            "event": _GROUP_AUDIO_PACKET_EVENT,
            "payload": {
                "linkId": str(link_id or ""),
                "roomId": str(room_id or ""),
                "peerPresenceHash": str(pph or ""),
                "peerDestinationHash": str(pch or ""),
                "receivedAtWallMs": int(received_at_wall_ms or 0),
                "data": base64.b64encode(raw).decode("ascii"),
            },
        }
        if _queue_json_audio_event(pb, frame, is_control):
            _json_audio_stats["rxFrames"] += 1
            if is_control:
                _json_audio_stats["rxControl"] += 1
        else:
            queued_all = False
    return queued_all


def _install_json_audio_io(pb):
    """Route inbound audio-link frames to ``group_audio_packet``. Idempotent."""
    original = getattr(pb, "_emit_binary_audio", None)
    if original is not None and getattr(original, _JSON_AUDIO_HOOK_FLAG, False):
        return

    def _emit_binary_audio(chunk):
        return _emit_json_audio_chunk(pb, chunk)

    setattr(_emit_binary_audio, _JSON_AUDIO_HOOK_FLAG, True)
    _emit_binary_audio.__wrapped__ = original
    pb._emit_binary_audio = _emit_binary_audio


def _bounded_text(value, max_bytes, what, lower=False):
    text = str(value or "").strip()
    if lower:
        text = text.lower()
    if len(text.encode("utf-8")) > int(max_bytes):
        raise _SendGroupAudioError(f"{what} too long")
    return text


def _send_group_audio_frame(pb, payload):
    """Validate a send_group_audio payload into one FD3-style audio frame."""
    if not isinstance(payload, dict):
        raise _SendGroupAudioError("missing payload")
    data_b64 = payload.get("data")
    if not isinstance(data_b64, str) or not data_b64:
        raise _SendGroupAudioError("missing audio data")
    try:
        raw = base64.b64decode(data_b64)
    except (ValueError, TypeError) as exc:
        raise _SendGroupAudioError(f"invalid base64 audio: {exc}") from None
    if not raw or len(raw) > int(pb.AUDIO_MAX_PAYLOAD):
        raise _SendGroupAudioError("audio payload empty or too large")
    link_id = _bounded_text(payload.get("linkId"), pb.AUDIO_MAX_LINK_ID_LEN, "linkId")
    room_id = _bounded_text(payload.get("roomId"), pb.AUDIO_MAX_ROOM_ID_LEN, "roomId")
    if not room_id:
        raise _SendGroupAudioError("missing roomId")
    peer_presence_hash = _bounded_text(
        payload.get("peerPresenceHash"), pb.AUDIO_MAX_HASH_LEN, "peerPresenceHash", True
    )
    peer_destination_hash = _bounded_text(
        payload.get("peerDestinationHash"),
        pb.AUDIO_MAX_HASH_LEN,
        "peerDestinationHash",
        True,
    )
    if not (link_id or peer_presence_hash or peer_destination_hash):
        raise _SendGroupAudioError("missing linkId or peer hash")
    received = payload.get("receivedAtWallMs")
    try:
        received_at_wall_ms = (
            0 if received is None or isinstance(received, bool) else int(received)
        )
    except (TypeError, ValueError):
        received_at_wall_ms = 0
    return (
        link_id,
        room_id,
        peer_presence_hash,
        peer_destination_hash,
        max(0, received_at_wall_ms),
        raw,
    )


def _handle_send_group_audio(pb, message):
    """Queue one outbound audio-link frame, as an FD3 batch of one would be."""
    global _json_audio_last_error
    req_id = str(message.get("id") or "")
    error = None
    queued = False
    try:
        frame = _send_group_audio_frame(pb, message.get("payload"))
        is_control = (
            frame[5][: len(_GC_LINK_CONTROL_MAGIC)] == _GC_LINK_CONTROL_MAGIC
        )
        queued = bool(pb._process_audio_input_frames([frame], time.monotonic()))
        if queued:
            _json_audio_stats["txFrames"] += 1
            if is_control:
                _json_audio_stats["txControl"] += 1
        else:
            # Missed the live deadline or the decoded queue was full; the
            # bridge counts the reason in its own audio diagnostics.
            _json_audio_stats["txNotQueued"] += 1
    except _SendGroupAudioError as exc:
        error = str(exc)
        _json_audio_stats["txRejected"] += 1
    except Exception as exc:  # noqa: BLE001 - never take the feed thread down
        error = f"queue audio failed: {exc}"
        _json_audio_stats["txRejected"] += 1
    if error:
        _json_audio_last_error = error[:160]
    if req_id.startswith(_CORRELATED_COMMAND_ID_PREFIX):
        if error:
            pb.emit_resp(req_id, False, payload={"code": "invalid_audio_frame"}, error=error)
        else:
            pb.emit_resp(req_id, True, payload={"queued": queued})


# Several outbound audio-link frames in one command: the frames one page task
# produced (a root's fan-out, a flush after a stall). One JNI call and one GIL
# hand-off instead of one per frame; each frame is queued exactly as a
# send_group_audio of its own would be (same deadline, same counters).
_SEND_GROUP_AUDIO_BATCH_ACTION = "send_group_audio_batch"
_SEND_GROUP_AUDIO_BATCH_MARKER = '"' + _SEND_GROUP_AUDIO_BATCH_ACTION + '"'
_SEND_GROUP_AUDIO_BATCH_MAX = 64


def _feed_send_group_audio_batch(line):
    """Answer a send_group_audio_batch command line; False leaves it to the bridge."""
    pb = sys.modules.get("presence_bridge")
    if pb is None:
        return False
    try:
        message = json.loads(line)
    except ValueError:
        return False
    if (
        not isinstance(message, dict)
        or message.get("action") != _SEND_GROUP_AUDIO_BATCH_ACTION
    ):
        return False
    payload = message.get("payload")
    frames = payload.get("frames") if isinstance(payload, dict) else None
    if not isinstance(frames, list):
        _json_audio_stats["txRejected"] += 1
        return True
    for frame in frames[:_SEND_GROUP_AUDIO_BATCH_MAX]:
        _handle_send_group_audio(pb, {"payload": frame})
    extra = len(frames) - _SEND_GROUP_AUDIO_BATCH_MAX
    if extra > 0:
        _json_audio_stats["txRejected"] += extra
    return True


def _feed_send_group_audio(line):
    """Answer a send_group_audio command line; False leaves it to the bridge."""
    pb = sys.modules.get("presence_bridge")
    if pb is None:
        return False
    try:
        message = json.loads(line)
    except ValueError:
        return False
    if not isinstance(message, dict) or message.get("action") != _SEND_GROUP_AUDIO_ACTION:
        return False
    _handle_send_group_audio(pb, message)
    return True


def _json_audio_io_problems(pb):
    """What stops call audio I/O from working with this bridge (empty = ok)."""
    problems = [
        f"presence_bridge.{name} missing"
        for name in _JSON_AUDIO_REQUIRED_ATTRS
        if not hasattr(pb, name)
    ]
    emit = getattr(pb, "_emit_binary_audio", None)
    if emit is None or not getattr(emit, _JSON_AUDIO_HOOK_FLAG, False):
        problems.append("_emit_binary_audio is not routed to group_audio_packet")
    if problems:
        return problems
    sample = (
        "selfcheck",
        "dmv:selfcheck",
        "a" * 32,
        "b" * 32,
        0,
        _GC_LINK_CONTROL_MAGIC + b'{"t":"GAC"}',
    )
    try:
        chunk = pb._encode_audio_batch_binary([sample])
        if [tuple(frame) for frame in _audio_chunk_frames(pb, chunk)] != [sample]:
            problems.append("QAUD batch round trip changed the frame")
    except Exception as exc:  # noqa: BLE001 - reported, not raised
        problems.append(f"QAUD batch round trip failed: {exc}")
    return problems


def _run_json_audio_self_check(pb):
    global _json_audio_self_check
    problems = _json_audio_io_problems(pb)
    _json_audio_self_check = {"ok": not problems, "problems": problems[:8]}
    if problems:
        _log_host("CALL AUDIO I/O SELF-CHECK FAILED: " + "; ".join(problems))
    else:
        _log_host("call audio I/O ready (group_audio_packet / send_group_audio)")
    return not problems


def _install_call_heartbeat_lane(pb):
    """Answer audio-link heartbeats off the chat lane.

    The bridge runs ``send_group_audio_link_heartbeat`` on ``control-send``,
    the lane every chat send uses. A Hub PINGs each call link every 5 s and
    marks it unready after two missed PONGs (group-call.ts:8418-8459), and on
    a busy phone that lane can be seconds deep. ``audio-control`` (link
    open/close only) is idle during a call. Idempotent.
    """
    original = getattr(pb, "_scheduler_lane_for_command", None)
    if original is None or getattr(original, "_qortal_call_lanes", False):
        return

    def _scheduler_lane_for_command(action, message=None):
        if str(action or "") == "send_group_audio_link_heartbeat":
            return "audio-control"
        return original(action, message)

    _scheduler_lane_for_command._qortal_call_lanes = True
    _scheduler_lane_for_command.__wrapped__ = original
    pb._scheduler_lane_for_command = _scheduler_lane_for_command


# ---------------------------------------------------------------------------
# Calls on a slow phone: signalling first, live audio stays live
#
# Measured on a Galaxy S8+ (2026-11-24) with a call on Reticulum audio: the
# bridge had no Python time left, so every queue below filled up and the call
# ran behind it.
#   * ``send_call`` (ring, accept, hang-up) shares ``control-send`` with every
#     chat send and relay. 120-250 commands were waiting there (dwell up to
#     9 s), so a hang-up left the phone seconds late or was refused ("lane is
#     full"). Call signals get a lane of their own, all on one so a hang-up
#     can never pass its own ring.
#   * ``audio-send-N`` holds 64 tasks of one 20 ms frame and does not look at
#     the live deadline again once a frame is queued. At ~100 ms a frame that
#     is 6 s of audio nobody can use, with the link's own control frames
#     (link-auth, room key, the WebRTC/hang-up fallback) inside the same
#     line, or evicted by ``drop_oldest``. Frames now wait per route: link
#     control goes first and is never dropped for audio, and media that
#     waited too long is thrown away unsent.
#   * ``rns-realtime-callback-N`` (256) is the same on the way in: link-auth,
#     room keys, heartbeats, RTT probes and the control-channel handshake
#     waited behind up to 256 voice frames and could be evicted by them.
#     They get a lane of their own and late media is dropped before it costs
#     a JSON event and a decode.
#   * ``rns-overlay-callback-N`` (1024) carries the ring, accept and hang-up of
#     the other side among all relayed chat gossip: up to 150 packets were
#     waiting there. Call signals from an admitted peer go to that same lane.
#   * Before any lane there is the hub's TCP stream, one for everything, read
#     by one thread. With a dozen lane threads wanting the GIL it fell up to
#     560 KB behind, and no lane can reorder that. While a call is up and the
#     reader is behind, the background lanes take turns instead of all
#     running at once, and Python switches threads sooner: the reader gives
#     the GIL away several times a packet and waits its turn each time.
# Nothing changes on the wire, and a phone that keeps up drops nothing.
# presence_bridge.py stays the upstream copy; the hooks are skipped (and say
# so in logcat and Copy diagnostics) when its names or shapes change.
# ---------------------------------------------------------------------------

_CALL_SIGNAL_LANE = "call-signal"
_CALL_SIGNAL_ACTIONS = frozenset(
    (
        "send_call",
        "fanout_call",
        "send_group_call",
        "fanout_group_call",
        # WebRTC setup waits for it; it answers from a cache.
        "get_community_stun_endpoints",
    )
)
_CALL_RX_CONTROL_LANE = "call-rx-control"
# The 1:1 call signals of call.ts (CALL_WIRE_*); the group-call ones are the
# bridge's own _GROUP_CALL_WIRE_TYPES.
_CALL_WIRE_TYPES = frozenset(("CR", "CA", "CX", "CH", "RS", "RH", "RP", "RA", "RR"))
_WIRE_TYPE_MARKER = b'"t":"'
_CALL_LANE_QUEUE_MAX = 256
# How long a live frame may wait here. The bridge's own deadline (320 ms
# since capture) still applies on top, now also when the frame's turn comes.
_AUDIO_SEND_MAX_DWELL_SECONDS = 0.2
_AUDIO_RECEIVE_MAX_DWELL_SECONDS = 0.25
# Once behind, jump to the newest frames instead of staying at the limit.
_AUDIO_SEND_CATCH_UP_FRAMES = 3
# Frames per lane turn: enough to share the lane's overhead, few enough that
# link control and the shard's other routes get in between.
_AUDIO_SEND_FRAMES_PER_TURN = 2
# Bounds for memory only: the bridge's lane held 64 frames.
_AUDIO_SEND_MEDIA_MAX = 64
_AUDIO_SEND_CONTROL_MAX = 256
# Lanes that step aside while the hub reader is behind during a call: chat
# sends and relays, overlay gossip and upkeep, presence. Nothing a call or a
# file/DM transfer waits for, and nothing that blocks for long by design.
_CALL_BACKGROUND_LANES = (
    "control-send",
    "overlay-control",
    "rns-overlay-callback-",
    "presence-fanout-",
    "land-state-forward-",
)
# About 20 packets unread on one hub socket; a reader that keeps up is at 0.
_CALL_READER_BEHIND_BYTES = 8 * 1024
_CALL_READER_SAMPLE_SECONDS = 0.1
# Stay in turns this long after the last sample that was behind.
_CALL_READER_HOLD_SECONDS = 0.5
# A background task waits at most this long for its turn, then runs anyway:
# one that blocks (a dead link) must not hold up the others.
_CALL_BACKGROUND_TURN_SECONDS = 0.25
_CALL_BACKGROUND_YIELD_SECONDS = 0.005
_CALL_GIL_SWITCH_INTERVAL_SECONDS = 0.0005
_CALL_PRIORITY_HOOK_FLAG = "_qortal_call_priority"
_CALL_PRIORITY_REQUIRED_ATTRS = (
    "_SCHEDULER_QUEUE_MAX_BY_LANE",
    "_scheduler_lane_for_command",
    "_enqueue_scheduler_task",
    "_enqueue_audio_send_batch",
    "_audio_scheduler_lane_for_route",
    "_process_audio_batch",
    "_filter_outbound_audio_deadline",
    "_dispatch_bounded_rns_packet_callback",
    "_run_bounded_rns_packet_callback",
    "_rns_callback_lane",
    "_decode_group_audio_wire",
    "_GROUP_CALL_WIRE_TYPES",
    "_overlay_links_by_id",
    "_audio_links_by_id",
    "_audio_link_receive_probe_by_packet_id",
    "_mark_audio_queue_state_dirty",
    "_audio_stale_drops",
)

_audio_send_lock = threading.Lock()
_audio_send_routes = {}  # route key -> _AudioSendRoute, while anything waits
_call_priority_stats = {
    "txMediaSent": 0,
    "txMediaDropped": 0,
    "txControlSent": 0,
    "txControlRejected": 0,
    "rxMediaDropped": 0,
    "rxControl": 0,
    "rxCallSignals": 0,
    "backgroundTurns": 0,
    "readerBehindMaxBytes": 0,
}
_call_background_turn = threading.Lock()
_call_reader_sampled_at = 0.0
_call_reader_behind_until = 0.0
_call_switch_interval_lock = threading.Lock()
_call_previous_switch_interval = None  # while it is changed
_call_priority_self_check = None  # {"ok": bool, "problems": [...]} after start()


class _AudioSendRoute:
    """Frames waiting for one audio route (a link or a packet peer)."""

    __slots__ = ("control", "media", "scheduled")

    def __init__(self):
        self.control = deque()
        self.media = deque()  # (queued at, frame), oldest first
        self.scheduled = False


def _is_link_control(raw):
    return bytes(raw[: len(_GC_LINK_CONTROL_MAGIC)]) == _GC_LINK_CONTROL_MAGIC


def _note_audio_send_drops(pb, count):
    if count <= 0:
        return
    _call_priority_stats["txMediaDropped"] += count
    pb._audio_stale_drops += count
    pb._mark_audio_queue_state_dirty()


def _schedule_audio_route(pb, route_key):
    """Queue a lane turn for a route marked scheduled; unmark it on failure."""
    if pb._enqueue_scheduler_task(
        pb._audio_scheduler_lane_for_route(route_key),
        f"audio-send:{route_key}",
        _drain_audio_route,
        pb,
        route_key,
    ):
        return True
    with _audio_send_lock:
        route = _audio_send_routes.get(route_key)
        if route is not None:
            route.scheduled = False
    return False


def _enqueue_audio_frames(pb, route_key, batch):
    """``_enqueue_audio_send_batch`` replacement: wait per route."""
    if not batch:
        return False
    now = time.monotonic()
    dropped = rejected = 0
    with _audio_send_lock:
        route = _audio_send_routes.get(route_key)
        if route is None:
            route = _audio_send_routes[route_key] = _AudioSendRoute()
        for frame in batch:
            if _is_link_control(frame[5]):
                if len(route.control) >= _AUDIO_SEND_CONTROL_MAX:
                    rejected += 1
                else:
                    route.control.append(frame)
                continue
            if len(route.media) >= _AUDIO_SEND_MEDIA_MAX:
                route.media.popleft()
                dropped += 1
            route.media.append((now, frame))
        schedule = not route.scheduled
        route.scheduled = True
    _note_audio_send_drops(pb, dropped)
    if rejected:
        _call_priority_stats["txControlRejected"] += rejected
    if schedule and not _schedule_audio_route(pb, route_key):
        return False
    return rejected < len(batch)


def _take_audio_frames(pb, route, now):
    """The frames for one lane turn and how many stale ones were dropped."""
    frames = list(route.control)
    route.control.clear()
    media = route.media
    dropped = 0
    while media and now - media[0][0] > _AUDIO_SEND_MAX_DWELL_SECONDS:
        media.popleft()
        dropped += 1
    if dropped:
        while len(media) > _AUDIO_SEND_CATCH_UP_FRAMES:
            media.popleft()
            dropped += 1
    taken = 0
    while media and taken < _AUDIO_SEND_FRAMES_PER_TURN:
        fresh, late = pb._filter_outbound_audio_deadline([media.popleft()[1]])
        dropped += late
        frames.extend(fresh)
        taken += len(fresh)
    return frames, taken, dropped


def _drain_audio_route(pb, route_key):
    """One lane turn of a route: its link control, then a little fresh media."""
    with _audio_send_lock:
        route = _audio_send_routes.get(route_key)
        if route is None:
            return
        frames, media, dropped = _take_audio_frames(pb, route, time.monotonic())
    _note_audio_send_drops(pb, dropped)
    try:
        if frames:
            pb._process_audio_batch(frames)
            _call_priority_stats["txMediaSent"] += media
            _call_priority_stats["txControlSent"] += len(frames) - media
    finally:
        with _audio_send_lock:
            more = bool(route.control or route.media)
            if not more:
                route.scheduled = False
                _audio_send_routes.pop(route_key, None)
        if more:
            _schedule_audio_route(pb, route_key)


def _is_inbound_call_control(pb, message):
    """Anything on an audio link but a voice frame.

    That is: link-control frames (link-auth, room key, signal fragments)
    and the JSON packets (heartbeat, RTT probe, control-channel handshake).
    """
    decoded = pb._decode_group_audio_wire(message)
    return decoded is None or _is_link_control(decoded[2])


def _run_inbound_media(pb, queued_at, callback, message, packet):
    """A voice frame's turn on the realtime lane; a late one is dropped."""
    if time.monotonic() - queued_at > _AUDIO_RECEIVE_MAX_DWELL_SECONDS:
        # The callback takes the receive probe; dropped packets must not
        # leave theirs to a later packet with the same id().
        pb._audio_link_receive_probe_by_packet_id.pop(id(packet), None)
        _call_priority_stats["rxMediaDropped"] += 1
        pb._audio_stale_drops += 1
        pb._mark_audio_queue_state_dirty()
        return
    pb._run_bounded_rns_packet_callback("audio", callback, message, packet, "")


def _dispatch_audio_link_packet(pb, original, link_id, callback, message, packet):
    """Queue one audio-link packet: call control apart from voice."""
    message = bytes(message or b"")
    stable_link_id = str(
        link_id
        or getattr(getattr(packet, "link", None), "link_id", "")
        or id(getattr(packet, "link", None) or packet)
    )
    if _is_inbound_call_control(pb, message):
        if pb._enqueue_scheduler_task(
            _CALL_RX_CONTROL_LANE,
            f"rns-packet:audio-control:{stable_link_id[:16]}",
            pb._run_bounded_rns_packet_callback,
            "audio",
            callback,
            message,
            packet,
            "",
        ):
            _call_priority_stats["rxControl"] += 1
            return
        original("audio", link_id, callback, message, packet)
        return
    pb._enqueue_scheduler_task(
        pb._rns_callback_lane("audio", stable_link_id),
        f"rns-packet:audio:{stable_link_id[:16]}",
        _run_inbound_media,
        pb,
        time.monotonic(),
        callback,
        message,
        packet,
        drop_oldest=True,
    )


def _is_call_signal_wire(pb, message):
    """An overlay packet that is a 1:1 or group call signal.

    Reads the first ``"t"`` of the compact JSON only: this runs on the RNS
    reader thread for every overlay packet. A wrong guess just runs the same
    handler on the other lane.
    """
    if message[:1] != b"{":
        return False
    start = message.find(_WIRE_TYPE_MARKER)
    if start < 0:
        return False
    start += len(_WIRE_TYPE_MARKER)
    end = message.find(b'"', start, start + 8)
    if end < 0:
        return False
    wire_type = message[start:end].decode("latin-1")
    return wire_type in _CALL_WIRE_TYPES or wire_type in pb._GROUP_CALL_WIRE_TYPES


def _dispatch_overlay_call_signal(pb, link_id, callback, message, packet):
    """Queue a call signal ahead of overlay gossip; False leaves it to the bridge."""
    message = bytes(message or b"")
    if not _is_call_signal_wire(pb, message):
        return False
    # Before admission the overlay handshake must stay in order with it. Read
    # without _state_lock: the reader thread must not wait for maintenance.
    state = pb._overlay_links_by_id.get(str(link_id or ""))
    if not state or state.get("overlay_transport_admitted") is not True:
        return False
    if not pb._enqueue_scheduler_task(
        _CALL_RX_CONTROL_LANE,
        f"rns-packet:call-signal:{str(link_id)[:16]}",
        pb._run_bounded_rns_packet_callback,
        "overlay",
        callback,
        message,
        packet,
        "",
    ):
        return False
    _call_priority_stats["rxCallSignals"] += 1
    return True


def _hub_reader_backlog_bytes():
    """Unread bytes in the hub socket that is furthest behind."""
    rns = sys.modules.get("RNS")
    transport = getattr(rns, "Transport", None) if rns else None
    worst = 0
    if fcntl is None:
        return worst
    for interface in list(getattr(transport, "interfaces", None) or ()):
        try:
            fd = interface.socket.fileno()
            if fd >= 0:
                raw = fcntl.ioctl(fd, termios.FIONREAD, b"\0\0\0\0")
                worst = max(worst, struct.unpack("i", raw)[0])
        except (AttributeError, OSError, ValueError, TypeError, struct.error):
            continue  # no socket right now
    return worst


def _set_fast_switching(fast):
    """Switch threads sooner while the reader is behind; undo it afterwards.

    Not for a whole call: on a slow phone every switch costs, and a reader
    that keeps up gains nothing from it.
    """
    global _call_previous_switch_interval
    with _call_switch_interval_lock:
        previous = _call_previous_switch_interval
        if fast and previous is None:
            _call_previous_switch_interval = previous = sys.getswitchinterval()
            sys.setswitchinterval(min(previous, _CALL_GIL_SWITCH_INTERVAL_SECONDS))
        elif not fast and previous is not None:
            sys.setswitchinterval(previous)
            _call_previous_switch_interval = None


def _call_reader_behind(pb):
    """Is a call up while the hub reader cannot keep up?

    Asked before every background task (several a second on a quiet phone),
    so it samples the sockets at most every _CALL_READER_SAMPLE_SECONDS and
    takes no lock: two threads sampling at once only do it twice.
    """
    global _call_reader_sampled_at, _call_reader_behind_until
    behind = False
    if pb._audio_links_by_id:
        now = time.monotonic()
        if now - _call_reader_sampled_at >= _CALL_READER_SAMPLE_SECONDS:
            _call_reader_sampled_at = now
            backlog = _hub_reader_backlog_bytes()
            if backlog >= _CALL_READER_BEHIND_BYTES:
                _call_reader_behind_until = now + _CALL_READER_HOLD_SECONDS
                if backlog > _call_priority_stats["readerBehindMaxBytes"]:
                    _call_priority_stats["readerBehindMaxBytes"] = backlog
        behind = now < _call_reader_behind_until
    if behind != (_call_previous_switch_interval is not None):
        _set_fast_switching(behind)
    return behind


def _run_background_task(pb, fn, *args, **kwargs):
    """A background lane's task; in turns while a call's reader is behind."""
    if not _call_reader_behind(pb):
        return fn(*args, **kwargs)
    _call_priority_stats["backgroundTurns"] += 1
    mine = _call_background_turn.acquire(timeout=_CALL_BACKGROUND_TURN_SECONDS)
    try:
        time.sleep(_CALL_BACKGROUND_YIELD_SECONDS)
        return fn(*args, **kwargs)
    finally:
        if mine:
            _call_background_turn.release()


def _call_priority_problems(pb):
    """Why the hooks cannot wrap this bridge safely (empty = ok)."""
    problems = [
        f"presence_bridge.{name} missing"
        for name in _CALL_PRIORITY_REQUIRED_ATTRS
        if not hasattr(pb, name)
    ]
    if problems:
        return problems
    for name, params in (
        ("_enqueue_scheduler_task", ["lane", "name", "fn"]),
        ("_scheduler_lane_for_command", ["action", "message"]),
        ("_enqueue_audio_send_batch", ["route_key", "batch"]),
        ("_process_audio_batch", ["frames"]),
        (
            "_dispatch_bounded_rns_packet_callback",
            ["kind", "link_id", "callback", "message", "packet"],
        ),
        (
            "_run_bounded_rns_packet_callback",
            ["kind", "callback", "message", "packet", "pending_key"],
        ),
    ):
        fn = getattr(pb, name)
        while getattr(fn, "__wrapped__", None) is not None:
            fn = fn.__wrapped__
        if _gcall_param_names(fn) != params:
            problems.append(f"{name} signature changed")
    sample = [("link", "room", "", "", 1, b"x")]
    try:
        if pb._filter_outbound_audio_deadline(sample) != ([], 1):
            problems.append("_filter_outbound_audio_deadline keeps stale audio")
    except Exception as exc:  # noqa: BLE001 - reported, not raised
        problems.append(f"_filter_outbound_audio_deadline failed: {exc}")
    return problems


def _install_call_priority(pb):
    """Call signalling first, live audio live (see above). Idempotent.

    Must run before the bridge starts its scheduler workers, which is when
    the lanes in ``_SCHEDULER_QUEUE_MAX_BY_LANE`` get their threads.
    """
    if getattr(getattr(pb, "_enqueue_audio_send_batch", None), _CALL_PRIORITY_HOOK_FLAG, False):
        return True
    problems = _call_priority_problems(pb)
    if problems:
        _log_host("call priority hooks skipped: " + "; ".join(problems[:6]))
        return False
    orig_lane = pb._scheduler_lane_for_command
    orig_dispatch = pb._dispatch_bounded_rns_packet_callback
    orig_task = pb._enqueue_scheduler_task
    orig_enqueue = pb._enqueue_audio_send_batch
    for lane in (_CALL_SIGNAL_LANE, _CALL_RX_CONTROL_LANE):
        pb._SCHEDULER_QUEUE_MAX_BY_LANE.setdefault(lane, _CALL_LANE_QUEUE_MAX)

    def _scheduler_lane_for_command(action, message=None):
        if str(action or "") in _CALL_SIGNAL_ACTIONS:
            return _CALL_SIGNAL_LANE
        return orig_lane(action, message)

    def _dispatch_bounded_rns_packet_callback(kind, link_id, callback, message, packet):
        normalized_kind = str(kind or "").strip().lower()
        if normalized_kind == "audio":
            return _dispatch_audio_link_packet(
                pb, orig_dispatch, link_id, callback, message, packet
            )
        if normalized_kind == "overlay" and _dispatch_overlay_call_signal(
            pb, link_id, callback, message, packet
        ):
            return None
        return orig_dispatch(kind, link_id, callback, message, packet)

    def _enqueue_scheduler_task(lane, name, fn, *args, **kwargs):
        if str(lane).startswith(_CALL_BACKGROUND_LANES):
            return orig_task(lane, name, _run_background_task, pb, fn, *args, **kwargs)
        return orig_task(lane, name, fn, *args, **kwargs)

    def _enqueue_audio_send_batch(route_key, batch):
        return _enqueue_audio_frames(pb, route_key, batch)

    # Keep the markers of hooks already on these names.
    for key, value in vars(orig_lane).items():
        if key != "__wrapped__":
            setattr(_scheduler_lane_for_command, key, value)
    for name, wrapper, original in (
        ("_scheduler_lane_for_command", _scheduler_lane_for_command, orig_lane),
        (
            "_dispatch_bounded_rns_packet_callback",
            _dispatch_bounded_rns_packet_callback,
            orig_dispatch,
        ),
        ("_enqueue_scheduler_task", _enqueue_scheduler_task, orig_task),
        # Last: it is the "already installed" marker above.
        ("_enqueue_audio_send_batch", _enqueue_audio_send_batch, orig_enqueue),
    ):
        setattr(wrapper, _CALL_PRIORITY_HOOK_FLAG, True)
        wrapper.__wrapped__ = original
        setattr(pb, name, wrapper)
    return True


def _run_call_priority_self_check(pb):
    global _call_priority_self_check
    problems = _call_priority_problems(pb)
    for name in (
        "_scheduler_lane_for_command",
        "_dispatch_bounded_rns_packet_callback",
        "_enqueue_scheduler_task",
        "_enqueue_audio_send_batch",
    ):
        if not getattr(getattr(pb, name, None), _CALL_PRIORITY_HOOK_FLAG, False):
            problems.append(f"{name} not hooked")
    _call_priority_self_check = {"ok": not problems, "problems": problems[:8]}
    if problems:
        _log_host("CALL PRIORITY SELF-CHECK FAILED: " + "; ".join(problems[:6]))
    else:
        _log_host("call priority hooks ready (call-signal lane, live audio only)")
    return not problems


def _call_priority_detail():
    out = dict(_call_priority_stats)
    if _call_priority_self_check is not None:
        out["selfCheckOk"] = bool(_call_priority_self_check.get("ok"))
        if _call_priority_self_check.get("problems"):
            out["selfCheckProblems"] = list(_call_priority_self_check["problems"])
    return out


# ---------------------------------------------------------------------------
# WebRTC signalling over a slow mobile uplink (gcall control channel)
#
# Every WebRTC signal of a call (capability, offer, answer, candidates, ack,
# reconnect) and every DM call-control frame leaves as one GO0 + n GO1
# bundle on the audio link's reliable RNS Channel
# (presence_bridge._send_group_audio_control_bundle). Measured on the vivo
# on mobile data (2026-10-19): a link whose handshake rtt was above 1.45 s
# (RNS Channel.RTT_SLOW) got a window of 1 for its whole life, the bridge
# waited a fixed 6 s per frame and dropped bundles half-way, and the
# bundles that did complete left the phone 21-30 s after they were signed.
# The unmodified Hub drops RTC signals older than 20 s
# (GCALL_RTC_SIGNAL_TTL_MS, group-call.ts isValidRtcSignalInput) and DM
# call-control older than 30 s (verifyAndDeliverDmCallLinkControl), so it
# never got one GO signal and WebRTC never came up.
#
# presence_bridge.py is left exactly as the upstream copy, so GO wraps it
# here. The wire does not change (same GO0/GO1 frames, same signed
# GC_RTC_SIGNAL):
#   * window floor: a control channel that RNS built with window_max < 2
#     gets window = window_min = 2 and window_max = WINDOW_MAX_SLOW. This is
#     sender side only; the receiving Channel accepts up to WINDOW_MAX ahead.
#   * one deadline per bundle instead of 6 s per frame, from the signed
#     timestamp inside the deflated signal JSON: TTL (20 s RTC, 30 s
#     call-control) minus max(2 s, median audio-link RTT) minus 1 s clock
#     skew.
#   * feasibility before the first frame: an RTC bundle that cannot reach
#     the channel before its deadline (ceil(frames / window) rounds of the
#     median RTT, frames already in flight included) is not started, so it
#     never leaves half a bundle in the window. Call-control (hang-ups) is
#     never skipped and never waits less per frame than the bridge did.
#   * latest wins for capability/ack/reconnect/offer/answer: a newer signal
#     for the same link:room:session:type:inner kind:recipient replaces a
#     queued one in place (the inner kind keeps a DM's voice and
#     screen-share offers/answers apart; unreadable signals are never
#     coalesced). The queued task sends the newest payload; a later task
#     whose payload was already superseded and sent does nothing.
#   * one ``gcall_control_bundle_result`` event per bundle {signalId,
#     signalType, roomId, ok, reason, ...}, so the audio surface can
#     re-offer or re-answer at once (capacitorBridge.ts forwards it as the
#     window event ``go-gcall-control-bundle-result``).
# ---------------------------------------------------------------------------

_GCALL_CONTROL_HOOK_FLAG = "_qortal_gcall_control"
_GCALL_WINDOW_FLOOR_HOOK_FLAG = "_qortal_gcall_window_floor"
_GCALL_BUNDLE_RESULT_EVENT = "gcall_control_bundle_result"
_GCALL_RTC_SIGNAL_TYPES = frozenset(
    ("capability", "offer", "answer", "candidate", "candidates", "ack", "reconnect")
)
_GCALL_CALL_CONTROL_TYPE = "call-control"
_GCALL_LATEST_WINS_TYPES = frozenset(("capability", "ack", "reconnect", "offer", "answer"))
# group-call.ts GCALL_RTC_SIGNAL_TTL_MS / verifyAndDeliverDmCallLinkControl.
_GCALL_RTC_SIGNAL_TTL_SECONDS = 20.0
_GCALL_CALL_CONTROL_TTL_SECONDS = 30.0
_GCALL_DEADLINE_MIN_RTT_MARGIN_SECONDS = 2.0
_GCALL_CLOCK_SKEW_SECONDS = 1.0
# The bridge's own wait per frame; call-control never waits less.
_GCALL_LEGACY_FRAME_WAIT_SECONDS = 6.0
# The Hub inflates with maxOutputLength 96 KB (GCALL_RTC_SIGNAL_MAX_PAYLOAD_BYTES).
_GCALL_SIGNAL_MAX_BYTES = 96 * 1024
# A timestamp further than this from our clock is not trusted as one.
_GCALL_SIGNAL_TIMESTAMP_MAX_SKEW_SECONDS = 24 * 3600
_GCALL_RECORDS_MAX = 256
_GCALL_RECORD_MAX_AGE_SECONDS = 120.0
_GCALL_PRUNE_INTERVAL_SECONDS = 10.0
_GCALL_CHANNEL_WINDOW_FLOOR = 2
_GCALL_CHANNEL_WINDOW_FLEXIBILITY = 3
_GCALL_GO0_MAX_PARTS = 1024
_GCALL_CONTROL_REQUIRED_ATTRS = (
    "handle_send_group_audio_link_control",
    "_send_group_audio_control_bundle_task",
    "_send_group_audio_control_bundle",
    "_send_group_audio_control_channel_message",
    "emit_audio_link_closed",
    "_group_audio_control_pending_dedupe",
    "_state_lock",
    "get_audio_link_state",
    "emit_event",
    "_decode_group_audio_wire",
    "_GC_LINK_CONTROL_MAGIC",
)
# What the bridge's bundle task may touch: anything more and replacing it
# would drop behaviour, so the hooks stay off (see _gcall_control_problems).
_GCALL_TASK_EXPECTED_NAMES = frozenset(
    (
        "_group_audio_control_pending_dedupe",
        "_send_group_audio_control_bundle",
        "_state_lock",
        "discard",
    )
)

_gcall_lock = threading.Lock()
_gcall_tls = threading.local()
_gcall_seq = 0
_gcall_last_prune_at = 0.0
# signalId -> record of a send_group_audio_link_control request (see
# _gcall_register_request). Latest-wins records keep their payload.
_gcall_records = {}
# latest-wins key -> newest record for it
_gcall_latest = {}
# (task link id, latest-wins key) -> (record seq handed to the channel, at)
_gcall_attempted = {}
_gcall_stats = {
    "bundlesSent": 0,
    "bundlesFailed": 0,
    "expired": 0,
    "infeasible": 0,
    "linkFailed": 0,
    "notSent": 0,
    "superseded": 0,
    "coalesced": 0,
    "windowFloorApplied": 0,
    "resultEventsDropped": 0,
}
_gcall_self_check = None  # {"ok": bool, "problems": [...]} after start()


class _GcallBundle:
    """One bundle being handed to the control channel (thread-local)."""

    __slots__ = (
        "link_id",
        "room_id",
        "signal_type",
        "signal_id",
        "signed_at",
        "rtt",
        "deadline_mono",
        "never_skip",
        "total",
        "attempted",
        "sent",
        "reason",
        "needed",
        "started_mono",
    )

    def __init__(self, link_id, room_id, signal_type, signal_id, signed_at, rtt, deadline_mono, never_skip):
        self.link_id = link_id
        self.room_id = room_id
        self.signal_type = signal_type
        self.signal_id = signal_id
        self.signed_at = signed_at
        self.rtt = rtt
        self.deadline_mono = deadline_mono
        self.never_skip = never_skip
        self.total = 0
        self.attempted = 0
        self.sent = 0
        self.reason = ""
        self.needed = None
        self.started_mono = time.monotonic()


def _gcall_finite_positive(value):
    return (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and math.isfinite(value)
        and value > 0
    )


def _gcall_inflate_signal(raw):
    """The signal JSON object in a raw-deflated bundle payload, else None.

    GroupCallManager sends deflateRawSync(JSON.stringify(signal)) for both
    GC_RTC_SIGNAL (sendRtcSignal) and DM call-control
    (sendDmCallLinkControl). Inflation is bounded like the Hub's.
    """
    try:
        inflater = zlib.decompressobj(-zlib.MAX_WBITS)
        text = inflater.decompress(bytes(raw), _GCALL_SIGNAL_MAX_BYTES)
        if inflater.unconsumed_tail:
            return None
        doc = json.loads(text.decode("utf-8"))
    except Exception:  # noqa: BLE001 - not a signal we can read
        return None
    return doc if isinstance(doc, dict) else None


def _gcall_signed_at(raw, now=None, doc=None):
    """Wall-clock seconds of the signed ``timestamp`` in a deflated signal.

    Both signal kinds carry the signer's Date.now(), which on GO is this
    device's clock. ``doc`` is the already inflated signal, if there is one.
    Anything unreadable counts as signed now.
    """
    now = time.time() if now is None else float(now)
    if doc is None:
        doc = _gcall_inflate_signal(raw)
    ts = doc.get("timestamp") if isinstance(doc, dict) else None
    if not _gcall_finite_positive(ts):
        return now
    signed_at = float(ts) / 1000.0
    if abs(now - signed_at) > _GCALL_SIGNAL_TIMESTAMP_MAX_SKEW_SECONDS:
        return now
    return min(signed_at, now)


def _gcall_signal_variant(doc):
    """(inner kind, latest-wins variant) of a GC_RTC_SIGNAL; (None, None)
    when the inner signal cannot be read.

    signalType alone does not say which transport a signal belongs to: in a
    DM call the voice WebRTC signals ('description', 'ice-refresh-request')
    and the screen-share signals ('screen-description', 'screen-stop') go
    out with the same room, session and signalType ('offer'/'answer',
    'reconnect'). Group calls name it ``type`` instead of ``kind``. The
    recipient keeps two accounts behind one link apart. A signal whose
    variant is unknown is not coalesced at all (as upstream).
    """
    if not isinstance(doc, dict):
        return None, None
    inner = doc.get("payload")
    if not isinstance(inner, str) or not inner:
        return None, None
    try:
        signal = json.loads(inner)
    except Exception:  # noqa: BLE001 - opaque payload: no variant
        return None, None
    if not isinstance(signal, dict):
        return None, None
    kind = signal.get("kind")
    if not isinstance(kind, str) or not kind:
        kind = signal.get("type")
    if not isinstance(kind, str) or not kind or len(kind) > 64:
        return None, None
    to_address = doc.get("toAddress")
    to_address = to_address.strip() if isinstance(to_address, str) else ""
    if len(to_address) > 128:
        return kind, None
    return kind, f"{kind}:{to_address}"


def _gcall_link_rtt_seconds(state):
    """Median audio-link RTT (the bridge's probes), else the handshake RTT."""
    if not isinstance(state, dict):
        return None
    for key in ("rtt_median_ms", "rtt_handshake_ms"):
        value = state.get(key)
        if _gcall_finite_positive(value):
            return float(value) / 1000.0
    rtt = getattr(state.get("link"), "rtt", None)
    if _gcall_finite_positive(rtt):
        return float(rtt)
    return None


def _gcall_bundle_deadline(signal_type, signed_at, rtt):
    """Wall-clock time by which the last frame must reach the channel."""
    ttl = (
        _GCALL_RTC_SIGNAL_TTL_SECONDS
        if signal_type in _GCALL_RTC_SIGNAL_TYPES
        else _GCALL_CALL_CONTROL_TTL_SECONDS
    )
    margin = max(_GCALL_DEADLINE_MIN_RTT_MARGIN_SECONDS, rtt or 0.0) + _GCALL_CLOCK_SKEW_SECONDS
    return signed_at + ttl - margin


def _gcall_prune_locked(now_mono, force=False):
    global _gcall_last_prune_at
    if (
        not force
        and len(_gcall_records) <= _GCALL_RECORDS_MAX
        and now_mono - _gcall_last_prune_at < _GCALL_PRUNE_INTERVAL_SECONDS
    ):
        return
    _gcall_last_prune_at = now_mono
    cutoff = now_mono - _GCALL_RECORD_MAX_AGE_SECONDS
    for signal_id, record in list(_gcall_records.items()):
        if record["registeredAt"] < cutoff:
            del _gcall_records[signal_id]
    for key, record in list(_gcall_latest.items()):
        if record["registeredAt"] < cutoff:
            del _gcall_latest[key]
    for key, (_seq, at) in list(_gcall_attempted.items()):
        if at < cutoff:
            del _gcall_attempted[key]
    while len(_gcall_records) > _GCALL_RECORDS_MAX:
        del _gcall_records[next(iter(_gcall_records))]
    while len(_gcall_attempted) > _GCALL_RECORDS_MAX:
        del _gcall_attempted[next(iter(_gcall_attempted))]


def _gcall_register_request(payload, max_room_bytes=255):
    """Remember one send_group_audio_link_control request before the bridge
    queues it: its signed time and, for latest-wins types, its payload.

    Runs on the command lane ahead of the bridge's handler, so the record
    exists before the bundle task can. A request the bridge then refuses
    (link not ready) stays a valid newer signal for a queued task of the
    same key; anything malformed is not recorded.
    """
    global _gcall_seq
    if not isinstance(payload, dict):
        return None
    signal_type = str(payload.get("signalType") or "")
    if signal_type not in _GCALL_RTC_SIGNAL_TYPES and signal_type != _GCALL_CALL_CONTROL_TYPE:
        return None
    signal_id = str(payload.get("signalId") or "")
    room_id = str(payload.get("roomId") or "")
    session_id = str(payload.get("callSessionId") or "")
    encoded = payload.get("payload")
    if (
        not signal_id
        or len(signal_id) > 128
        or not room_id
        or len(room_id.encode("utf-8")) > int(max_room_bytes)
        or not session_id
        or len(session_id) > 128
        or not isinstance(encoded, str)
        or not encoded
        or len(encoded) > (_GCALL_SIGNAL_MAX_BYTES * 4) // 3 + 4
    ):
        return None
    try:
        raw = base64.b64decode(encoded, validate=True)
    except (ValueError, TypeError):
        return None
    if not raw or len(raw) > _GCALL_SIGNAL_MAX_BYTES:
        return None
    doc = _gcall_inflate_signal(raw)
    signed_at = _gcall_signed_at(raw, doc=doc)
    signal_kind, variant = _gcall_signal_variant(doc)
    route = str(payload.get("linkId") or "").strip()
    if not route:
        route = "peer:" + str(payload.get("peerPresenceHash") or "").strip().lower()
    key = (
        f"{route}:{room_id}:{session_id}:{signal_type}:{variant}"
        if signal_type in _GCALL_LATEST_WINS_TYPES and variant
        else ""
    )
    now_mono = time.monotonic()
    with _gcall_lock:
        _gcall_seq += 1
        record = {
            "seq": _gcall_seq,
            "key": key,
            "route": route,
            "signalId": signal_id,
            "signalType": signal_type,
            "signalKind": signal_kind or "",
            "roomId": room_id,
            "signedAt": signed_at,
            "payload": raw if key else None,
            "registeredAt": now_mono,
        }
        _gcall_records.pop(signal_id, None)
        _gcall_records[signal_id] = record
        if key:
            _gcall_latest[key] = record
        _gcall_prune_locked(now_mono)
    return record


def _gcall_take_latest(link_id, room_id, payload, signal_type, signal_id):
    """(payload, signalId) a bundle task should send, None if superseded."""
    with _gcall_lock:
        own = _gcall_records.get(signal_id)
        if (
            own is None
            or not own["key"]
            or own["signalType"] != signal_type
            or own["roomId"] != room_id
        ):
            return payload, signal_id
        latest = _gcall_latest.get(own["key"])
        chosen = latest if latest is not None and latest["seq"] > own["seq"] else own
        attempted_key = (str(link_id or ""), own["key"])
        attempted = _gcall_attempted.get(attempted_key)
        if attempted is not None and attempted[0] >= chosen["seq"]:
            return None
        _gcall_attempted[attempted_key] = (chosen["seq"], time.monotonic())
        if chosen is own:
            return payload, signal_id
        _gcall_stats["coalesced"] += 1
        return chosen["payload"], chosen["signalId"]


def _gcall_signed_at_for(signal_id, payload):
    with _gcall_lock:
        record = _gcall_records.get(signal_id)
        signed_at = record["signedAt"] if record is not None else None
    return signed_at if signed_at is not None else _gcall_signed_at(payload)


def _gcall_signal_kind_for(signal_id):
    """Inner signal kind of a registered request ('' when unknown)."""
    with _gcall_lock:
        record = _gcall_records.get(signal_id)
        return str(record.get("signalKind") or "") if record is not None else ""


def _gcall_forget_link(link_id):
    """Drop latest-wins state for a closed audio link."""
    link = str(link_id or "")
    if not link:
        return
    with _gcall_lock:
        for key in [key for key in _gcall_attempted if key[0] == link]:
            del _gcall_attempted[key]
        for key, record in list(_gcall_latest.items()):
            if record["route"] == link:
                del _gcall_latest[key]
        for signal_id, record in list(_gcall_records.items()):
            if record["route"] == link:
                del _gcall_records[signal_id]


def _gcall_bundle_frame_total(pb, wire):
    """Frames in a bundle (GO0 + parts) read off its first frame, 0 if unknown."""
    try:
        decoded = pb._decode_group_audio_wire(wire)
        if not decoded:
            return 0
        raw = bytes(decoded[2])
        magic = bytes(pb._GC_LINK_CONTROL_MAGIC)
        if raw[: len(magic)] != magic:
            return 0
        frame = json.loads(raw[len(magic):].decode("utf-8"))
    except Exception:  # noqa: BLE001 - unknown: send without the check
        return 0
    if not isinstance(frame, dict) or frame.get("t") != "GO0":
        return 0
    parts = frame.get("n")
    if isinstance(parts, bool) or not isinstance(parts, int):
        return 0
    if parts < 1 or parts > _GCALL_GO0_MAX_PARTS:
        return 0
    return parts + 1


def _gcall_bundle_feasible(pb, bundle):
    """Can every frame reach the channel before the bundle's deadline?"""
    if bundle.total <= 0 or not bundle.rtt:
        return True
    state = pb.get_audio_link_state(bundle.link_id)
    channel = (state or {}).get("control_channel")
    try:
        window = max(1, int(getattr(channel, "window", 1) or 1))
    except (TypeError, ValueError):
        window = 1
    try:
        in_flight = len(getattr(channel, "_tx_ring", None) or ())
    except TypeError:
        in_flight = 0
    rounds = math.ceil((bundle.total + in_flight) / window)
    bundle.needed = rounds * bundle.rtt
    return bundle.needed <= bundle.deadline_mono - time.monotonic()


def _gcall_send_channel_message(pb, original, link_id, kind, data, wait_seconds, *args, **kwargs):
    """Per-frame send inside a bundle: the bundle's deadline, not 6 s."""
    bundle = getattr(_gcall_tls, "bundle", None)
    if bundle is None or bundle.link_id != link_id:
        return original(link_id, kind, data, wait_seconds, *args, **kwargs)
    if bundle.reason:
        return False
    if bundle.attempted == 0:
        bundle.total = _gcall_bundle_frame_total(pb, data)
        if not bundle.never_skip and not _gcall_bundle_feasible(pb, bundle):
            bundle.reason = "infeasible"
            return False
    bundle.attempted += 1
    remaining = bundle.deadline_mono - time.monotonic()
    if bundle.never_skip:
        remaining = max(remaining, _GCALL_LEGACY_FRAME_WAIT_SECONDS)
    elif remaining <= 0:
        bundle.reason = "expired"
        return False
    ok = original(link_id, kind, data, remaining, *args, **kwargs)
    if ok:
        bundle.sent += 1
        return ok
    if bundle.never_skip:
        bundle.reason = "link"
    else:
        bundle.reason = "expired" if time.monotonic() >= bundle.deadline_mono else "link"
    return ok


def _gcall_queue_result_event(pb, frame):
    """Queue a bundle result ahead of chat events (link-lifecycle share)."""
    priority = getattr(pb, "_json_priority_event_queue", None)
    if priority is not None:
        limit = _priority_headroom_limit(priority, _JSON_AUDIO_CONTROL_PRIORITY_SHARE)
        if limit is None or priority.qsize() < limit:
            try:
                priority.put_nowait(frame)
                available = getattr(pb, "_json_out_available", None)
                if available is not None:
                    available.set()
                return True
            except queue.Full:
                pass
    try:
        pb.emit_event(frame["event"], frame["payload"])
        return True
    except Exception:  # noqa: BLE001 - diagnostics must not break the lane
        return False


def _gcall_report_bundle(pb, bundle):
    if bundle.reason:
        ok, reason = False, bundle.reason
    elif bundle.attempted == 0:
        state = pb.get_audio_link_state(bundle.link_id)
        gone = (
            state is None
            or state.get("closing") is True
            or state.get("control_channel") is None
        )
        ok, reason = False, ("link" if gone else "not-sent")
    elif bundle.total and bundle.sent < bundle.total:
        ok, reason = False, "not-sent"
    else:
        ok, reason = True, "sent"
    if ok:
        _gcall_stats["bundlesSent"] += 1
    else:
        _gcall_stats["bundlesFailed"] += 1
        counter = {
            "expired": "expired",
            "infeasible": "infeasible",
            "link": "linkFailed",
        }.get(reason, "notSent")
        _gcall_stats[counter] += 1
    now_wall = time.time()
    age_ms = max(0, int((now_wall - bundle.signed_at) * 1000))
    elapsed_ms = max(0, int((time.monotonic() - bundle.started_mono) * 1000))
    if not ok or elapsed_ms >= 1000:
        needed = (
            f" needed_ms={int(bundle.needed * 1000)}" if bundle.needed is not None else ""
        )
        rtt = f"{int(bundle.rtt * 1000)}" if bundle.rtt else "na"
        _log_host(
            f"gcall-control bundle_{'sent' if ok else 'failed'} reason={reason} "
            f"link={str(bundle.link_id)[:16]} signal={bundle.signal_type} "
            f"id={str(bundle.signal_id)[:12]} sent={bundle.sent} total={bundle.total} "
            f"age_ms={age_ms} elapsed_ms={elapsed_ms} rtt_ms={rtt}{needed}"
        )
    frame = {
        "type": "event",
        "event": _GCALL_BUNDLE_RESULT_EVENT,
        "payload": {
            "signalId": str(bundle.signal_id),
            "signalType": str(bundle.signal_type),
            # 'description' (voice) vs 'screen-description' (screen share)
            # share signalType 'offer'/'answer'; '' when unknown.
            "signalKind": _gcall_signal_kind_for(bundle.signal_id),
            "roomId": str(bundle.room_id),
            "linkId": str(bundle.link_id),
            "ok": ok,
            "reason": reason,
            "sent": int(bundle.sent),
            "total": int(bundle.total),
            "ageMs": age_ms,
        },
    }
    if not _gcall_queue_result_event(pb, frame):
        _gcall_stats["resultEventsDropped"] += 1
    return ok


def _gcall_send_bundle(pb, original, link_id, room_id, payload, signal_type, signal_id, *args, **kwargs):
    """The bridge's bundle send under one deadline, with a result event."""
    signed_at = _gcall_signed_at_for(signal_id, payload)
    rtt = _gcall_link_rtt_seconds(pb.get_audio_link_state(link_id))
    deadline_wall = _gcall_bundle_deadline(signal_type, signed_at, rtt)
    now_wall = time.time()
    bundle = _GcallBundle(
        link_id,
        room_id,
        signal_type,
        signal_id,
        signed_at,
        rtt,
        time.monotonic() + (deadline_wall - now_wall),
        signal_type not in _GCALL_RTC_SIGNAL_TYPES,
    )
    if not bundle.never_skip and deadline_wall <= now_wall:
        bundle.reason = "expired"
    else:
        previous = getattr(_gcall_tls, "bundle", None)
        _gcall_tls.bundle = bundle
        try:
            original(link_id, room_id, payload, signal_type, signal_id, *args, **kwargs)
        finally:
            _gcall_tls.bundle = previous
    _gcall_report_bundle(pb, bundle)
    return None


def _gcall_run_bundle_task(pb, link_id, room_id, payload, signal_type, signal_id, dedupe_key):
    """The bridge's bundle task, latest wins.

    The bridge frees its capability/reconnect dedupe slot only after the
    send, so a newer request arriving during a slow send was coalesced into
    a slot nobody read any more. It is freed first here: a request during
    the send queues its own task, which sends the newer payload.
    """
    if dedupe_key:
        with pb._state_lock:
            pb._group_audio_control_pending_dedupe.discard(dedupe_key)
    choice = _gcall_take_latest(link_id, room_id, payload, signal_type, signal_id)
    if choice is None:
        _gcall_stats["superseded"] += 1
        _log_host(
            f"gcall-control bundle_superseded link={str(link_id)[:16]} "
            f"signal={signal_type} id={str(signal_id)[:12]}"
        )
        return None
    payload, signal_id = choice
    return pb._send_group_audio_control_bundle(link_id, room_id, payload, signal_type, signal_id)


def _gcall_original(pb, name, flag=_GCALL_CONTROL_HOOK_FLAG):
    fn = getattr(pb, name, None)
    while fn is not None and getattr(fn, flag, False):
        fn = getattr(fn, "__wrapped__", None)
    return fn


def _gcall_param_names(fn):
    try:
        return [
            p.name
            for p in inspect.signature(fn).parameters.values()
            if p.kind in (p.POSITIONAL_ONLY, p.POSITIONAL_OR_KEYWORD)
        ]
    except (TypeError, ValueError):
        return None


def _gcall_global_names(fn):
    code = getattr(fn, "__code__", None)
    return set(code.co_names) if code is not None else set()


def _gcall_control_problems(pb):
    """Why the bundle hooks cannot wrap this bridge safely (empty = ok)."""
    problems = [
        f"presence_bridge.{name} missing"
        for name in _GCALL_CONTROL_REQUIRED_ATTRS
        if not hasattr(pb, name)
    ]
    if problems:
        return problems
    handler = _gcall_original(pb, "handle_send_group_audio_link_control")
    task = _gcall_original(pb, "_send_group_audio_control_bundle_task")
    bundle = _gcall_original(pb, "_send_group_audio_control_bundle")
    message = _gcall_original(pb, "_send_group_audio_control_channel_message")
    closed = _gcall_original(pb, "emit_audio_link_closed")
    if _gcall_param_names(handler) != ["req_id", "payload"]:
        problems.append("handle_send_group_audio_link_control signature changed")
    if "_send_group_audio_control_bundle_task" not in _gcall_global_names(handler):
        problems.append("handle_send_group_audio_link_control no longer queues the bundle task")
    if _gcall_param_names(task) != [
        "link_id",
        "room_id",
        "payload",
        "signal_type",
        "signal_id",
        "dedupe_key",
    ]:
        problems.append("_send_group_audio_control_bundle_task signature changed")
    task_names = _gcall_global_names(task)
    if "_send_group_audio_control_bundle" not in task_names or not task_names <= _GCALL_TASK_EXPECTED_NAMES:
        problems.append("_send_group_audio_control_bundle_task does more than send the bundle")
    if _gcall_param_names(bundle) != ["link_id", "room_id", "payload", "signal_type", "signal_id"]:
        problems.append("_send_group_audio_control_bundle signature changed")
    if "_send_group_audio_control_channel_message" not in _gcall_global_names(bundle):
        problems.append("_send_group_audio_control_bundle no longer sends per channel message")
    if (_gcall_param_names(message) or [])[:4] != ["link_id", "kind", "data", "wait_seconds"]:
        problems.append("_send_group_audio_control_channel_message signature changed")
    if (_gcall_param_names(closed) or [])[:1] != ["link_id"]:
        problems.append("emit_audio_link_closed signature changed")
    if not isinstance(getattr(pb, "_group_audio_control_pending_dedupe", None), set):
        problems.append("_group_audio_control_pending_dedupe is not a set")
    return problems


def _install_gcall_control_bundles(pb):
    """Deadline, feasibility, latest wins and result events for the bridge's
    gcall control bundles. Idempotent; leaves the bridge as it is (and says
    so in logcat and Copy diagnostics) when its names or shapes changed.
    """
    if getattr(getattr(pb, "_send_group_audio_control_bundle", None), _GCALL_CONTROL_HOOK_FLAG, False):
        return True
    problems = _gcall_control_problems(pb)
    if problems:
        _log_host("gcall control slow-link hooks skipped: " + "; ".join(problems[:6]))
        return False
    orig_handler = pb.handle_send_group_audio_link_control
    orig_task = pb._send_group_audio_control_bundle_task
    orig_bundle = pb._send_group_audio_control_bundle
    orig_message = pb._send_group_audio_control_channel_message
    orig_closed = pb.emit_audio_link_closed
    max_room_bytes = int(getattr(pb, "AUDIO_MAX_ROOM_ID_LEN", 255) or 255)

    def handle_send_group_audio_link_control(req_id, payload, *args, **kwargs):
        try:
            _gcall_register_request(payload, max_room_bytes)
        except Exception as exc:  # noqa: BLE001 - the bridge still sends it
            _log_host(f"gcall-control register failed: {str(exc)[:120]}")
        return orig_handler(req_id, payload, *args, **kwargs)

    def _send_group_audio_control_bundle_task(
        link_id, room_id, payload, signal_type, signal_id, dedupe_key="", *args, **kwargs
    ):
        return _gcall_run_bundle_task(
            pb, link_id, room_id, payload, signal_type, signal_id, dedupe_key
        )

    def _send_group_audio_control_bundle(link_id, room_id, payload, signal_type, signal_id, *args, **kwargs):
        return _gcall_send_bundle(
            pb, orig_bundle, link_id, room_id, payload, signal_type, signal_id, *args, **kwargs
        )

    def _send_group_audio_control_channel_message(link_id, kind, data=b"", wait_seconds=2.0, *args, **kwargs):
        return _gcall_send_channel_message(
            pb, orig_message, link_id, kind, data, wait_seconds, *args, **kwargs
        )

    def emit_audio_link_closed(link_id, *args, **kwargs):
        try:
            return orig_closed(link_id, *args, **kwargs)
        finally:
            _gcall_forget_link(link_id)

    for name, wrapper, original in (
        ("handle_send_group_audio_link_control", handle_send_group_audio_link_control, orig_handler),
        ("_send_group_audio_control_bundle_task", _send_group_audio_control_bundle_task, orig_task),
        ("_send_group_audio_control_channel_message", _send_group_audio_control_channel_message, orig_message),
        ("emit_audio_link_closed", emit_audio_link_closed, orig_closed),
        # Last: it is the "already installed" marker above.
        ("_send_group_audio_control_bundle", _send_group_audio_control_bundle, orig_bundle),
    ):
        setattr(wrapper, _GCALL_CONTROL_HOOK_FLAG, True)
        wrapper.__wrapped__ = original
        setattr(pb, name, wrapper)
    return True


def _apply_gcall_channel_window_floor(pb, link_id):
    """Raise a window-1 control channel to the RNS slow-link window.

    RNS gives a Channel window 1 (window_max 1) for the link's whole life
    when the handshake rtt is above Channel.RTT_SLOW, so every frame waits
    for the proof of the one before it. The floor is sender side only: the
    receiving Channel accepts up to WINDOW_MAX sequence numbers ahead.
    Returns True when it raised the window, None when there is no channel.
    """
    state = pb.get_audio_link_state(link_id)
    channel = (state or {}).get("control_channel")
    lock = getattr(channel, "_lock", None)
    if channel is None or lock is None:
        return None
    if not all(
        hasattr(channel, name)
        for name in ("window", "window_max", "window_min", "window_flexibility")
    ):
        return None
    slow_max = getattr(type(channel), "WINDOW_MAX_SLOW", 5)
    if not isinstance(slow_max, int) or slow_max < _GCALL_CHANNEL_WINDOW_FLOOR:
        slow_max = 5
    with lock:
        raised = int(channel.window_max) < _GCALL_CHANNEL_WINDOW_FLOOR
        if raised:
            channel.window = _GCALL_CHANNEL_WINDOW_FLOOR
            channel.window_min = _GCALL_CHANNEL_WINDOW_FLOOR
            channel.window_max = slow_max
            channel.window_flexibility = _GCALL_CHANNEL_WINDOW_FLEXIBILITY
        window, window_max = channel.window, channel.window_max
    rtt = _gcall_link_rtt_seconds(state)
    _log_host(
        f"gcall-control channel link={str(link_id)[:16]} "
        f"rtt_ms={int(rtt * 1000) if rtt else 'na'} window={window} "
        f"window_max={window_max} floor={'raised' if raised else 'no'}"
    )
    if raised:
        _gcall_stats["windowFloorApplied"] += 1
    return raised


def _install_gcall_control_window_floor(pb):
    """Apply the window floor whenever the bridge sets up a control channel."""
    original = getattr(pb, "_configure_group_audio_control_channel", None)
    if original is None or getattr(original, _GCALL_WINDOW_FLOOR_HOOK_FLAG, False):
        return original is not None
    if _gcall_param_names(original) != ["link", "link_id"] or not hasattr(pb, "get_audio_link_state"):
        _log_host("gcall control window floor skipped: bridge names changed")
        return False

    def _configure_group_audio_control_channel(link, link_id, *args, **kwargs):
        result = original(link, link_id, *args, **kwargs)
        try:
            _apply_gcall_channel_window_floor(pb, link_id)
        except Exception as exc:  # noqa: BLE001 - keep RNS's own window
            _log_host(f"gcall-control window floor failed: {str(exc)[:120]}")
        return result

    setattr(_configure_group_audio_control_channel, _GCALL_WINDOW_FLOOR_HOOK_FLAG, True)
    _configure_group_audio_control_channel.__wrapped__ = original
    pb._configure_group_audio_control_channel = _configure_group_audio_control_channel
    return True


def _gcall_control_hook_problems(pb):
    """Which slow-link hooks are not in place (empty = all of them)."""
    problems = []
    for name in (
        "handle_send_group_audio_link_control",
        "_send_group_audio_control_bundle_task",
        "_send_group_audio_control_bundle",
        "_send_group_audio_control_channel_message",
        "emit_audio_link_closed",
    ):
        if not getattr(getattr(pb, name, None), _GCALL_CONTROL_HOOK_FLAG, False):
            problems.append(f"{name} not hooked")
    configure = getattr(pb, "_configure_group_audio_control_channel", None)
    if not getattr(configure, _GCALL_WINDOW_FLOOR_HOOK_FLAG, False):
        problems.append("_configure_group_audio_control_channel not hooked")
    sample = {
        "timestamp": 1_700_000_000_000,
        "signalType": "offer",
        "toAddress": "Qpeer",
        "payload": json.dumps({"kind": "screen-description", "generation": "g"}),
    }
    deflater = zlib.compressobj(wbits=-zlib.MAX_WBITS)
    raw = deflater.compress(json.dumps(sample).encode("utf-8")) + deflater.flush()
    if _gcall_signed_at(raw, now=1_700_000_005.0) != 1_700_000_000.0:
        problems.append("signed timestamp round trip failed")
    if _gcall_signal_variant(_gcall_inflate_signal(raw)) != (
        "screen-description",
        "screen-description:Qpeer",
    ):
        problems.append("signal variant round trip failed")
    return problems


def _run_gcall_control_self_check(pb):
    global _gcall_self_check
    problems = _gcall_control_hook_problems(pb)
    if not problems:
        problems = _gcall_control_problems(pb)
    _gcall_self_check = {"ok": not problems, "problems": problems[:8]}
    if problems:
        _log_host("GCALL CONTROL SLOW-LINK SELF-CHECK FAILED: " + "; ".join(problems[:6]))
    else:
        _log_host("gcall control slow-link hooks ready (deadline, window floor, latest wins)")
    return not problems


def _gcall_control_detail():
    out = dict(_gcall_stats)
    if _gcall_self_check is not None:
        out["selfCheckOk"] = bool(_gcall_self_check.get("ok"))
        if _gcall_self_check.get("problems"):
            out["selfCheckProblems"] = list(_gcall_self_check["problems"])
    return out


def _json_audio_detail():
    out = dict(_json_audio_stats)
    if _json_audio_self_check is not None:
        out["selfCheckOk"] = bool(_json_audio_self_check.get("ok"))
        if _json_audio_self_check.get("problems"):
            out["selfCheckProblems"] = list(_json_audio_self_check["problems"])
    if _json_audio_last_error:
        out["lastError"] = _json_audio_last_error
    return out


def _remove_pid_log_files(config_dir):
    """Delete RNS logs from earlier launches (logfile.bridge.<pid>[.1])."""
    prefix = "logfile.bridge."
    try:
        names = os.listdir(config_dir)
    except OSError:
        return
    for name in names:
        if not name.startswith(prefix):
            continue
        rest = name[len(prefix):]
        if rest.endswith(".1"):
            rest = rest[:-2]
        if not rest.isdigit():
            continue
        try:
            os.remove(os.path.join(config_dir, name))
        except OSError:
            pass


def start(config_dir, true_anchor_ms=None):
    """Initialise stdio shims + RNS config and launch the bridge main loop.

    ``true_anchor_ms`` corrects the clock from the first moment, see set_clock.
    """
    global _started, _stdin_shim, _main_thread
    with _lock:
        if _started:
            return True
        _use_clock(true_anchor_ms)
        _write_reticulum_config(config_dir)
        _read_short_ends(config_dir)
        os.environ["QORTAL_RETICULUM_CONFIG_DIR"] = config_dir
        threading.Thread(
            target=_keep_short_ends, name="presence-host-short-ends", daemon=True
        ).start()
        os.environ.setdefault(
            "QORTAL_RNS_LOG_FILE", os.path.join(config_dir, "logfile.bridge.go")
        )
        _remove_pid_log_files(config_dir)
        os.environ.setdefault("HOME", config_dir)

        _stdin_shim = _StdinShim()
        sys.stdin = _stdin_shim
        sys.stdout = _StdoutShim()
        sys.argv = ["presence_bridge"]

        _patch_current_frames()
        _patch_signal_main_thread_safe()
        _patch_rns_standalone()
        _patch_rns_no_exit()
        _install_stamps()
        _tune_rns_for_battery()
        try:
            _install_packet_mix_counters()
        except Exception as exc:  # noqa: BLE001 - diagnostics are best effort
            sys.stderr.write(f"[presence_bridge] packet mix counters skipped: {exc}\n")
        import presence_bridge as pb

        _run_thread_stack_self_check(pb)
        _disable_audio_fd_threads(pb)
        # Route call audio over base64 JSON events/commands instead of FD3/FD4.
        _install_json_audio_io(pb)
        _install_call_heartbeat_lane(pb)
        _install_call_end_resend(pb)
        _install_audio_link_choice(pb)
        _install_call_link_opening(pb)
        _run_json_audio_self_check(pb)
        # Call signalling ahead of chat, no queue of stale voice frames.
        _install_call_priority(pb)
        _run_call_priority_self_check(pb)
        # WebRTC signalling that survives a slow mobile uplink.
        _install_gcall_control_window_floor(pb)
        _install_gcall_control_bundles(pb)
        _run_gcall_control_self_check(pb)
        _apply_mobile_overlay_limits(pb)
        _install_overlay_profile_command(pb)
        _install_scheduled_presence_heartbeats(pb)
        _install_announce_exemption(pb)
        _install_first_contact(pb)
        _install_hub_search(pb)
        _install_network_pause_gates(pb)
        _install_silent_hub_watch(pb)
        _install_community_stun_query_throttle(pb)

        def _run():
            try:
                pb.main()
            except SystemExit:
                pass
            except BaseException as exc:  # noqa: BLE001 - surface to Kotlin
                _out_queue.put(
                    '{"type":"event","event":"error","payload":{"code":"host_fatal",'
                    '"message":%r,"detail":%r}}'
                    % (str(exc), traceback.format_exc(limit=6))
                )

        _main_thread = threading.Thread(
            target=_run, name="presence-bridge-main", daemon=True
        )
        _main_thread.start()
        _started = True
        return True


def feed(line):
    """Submit one command frame (JSON string) to the bridge's stdin.

    ``send_group_audio`` (call audio and link control, up to 50 frames a
    second each way) and ``send_group_audio_batch`` (several of those in one
    command) are queued for the RNS executor right here instead.
    """
    if _stdin_shim is None:
        return
    if _SEND_GROUP_AUDIO_BATCH_MARKER in line and _feed_send_group_audio_batch(line):
        return
    if _SEND_GROUP_AUDIO_MARKER in line and _feed_send_group_audio(line):
        return
    _stdin_shim.feed(line)


def poll(timeout_ms=250):
    """Return one outbound JSON frame, or "" if none arrived within timeout."""
    try:
        return _out_queue.get(timeout=max(0, timeout_ms) / 1000.0)
    except queue.Empty:
        return ""


# A call-audio frame for the page (one per received voice frame per speaker).
_POLL_BATCH_AUDIO_MARKER = '"' + "group_audio_packet" + '"'


def poll_batch(timeout_ms=250, max_frames=32, linger_ms=12):
    """Like :func:`poll`, but hand several call-audio frames over at once.

    In a group call the page gets one ``group_audio_packet`` per voice frame
    per speaker: about 150 a second in a 4-way call. Each one used to be a
    JNI hop here plus a separate WebView event on the page's main thread.
    After an audio frame this waits up to ``linger_ms`` for more audio frames
    (they come every few ms while people talk) and returns them all, joined
    by "\n" (frames are single-line JSON). Any other frame is returned at
    once, alone or as the last of a batch, so the order never changes and
    control traffic is not held back. Returns "" on timeout, like poll().
    """
    try:
        first = _out_queue.get(timeout=max(0, timeout_ms) / 1000.0)
    except queue.Empty:
        return ""
    if _POLL_BATCH_AUDIO_MARKER not in first:
        return first
    frames = [first]
    deadline = time.monotonic() + max(0, linger_ms) / 1000.0
    while len(frames) < max(1, int(max_frames)):
        remaining = deadline - time.monotonic()
        try:
            if remaining > 0:
                nxt = _out_queue.get(timeout=remaining)
            else:
                nxt = _out_queue.get_nowait()
        except queue.Empty:
            break
        frames.append(nxt)
        if _POLL_BATCH_AUDIO_MARKER not in nxt:
            break
    return "\n".join(frames)


def verify_signature(public_key_b58, signature_b58, message):
    """True when the Qortal account key ``public_key_b58`` signed ``message``.

    For native code that acts on a signed frame while the page is frozen
    (MessageWake); the page's chat engine checks what it reads itself. Never
    raises: a key or signature of the wrong size or alphabet is just refused.
    """
    try:
        import RNS
        import presence_bridge as pb

        public_key = pb.qortal_base58_decode(public_key_b58)
        signature = pb.qortal_base58_decode(signature_b58)
        if len(public_key) != 32 or len(signature) != 64:
            return False
        RNS.Cryptography.Ed25519PublicKey.from_public_bytes(public_key).verify(
            signature, message.encode("utf-8")
        )
        return True
    except Exception:  # noqa: BLE001 - every failure means "not signed"
        return False


def transport_status(detail=False):
    """Snapshot of the bridge's own RNS hub interfaces, as a JSON string.

    The Kotlin plugin used to run a second, independent Reticulum stack
    (reticulum-kt) purely so the status badge had something to report. That
    stack held two more TCP sockets to the hubs, ran its own keepalives and
    decrypted every announce on the mesh a second time. Reading the counters
    off this instance costs one GIL acquisition per poll instead.

    ``detail`` (Copy diagnostics only, never the badge poll) adds
    ``result["bridge"]`` from :func:`_bridge_detail`. It is a direct call,
    not a lane command: nothing is queued and no bridge lock is taken.
    """
    result = {
        "started": bool(_started),
        "online": False,
        "networkName": NETWORK_NAME,
        "ifacSize": 0,
        "interfaces": 0,
        "announces": 0,
        "rxBytes": 0,
        "txBytes": 0,
        # Hubs and GOs: linked to now, heard since the start.
        "links": 0,
        "peersHeard": len(_heard_peers),
        "hubs": [],
    }
    if not _started:
        return json.dumps(result)
    try:
        import RNS

        interfaces = [
            iface
            for iface in list(getattr(RNS.Transport, "interfaces", []) or [])
            if getattr(iface, "IN", False) or getattr(iface, "OUT", False)
        ]
        online = [
            iface
            for iface in interfaces
            if getattr(iface, "online", False) and not _is_silent(iface)
        ]
        result["interfaces"] = len(online)
        result["online"] = bool(online)
        ifac_sizes = [
            int(getattr(iface, "ifac_size", 0) or 0)
            for iface in interfaces
            if getattr(iface, "ifac_size", None)
        ]
        result["ifacSize"] = max(ifac_sizes) if ifac_sizes else 0
        result["rxBytes"] = sum(_bytes_in(iface) for iface in interfaces)
        result["txBytes"] = sum(int(getattr(iface, "txb", 0) or 0) for iface in interfaces)
        # Destinations learned from announces; RNS keeps no raw announce
        # counter and adding a handler would spawn a thread per announce.
        result["announces"] = len(getattr(RNS.Transport, "path_table", {}) or {})
        result["hubs"] = [_hub_summary(hub) for hub in _hub_interfaces()]
        try:
            result["links"] = len(_peer_links(sys.modules["presence_bridge"]))
        except (KeyError, AttributeError):
            pass  # the bridge is still being loaded
        try:
            from RNS.Cryptography import Provider as _crypto_provider

            result["cryptoBackend"] = _crypto_provider.backend()
        except Exception:
            pass
        with _packet_mix_lock:
            mix = sorted(
                _packet_mix.items(), key=lambda item: item[1][1], reverse=True
            )[:24]
        result["packetMix"] = [
            {"key": key, "count": count, "bytes": size} for key, (count, size) in mix
        ]
    except Exception as exc:  # noqa: BLE001 - status is best effort
        result["error"] = str(exc)
    if detail:
        try:
            result["bridge"] = _bridge_detail()
        except Exception as exc:  # noqa: BLE001 - diagnostics are best effort
            result["bridge"] = {"error": str(exc)[:160]}
    return json.dumps(result)


_TASK_LABEL_HEX = frozenset("0123456789abcdefABCDEF")
_BRIDGE_LANE_KEYS = (
    "lane",
    "queueDepth",
    "queueDepthHighWater",
    "queueMax",
    "dwellMsMax",
    "busyMsMax",
    "droppedTasks",
    "slowTaskCount",
    "completedTasks",
)


def _task_label_part_is_word(part):
    """A plain lower-case word (a command action or a reason), not an id."""
    if not part or len(part) > 40 or not ("a" <= part[0] <= "z"):
        return False
    if len(part) >= 6 and all(c in _TASK_LABEL_HEX for c in part):
        return False
    return all(("a" <= c <= "z") or c in "_-" for c in part)


def _task_label(name):
    """A lane task name without the ids some names carry.

    Names such as ``overlay-open:<reason>:<peer prefix>`` or
    ``<traffic>:<envelope id>:<peer prefix>`` hold id prefixes. Copy
    diagnostics keeps the kind, plus the second part only when it is a plain
    word (``cmd:send_reticulum_chat``, ``overlay-open:announce``).
    """
    parts = str(name or "").split(":")
    head = parts[0][:32]
    # The kind is a fixed name ("cmd", "rns-packet", "presence_announce_replay",
    # "land-state-forward-3"); anything else is replaced, not shown.
    words = head.replace("_", "-").split("-")
    if not all(
        _task_label_part_is_word(word) or (word.isdigit() and len(word) <= 3)
        for word in words
    ):
        head = "task"
    if len(parts) > 1 and _task_label_part_is_word(parts[1]):
        return f"{head}:{parts[1]}"[:48]
    return head


def _bridge_detail():
    """Read-only bridge counters for Copy diagnostics.

    Never takes ``_state_lock`` (a stall may be holding it), never imports
    presence_bridge (only reads it when start() already did) and sends
    nothing. ``_scheduler_diagnostics`` takes only its leaf stats lock.
    Lane maxima and high-water marks count since the bridge started, which
    outlives the page.
    """
    out = {}
    rns = sys.modules.get("RNS")
    start_time = (
        getattr(getattr(rns, "Transport", None), "start_time", None) if rns else None
    )
    if start_time:
        try:
            out["transportStartedAtMs"] = int(float(start_time) * 1000)
        except (TypeError, ValueError):
            pass
    pb = sys.modules.get("presence_bridge")
    if pb is None:
        return out
    now = time.monotonic()
    lanes = []
    for stats in pb._scheduler_diagnostics():
        lane = {key: stats.get(key) for key in _BRIDGE_LANE_KEYS}
        task = str(stats.get("currentTask") or "")
        started = float(stats.get("currentTaskStartedAt") or 0.0)
        if task and started > 0:
            lane["currentTask"] = _task_label(task)
            lane["runningMs"] = max(0, int((now - started) * 1000))
        busy_task = str(stats.get("busyMaxTask") or "")
        if busy_task:
            lane["busyMaxTask"] = _task_label(busy_task)
        lanes.append(lane)
    out["lanes"] = lanes
    for attr, key in (
        ("_cmd_queue_bounded", "cmdQueue"),
        ("_json_event_queue", "eventQueue"),
        ("_json_priority_event_queue", "priorityEventQueue"),
        ("_json_resp_queue", "respQueue"),
    ):
        q = getattr(pb, attr, None)
        if q is not None:
            out[key] = q.qsize()
    out["cmdQueueMax"] = getattr(pb, "_CMD_QUEUE_MAX", None)
    last = float(getattr(pb, "_rns_executor_last_loop_at", 0.0) or 0.0)
    if last > 0:
        out["executorIdleMs"] = max(0, int((now - last) * 1000))
    out["gilLagMsMax"] = float(getattr(pb, "_gil_probe_lag_ms_max", 0.0) or 0.0)
    waiters = getattr(pb, "_resource_session_provider_waiters", None)
    if waiters is not None:
        # len() is atomic under the GIL; no lock.
        out["providerPendingAuth"] = len(waiters)
    refused = getattr(pb, "_provider_refused_counts", None)
    if isinstance(refused, dict):
        out["providerRefused"] = {
            str(k): int(v or 0) for k, v in dict(refused).items()
        }
    out["jsonOutDrops"] = int(getattr(pb, "_audio_drops_json_out", 0) or 0)
    out["callAudioIo"] = _json_audio_detail()
    out["callPriority"] = _call_priority_detail()
    out["gcallControl"] = _gcall_control_detail()
    _bridge_detail_process(out, pb, rns)
    try:
        out["hubs"] = [_hub_detail(hub) for hub in _hub_interfaces()]
    except Exception:  # noqa: BLE001 - costs this key only
        pass
    return out


def _hub_state(hub):
    if _network_paused:
        return "paused"
    if (
        getattr(hub, "online", False)
        and getattr(hub, "_qortal_connected_at", None) is not None
    ):
        return "silent" if _is_silent(hub) else "online"
    return "turned away" if _turns_away(hub) else "offline"


def _hub_summary(hub):
    """A hub in the connections of the status badge. No address."""
    return {
        "name": str(getattr(hub, "name", "") or "hub")[:64],
        "state": _hub_state(hub),
        # Hubs and GOs whose announces came first over this one.
        "peersHeard": int(getattr(hub, "_qortal_peers_heard", 0)),
    }


def _hub_detail(hub):
    """One hub's connection for Copy diagnostics: how long it has been up or
    down, what went over it, and how the one before ended. Only the hub's name
    in GO's own list (APP_HUBS), no address."""
    now = time.monotonic()

    def ago(at):
        return max(0, int((now - at) * 1000))

    out = _hub_summary(hub)
    connected_at = getattr(hub, "_qortal_connected_at", None)
    if out["state"] in ("online", "silent") and connected_at is not None:
        out["forMs"] = ago(connected_at)
        rx = _bytes_in(hub) - int(getattr(hub, "_qortal_connected_rxb", 0))
        out["rx"] = max(0, rx)
        out["tx"] = max(
            0, int(getattr(hub, "txb", 0)) - int(getattr(hub, "_qortal_connected_txb", 0))
        )
        sock = getattr(hub, "socket", None)
        raw = _received_bytes(sock)
        if raw is not None:
            out["rxRaw"] = raw
        state = _connection_state(sock)
        if state is not None and (raw or rx > 0):
            out["lastDataMs"] = state[2]
        out["unsent"] = _backlog(hub, sock)
        # What the hub said of itself; before Reticulum 1.6 they say nothing.
        version = getattr(hub, "remote_vers", None)
        if version:
            out["version"] = ".".join(str(part) for part in version[:4])
            asked = {"dst_cost": hub.remote_dst_cost, "pr_cost": hub.remote_pr_cost}
            out["asksTooMuch"] = not _is_worth(asked)
    elif out["state"] != "paused":
        since = getattr(hub, "_qortal_offline_since", None)
        if since is not None:
            out["forMs"] = ago(since)
    out["silentRedials"] = int(getattr(hub, "_qortal_silent_dials", 0))
    out["youngEnds"] = int(getattr(hub, "_qortal_young_ends", 0))
    ended = getattr(hub, "_qortal_last_end", None)
    if ended:
        out["lastEnd"] = {
            "how": ended[0],
            "afterMs": int(ended[1] * 1000),
            "agoMs": ago(ended[2]),
        }
    failed = getattr(hub, "_qortal_last_dial_failed", None)
    if failed:
        out["lastDialFailed"] = {"why": failed[0], "agoMs": ago(failed[1])}
    return out


def _bridge_detail_process(out, pb, rns):
    """Thread, link, queue, fd and CPU counters for Copy diagnostics.

    Each read is lock-free and on its own: a failure costs its key only. The
    /proc reads happen here, so only when diagnostics are copied.
    """
    try:
        out["threadCount"] = threading.active_count()
    except Exception:
        pass
    try:
        out["outQueue"] = _out_queue.qsize()
        out["outQueueHighWater"] = int(_out_queue_high_water)
        out["outQueueDrops"] = int(_out_queue_drops)
    except Exception:
        pass
    try:
        out["openFds"] = len(os.listdir("/proc/self/fd"))
    except Exception:
        pass
    try:
        cpu = _process_cpu_detail()
        if cpu:
            out.update(cpu)
    except Exception:
        pass
    try:
        links = _bridge_link_counts(pb, rns)
        if links:
            out["links"] = links
    except Exception:
        pass
    try:
        out["rejectedResourceWatchdogs"] = _rejected_resource_watchdogs(rns)
    except Exception:
        pass
    try:
        refused = getattr(pb, "_provider_refused_by_busy_kind", None)
        if isinstance(refused, dict):
            out["providerRefusedByBusyKind"] = {
                str(k)[:48]: int(v or 0) for k, v in list(refused.items())[:32]
            }
    except Exception:
        pass


def _process_cpu_detail():
    """Process CPU ticks (utime+stime) in total and since the last read."""
    global _process_cpu_prev
    with open("/proc/self/stat", "rb") as fh:
        raw = fh.read().decode("ascii", "replace")
    # comm may contain spaces; the fields after the closing paren are stable.
    rest = raw[raw.rfind(")") + 2 :].split()
    ticks = int(rest[11]) + int(rest[12])
    try:
        hz = int(os.sysconf("SC_CLK_TCK")) or 100
    except (ValueError, OSError, AttributeError):
        hz = 100
    now = time.monotonic()
    result = {"processCpuMs": int(ticks * 1000 / hz)}
    prev = _process_cpu_prev
    _process_cpu_prev = (ticks, now)
    if prev is not None and now > prev[1]:
        result["processCpuDeltaMs"] = int(max(0, ticks - prev[0]) * 1000 / hz)
        result["processCpuWindowMs"] = int((now - prev[1]) * 1000)
    return result


def _bridge_link_counts(pb, rns):
    """Open links by kind; resource sessions by direction and lane."""
    links = {}
    for attr, key in (
        ("_overlay_links_by_id", "overlay"),
        ("_audio_links_by_id", "audio"),
        ("_pending_inbound_classify_link_ids", "inboundHandshakes"),
    ):
        value = getattr(pb, attr, None)
        if value is not None:
            links[key] = len(value)
    files = getattr(pb, "_qchat_file_links_by_id", None)
    if files is not None:
        sessions = {}
        other = 0
        # list() copies the values in one step under the GIL; no lock.
        for state in list(files.values()):
            if not isinstance(state, dict):
                continue
            if state.get("manager_kind") != "resource_session":
                other += 1
                continue
            direction = "in" if state.get("incoming") is True else "out"
            lane = str(state.get("sessionLane") or "none").strip().lower()[:16]
            if not lane.replace("_", "").replace("-", "").isalnum():
                lane = "other"
            key = f"{direction}:{lane}"
            sessions[key] = sessions.get(key, 0) + 1
        links["resourceSessions"] = sessions
        links["fileLinks"] = other
    transport = getattr(rns, "Transport", None) if rns else None
    if transport is not None:
        for attr, key in (("active_links", "rnsActive"), ("pending_links", "rnsPending")):
            value = getattr(transport, attr, None)
            if value is not None:
                links[key] = len(value)
    return links


def _rejected_resource_watchdogs(rns):
    """Threads still running the watchdog of a Resource that was rejected.

    In RNS 1.3.4 such a watchdog spun forever; this counts any left.
    """
    resource_cls = getattr(rns, "Resource", None) if rns else None
    if not isinstance(resource_cls, type):
        return 0
    rejected = getattr(resource_cls, "REJECTED", None)
    if rejected is None:
        return 0
    count = 0
    for thread in threading.enumerate():
        owner = getattr(getattr(thread, "_target", None), "__self__", None)
        if isinstance(owner, resource_cls) and getattr(owner, "status", None) == rejected:
            count += 1
    return count


def _log_host(message):
    try:
        sys.stderr.write(f"[presence_host] {message}\n")
        sys.stderr.flush()
    except Exception:
        pass


def _detach_for_pause(interface):
    """Close one hub socket and keep its reconnect loop from reopening it.

    A young one is only laid aside until it is old (_HUB_YOUNG_SECONDS): GO may
    well be opened again in that time, and closed again.
    """
    # detach() only sets `detached` when a socket exists; an interface that is
    # between reconnect attempts has none and would redial otherwise.
    interface.detached = True
    interface._qortal_offline_since = None  # until the next dial it is not looked for
    connected_at = getattr(interface, "_qortal_connected_at", None)
    sock = getattr(interface, "socket", None)
    if (
        sock is not None
        and connected_at is not None
        and time.monotonic() - connected_at < _HUB_YOUNG_SECONDS
    ):
        interface.online = False
        _forget_socket(interface, sock)
        interface.socket = None
        interface._qortal_connected_at = None
        _lay_aside(sock)
        _close_when_old(sock, connected_at)
        return
    try:
        interface.detach()
    except Exception as exc:  # noqa: BLE001 - best effort, the flag holds
        _log_host(f"detach failed for {interface}: {exc}")


def _bytes_in(hub):
    """All that came in over a hub: RNS counts what it has no use for apart."""
    return int(getattr(hub, "rxb", 0) or 0) + int(getattr(hub, "frxb", 0) or 0)


def _generation_of(interface):
    """What a dial of ``interface`` belongs to. A pause or resume ends those of
    every hub, a redial only those of its own: a hub that was left alone must
    not lose the connection that just came up, as nobody would dial it again.
    """
    return _network_generation, getattr(interface, "_qortal_redials", 0)


def _is_stale(interface, generation):
    if getattr(interface, "_qortal_left", False):  # _leave_found_hub
        return True
    return _network_paused or generation != _generation_of(interface)


def _begin_redial(interface):
    """Make every dial of ``interface`` under way stale; hold _lock."""
    interface._qortal_redials = getattr(interface, "_qortal_redials", 0) + 1
    return _generation_of(interface)


def _interface_lock(interface):
    """Per-interface lock that keeps one hub dial at a time."""
    with _lock:
        lock = getattr(interface, "_qortal_connect_lock", None)
        if lock is None:
            lock = threading.Lock()
            interface._qortal_connect_lock = lock
        return lock


def _note_connection_end(interface, replaced=False):
    """A hub connection has ended. Returns how many in a row have ended young,
    this one included (0: it did not, or none had come up).

    ``_qortal_refused``: those that ended before anything came in. A hub does
    that to addresses it has had enough of (_HUB_YOUNG_SECONDS). ``replaced``:
    GO itself ends this one, which says nothing about the hub.
    """
    connected_at = getattr(interface, "_qortal_connected_at", None)
    interface._qortal_connected_at = None
    how = getattr(interface, "_qortal_ended_how", None)
    interface._qortal_ended_how = None
    if connected_at is None:
        return 0
    now = time.monotonic()
    interface._qortal_offline_since = now
    interface._qortal_last_end = (
        "replaced" if replaced else how or "closed",
        now - connected_at,
        now,
    )
    if _bytes_in(interface) != getattr(interface, "_qortal_connected_rxb", 0):
        interface._qortal_refused = 0
    elif not replaced:
        interface._qortal_refused = getattr(interface, "_qortal_refused", 0) + 1
    if time.monotonic() - connected_at >= _HUB_YOUNG_SECONDS:
        interface._qortal_young_ends = 0
    elif not replaced:
        if how == "closed by the hub":
            _note_short_end(interface)
        else:
            # The hub may have seen this one end as well.
            cut = getattr(interface, "_qortal_cut_short", ())
            interface._qortal_cut_short = (*cut, now)[-_SOON_SHORT_ENDS:]
        interface._qortal_young_ends = getattr(interface, "_qortal_young_ends", 0) + 1
        return interface._qortal_young_ends
    return 0


def _settle_seconds(interface):
    """How long a new connection has to last before others are given up for it.

    A network that is not quite up, a proxy on the way, or a hub that has had
    enough takes a connection and drops it: a round trip later that is known.
    """
    dial_seconds = getattr(interface, "_qortal_dial_seconds", 0.0)
    return min(_SETTLE_MAX_SECONDS, max(_SETTLE_MIN_SECONDS, 1.5 * dial_seconds))


def _is_settled(interface):
    if not getattr(interface, "online", False) or _is_silent(interface):
        return False
    since = getattr(interface, "_qortal_connected_at", None)
    if since is None:
        return getattr(interface, "_qortal_dialling", None) is None
    if _bytes_in(interface) != getattr(interface, "_qortal_connected_rxb", 0):
        return True
    return time.monotonic() - since >= _settle_seconds(interface)


def _any_is_online():
    return any(
        getattr(hub, "online", False) and not _is_silent(hub)
        for hub in _hub_interfaces()
    )


def _another_is_up(interface):
    """Whether GO has a hub besides ``interface``, and not only for a moment."""
    return any(
        other is not interface and _is_settled(other) for other in _hub_interfaces()
    )


def _wait_while_another_is_up(interface, seconds, generation):
    """Leave a hub alone for a while, unless GO needs it."""
    until = time.monotonic() + seconds
    while not _is_stale(interface, generation) and _another_is_up(interface):
        left = until - time.monotonic()
        if left <= 0.0 or interface.online or interface.detached:
            return
        time.sleep(min(left, _PATIENCE_STEP_SECONDS))


def _end_reconnect(interface):
    """End a reconnect loop, unless its connection is gone again already.

    The I/O loop asks for a reconnect when a connection closes, but not while
    one is under way. So the one under way goes on, or nobody would dial this
    hub until the next switch of network.
    """
    with _lock:
        if not interface.online:
            return False
        interface.reconnecting = False
        return True


def _is_closed(sock):
    try:
        return sock is None or sock.fileno() < 0
    except Exception:  # noqa: BLE001 - not a socket that can tell
        return False


def _connect_current(interface, generation, initial=False, urgent=False, ready=None):
    """Dial ``interface`` for ``generation``; returns its socket or None.

    A reattach thread or reconnect loop from an earlier pause/resume can still
    be dialling (DNS has no time-out, TCP waits 5 s) when a newer one starts,
    and connect() overwrites interface.socket. The lock keeps one dial at a
    time, and a dial that finishes stale closes only the socket it opened, so
    it can neither leak the newer socket nor detach the live connection.
    Raises like connect() when ``initial`` is False. ``urgent``: a call waits
    for it, see _dial_for_call. ``ready``: a new connection to the hub that is
    up already, and when its dial began.
    """
    with _interface_lock(interface):
        if _is_stale(interface, generation):
            _close_ready(ready)
            return None
        if getattr(interface, "online", False) and not _is_closed(interface.socket):
            # Another dial was quicker.
            _close_ready(ready)
            return interface.socket
        # A socket stays on the network it was dialled on, so it counts when
        # the dial began: a switch may have come while it was under way.
        began = time.monotonic()
        interface._qortal_dialling = began
        if getattr(interface, "_qortal_offline_since", None) is None:
            interface._qortal_offline_since = began
        try:
            sock = _dial(interface, generation, initial, urgent, began, ready)
        finally:
            interface._qortal_dialling = None
        if sock is not None:
            _announce_when_up(interface)
        return sock


def _close_ready(ready):
    if ready is not None:
        _close_when_old(ready[0], time.monotonic())


def _empty_buffers(interface):
    """What the last connection leaves behind doesn't belong to the next one: half
    a packet, a pause in reading, and the time since something could be sent
    (RNS closes a connection that has waited for that for 12 s)."""
    from RNS.Interfaces.BackboneInterface import BackboneInterface

    interface.receive_buffer.reset()
    BackboneInterface._dp_ec_reset(interface)
    interface.dp_ingress_gated, interface.dp_ingress_hold = False, None


def _dial(interface, generation, initial, urgent, began, ready=None):
    """The dial of _connect_current, which holds the interface lock."""
    dialled = None  # connect() has to do it
    _empty_buffers(interface)
    if ready is not None:
        began = ready[1]
        dialled = _adopt(interface, ready[0])
    if urgent and not dialled:
        dialled = _dial_for_call(interface, lambda: _is_stale(interface, generation))
    if dialled is False:
        return None
    if dialled is None:
        if _is_stale(interface, generation):
            return None
        try:
            # Not connect(initial=True): it keeps to itself why it failed.
            if not interface.connect(initial=False):
                return None
        except Exception as exc:
            # Also when the I/O loop closed the new connection under the
            # last steps of connect(), which leave it ``online``.
            if _is_closed(interface.socket):
                if interface.online:
                    _note_gone_at_once(interface)
                interface.online = False
            _note_dial_failed(interface, exc)
            if initial:
                _log_host(f"no connection to {interface}: {exc}")
                return None
            raise
    sock = interface.socket
    interface._qortal_dialed_at = began
    if _is_stale(interface, generation):
        _drop_stale_socket(interface, sock)
        return None
    if _is_closed(sock):
        # Gone already: the I/O loop closed it, and connect() can set
        # ``online`` after that.
        interface.online = False
        _note_gone_at_once(interface)
        return None
    _never_block(sock)
    _remember_address(interface, sock)
    interface._qortal_connected_at = time.monotonic()
    interface._qortal_connected_rxb = _bytes_in(interface)
    interface._qortal_connected_txb = getattr(interface, "txb", 0)
    interface._qortal_dial_seconds = interface._qortal_connected_at - began
    if urgent:
        _log_host(
            f"dialled {interface} in {interface._qortal_dial_seconds * 1000:.0f} ms "
            f"how={dialled or 'connect'}"
        )
    # RNS takes a hub out of use for good when something is sent just as its
    # connection ends (teardown); every GO hub interface goes both ways.
    interface.IN = interface.OUT = True
    # No link can have come up over the new connection yet.
    interface._qortal_dead_links = _links_over(interface)
    interface._qortal_dial_failed = False
    interface._qortal_offline_since = None
    _note_young_connection(interface)
    return sock


def _note_dial_failed(interface, exc):
    """Why a hub could not be dialled, in a word for Copy diagnostics."""
    import errno
    import socket

    code = getattr(exc, "errno", None)
    if isinstance(exc, socket.gaierror):
        why = "name not found"
    elif isinstance(exc, ConnectionRefusedError):
        why = "refused"
    elif isinstance(exc, TimeoutError):  # socket.timeout, ETIMEDOUT
        why = "no answer"
    elif code in (errno.ENETUNREACH, errno.EHOSTUNREACH, errno.ENETDOWN):
        why = "no route"
    elif isinstance(exc, InterruptedError):
        return  # a newer dial took over
    elif code == errno.EBADF:
        why = "closed at once"  # by the hub, before connect() was through
    else:
        why = errno.errorcode.get(code) or type(exc).__name__
    interface._qortal_last_dial_failed = (why, time.monotonic())


def _never_block(sock):
    """One I/O thread serves every hub: a send that waits, for a hub that takes
    no more data, would stop them all."""
    try:
        sock.setblocking(False)
    except Exception:  # noqa: BLE001 - closed
        pass


def _being_dialled(interface):
    """Whether a dial of ``interface`` is under way and may still end soon."""
    began = getattr(interface, "_qortal_dialling", None)
    return began is not None and time.monotonic() - began < _CALL_SLOW_DIAL_SECONDS


def _remember_address(interface, sock):
    try:
        interface._qortal_address = (sock.family, sock.getpeername())
    except Exception:  # noqa: BLE001 - the next dial asks DNS, as always
        pass


def _dial_for_call(interface, overtaken):
    """Dial a hub while a call waits for it; returns how, False, or None for a
    hub without a name (connect() has to do it).

    First where it was last reached, without DNS: Android repeats an unanswered
    DNS query after 5 s, and strict private DNS first has to reach its own
    server, so one lost packet on a network that just came up would keep the
    call silent that long. Then with DNS, which is not waited for long either:
    a dial holds the interface lock, and the next switch of network could not
    dial until it is over. It gives up when ``overtaken``.
    """
    known = getattr(interface, "_qortal_address", None)
    if known is not None and _dial_address(
        interface, *known, _KNOWN_ADDRESS_TIMEOUT_SECONDS, overtaken
    ):
        return "known"
    if not getattr(interface, "target_ip", None):
        return None
    found = _look_up(interface, overtaken)
    if not found:
        return False
    import socket

    family = socket.AF_INET6 if getattr(interface, "prefer_ipv6", False) else socket.AF_INET
    entry = next((entry for entry in found if entry[0] == family), found[0])
    if _dial_address(interface, entry[0], entry[4], _CALL_CONNECT_SECONDS, overtaken):
        return "dns"
    return False


def _dial_address(interface, family, address, seconds, overtaken):
    try:
        sock = _connect_asking_again(
            family, address, seconds=seconds, overtaken=overtaken
        )
    except Exception as exc:  # noqa: BLE001 - no answer
        _log_host(f"{interface} does not answer at {address[0]}: {exc}")
        _note_dial_failed(interface, exc)
        return False
    return _adopt(interface, sock)


def _adopt(interface, sock):
    """The steps of BackboneClientInterface.connect() with a connected socket."""
    try:
        import RNS
        from RNS.Interfaces.BackboneInterface import BackboneInterface

        interface.socket = sock
        interface.set_timeouts_linux()
        interface.wants_tunnel = True
        interface.remote_transport = None
        interface.synthesis_received = False
        BackboneInterface.add_client_socket(sock, interface)
        RNS.Transport.synthesize_tunnel(interface)
        interface.online = True
        interface.never_connected = False
        return "ready"
    except Exception as exc:  # noqa: BLE001 - gone again already
        _log_host(f"new connection of {interface} is gone: {exc}")
        _forget_socket(interface, sock)
        interface.online = False
        if interface.socket is sock:
            interface.socket = None
        _close_quietly(sock)
        return None


def _connect_asking_again(family, address, starts=None, seconds=None, overtaken=None):
    """A connected socket; raises when there is none in time.

    A network that just came up often loses the first packet, and TCP repeats
    it only after 1 s. So it is asked again a little later, on a socket of its
    own, and the first one that connects is used.
    """
    import select
    import socket

    began = time.monotonic()
    starts = list(starts or _KNOWN_ADDRESS_STARTS)
    seconds = seconds or _KNOWN_ADDRESS_TIMEOUT_SECONDS
    poller = select.poll()
    asked = {}
    error = None
    try:
        while True:
            if overtaken is not None and overtaken():
                raise InterruptedError("a newer dial takes over")
            elapsed = time.monotonic() - began
            if elapsed >= seconds:
                raise error or socket.timeout("timed out")
            if starts and elapsed >= starts[0]:
                starts.pop(0)
                sock = socket.socket(family, socket.SOCK_STREAM)
                asked[sock.fileno()] = sock
                sock.setblocking(False)
                sock.setsockopt(socket.IPPROTO_TCP, socket.TCP_NODELAY, 1)
                poller.register(sock, select.POLLOUT)
                try:
                    sock.connect(address)
                except BlockingIOError:
                    pass
            wait = max(0.0, min(starts[0] if starts else seconds, seconds) - elapsed)
            if overtaken is not None:
                wait = min(wait, _OVERTAKEN_SECONDS)
            for fileno, _event in poller.poll(wait * 1000):
                sock = asked.pop(fileno)
                poller.unregister(fileno)
                code = sock.getsockopt(socket.SOL_SOCKET, socket.SO_ERROR)
                if code == 0:
                    return sock
                sock.close()
                error = OSError(code, os.strerror(code))
            if error is not None and not asked:
                raise error  # refused: no use in asking again at once
    finally:
        for sock in asked.values():
            if _is_connected(sock):
                _close_when_old(sock, time.monotonic())
            else:
                _close_quietly(sock)  # the hub never gets to see it


def _is_connected(sock):
    import socket

    try:
        return sock.getsockopt(socket.IPPROTO_TCP, socket.TCP_INFO, 1)[0] == 1
    except Exception:  # noqa: BLE001 - closed, or not a socket that can tell
        return False


def _look_up(interface, overtaken):
    """What DNS says about ``interface``'s hub, without waiting long for it."""
    found = []

    def ask():
        import socket

        try:
            entries = socket.getaddrinfo(
                interface.target_ip, interface.target_port, proto=socket.IPPROTO_TCP
            )
            found.extend(_usable_addresses(interface, entries))
        except Exception:  # noqa: BLE001 - not found
            pass

    lookup = threading.Thread(target=ask, name="presence-host-dns", daemon=True)
    lookup.start()
    until = time.monotonic() + _CALL_DNS_SECONDS
    while lookup.is_alive() and not overtaken():
        left = until - time.monotonic()
        if left <= 0.0:
            break
        lookup.join(min(left, _OVERTAKEN_SECONDS))
    return [] if overtaken() else list(found)


def _forget_socket(interface, sock):
    """Take ``sock`` out of the Backbone I/O loop; it stays open."""
    if sock is None:
        return
    try:
        from RNS.Interfaces.BackboneInterface import BackboneInterface

        fileno = sock.fileno()
        if fileno < 0:
            return
        filenos = BackboneInterface.spawned_interface_filenos
        if filenos.get(fileno) is interface:
            filenos.pop(fileno, None)
        # Whatever the table says: ``sock`` is open, so the number is its own.
        BackboneInterface.deregister_fileno(fileno)
    except Exception:
        pass


def _close_quietly(sock):
    if sock is None:
        return
    try:
        sock.close()
    except Exception:
        pass


# RNS hubs (1.5, BackboneInterface.FAST_FLAP_*) count the connections of an
# address that end within 20 s, and after the sixth they take no more from it
# for 12 hours. On mobile data many phones share one address. So a connection
# that GO replaces is not closed before it is this old, and a hub that ends one
# after the other is dialled less and less (reconnect).
_HUB_YOUNG_SECONDS = 22.0
_PATIENCE_STEP_SECONDS = 2.0
_SETTLE_MIN_SECONDS = 0.1
_SETTLE_MAX_SECONDS = 0.3


def _close_when_old(sock, connected_at, drop=False):
    """Close a hub connection that is not used any more; a young one later.

    ``drop``: what is still to be sent is not: it is old voice by now, and would
    go out first when the network is back.
    """
    if sock is None:
        return
    close = _drop_quietly if drop else _close_quietly
    left = 0.0
    if connected_at is not None:
        left = connected_at + _HUB_YOUNG_SECONDS - time.monotonic()
    if left <= 0.0:
        close(sock)
        return
    timer = threading.Timer(left, close, args=(sock,))
    timer.daemon = True
    timer.start()


def _lay_aside(sock):
    """Let the hub send next to nothing more over ``sock``, which nobody reads:
    Android may stop GO before the time to close it has come."""
    import socket

    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 1)  # the least
    except Exception:  # noqa: BLE001 - closed already
        pass


# Android ends GO without a word, and the connections that have just come up
# with it. So what a hub has seen end too early is kept from one start to the
# next, as long as the hub keeps it. From the third on, GO dials that hub only
# once it has been running for a while. One of them is still dialled at once, so
# that GO is not alone for so long, but none that has seen the most it takes.
_SHORT_ENDS_FILE = "hub_short_connections.json"
_SHORT_ENDS_KEPT_SECONDS = 12 * 3600.0
_SHORT_ENDS_BEFORE_WAIT = 3
_SHORT_ENDS_MOST = 5
_short_ends = {}  # hub name -> [how many, when the last one ended]
# (hub name, when it came up, the same on the monotonic clock)
_young_connections = []
_short_ends_lock = threading.Lock()
_short_ends_changed = threading.Event()
_running_since = float("-inf")
_dialled_at_start = False


def _count_short_end(name, at):
    """Hold _short_ends_lock."""
    count, last = _short_ends.get(name, (0, 0.0))
    if at - last > _SHORT_ENDS_KEPT_SECONDS:
        count = 0
    _short_ends[name] = [count + 1, at]


def _read_short_ends(config_dir):
    """At the start of GO: what the hubs have seen of the starts before."""
    global _running_since, _dialled_at_start
    _running_since, _dialled_at_start = time.monotonic(), False
    now = time.time()
    with _short_ends_lock:
        _short_ends.clear()
        del _young_connections[:]
        try:
            with open(
                os.path.join(config_dir, _SHORT_ENDS_FILE), encoding="utf-8"
            ) as fh:
                saved = json.load(fh)
            for name, (count, last) in saved["ended"].items():
                last = min(float(last), now)  # the clock may have been wrong
                if now - last <= _SHORT_ENDS_KEPT_SECONDS:
                    _short_ends[name] = [int(count), last]
            for name, came_up in saved["young"]:
                # Not old when GO was ended, and so was the connection.
                if now - came_up <= _SHORT_ENDS_KEPT_SECONDS:
                    _count_short_end(name, min(float(came_up), now))
        except (OSError, ValueError, TypeError, KeyError, AttributeError):
            pass


def _save_short_ends():
    """Take out what is old by now and save the rest. Returns how long until
    the next one is old, None without any."""
    now = time.monotonic()
    with _short_ends_lock:
        _young_connections[:] = [
            young for young in _young_connections if now - young[2] < _HUB_YOUNG_SECONDS
        ]
        saved = json.dumps(
            {"ended": _short_ends, "young": [young[:2] for young in _young_connections]}
        )
        left = [_HUB_YOUNG_SECONDS - (now - young[2]) for young in _young_connections]
    folder = os.environ.get("QORTAL_RETICULUM_CONFIG_DIR")
    if folder:
        path = os.path.join(folder, _SHORT_ENDS_FILE)
        try:
            with open(path + ".new", "w", encoding="utf-8") as fh:
                fh.write(saved)
            os.replace(path + ".new", path)
        except OSError as exc:
            _log_host(f"short hub connections not saved: {exc}")
    return min(left, default=None)


def _keep_short_ends():
    """The dials do not wait for the file, a call may wait for them."""
    while True:
        left = _save_short_ends()
        _short_ends_changed.wait(None if left is None else left + 0.1)
        _short_ends_changed.clear()


def _note_young_connection(interface):
    """A connection has come up; until it is old it must not end."""
    young = (str(getattr(interface, "name", "")), time.time(), time.monotonic())
    interface._qortal_young = young
    with _short_ends_lock:
        _young_connections.append(young)
    _short_ends_changed.set()


def _note_short_end(interface):
    """The hub has ended it before that."""
    young = getattr(interface, "_qortal_young", None)
    with _short_ends_lock:
        if young not in _young_connections:
            return
        _young_connections.remove(young)
        _count_short_end(young[0], time.time())
    _short_ends_changed.set()


def _note_gone_at_once(interface):
    """The hub has ended it before connect() was through."""
    _note_young_connection(interface)
    _note_short_end(interface)


def _wait_at_start(interface):
    """How long the first dial of ``interface`` waits."""
    global _dialled_at_start
    with _short_ends_lock:
        count, last = _short_ends.get(str(getattr(interface, "name", "")), (0, 0.0))
        if time.time() - last > _SHORT_ENDS_KEPT_SECONDS:
            count = 0
        if count < _SHORT_ENDS_BEFORE_WAIT or (
            count < _SHORT_ENDS_MOST and not _dialled_at_start
        ):
            _dialled_at_start = True
            return 0.0
    return max(0.0, _running_since + _HUB_YOUNG_SECONDS - time.monotonic())


def _drop_quietly(sock):
    import socket
    import struct

    try:
        sock.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
    except Exception:  # noqa: BLE001 - closed already
        pass
    _close_quietly(sock)


def _drop_stale_socket(interface, sock):
    """Close ``sock``, which a stale dial opened; hold the interface lock."""
    if sock is None:
        return
    _forget_socket(interface, sock)
    if interface.socket is sock:
        # A newer resume owns the interface and dials it next, or will.
        interface.online = False
        interface.socket = None
        if _network_paused:
            interface.detached = True
            _lay_aside(sock)
    _close_when_old(sock, time.monotonic())


def _hub_interfaces():
    import RNS

    return [
        interface
        for interface in list(getattr(RNS.Transport, "interfaces", []) or [])
        if getattr(interface, "initiator", False)
    ]


def _ready_path(destination_hash):
    """Before a link to ``destination_hash`` is asked for in a call.

    The request leaves on the hub that the path uses, which need not be the hub
    of the link before; RNS drops it without a word when that hub is offline,
    and the link costs its 12 s establish time-out. So wait for a hub that is
    being dialled, and forget a path over one that is not: the bridge then
    asks the other hubs for one.
    """
    import RNS

    interface = RNS.Transport.next_hop_interface(destination_hash)
    if interface is None or not getattr(interface, "initiator", False):
        return
    deadline = time.monotonic() + _PATH_HUB_WAIT_SECONDS
    while time.monotonic() < deadline:
        if not _being_dialled(interface):
            if getattr(interface, "online", False):
                return
            if _another_is_up(interface) or not _any_is_online():
                break
        time.sleep(0.02)
    if not getattr(interface, "online", False) and _another_is_up(interface):
        _forget_path_over(interface, destination_hash)
        _log_host(f"path over {interface}, which is offline: asking for another")


def _install_call_link_opening(pb):
    """Hook how the bridge opens the audio link of a call. Idempotent."""
    path = getattr(pb, "_ensure_call_media_path", None)
    if path is not None and not getattr(path, _CALL_LINK_HOOK_FLAG, False):

        def _ensure_call_media_path(peer_hash, destination_hash, *args, **kwargs):
            # Not for the audio frames that go without a link: they never wait.
            if kwargs.get("allow_wait", True):
                try:
                    _ready_path(destination_hash)
                except Exception as exc:  # noqa: BLE001 - as without the hook
                    _log_host(f"path check failed: {exc}")
            return path(peer_hash, destination_hash, *args, **kwargs)

        setattr(_ensure_call_media_path, _CALL_LINK_HOOK_FLAG, True)
        _ensure_call_media_path.__wrapped__ = path
        pb._ensure_call_media_path = _ensure_call_media_path

    configure = getattr(pb, "configure_audio_link", None)
    if configure is not None and not getattr(configure, _CALL_LINK_HOOK_FLAG, False):

        def configure_audio_link(link, link_id, *args, **kwargs):
            result = configure(link, link_id, *args, **kwargs)
            try:
                _start_call_watch()
            except Exception as exc:  # noqa: BLE001 - the link itself is up
                _log_host(f"watching the hub connections failed: {exc}")
            return result

        setattr(configure_audio_link, _CALL_LINK_HOOK_FLAG, True)
        configure_audio_link.__wrapped__ = configure
        pb.configure_audio_link = configure_audio_link

    timeout = getattr(pb, "_schedule_audio_link_establish_timeout", None)
    if timeout is not None and not getattr(timeout, _CALL_LINK_HOOK_FLAG, False):

        def _schedule_audio_link_establish_timeout(link_id):
            timeout(link_id)
            try:
                _start_call_watch()
                _ask_again_soon(pb, link_id)
            except Exception as exc:  # noqa: BLE001 - the 12 s time-out is set
                _log_host(f"link retry failed: {exc}")

        setattr(_schedule_audio_link_establish_timeout, _CALL_LINK_HOOK_FLAG, True)
        _schedule_audio_link_establish_timeout.__wrapped__ = timeout
        pb._schedule_audio_link_establish_timeout = _schedule_audio_link_establish_timeout


def _ask_again_soon(pb, link_id):
    """Right after a switch, do not wait 12 s for a link request that got lost.

    How long the answer may take grows with each try and with the time the hub
    took to answer on this network.
    """
    import RNS

    state = pb.get_audio_link_state(link_id)
    if state is None or state.get("incoming") is True:
        return
    peer = bytes.fromhex(str(state.get("peerPresenceHash") or ""))
    interface = RNS.Transport.next_hop_interface(peer)
    # Or any other: a path may lead over one that is still stuck from before.
    if interface is None or not any(
        _call_redial_is_recent(hub) for hub in [interface] + _hub_interfaces()
    ):
        return
    attempt = max(1, int(state.get("open_attempt") or 1))
    wait = attempt * max(
        _CALL_LINK_SECONDS,
        _CALL_LINK_DIALS * getattr(interface, "_qortal_dial_seconds", 0.0),
    )
    if wait >= pb._AUDIO_LINK_ESTABLISH_TIMEOUT_SECONDS:
        return

    def unanswered():
        current = pb.get_audio_link_state(link_id)
        return (
            current is not None
            and current.get("established") is not True
            and getattr(current.get("link"), "status", None) == RNS.Link.PENDING
        )

    def give_up():
        if not unanswered():
            return
        _log_host(f"no answer to a link request in {wait:.1f} s, asking again")
        # RNS expires the path of a link that never came up as well, but only
        # after the next request has left on it.
        _forget_path_over(interface, peer)
        key = state["peerPresenceHash"]
        pb._handle_audio_link_establish_timeout(link_id)  # as its own timer does
        pb._cancel_audio_link_retry_timer(key)
        pb._schedule_audio_link_retry(key, "network_back", immediate=True)

    def fire():
        if unanswered():
            pb._enqueue_scheduler_task(
                "audio-control", "audio-link-establish-timeout", give_up
            )

    timer = threading.Timer(wait, fire)
    timer.daemon = True
    timer.start()


def _ask_for_path(interface, peer):
    """Whoever waits for a path (up to 3 s) asked for it once, maybe while no
    hub was up."""
    import RNS

    try:
        if not RNS.Transport.has_path(peer):
            RNS.Transport.request_path(peer, on_interface=interface)
    except Exception as exc:  # noqa: BLE001 - the next open asks as well
        _log_host(f"asking for a path failed: {exc}")


def _ask_for_call_links(interface):
    """``interface`` is back: the tries made without a hub do not count.

    The bridge gives up after four and waits 1-20 s between them; after a
    longer outage a call would stay silent on a network that works.
    """
    try:
        import presence_bridge as pb

        for peer in _call_peers():
            _ask_for_path(interface, bytes.fromhex(peer))
            with pb._state_lock:
                desired = pb._audio_link_desired_by_peer_hash.get(peer)
                if desired is not None:
                    desired["attempts"] = 0
                    desired["retry_delay"] = pb._AUDIO_LINK_RETRY_MIN_SECONDS
                    desired["max_attempts_emitted"] = False
            # Not when the page wants none, or one is up or under way.
            pb._cancel_audio_link_retry_timer(peer)
            pb._schedule_audio_link_retry(peer, "network_back", immediate=True)
    except Exception as exc:  # noqa: BLE001 - the bridge's own tries go on
        _log_host(f"asking for a call's link failed: {exc}")


def _links_over(interface, unrouted=True):
    """The RNS links, open or still being asked for, that use ``interface``.

    A link this phone asked for has no interface until its proof is back; the
    request left on the one its path uses. With no path it went out on all of
    them, so it counts for each (with ``unrouted``).
    """
    import RNS

    links = list(getattr(RNS.Transport, "active_links", []) or [])
    links += list(getattr(RNS.Transport, "pending_links", []) or [])
    found = []
    for link in links:
        over = getattr(link, "attached_interface", None)
        if over is None:
            try:
                over = RNS.Transport.next_hop_interface(link.destination.hash)
            except Exception:  # noqa: BLE001 - no destination: as without a path
                over = None
        if over is interface or (over is None and unrouted):
            found.append(link)
    return found


def _tell_peers_link_closes(links):
    """Send LINKCLOSE on ``links`` while their old connection still may work.

    Only the packet: the links stay open on this phone until their hub is
    back (see _close_dead_links), so nothing asks for new ones too early.
    """
    import RNS

    told = 0
    for link in links:
        send = getattr(link, "_Link__teardown_packet", None)
        if send is None or getattr(link, "status", None) in (
            RNS.Link.PENDING,
            RNS.Link.CLOSED,
        ):
            continue
        try:
            send()
            told += 1
        except Exception:
            pass
    return told


def _close_dead_links(links):
    """Close ``links`` on this phone: their hub connection is gone.

    A hub forwards link traffic only between the exact two connections the
    link was set up on, so a link dies with the socket it came in on. RNS
    does not see that: it sends the link's packets into whatever socket the
    interface has now and calls the link up until its keepalives time out,
    minutes later on a slow path. A call kept talking into such a link, and
    opening a new one got the dead one back ("already established").

    Nothing is sent: no hub would forward a LINKCLOSE either. The reason is
    the one of a local close for links of both directions: the bridge counts
    a "destination closed" as the neighbour failing and stays away from it
    for 15 s, which would also hold up a hang-up.
    """
    import RNS

    inbound = _overlay_peers_over(links, incoming_only=True)
    in_call = _call_peers_over(links)
    closed = 0
    for link in links:
        if getattr(link, "status", None) == RNS.Link.CLOSED:
            continue
        try:
            link._qortal_dead = True  # _watch_call_end
            link.status = RNS.Link.CLOSED
            link.teardown_reason = RNS.Link.INITIATOR_CLOSED
            link.link_closed()
            closed += 1
        except Exception as exc:  # noqa: BLE001 - the others must still close
            _log_host(f"closing a dead link failed: {exc}")
    _free_inbound_overlay_slots(inbound)
    for peer in in_call:
        threading.Thread(
            target=_reopen_call_overlay_link,
            args=(peer,),
            name="presence-host-call-overlay",
            daemon=True,
        ).start()
    return closed


def _overlay_peers_over(links, incoming_only=False):
    """Peers whose overlay link is (or came in) over one of ``links``."""
    try:
        import presence_bridge as pb

        wanted = {id(link) for link in links}
        return [
            str(state.get("peerPresenceHash") or "").strip().lower()
            for state in list(pb._overlay_links_by_id.values())
            if id(state.get("link")) in wanted
            and (state.get("incoming") is True or not incoming_only)
        ]
    except Exception:  # noqa: BLE001 - bookkeeping only
        return []


def _call_peers():
    """Peers this phone is in a call with: audio links exist only for calls.

    One that it has, or that the page wants (of which the bridge knows only
    when it opened one itself).
    """
    try:
        import presence_bridge as pb

        now = time.time()
        with pb._state_lock:
            peers = {
                str(state.get("peerPresenceHash") or "").strip().lower()
                for state in pb._audio_links_by_id.values()
                if state.get("closing") is not True
            }
            for peer, desired in pb._audio_link_desired_by_peer_hash.items():
                asked = float(desired.get("last_open_attempt_at") or 0.0)
                if desired.get("desired") is True and now - asked < _CALL_WANTED_SECONDS:
                    peers.add(peer)
        peers.discard("")
        return peers
    except Exception:  # noqa: BLE001 - as without a call
        return set()


def _in_call():
    """Whether a call runs, or its hang-up still waits for the network. The
    peer of a link that just came in is not known yet, so any audio link
    counts."""
    if _call_ends_waiting:
        return True
    try:
        import presence_bridge as pb

        with pb._state_lock:
            if any(
                state.get("closing") is not True
                for state in pb._audio_links_by_id.values()
            ):
                return True
    except Exception:  # noqa: BLE001 - as without a call
        return False
    return bool(_call_peers())


def _call_peers_over(links):
    """Of _overlay_peers_over, those this phone is in a call with."""
    over = _overlay_peers_over(links)
    in_call = _call_peers() if over else ()
    return [peer for peer in dict.fromkeys(over) if peer in in_call]


def _reopen_call_overlay_link(peer):
    """Open the overlay link to a call's peer before those of the neighbours.

    The peer's hang-up comes over it; one that was lost while this phone was
    offline is sent again as soon as the link is back (_watch_call_end).
    """
    if _network_paused:
        return
    try:
        import presence_bridge as pb

        _open_overlay_link_now(pb, peer)
    except Exception as exc:  # noqa: BLE001 - the queue opens it a little later
        _log_host(f"opening a call's overlay link failed: {exc}")


def _free_inbound_overlay_slots(peers):
    """A neighbour that has no link left must not keep an inbound slot."""
    if not peers:
        return
    try:
        import presence_bridge as pb

        with pb._state_lock:
            for peer in peers:
                if peer and not pb._active_overlay_link_id_by_peer_hash.get(peer):
                    pb._inbound_overlay_neighbors.pop(peer, None)
    except Exception:  # noqa: BLE001 - bookkeeping only
        pass


def _after_redial(interface):
    """``interface`` has a new connection: end its old links.

    Only now, because the bridge asks for a new link at once when one closes,
    and a request sent into a hub that is still being dialled is lost and costs
    the 12 s establish time-out. Returns how many links were closed.
    """
    if not getattr(interface, "online", False):
        return 0  # gone again already: its next redial ends the links
    links = getattr(interface, "_qortal_dead_links", None) or []
    interface._qortal_dead_links = []
    closed = 0
    try:
        closed = _close_dead_links(links)
        if closed:
            _log_host(f"redialled {interface}, dead links closed={closed}")
        _ask_for_call_links(interface)
        waiting, failed = [], []
        for other in _hub_interfaces():
            # Hubs that cannot be dialled from here: this one takes over now.
            if other is interface or not getattr(other, "_qortal_dial_failed", False):
                continue
            if _call_redial_is_recent(other) and _being_dialled(other):
                # Most likely up a moment later, with its paths still good.
                waiting.append(other)
            else:
                failed.append(other)
        if failed:
            _watch_slow_hubs(failed, _settle_seconds(interface))
        if waiting:
            _watch_slow_hubs(waiting)
    except Exception as exc:  # noqa: BLE001 - the dial itself went through
        _log_host(f"closing dead links failed: {exc}")
    return closed


def _after_failed_dial(interface, generation):
    """``interface`` cannot be reached now: move its links to another hub."""
    if _is_stale(interface, generation):
        return  # a dial on the network before
    closed = _move_links_off(interface)
    if closed:
        _after_network_resumed(closed)


def _move_links_off(interface):
    interface._qortal_dial_failed = True
    try:
        if _another_is_up(interface):
            return _give_up_links_over(interface)
        if _any_is_online():
            _watch_slow_hubs([interface], _SETTLE_MAX_SECONDS)
    except Exception as exc:  # noqa: BLE001 - the reconnect loop must go on
        _log_host(f"closing dead links failed: {exc}")
    return 0


def _move_links_off_slow_hubs(hubs, seconds):
    """Do not wait for a hub that is slow to answer, or does not at all.

    Its dial goes on. With no other hub up yet, the first one that comes up
    takes the links over (_after_redial).
    """
    time.sleep(seconds)
    closed = 0
    for interface, generation in hubs:
        if not _is_stale(interface, generation) and not getattr(interface, "online", False):
            closed += _move_links_off(interface)
    if closed:
        _after_network_resumed(closed)


def _watch_slow_hubs(interfaces, seconds=None):
    threading.Thread(
        target=_move_links_off_slow_hubs,
        args=(
            [(interface, _generation_of(interface)) for interface in interfaces],
            _CALL_SLOW_DIAL_SECONDS if seconds is None else seconds,
        ),
        name="presence-host-slow-hubs",
        daemon=True,
    ).start()


def _give_up_links_over(interface):
    """Close the links over an unreachable hub, and forget their paths over it.

    With the path kept, the new link request would go to the same hub again.
    """
    import presence_bridge as pb

    if getattr(interface, "online", False):
        return 0
    links = _links_over(interface, unrouted=False)
    if not links:
        return 0
    wanted = {id(link) for link in links}
    peers = set()
    for link in links:
        if getattr(link, "initiator", False):
            peers.add(getattr(getattr(link, "destination", None), "hash", None))
    for table in ("_audio_links_by_id", "_overlay_links_by_id"):
        # The peer of a link that came in; RNS knows only its identity.
        for state in list((getattr(pb, table, None) or {}).values()):
            if id(state.get("link")) in wanted:
                try:
                    peers.add(bytes.fromhex(str(state.get("peerPresenceHash") or "")))
                except ValueError:
                    pass
    for peer in peers:
        if peer:
            _forget_path_over(interface, peer)
    closed = _close_dead_links(links)
    if closed:
        _log_host(f"{interface} unreachable, dead links closed={closed}")
    return closed


def _forget_path_over(interface, peer):
    """Forget the path to ``peer`` (bytes) if it goes over ``interface``."""
    import RNS
    import presence_bridge as pb

    try:
        if RNS.Transport.next_hop_interface(peer) is interface:
            with RNS.Transport.path_table_lock:
                RNS.Transport.path_table.pop(peer, None)
            pb._invalidate_reticulum_path_availability(peer)
    except Exception as exc:  # noqa: BLE001 - the retry refreshes the path
        _log_host(f"forgetting a path failed: {exc}")


# ---------------------------------------------------------------------------
# Call endings that went into a dead link
#
# ``send_call`` reports success as soon as the packet is handed to the overlay
# link. Between a network switch and the redial that link is dead, and nobody
# knows yet: the hang-up is lost, the page never repeats it, and the other
# phone stays in the call. So a hang-up or a reject is sent once more when its
# overlay link has been replaced within the next minutes: one of the phones may
# have been without network for a while. The other side's network may have
# switched as well; then it opens the new link. A copy that did arrive is
# harmless: both are signed for one call id, and the Hub ignores them for a
# call that has ended. The watch ends when the peer is heard over the link
# again, which it is within half a minute (heartbeats).
# ---------------------------------------------------------------------------
_CALL_END_WIRE_TYPES = frozenset(("CH", "CX"))  # electron/src/call.ts
_CALL_END_WATCH_SECONDS = 300.0
_CALL_END_WATCH_INTERVAL_SECONDS = 0.5
# Later on, until the link goes: one of the phones is without network.
_CALL_END_WATCH_FAST_SECONDS = 20.0
_CALL_END_WATCH_SLOW_INTERVAL_SECONDS = 1.0
_CALL_END_MAX_RESENDS = 3
# The link it went into is fine when the peer is heard over it this much later.
_CALL_END_HEARD_SECONDS = 5.0
_call_ends_waiting = 0
_CALL_END_HOOK_FLAG = "_qortal_call_end_resend"


def _active_overlay_link(pb, peer):
    """The overlay link ``send_call`` would use for ``peer`` now, or None."""
    with pb._state_lock:
        link_id = pb._active_overlay_link_id_by_peer_hash.get(peer)
        state = pb._overlay_links_by_id.get(link_id) if link_id else None
        if state is None or not pb._overlay_link_is_fanout_usable(state):
            return None
        return state.get("link")


def _open_overlay_link_now(pb, peer):
    """Ask for ``peer``'s overlay link on this thread.

    The bridge hands that to one of two queues whose jobs wait for paths and
    for slow teardowns. Right after a switch they are full: on real phones the
    link was asked for up to 6 s late, and was up 0.2 s after that. A link
    that the queue opens meanwhile is found and used, and the other way round
    (_install_one_overlay_open_per_peer).
    """
    pb.ensure_known_peer_from_recall(peer, "ts_seed")
    _ready_path(bytes.fromhex(peer))
    pb._overlay_clear_no_path(peer)  # it looked for one without a hub
    pb._ensure_overlay_link(peer, True, "call_signal_prepare")


def _install_one_overlay_open_per_peer(pb):
    """Let one thread at a time open the overlay link to a peer. Idempotent.

    A peer's queue did that by itself, but _open_overlay_link_now works beside
    it. Two links asked for at the same moment end with each side keeping a
    different one, and the last of them falls 2 s later.
    """
    original = getattr(pb, "_ensure_overlay_link", None)
    if original is None or getattr(original, _CALL_END_HOOK_FLAG, False):
        return
    guard = threading.Lock()
    opening = {}  # peer -> [lock, threads that use it]

    def _ensure_overlay_link(peer_hash, *args, **kwargs):
        peer = str(peer_hash or "").strip().lower()
        with guard:
            entry = opening.setdefault(peer, [threading.RLock(), 0])
            entry[1] += 1
        try:
            with entry[0]:
                return original(peer_hash, *args, **kwargs)
        finally:
            with guard:
                entry[1] -= 1
                if not entry[1]:
                    opening.pop(peer, None)

    setattr(_ensure_overlay_link, _CALL_END_HOOK_FLAG, True)
    _ensure_overlay_link.__wrapped__ = original
    _ensure_overlay_link.opening = opening
    pb._ensure_overlay_link = _ensure_overlay_link


def _watch_call_end(pb, peer, message, link):
    """Repeat a hang-up that got lost; the call counts as running until then,
    or until its link was closed in the ordinary way (the hang-up went along).
    """
    global _call_ends_waiting
    counted = [True]

    def release():
        global _call_ends_waiting
        with _lock:
            if counted[0]:
                counted[0] = False
                _call_ends_waiting -= 1

    with _lock:
        _call_ends_waiting += 1
    try:
        _start_call_watch()
        _repeat_call_end(pb, peer, message, link, release)
    finally:
        release()


def _died(link):
    import RNS

    return getattr(link, "_qortal_dead", False) or (
        getattr(link, "teardown_reason", None) == RNS.Link.TIMEOUT
    )


def _closed_by_peer(link):
    """The other phone closed it (its LINKCLOSE arrived): it was reachable and
    is done with the link, so what was sent on it went along. A close by this
    phone's own bridge (a link that went quiet, was pruned or replaced) leaves
    the other reason, and may well be a dead link."""
    import RNS

    if _died(link):
        return False
    by_peer = (
        RNS.Link.DESTINATION_CLOSED
        if getattr(link, "initiator", False)
        else RNS.Link.INITIATOR_CLOSED
    )
    return getattr(link, "teardown_reason", None) == by_peer


def _call_end_arrived(link, sent_at):
    """Whether the peer was heard over ``link`` well after what was sent on it."""
    if getattr(link, "last_inbound", 0.0) < sent_at + _CALL_END_HEARD_SECONDS:
        return False
    sock = getattr(getattr(link, "attached_interface", None), "socket", None)
    state = _connection_state(sock) if sock is not None else None
    return state is None or state[0] == 0


def _repeat_call_end(pb, peer, message, link, release=None):
    resends = 0
    changing = False
    sent_at = time.time()
    began = time.monotonic()
    while resends < _CALL_END_MAX_RESENDS:
        elapsed = time.monotonic() - began
        if elapsed >= _CALL_END_WATCH_SECONDS:
            return
        time.sleep(
            _CALL_END_WATCH_INTERVAL_SECONDS
            if changing or elapsed < _CALL_END_WATCH_FAST_SECONDS
            else _CALL_END_WATCH_SLOW_INTERVAL_SECONDS
        )
        if _network_paused:
            return  # signed out or swiped away
        try:
            current = _active_overlay_link(pb, peer)
            changing = current is not link
            if not changing:
                if _call_end_arrived(link, sent_at):
                    return
                continue
            if current is None:
                # Ask for a new one only if the old one died under us, which
                # RNS finds out by itself after some minutes; a link closed in
                # the ordinary way took the message along.
                if _died(link):
                    _open_overlay_link_now(pb, peer)
                elif release is not None and _closed_by_peer(link):
                    # The other phone was reachable and closed the link:
                    # nothing waits for the network any more, so no call
                    # watch and no call-time redials for minutes without a
                    # call (a hub that keeps dropping would be dialled every
                    # 3 s). A link the other phone opens still gets a copy.
                    release()
                continue
            encoded = pb._encode_call_signal_wire(message)
            if not encoded.get("ok"):
                return
            if pb._send_call_signal_wire_to_peer(peer, encoded["wire_bytes"]) is None:
                resends += 1
                link = current
                sent_at = time.time()
                _log_host(f"call end sent again type={message.get('t')} peer={peer[:8]}")
        except Exception as exc:  # noqa: BLE001 - the first copy was sent
            _log_host(f"call end resend failed: {exc}")
            return


def _install_call_end_resend(pb):
    """Hook ``send_call`` for hang-ups and rejects (see above). Idempotent."""
    _install_one_overlay_open_per_peer(pb)
    original = getattr(pb, "handle_send_call", None)
    if original is None or getattr(original, _CALL_END_HOOK_FLAG, False):
        return

    def handle_send_call(req_id, payload, *args, **kwargs):
        message = payload.get("message") if isinstance(payload, dict) else None
        ends_call = (
            isinstance(message, dict) and message.get("t") in _CALL_END_WIRE_TYPES
        )
        peer = ""
        link = None
        try:
            if ends_call:
                peer = str(payload.get("peerPresenceHash") or "").strip().lower()
                # None: the send fails, and the page repeats it by itself.
                link = _active_overlay_link(pb, peer)
        except Exception as exc:  # noqa: BLE001 - never fail the send itself
            _log_host(f"call end watch failed: {exc}")
        result = original(req_id, payload, *args, **kwargs)
        try:
            if link is not None:
                threading.Thread(
                    target=_watch_call_end,
                    args=(pb, peer, dict(message), link),
                    name="presence-host-call-end",
                    daemon=True,
                ).start()
        except Exception as exc:  # noqa: BLE001 - never fail the send itself
            _log_host(f"call end watch failed: {exc}")
        return result

    setattr(handle_send_call, _CALL_END_HOOK_FLAG, True)
    handle_send_call.__wrapped__ = original
    pb.handle_send_call = handle_send_call


# ---------------------------------------------------------------------------
# Which of two audio links to one peer stays
#
# The bridge keeps the one with the latest activity, and what this phone sends
# counts as activity. Around a network switch that goes wrong in two ways:
#
# - The other phone switched and opened a new link. Until that is up, this one
#   talks into the dead link. So it sometimes kept that one and closed the new
#   one: silence for another 2-3 s, until the other phone had opened the next.
# - Two phones on one Wi-Fi lose it together and both open a link. Each keeps
#   the one that came in and drops its own: both are gone, and both open again
#   in step, for ever.
#
# A phone opens a link only when it has none left, so the one that came up
# later stays. Between two in opposite directions that came up at about the
# same time the hashes decide (the rule the bridge has for a tie), so that both
# phones keep the same one. An unmodified peer keeps one by the old rule: no
# worse than without.
# ---------------------------------------------------------------------------
_CROSSED_AUDIO_LINK_SECONDS = 3.0
_AUDIO_LINK_CHOICE_HOOK_FLAG = "_qortal_audio_link_choice"


def _audio_link_up_since(state, now):
    """When the audio link of ``state`` came up; None: it is not up."""
    if state.get("established") is not True or state.get("closing") is True:
        return None
    # RNS's own time: the bridge notes an incoming link only when its first
    # packet is handled, on a busy phone much later.
    at = getattr(state.get("link"), "activated_at", None)
    if not isinstance(at, (int, float)):
        at = state.get("established_at")
    if not isinstance(at, (int, float)):
        return None
    # Later than now: from before the clock was set back.
    return float(at) if at <= now + 1.0 else 0.0


def _install_audio_link_choice(pb):
    """Hook the choice between two audio links to one peer. Idempotent."""
    original = getattr(pb, "_audio_link_pick_keep", None)
    if original is None or getattr(original, _AUDIO_LINK_CHOICE_HOOK_FLAG, False):
        return

    def keeps_a(peer_key, state_a, state_b):
        now = time.time()
        up_a = _audio_link_up_since(state_a, now)
        up_b = _audio_link_up_since(state_b, now)
        if up_a is None or up_b is None:
            return None
        incoming_a = state_a.get("incoming") is True
        incoming_b = state_b.get("incoming") is True
        if incoming_a != incoming_b and abs(up_a - up_b) <= _CROSSED_AUDIO_LINK_SECONDS:
            local = pb._local_presence_hash_hex()
            if not local or not pb._valid_presence_destination_hash_hex(peer_key):
                return None
            return incoming_a == (local > peer_key)
        return None if up_a == up_b else up_a > up_b

    def _audio_link_pick_keep(peer_key, link_id_a, state_a, link_id_b, state_b):
        try:
            keep_a = keeps_a(peer_key, state_a, state_b)
            if keep_a is not None:
                return (link_id_a, link_id_b) if keep_a else (link_id_b, link_id_a)
        except Exception as exc:  # noqa: BLE001 - the bridge's own rule then
            _log_host(f"audio link choice failed: {exc}")
        return original(peer_key, link_id_a, state_a, link_id_b, state_b)

    setattr(_audio_link_pick_keep, _AUDIO_LINK_CHOICE_HOOK_FLAG, True)
    _audio_link_pick_keep.__wrapped__ = original
    pb._audio_link_pick_keep = _audio_link_pick_keep


def _emit_transport_state():
    try:
        import presence_bridge as pb

        pb.maybe_emit_transport_state(force=True)
    except Exception:
        pass


def pause_network(keep_heartbeats=False):
    """Take the hub sockets down while no GO screen needs the mesh.

    Kotlin calls this on the dataSync time-out, when GO is swiped from recents
    and after logout. Just ending the command loop is not enough there: RNS
    would keep its hub sockets, links and keepalives running with
    nobody listening. RNS itself cannot be restarted inside this process (it
    is a singleton), so the bridge stays up and only the network goes: links
    are closed (peers get a LINKCLOSE instead of a timeout), the hub
    interfaces are detached and the bridge's own dialling is gated off.
    ``keep_heartbeats``: the pause is over in a moment, and the page that
    signed them stays.
    Returns True when this call paused the network.
    """
    global _network_paused, _network_generation
    with _lock:
        if not _started or _network_paused:
            return False
        _network_paused = True
        _network_generation += 1

    # Swipe-away, logout or the background time-out: the page that signed
    # heartbeats in advance is not coming back as it was (the next login
    # signs its own), so none of them may go out after a resume.
    if not keep_heartbeats:
        _replace_scheduled_heartbeats([])

    import RNS
    import presence_bridge as pb

    # Stops the 15 min announce timer; the next presence heartbeat after
    # resume_network() announces again.
    try:
        pb._rns_announce_on_auth_session_end()
    except Exception:
        pass

    closed = 0
    links = list(getattr(RNS.Transport, "active_links", []) or [])
    links += list(getattr(RNS.Transport, "pending_links", []) or [])
    for link in links:
        try:
            link.teardown()
            closed += 1
        except Exception:
            pass
    if closed:
        # Same window RNS gives teardown packets before detaching interfaces.
        time.sleep(0.15)

    paused = []
    for interface in list(getattr(RNS.Transport, "interfaces", []) or []):
        if not getattr(interface, "initiator", False):
            continue
        # A socket closed under the I/O loop tears the interface down (IN and
        # OUT go False); remember them so resume_network() can undo that.
        paused.append(
            (interface, getattr(interface, "IN", None), getattr(interface, "OUT", None))
        )
        _detach_for_pause(interface)
    with _lock:
        _paused_interfaces.extend(paused)
    _emit_transport_state()
    _log_host(f"network paused links_closed={closed} interfaces={len(paused)}")
    return True


def _after_network_resumed(links_closed=0):
    """Dial overlay neighbours right away: first hub back in a round, or
    ``links_closed`` links ended with their old connection."""
    global _resume_kick_round
    with _lock:
        if _network_paused:
            return
        if _resume_kick_round == _dial_round and not links_closed:
            return
        _resume_kick_round = _dial_round
    _emit_transport_state()
    try:
        import presence_bridge as pb

        pb._run_overlay_sync_maintenance("network_resume")
    except Exception as exc:  # noqa: BLE001 - the 20 s maintenance loop retries
        _log_host(f"overlay maintenance after resume failed: {exc}")


def _refuses(interface):
    """Whether it has kept none of the last connections (_note_connection_end)."""
    return getattr(interface, "_qortal_refused", 0) > 1


# A hub that shuts an address out (_HUB_YOUNG_SECONDS) still takes the
# connection and closes it at once, for up to 12 hours.
_TURNED_AWAY_WITHIN_SECONDS = 5.0
_TURNED_AWAY_WAIT_SECONDS = 900.0


def _turns_away(interface):
    """Whether the hub closes every connection from this address at once."""
    ended = getattr(interface, "_qortal_last_end", None)
    if not ended or getattr(interface, "online", False) or not _refuses(interface):
        return False
    failed = getattr(interface, "_qortal_last_dial_failed", None)
    if failed and failed[1] > ended[2]:
        return False  # by now it is something else
    return ended[1] <= _TURNED_AWAY_WITHIN_SECONDS


def _reattach_interface(
    interface, generation, after_first_dial=None, urgent=False, ready=None
):
    if urgent and ready is None and _refuses(interface):
        if any(
            getattr(other, "_qortal_address", None) is not None and not _refuses(other)
            for other in _hub_interfaces()
        ):
            time.sleep(_CALL_REFUSED_SECONDS)  # the others come first
    sock = None
    try:
        sock = _connect_current(
            interface, generation, initial=True, urgent=urgent, ready=ready
        )
    except Exception as exc:  # noqa: BLE001 - falls back to the retry loop
        _log_host(f"reconnect failed for {interface}: {exc}")
    finally:
        if after_first_dial is not None:
            after_first_dial()
    if _is_stale(interface, generation):
        if sock is not None:
            with _interface_lock(interface):
                _drop_stale_socket(interface, sock)
        return
    closed = 0
    if sock is not None:
        closed = _after_redial(interface)
    else:
        _after_failed_dial(interface, generation)
        # Backoff loop from _install_reconnect_backoff; it gives up on its own
        # when the network is paused again.
        interface.reconnect()
    if getattr(interface, "online", False):
        _after_network_resumed(closed)


def resume_network():
    """Redial the hub interfaces closed by pause_network()."""
    global _network_paused, _network_generation, _dial_round
    with _lock:
        if not _network_paused:
            return False
        _network_paused = False
        _network_generation += 1
        _dial_round += 1
        paused = list(_paused_interfaces)
        del _paused_interfaces[:]

    try:
        import presence_bridge as pb

        # A heartbeat that arrived while paused set the flag without a real
        # announce (the announce was gated); make the next one announce.
        pb._rns_announce_on_auth_session_end()
    except Exception:
        pass

    # GO is in the front again, mostly, and the network may take a moment more.
    _dial_soon()
    seen = set()
    for interface, was_in, was_out in paused:
        if id(interface) in seen:
            continue
        seen.add(id(interface))
        if was_in is not None:
            interface.IN = was_in
        if was_out is not None:
            interface.OUT = was_out
        interface.online = False
        interface.reconnecting = False
        interface.detached = False
        _forget_silence(interface)
        threading.Thread(
            target=_reattach_interface,
            args=(interface, _generation_of(interface)),
            name="presence-host-reattach",
            daemon=True,
        ).start()
    _log_host(f"network resumed interfaces={len(seen)}")
    return True


# ---------------------------------------------------------------------------
# The clock
#
# A phone whose clock was set by hand can be hours off, and then peers drop
# what it sends and it drops theirs. GO (GoClock.java) knows the true time from
# the node and gives it as an anchor: the true time minus the time since the
# phone started, which nobody can set. time.time() then stands on that, for RNS
# and the bridge alike, and setting the phone's clock no longer moves it. While
# the phone's clock is right, time.time is left as it is.
# ---------------------------------------------------------------------------
# A smaller step is within every limit RNS and the bridge have.
_CLOCK_STEP_SECONDS = 3.0
# Times something waits for: RNS runs a job, keeps a link alive or sends an
# announce once enough time has passed since them.
_RNS_JOB_TIMES = (
    "links_last_checked",
    "receipts_last_checked",
    "announces_last_checked",
    "pending_prs_last_checked",
    "cache_last_cleaned",
    "destinations_last_cleaned",
    "tables_last_culled",
    "interface_last_jobs",
    "last_mgmt_announce",
    "blackhole_last_checked",
    "rate_table_last_culled",
    "kd_last_flush",
    "ac_last_flush",
    "pool_size_last_checked",
    "last_collect",
    "last_mem_trim",
)
_RNS_LINK_TIMES = (
    "request_time",
    "activated_at",
    "last_inbound",
    "last_outbound",
    "last_data",
    "last_keepalive",
    "last_proof",
)
_RNS_INTERFACE_TIMES = (
    "created",
    "announce_allowed_at",
    "ic_held_release",
    "ic_burst_activated",
    "ic_burst_sustained",
    "ic_pr_burst_activated",
    "ic_pr_burst_sustained",
    "dp_ingress_hold",
    "_dp_ec_last_drain",
)
# The bridge's: single times, times by peer, and records by peer or link with
# times in them (names ending in _at and _until).
_BRIDGE_TIMES = (
    "_last_no_verified_peers_announce_at",
    "_overlay_good_outbound_cache_last_write_at",
)
_BRIDGE_TIMES_BY_KEY = (
    "_overlay_announce_retry_last_at_by_peer_hash",
    "_overlay_route_migration_last_attempt_at_by_peer_hash",
)
_BRIDGE_RECORDS_BY_KEY = (
    "_peer_lifecycle",
    "_overlay_peer_failures",
    "_resource_session_failures_by_key",
    "_call_media_path_state",
    "_overlay_links_by_id",
    "_audio_links_by_id",
    "_audio_link_desired_by_peer_hash",
    "_qchat_file_links_by_id",
    "_land_call_links_by_id",
)


def _since_boot():
    """Seconds since the phone started, sleep included: Android's
    SystemClock.elapsedRealtime()."""
    return time.clock_gettime(time.CLOCK_BOOTTIME)


def _anchor_for(true_anchor_ms):
    if true_anchor_ms is None:
        return time._go_phone_time() - _since_boot()
    return true_anchor_ms / 1000.0


def _use_clock(true_anchor_ms):
    global _clock_anchor
    anchor = _clock_anchor = _anchor_for(true_anchor_ms)
    if true_anchor_ms is None:
        time.time = time._go_phone_time
    else:
        time.time = lambda: anchor + _since_boot()


def set_clock(true_anchor_ms=None):
    """Follow GO's clock while the bridge runs.

    ``true_anchor_ms`` is what the true time stands on, None = the phone's
    clock is right (or nothing better is known). Kotlin calls this whenever
    either changed, so also after the phone's clock was set.
    """
    step = _anchor_for(true_anchor_ms) - _clock_anchor
    before = time.time()
    # RNS measures its links by this clock: after a step it would close them as
    # silent for hours, or send no keepalive for as long. They are made anew.
    # A call's links hear something all the time and get over it.
    paused = (
        abs(step) >= _CLOCK_STEP_SECONDS
        and not _in_call()
        and pause_network(keep_heartbeats=True)
    )
    try:
        _use_clock(true_anchor_ms)
        now = time.time()
        # The second case: the phone's clock was set and the correction makes
        # up for it, but time.time() ran ahead until now.
        if step <= -_CLOCK_STEP_SECONDS or before - now >= _CLOCK_STEP_SECONDS:
            _pull_times_back(now)
    finally:
        if paused:
            resume_network()
    if abs(step) >= _CLOCK_STEP_SECONDS:
        _log_host(f"clock moved {step:+.1f}s corrected={true_anchor_ms is not None}")


def _pull_times_back(now):
    """Leave nothing ahead of a clock that went back: RNS and the bridge would
    wait for it, for as long as the clock had been ahead."""
    import RNS
    import presence_bridge as pb

    def pull(times, keys):
        for key in keys:
            value = times.get(key)
            if isinstance(value, (int, float)) and value > now:
                times[key] = now

    transport = RNS.Transport
    with transport.jobs_lock:
        for name in _RNS_JOB_TIMES:
            setattr(transport, name, min(getattr(transport, name), now))
    with transport.path_requests_lock:
        pull(transport.path_requests, list(transport.path_requests))
    with transport.inflight_path_requests_lock:
        pull(transport.inflight_path_requests, list(transport.inflight_path_requests))
    for link in list(transport.active_links) + list(transport.pending_links):
        pull(vars(link), _RNS_LINK_TIMES)
    for interface in list(transport.interfaces):
        pull(vars(interface), _RNS_INTERFACE_TIMES)
    for receipt in list(transport.receipts):
        pull(vars(receipt), ("sent_at",))
    with pb._state_lock:
        pull(vars(pb), _BRIDGE_TIMES)
        for name in _BRIDGE_TIMES_BY_KEY:
            times = getattr(pb, name)
            pull(times, list(times))
        for name in _BRIDGE_RECORDS_BY_KEY:
            for record in list(getattr(pb, name).values()):
                pull(record, [key for key in record if key.endswith(("_at", "_until"))])
    pull(globals(), ("_last_live_presence_publish_at",))


# ---------------------------------------------------------------------------
# Hub connections that stall while a call runs
#
# In a dead spot (lift, tunnel, the edge of a Wi-Fi) Android keeps the network
# for a good while, so there is no switch to act on. TCP repeats what got lost
# after ever longer waits: after 20 s without reception the next try can be
# 20 s away, and a connection that is given up (24 s) is dialled again only
# after its own waits. Likewise for a hub that is gone without a word.
#
# So while a call runs the kernel is asked how its hub connections are doing.
# When one gets no answers, the hub is dialled beside it, again and again. The
# first dial that gets through shows that the network is back: the connections
# that are still stuck are replaced then. That includes those that get answers
# again but have seconds of old voice to send first (_STUCK_BYTES). After a
# dead spot of some seconds all of them are replaced, as after a switch of
# network: the hubs' own sides wait ever longer before they send again, and a
# link request answered over such a connection is answered late. A hub that
# does not answer while others do loses its links to them. A connection that is
# up is always kept for a while, used or not (_HUB_YOUNG_SECONDS).
# ---------------------------------------------------------------------------
_STALL_WATCH_SECONDS = 0.5
_STALLED_SECONDS = 2.0
_STALLED_TRIES = 1
# Worth a new connection (which costs the call about a second): no answer for
# this long, or about four seconds of a call's voice still to send first.
_STUCK_SECONDS = 4.0
_STUCK_BYTES = 32768
# A new connection beside a stalled one shows for this long that the network
# works; in that time no other is made.
_SPARE_SECONDS = 4.0
# Seen to stall this long ago (and owed answers for 2 s before that): a dead spot.
_DEAD_SPOT_SECONDS = _STUCK_SECONDS - _STALLED_SECONDS
_STALL_PROBE_SECONDS = 2.0
_STALL_PROBE_STARTS = (0.0, 0.5, 1.0, 1.5)
_HUB_GONE_SECONDS = 2.0
_call_watch = None
_call_watch_asked = False
_call_began = threading.Event()


def _connection_state(sock):
    """(tries without an answer, ms since the last answer, ms since the last
    data came, ms since data last went out) of a connected socket, from the
    kernel; None when it does not say."""
    import socket
    import struct

    try:
        raw = sock.getsockopt(socket.IPPROTO_TCP, socket.TCP_INFO, 104)
        info = struct.unpack("8B13I", raw[:60])  # struct tcp_info
    except Exception:  # noqa: BLE001 - closed, or another kernel
        return None
    tries, unanswered = info[2], info[12]
    sent_ms, data_ms, answer_ms = info[17], info[19], info[20]
    return (tries if unanswered else 0), answer_ms, data_ms, sent_ms


def _how_it_ended(sock):
    """How the connection of ``sock``, which is still open, came to its end."""
    import socket
    import struct

    try:
        raw = sock.getsockopt(socket.IPPROTO_TCP, socket.TCP_INFO, 104)
        if raw[0] == 1:  # TCP_ESTABLISHED: GO itself ends it
            return None
        if raw[0] == 8:  # TCP_CLOSE_WAIT
            return "closed by the hub"
        answer_ms = struct.unpack("I", raw[56:60])[0]
    except Exception:  # noqa: BLE001 - closed, or another kernel
        return None
    return "timed out" if answer_ms >= _TIMED_OUT_MS else "reset"


# A connection that broke with an answer this old ran into a time-out: the
# keepalive's (45 s and four probes) or the user time-out (120 s).
_TIMED_OUT_MS = 60_000


def _received_bytes(sock):
    """All bytes that came in over ``sock``, frames or not; None if unknown."""
    import socket
    import struct

    try:
        raw = sock.getsockopt(socket.IPPROTO_TCP, socket.TCP_INFO, 136)
        return struct.unpack("Q", raw[128:136])[0]
    except Exception:  # noqa: BLE001 - closed, or another kernel
        return None


def _backlog(hub, sock):
    """Bytes ``hub`` has yet to get across: in the kernel, sent or not, and
    those it has not taken yet."""
    import fcntl
    import struct

    try:
        raw = fcntl.ioctl(sock.fileno(), _TIOCOUTQ, b"\0\0\0\0")
        queued = struct.unpack("i", raw)[0]
    except Exception:  # noqa: BLE001 - closed, or not a socket that can tell
        queued = 0
    return queued + len(getattr(hub, "transmit_buffer", b"") or b"")


_TIOCOUTQ = 0x5411  # SIOCOUTQ, Linux


def _is_stuck(hub, sock, worth_replacing=False, state=None):
    """Still owed an answer, or still old data to send first.

    Owed: data went out and was not answered, or it cannot even go out (when
    Android blocks GO's network, the kernel keeps it unsent and does not count
    tries). ``worth_replacing``: for long enough that a new connection is
    quicker; a short gap fills itself.
    """
    state = state or _connection_state(sock)
    if state is None:
        return False
    backlog = _backlog(hub, sock)
    if backlog > _STUCK_BYTES:
        return True
    tries, answer_ms, _data_ms, sent_ms = state
    owes = tries >= _STALLED_TRIES or (
        backlog > 0 and sent_ms >= _STALLED_SECONDS * 1000
    )
    if worth_replacing:
        return owes and answer_ms >= _STUCK_SECONDS * 1000
    return owes


def _start_call_watch():
    """Watch the hub connections until no call is left. Cheap when it runs."""
    global _call_watch, _call_watch_asked
    with _lock:
        _call_watch_asked = True
        with _dial_sooner:
            _call_began.set()
            _dial_sooner.notify_all()  # _wait_for_next_dial
        if _call_watch is not None and _call_watch.is_alive():
            return
        _call_watch = threading.Thread(
            target=_watch_call_hubs, name="presence-host-call-watch", daemon=True
        )
        _call_watch.start()


def _watch_call_hubs():
    global _call_watch, _call_watch_asked
    # stalled: hub -> (its socket, when that was first seen); spares: hub ->
    # a new connection beside it that was not needed yet (_dial_beside)
    watch = types.SimpleNamespace(stalled={}, spares={})
    while True:
        while not _network_paused and _in_call():
            time.sleep(_STALL_WATCH_SECONDS)
            try:
                _look_at_call_hubs(watch)
            except Exception as exc:  # noqa: BLE001 - the next look may work
                _log_host(f"watching the hub connections failed: {exc}")
        with _lock:
            if not _call_watch_asked:
                _call_watch = None
                _call_began.clear()
                break
            _call_watch_asked = False  # for a call that began just now?
    for spare in watch.spares.values():
        _close_ready(spare)


def _look_at_call_hubs(watch):
    stalled, spares = watch.stalled, watch.spares
    fine = []
    began = time.monotonic()
    for hub in _hub_interfaces():
        sock = getattr(hub, "socket", None)
        state = None
        if getattr(hub, "online", False) and sock is not None:
            state = _connection_state(sock)
        if state is None:
            stalled.pop(hub, None)
        else:
            answer_ms = state[1]
            if hub in stalled and stalled[hub][0] is sock:
                if not _is_stuck(hub, sock, state=state):
                    stalled.pop(hub)
            elif answer_ms >= _STALLED_SECONDS * 1000 and _is_stuck(hub, sock, state=state):
                stalled[hub] = (sock, began)
                _log_host(f"{hub} does not answer ({answer_ms / 1000.0:.1f} s)")
            else:
                stalled.pop(hub, None)
        if hub not in stalled:
            _close_ready(spares.pop(hub, None))
            if state is not None:
                fine.append(hub)
    # Seen twice: it has been owed an answer for a while, not only been idle.
    again = [hub for hub, (_sock, since) in stalled.items() if since < began]
    if not again or _network_paused:
        return
    # A dead spot, or only those hubs? Something the others have to answer. A
    # new connection made a moment ago says enough already.
    _make_hubs_answer(fine)
    ready = {}
    for hub in again:
        spare = spares.pop(hub, None)
        if spare is not None and began - spare[1] < _SPARE_SECONDS:
            ready[hub] = spare
        else:
            _close_ready(spare)
    ready.update(_dial_beside_all([hub for hub in again if hub not in ready]))
    targets = again
    dead_spot = bool(ready) and any(
        began - stalled[hub][1] >= _DEAD_SPOT_SECONDS for hub in again
    )
    if dead_spot:
        for hub in _hub_interfaces():
            sock = getattr(hub, "socket", None)
            if hub not in targets and getattr(hub, "online", False) and sock is not None:
                stalled.setdefault(hub, (sock, began))
                targets.append(hub)
    if not ready:
        now = time.monotonic()
        waited_ms = max(1000.0, (now - began) * 1000)
        if not any(_answered_within(hub, waited_ms) for hub in fine):
            return
        targets = [hub for hub in again if now - stalled[hub][1] >= _HUB_GONE_SECONDS]
    for hub in targets:
        sock, since = stalled[hub]
        use = ready.pop(hub, None)
        if not dead_spot and not _is_stuck(hub, sock, worth_replacing=True):
            # It gets across again, or soon will: keep the new one for a while.
            if use is not None:
                spares[hub] = use
            continue
        del stalled[hub]
        _log_host(f"{hub} replaced, stuck since {time.monotonic() - since:.1f} s")
        threading.Thread(
            target=_replace_connection,
            args=(hub, sock, use),
            name="presence-host-refresh",
            daemon=True,
        ).start()
    for hub, use in ready.items():
        spares[hub] = use  # not needed now: kept for the next look


def _dial_beside_all(hubs):
    """_dial_beside for each of ``hubs`` at once: hub -> what it gave."""
    found = {}

    def dial(hub):
        ready = _dial_beside(hub)
        if ready is not None:
            found[hub] = ready

    dials = [
        threading.Thread(target=dial, args=(hub,), name="presence-host-probe", daemon=True)
        for hub in hubs
    ]
    for thread in dials:
        thread.start()
    for thread in dials:
        thread.join()
    return found


def _dial_beside(hub):
    """A new connection to ``hub`` beside the one it has, and when its dial
    began; None when it does not answer."""
    known = getattr(hub, "_qortal_address", None)
    if known is None:
        return None
    began = time.monotonic()
    try:
        return (
            _connect_asking_again(
                *known, starts=_STALL_PROBE_STARTS, seconds=_STALL_PROBE_SECONDS
            ),
            began,
        )
    except Exception:  # noqa: BLE001 - no answer
        return None


def _make_hubs_answer(hubs):
    """Send ``hubs`` something: what their kernels answer shows they are there."""
    try:
        import RNS

        for peer in list(_call_peers())[:1]:
            for hub in hubs:
                RNS.Transport.request_path(bytes.fromhex(peer), on_interface=hub)
    except Exception as exc:  # noqa: BLE001 - other traffic has to do
        _log_host(f"asking the other hubs failed: {exc}")


def _answered_within(hub, ms):
    state = _connection_state(hub.socket) if hub.socket is not None else None
    return state is not None and min(state[1], state[2]) < ms


# ---------------------------------------------------------------------------
# Hubs that keep a connection up and send nothing
#
# A hub whose program hangs, or a network that takes every connection and
# passes nothing on (a login page, a filter, some VPN apps), looks fine to TCP:
# what GO sends is acknowledged, so no time-out ends the connection. GO counted
# such a hub as online for as long as that lasted, and heard nobody.
#
# A hub that works sends something within a second or two, also when nobody else
# is there: GO's own announce comes back, and it answers when it is asked for
# the path to GO itself. So a hub that has been quiet for _QUIET_SECONDS is
# asked that, twice, and one that is still quiet at _SILENT_SECONDS is silent.
# It does not count as online until something comes in, and it gets a new
# connection, after twice the time each round.
#
# The transport monitor of the bridge looks, every 5 to 20 s; that is a few
# comparisons per hub. No connection ends young by this (_HUB_YOUNG_SECONDS).
# The old one is reset, not closed: a hub that only hung goes on with the
# connections that were waiting, and counts a closed one as ended young. One
# that was reset it never gets to see.
# ---------------------------------------------------------------------------
_QUIET_SECONDS = 45.0
_QUIET_ASK_SECONDS = 15.0
_QUIET_ANSWER_SECONDS = 40.0
_SILENT_SECONDS = 90.0
_SILENT_MAX_SECONDS = 1800.0
# Longer than this between two looks: the phone had GO frozen. What came in may
# still wait to be read, so the question is asked again.
_LOOK_GAP_SECONDS = 60.0
_SILENT_HOOK_FLAG = "_qortal_silent_hubs"
_silent_look = threading.Lock()
_silent_looked_at = 0.0


def _is_silent(hub):
    """Whether ``hub`` was found silent, and nothing has come in since."""
    return bool(getattr(hub, "_qortal_silent", False)) and _bytes_in(
        hub
    ) == getattr(hub, "_qortal_heard_rxb", 0)


def _forget_silence(hub):
    hub._qortal_silent = False
    hub._qortal_silent_dials = 0
    hub._qortal_asked = None


def _look_at_quiet_hubs(pb):
    global _silent_looked_at
    if _network_paused or not _silent_look.acquire(blocking=False):
        return
    try:
        now = time.monotonic()
        frozen = now - _silent_looked_at > _LOOK_GAP_SECONDS
        _silent_looked_at = now
        if not frozen:
            _look_whether_all_are_quiet(now)
        for hub in _hub_interfaces():
            if frozen:
                hub._qortal_asked = None
            if _is_due_for_redial(pb, hub, now):
                threading.Thread(
                    target=_redial_silent,
                    args=(hub, hub.socket),
                    name="presence-host-refresh",
                    daemon=True,
                ).start()
    except Exception as exc:  # noqa: BLE001 - the next look may work
        _log_host(f"looking at the hub connections failed: {exc}")
    finally:
        _silent_look.release()


def _is_due_for_redial(pb, hub, now):
    """Look at one hub: ask it when it is quiet, and see whether it is silent.
    True when it is, and has had its time."""
    rxb = _bytes_in(hub)
    if rxb != getattr(hub, "_qortal_heard_rxb", 0):
        if getattr(hub, "_qortal_silent", False):
            _log_host(f"{hub} sends again")
        hub._qortal_heard_rxb = rxb
        hub._qortal_heard_at = now
        _forget_silence(hub)
        return False
    connected_at = getattr(hub, "_qortal_connected_at", None)
    if not getattr(hub, "online", False) or connected_at is None:
        return False
    quiet = now - max(connected_at, getattr(hub, "_qortal_heard_at", connected_at))
    if quiet < _QUIET_SECONDS:
        return False
    asked = getattr(hub, "_qortal_asked", None)
    if asked is None or asked[0] != connected_at:
        asked = hub._qortal_asked = (connected_at, now, 0)
    if asked[2] < 2 and now - asked[1] >= asked[2] * _QUIET_ASK_SECONDS:
        asked = hub._qortal_asked = (connected_at, asked[1], asked[2] + 1)
        _ask_for_own_path(pb, hub)
    if (
        asked[2] < 2
        or now - asked[1] < _QUIET_ANSWER_SECONDS
        or quiet < _SILENT_SECONDS
    ):
        return False
    if not getattr(hub, "_qortal_silent", False):
        hub._qortal_silent = True
        _log_host(f"{hub} is connected but silent ({quiet:.0f} s)")
    rounds = getattr(hub, "_qortal_silent_dials", 0)
    patience = min(_SILENT_SECONDS * 2.0 ** min(rounds, 10), _SILENT_MAX_SECONDS)
    # In a call its own watch looks after the connections (_watch_call_hubs).
    return quiet >= patience and not _in_call()


def _ask_for_own_path(pb, hub):
    """A question every hub that works has the answer to."""
    import RNS

    own = getattr(getattr(pb, "_destination", None), "hash", None)
    if own:
        RNS.Transport.request_path(own, on_interface=hub)


def _redial_silent(hub, sock):
    with _interface_lock(hub):  # no dial is under way
        with _lock:
            if (
                _network_paused
                or sock is None
                or hub.socket is not sock
                or not _is_silent(hub)
            ):
                return
            generation = _begin_redial(hub)
            hub._qortal_silent_dials = getattr(hub, "_qortal_silent_dials", 0) + 1
            hub.online = False
    _log_host(f"redialling {hub}, silent (round {hub._qortal_silent_dials})")
    closed = _move_links_off(hub)
    if closed:
        _after_network_resumed(closed)
    _refresh_interface(hub, generation, drop=True)


def _install_silent_hub_watch(pb):
    """Look at quiet hubs whenever the bridge reports its transport state, and
    leave silent ones out of what it reports. Idempotent."""
    original = getattr(pb, "collect_transport_state", None)
    if original is None or getattr(original, _SILENT_HOOK_FLAG, False):
        return

    def collect_transport_state():
        _look_at_quiet_hubs(pb)
        state = original()
        for hub in _hub_interfaces():
            if not getattr(hub, "online", False) or not _is_silent(hub):
                continue
            for key in ("onlineHubInterfaces", "onlineRemoteHubInterfaces"):
                state[key] = max(0, int(state.get(key) or 0) - 1)
            state["hubSummary"] = str(state.get("hubSummary") or "").replace(
                f"{hub}=online", f"{hub}=silent"
            )
            if (
                state["onlineHubInterfaces"] == 0
                and state.get("reachability") == "hub-connected"
            ):
                state["reachability"] = "disconnected"
        return state

    setattr(collect_transport_state, _SILENT_HOOK_FLAG, True)
    collect_transport_state.__wrapped__ = original
    pb.collect_transport_state = collect_transport_state


# A redial while a call rings or runs (refresh_network with ``in_call``): the
# call is silent until a hub is back. A dial that fails at once, as on a network
# that is not quite up yet, or a connection that is gone again right away, is
# repeated after these waits before the usual backoff (5 s and up) begins. A hub
# that takes longer than the slow dial time (TCP repeats a lost first packet
# after 1 s) loses its links to another one.
_CALL_RETRY_WAITS = (0.5, 1.0, 1.5, 2.0)
_CALL_RETRY_WINDOW_SECONDS = 10.0
_CALL_SLOW_DIAL_SECONDS = 1.5
_CALL_DNS_SECONDS = 2.0
_KNOWN_ADDRESS_TIMEOUT_SECONDS = 2.0
_KNOWN_ADDRESS_STARTS = (0.0, 0.35, 0.9)
_CALL_CONNECT_SECONDS = 5.0
_OVERTAKEN_SECONDS = 0.1
_CALL_REDIAL_SECONDS = 3.0
_CALL_REFUSED_SECONDS = 3.0
_CALL_WANTED_SECONDS = 120.0
_PATH_HUB_WAIT_SECONDS = 0.5
_CALL_LINK_SECONDS = 4.0
_CALL_LINK_DIALS = 8.0
_CALL_LINK_HOOK_FLAG = "_qortal_call_link"


def _call_redial_is_recent(interface):
    return time.monotonic() < getattr(interface, "_qortal_call_redial_until", 0.0)


def _wait_for_next_dial(seconds, soon_seen=float("inf")):
    """The wait between two dials of a hub; only a short one while a call runs.

    Ends early when a call begins, and when the hubs are to be dialled now
    (dial_offline_hubs) and that was after ``soon_seen``. Returns whether a
    call runs.
    """
    if not _in_call():
        until = time.monotonic() + seconds
        with _dial_sooner:
            while not _call_began.is_set():
                left = until - time.monotonic()
                if left <= 0.0 or _soon_at > soon_seen:
                    return False
                _dial_sooner.wait(left)
        if _in_call():
            return True
    time.sleep(min(seconds, _CALL_REDIAL_SECONDS))
    return _in_call()


# GO in the background: Android closes the connections of an app there and
# finds no names for it, so all hubs go offline and each dial fails until the
# network is given back. The waits have grown to a minute by then.
#
# The network may come back a moment after GO does, hence several dials. A hub
# that connections of this address keep ending on too early waits as before
# (_HUB_YOUNG_SECONDS): it counts them.
_SOON_WAITS = (0.0, 0.5, 1.0, 1.5)
_SOON_SECONDS = 10.0
_SOON_SHORT_ENDS = 3
_dial_sooner = threading.Condition()
_soon_at = float("-inf")


def _may_dial_soon(interface):
    """Whether this hub has seen few enough connections end too early."""
    now = time.monotonic()
    cut = [
        at
        for at in getattr(interface, "_qortal_cut_short", ())
        if now - at < _SHORT_ENDS_KEPT_SECONDS
    ]
    with _short_ends_lock:
        count, last = _short_ends.get(str(getattr(interface, "name", "")), (0, 0.0))
    if time.time() - last > _SHORT_ENDS_KEPT_SECONDS:
        count = 0
    return count + len(cut) < _SOON_SHORT_ENDS


def _dial_soon():
    """The dials of the next seconds follow each other quickly (_SOON_WAITS)."""
    global _soon_at
    with _dial_sooner:
        _soon_at = time.monotonic()
        _dial_sooner.notify_all()


def dial_offline_hubs(reason="front"):
    """GO has come to the front, or Android lets it use the network again.

    Hubs that are offline are dialled now, and their waits begin anew at 5 s;
    those that are connected stay as they are. A connection that turns out to
    be gone within the next seconds counts as well. Returns how many hubs are
    offline.
    """
    with _lock:
        if not _started or _network_paused:
            return 0
    _dial_soon()
    offline = [hub for hub in _hub_interfaces() if not getattr(hub, "online", False)]
    if offline:
        _log_host(f"dialling now reason={reason} hubs={len(offline)}")
    return len(offline)


# After a while without network, connections can look as they did and still carry
# nothing: both sides repeat what was lost at ever longer intervals. So when the
# network may be back, the hubs that count as online are asked something each of
# them has the answer to. The answer may take seconds, but the question itself
# gets through at once where the connection works, and the kernel knows whether it
# did: the hubs it didn't reach are dialled anew, as after a change of network.
# The same when all of them have become quiet at once. A hub that takes the
# question and says nothing, or a single quiet one, is left to the watch above.
_REVIVE_QUIET_SECONDS = 10.0
_REVIVE_ALL_QUIET_SECONDS = 15.0
_REVIVE_ANSWER_SECONDS = 2.5
# A hub that never answers this keeps its connection: so often, in this time.
_REVIVE_MOST = 4
_REVIVE_WINDOW_SECONDS = 900.0
# Where hubs that all became quiet did answer, that is usual there: they are not
# asked for that reason again before this has passed.
_REVIVE_USUAL_SECONDS = 300.0
_ALL_QUIET = "all quiet"
_revive_lock = threading.Lock()
_revive_again = None  # reason: asked for while the hubs were being asked
_all_quiet_is_usual_until = float("-inf")


def revive_hubs(reason="front"):
    """The hubs may be needed, or within reach, again: dial those that are
    offline now, and see which of the others still work.

    ``reason``: "front" when GO comes to the front, "unblocked" when Android
    lets it use the network again. Returns how many hubs are offline.
    """
    offline = dial_offline_hubs(reason)
    quiet = 0.0 if reason == "unblocked" else _REVIVE_QUIET_SECONDS
    _ask_quiet_hubs(reason, quiet)
    return offline


def _quiet_seconds(hub, now):
    """How long nothing has come from this hub, as far as the watch has seen."""
    if _bytes_in(hub) != getattr(hub, "_qortal_heard_rxb", 0):
        return 0.0
    connected_at = getattr(hub, "_qortal_connected_at", None)
    if connected_at is None:
        return 0.0
    return now - max(connected_at, getattr(hub, "_qortal_heard_at", connected_at))


def _look_whether_all_are_quiet(now):
    if now < _all_quiet_is_usual_until:
        return
    online = [hub for hub in _hub_interfaces() if getattr(hub, "online", False)]
    # Those found silent before have their own waits (_is_due_for_redial).
    online = [hub for hub in online if not _is_silent(hub)]
    if online and all(
        _quiet_seconds(hub, now) >= _REVIVE_ALL_QUIET_SECONDS for hub in online
    ):
        _ask_quiet_hubs(_ALL_QUIET, _REVIVE_ALL_QUIET_SECONDS)


def _ask_quiet_hubs(reason, quiet_seconds):
    """Ask the connected hubs that have been quiet that long, on a thread."""
    with _lock:
        if not _started or _network_paused:
            return
    now = time.monotonic()
    asked = [
        (hub, hub.socket, _bytes_in(hub))
        for hub in _hub_interfaces()
        if getattr(hub, "online", False)
        and hub.socket is not None
        and _quiet_seconds(hub, now) >= quiet_seconds
        and _may_be_revived(hub, now)
    ]
    # In a call its own watch looks after the connections (_watch_call_hubs).
    if asked and not _in_call():
        threading.Thread(
            target=_redial_unless_heard,
            args=(reason, asked),
            name="presence-host-revive",
            daemon=True,
        ).start()


def _may_be_revived(hub, now):
    revived = getattr(hub, "_qortal_revived", ())
    return (
        sum(1 for at in revived if now - at < _REVIVE_WINDOW_SECONDS) < _REVIVE_MOST
    )


def _got_through(sock, since):
    """Whether the other end has acknowledged anything after ``since``."""
    state = _connection_state(sock)
    return state is not None and state[1] < (time.monotonic() - since) * 1000.0


def _redial_unless_heard(reason, asked):
    global _all_quiet_is_usual_until, _revive_again
    if not _revive_lock.acquire(blocking=False):
        # They are being asked. The network may have come back only now.
        if reason != _ALL_QUIET:
            _revive_again = reason
        return
    try:
        _revive_again = None
        import presence_bridge as pb

        for hub, _sock, _heard in asked:
            _ask_for_own_path(pb, hub)
        began = time.monotonic()
        reached = False
        while asked and time.monotonic() < began + _REVIVE_ANSWER_SECONDS:
            time.sleep(0.1)
            waiting = []
            for hub, sock, heard in asked:
                if hub.socket is not sock or not hub.online:
                    continue  # it has ended, and is dialled anyway
                if _bytes_in(hub) != heard or _got_through(sock, began):
                    reached = True
                else:
                    waiting.append((hub, sock, heard))
            asked = waiting
        now = time.monotonic()
        if reached and not asked and reason == _ALL_QUIET:
            _all_quiet_is_usual_until = now + _REVIVE_USUAL_SECONDS
        # Nothing on its way: then nothing was lost either.
        asked = [entry for entry in asked if _backlog(entry[0], entry[1]) > 0]
        if not asked or _in_call():
            return
        for hub, _sock, _heard in asked:
            hub._qortal_revived = (*getattr(hub, "_qortal_revived", ()), now)[
                -_REVIVE_MOST:
            ]
        refresh_network(reason, only={id(sock) for _hub, sock, _heard in asked})
    except Exception as exc:  # noqa: BLE001 - the watch looks at them as well
        _log_host(f"asking the hubs failed: {exc}")
    finally:
        again, _revive_again = _revive_again, None
        _revive_lock.release()
        if again:
            _ask_quiet_hubs(again, 0.0)


def _replace_connection(interface, sock, ready=None):
    """The stall watch: take ``sock`` out, if the hub still uses it. ``ready``:
    the connection to use instead, else it is dialled."""
    with _interface_lock(interface):  # no dial is under way
        with _lock:
            if _network_paused or interface.socket is not sock:
                generation = None
            else:
                generation = _begin_redial(interface)
    if generation is None:
        _close_ready(ready)
        return
    _watch_slow_hubs([interface])
    _refresh_interface(interface, generation, urgent=True, drop=True, ready=ready)


def _refresh_interface(interface, generation, urgent=False, drop=False, ready=None):
    """Close one hub socket and dial it again at once (see refresh_network).

    ``drop``: what the old socket has not sent yet is not to be sent.
    ``ready``: the connection to use instead of a dial (_connect_current).
    """
    with _interface_lock(interface):
        if _is_stale(interface, generation):
            _close_ready(ready)
            return
        connected_at = getattr(interface, "_qortal_connected_at", None)
        _note_connection_end(interface, replaced=True)
        interface._qortal_young_ends = 0  # on the network before
        interface._qortal_call_redial_until = (
            time.monotonic() + _CALL_RETRY_WINDOW_SECONDS if urgent else 0.0
        )
        interface._qortal_call_drops = 0
        # Offline first, so nothing queues data for the old socket; then out
        # of the Backbone I/O loop, so the loop starts no backed-off redial of
        # its own. The old socket stays open until the new one is dialled:
        # closing it first would let the new socket reuse its fd number while
        # the I/O loop may still hold an event for that number.
        interface.online = False
        old_socket = getattr(interface, "socket", None)
        _forget_socket(interface, old_socket)
        interface.socket = None
        # A reconnect loop from before the switch may still be asleep in its
        # backoff; the newer generation makes it give up when it wakes.
        interface.reconnecting = False
        # A socket error under the I/O loop tears an interface down (IN and
        # OUT False) for good; every GO hub interface is configured both ways.
        interface.IN = True
        interface.OUT = True
    _reattach_interface(
        interface,
        generation,
        after_first_dial=lambda: _close_when_old(old_socket, connected_at, drop),
        urgent=urgent,
        ready=ready,
    )


def refresh_network(
    reason="network_change", since_switch_seconds=0.0, in_call=False, only=None
):
    """Redial the hub sockets now, after the phone switched networks.

    Moving between Wi-Fi and mobile data leaves the hub sockets on a network
    that is gone, or still up but no longer the default (Wi-Fi without
    internet). TCP keepalive notices a silent one only after 45 s plus four
    15 s probes, and the reconnect loop then waits out its 5-60 s backoff, so
    chat could stay deaf for about two minutes. Kotlin calls this once the
    default network has settled.

    Hub sockets dialled after the switch are on the new network already and
    are left alone. Hubs that are offline are dialled now as well; that is the
    usual case when Wi-Fi goes, because Android takes the sockets of a lost
    network down itself. Every RNS link over a redialled hub is closed once
    that hub is back (see _after_redial), which makes the bridge open the
    call's audio link and the overlay links again. Where the old socket is
    still up, the other sides are told first.

    ``in_call``: Kotlin comes 0.5 s after the switch instead of 2 s, so the
    network may not be quite usable yet (see _CALL_RETRY_WAITS).

    ``only``: just the hubs that still use one of these sockets (their id()).

    The dials run on one thread per hub, so a dial stuck in DNS never blocks
    the caller. Returns how many hubs are being redialled.
    """
    global _dial_round
    import RNS

    with _lock:
        if not _started or _network_paused:
            return 0
        if not getattr(RNS.Transport, "ready", False):
            # RNS is still building its interfaces; they dial on their own.
            return 0
        cutoff = time.monotonic() - max(0.0, float(since_switch_seconds or 0.0))
        targets = []
        replaced = []
        for interface in list(getattr(RNS.Transport, "interfaces", []) or []):
            if not getattr(interface, "initiator", False):
                continue
            if getattr(interface, "detached", False):
                continue
            if only is not None and id(getattr(interface, "socket", None)) not in only:
                continue
            if getattr(interface, "online", False):
                if getattr(interface, "_qortal_dialed_at", 0.0) >= cutoff:
                    continue
                replaced.append(interface)
            targets.append(interface)
        if not targets:
            return 0
        _dial_round += 1
        generations = [_begin_redial(interface) for interface in targets]
        if only is None:
            for interface in targets:
                _forget_silence(interface)  # it was the network before

    told = 0
    if replaced:
        leaving = {}
        for interface in replaced:
            for link in _links_over(interface):
                leaving[id(link)] = link
        told = _tell_peers_link_closes(leaving.values())
        if told:
            # Same window pause_network() gives teardown packets.
            time.sleep(0.15)

    urgent = bool(in_call)
    if urgent:
        # What failed on the network before says nothing about this one.
        for interface in targets:
            interface._qortal_dial_failed = False
    for interface, generation in zip(targets, generations):
        threading.Thread(
            target=_refresh_interface,
            args=(interface, generation, urgent),
            name="presence-host-refresh",
            daemon=True,
        ).start()
    if urgent:
        _watch_slow_hubs(targets)
    _log_host(
        f"network refresh reason={reason} interfaces={len(targets)} "
        f"replaced={len(replaced)} links_told={told} call={'yes' if urgent else 'no'}"
    )
    return len(targets)
