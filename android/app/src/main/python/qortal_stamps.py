"""Reticulum's stamps, searched by the phone's processor (cpp/stamps) in place of Python.

Since 1.6 Reticulum proves some work with each announcement, each question for a
way and each link. RNS/Stamps.py searches for these stamps in Python: about 34
million tries for an announcement, minutes on a phone, in processes of its own
that share memory and locks in ways Android has no support for. The C search
takes about a second on one core, and Python's lock is free meanwhile.

install() puts it in the place of Reticulum's own search. What is searched,
checked and kept stays Reticulum's. Announcements get a thread of their own, so
that no question for a way waits for one that takes long.
"""

import ctypes
import os
import queue
import sys
import threading
import time

LIBRARY = "libqortal_stamps.so"
SEED_BYTES = 32

# How many tries between two looks at whether the search was cancelled: about a
# fifth of a second for both kinds.
_STAMP_SLICE = 2_000_000
_LINK_KEY_SLICE = 64_000

# From this value on (in Reticulum's 1/256 steps) a search takes long enough to
# get out of the way of everything else on the phone.
_LONG_SEARCH = 20 * 256
_LONG_SEARCH_NICE = 10

_library = None


def _load(path):
    library = ctypes.CDLL(path)
    count = ctypes.POINTER(ctypes.c_uint64)
    library.qortal_stamp_search.argtypes = [
        ctypes.c_char_p, ctypes.c_uint32, ctypes.c_char_p, ctypes.c_uint32, ctypes.c_char_p, count, ctypes.c_int]
    library.qortal_stamps_fast.argtypes = []
    library.qortal_link_key_search.argtypes = [
        ctypes.c_char_p, ctypes.c_uint32, ctypes.c_char_p, ctypes.c_char_p, ctypes.c_char_p, count, ctypes.c_int]
    return library


def _search_stamp(material, target, size, go_on):
    stamp = ctypes.create_string_buffer(os.urandom(size), size)
    rounds = 0
    while go_on():
        tries = ctypes.c_uint64(_STAMP_SLICE)
        found = _library.qortal_stamp_search(material, len(material), stamp, size, target, ctypes.byref(tries), 0)
        if found < 0:
            raise ValueError(f"No stamp of {size} bytes can be made")
        rounds += tries.value
        if found:
            return stamp.raw, rounds
    return None, rounds


def _search_link_key(material, target, go_on):
    rounds = 0
    while go_on():
        key = ctypes.create_string_buffer(os.urandom(SEED_BYTES), SEED_BYTES)
        public_key = ctypes.create_string_buffer(SEED_BYTES)
        tries = ctypes.c_uint64(_LINK_KEY_SLICE)
        found = _library.qortal_link_key_search(material, len(material), key, public_key, target, ctypes.byref(tries), 0)
        if found < 0:
            raise ValueError(f"No link key can be made for {len(material)} bytes")
        rounds += tries.value
        if found:
            return (key.raw, public_key.raw), rounds
    return None, rounds


def _aside(work):
    """work() on a thread of its own with low priority, its result here."""
    out = {}

    def run():
        try:
            os.setpriority(os.PRIO_PROCESS, threading.get_native_id(), _LONG_SEARCH_NICE)
        except OSError:
            pass
        try:
            out["result"] = work()
        except BaseException as exc:  # noqa: BLE001 - raised again where the search was asked for
            out["error"] = exc

    thread = threading.Thread(target=run, name="stamp-search", daemon=True)
    thread.start()
    thread.join()
    if "error" in out:
        raise out["error"]
    return out["result"]


def _log(text):
    print(f"[stamps] {text}", file=sys.stderr, flush=True)


def _install_search(stamps, path, log=_log):
    """Let RNS.Stamps search with the library. False when the phone can't load it.

    Then the search stays in Python, but within this process: the way Reticulum
    has for Android forks processes, which an app must not do.
    """
    global _library

    try:
        _library = _load(path)
    except OSError as exc:
        log(f"no library for stamps, searching in Python: {exc}")
        for name in ("job_android", "job_linux", "job_linux_managed"):
            setattr(stamps, name, stamps.job_simple)
        return False

    def job(stamp_cost, workblock, message_id, size, mode=stamps.MODE_STAMP):
        # Of no work at all, which any number does, it is one bit too long.
        target = min(stamps.target_from_fp(stamp_cost), (1 << 256) - 1).to_bytes(32, "big")
        material = bytes(workblock or b"")
        stamps.active_jobs[message_id] = False

        def go_on():
            return stamps.active_jobs.get(message_id) is False

        def search():
            if mode == stamps.MODE_STAMP:
                return _search_stamp(material, target, size, go_on)
            return _search_link_key(material, target, go_on)

        try:
            return _aside(search) if stamp_cost >= _LONG_SEARCH else search()
        finally:
            stamps.active_jobs.pop(message_id, None)

    for name in ("job_android", "job_linux", "job_linux_managed", "job_simple"):
        setattr(stamps, name, job)
    log("stamps are searched " + (
        "with the processor's own SHA-256" if _library.qortal_stamps_fast() else "without the processor's own SHA-256"))
    return True


class _Announcements:
    """Those whose destination has no stamp yet, sent one after the other once
    they have it. One that comes again before its turn takes the first one's place,
    and none of the same destination is sent past them (announces_waiting)."""

    def __init__(self, log):
        self._log = log
        self._lock = threading.Lock()
        self._waiting = {}
        self._turns = queue.SimpleQueue()
        self._thread = None

    def add(self, destination, app_data=None, path_response=False, attached_interface=None, tag=None):
        key = (destination.hash, attached_interface, tag if path_response else None)
        with self._lock:
            if self._thread is None:
                thread = threading.Thread(target=self._run, name="stamp-announce", daemon=True)
                thread.start()  # or the next announcement tries again
                self._thread = thread
            if key not in self._waiting:
                self._turns.put(key)
            self._waiting[key] = (destination, dict(
                app_data=app_data, path_response=path_response, attached_interface=attached_interface, tag=tag))
            destination.announces_waiting = True

    def _run(self):
        while True:
            key = self._turns.get()
            # The stamp first: what is announced meanwhile is newer.
            with self._lock:
                destination = self._waiting[key][0]
            began = time.monotonic()
            try:
                stamped = destination._await_stamp()
            except Exception as exc:  # noqa: BLE001 - the next one has its turn
                stamped = False
                self._log(f"no stamp for an announcement: {exc!r}")
            took = time.monotonic() - began
            if took >= 0.1:
                self._log(f"stamp for an announcement after {took:.1f} s")
            with self._lock:
                destination, announcement = self._waiting.pop(key)
            try:
                if stamped:
                    destination._announce(send=True, **announcement)
            except Exception as exc:  # noqa: BLE001
                self._log(f"an announcement could not be sent: {exc!r}")
            with self._lock:
                destination.announces_waiting = any(waiting == destination.hash for waiting, *_ in self._waiting)


def install(rns, path=None, log=_log):
    """Before Reticulum starts. False when stamps are searched in Python."""
    rns.Transport.enqueue_stamped_announce = staticmethod(_Announcements(log).add)
    if _install_search(rns.Stamps, path or LIBRARY, log):
        return True
    # Three times the work for hubs that will ask for more one day: not in Python.
    rns.Transport.DESTINATION_VALUE = rns.Transport.DESTINATION_COST
    return False
