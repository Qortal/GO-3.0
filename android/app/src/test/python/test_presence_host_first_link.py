"""A phone that knows nobody gets its first link, with real hubs of its own.

Each part is a process of its own on 127.0.0.1: a hub, a peer (GO's bridge that
only takes links) and the phone. Nothing leaves this computer: every address in
their configurations is checked first. About 20 seconds for each test:

    python3 android/app/src/test/python/test_presence_host_first_link.py

It also works under pytest.
"""

import json
import os
import shutil
import socket
import subprocess
import sys
import tempfile
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

FOUND_HOST = "127.0.0.2"  # another one than GO's own hub
STRANGERS_A_SECOND = 3.3
FIRST_LINK_SECONDS = 10.0


# ── the parts ──────────────────────────────────────────────────────────────


def _say(*words):
    print(*words, file=sys.__stdout__, flush=True)


def _cheap_stamps():
    """The hubs here pass on no announce without a stamp, as Reticulum's do. One
    of theirs takes minutes in Python: these ask for a few hundred tries, made
    without processes of their own."""
    import RNS

    RNS.Stamps.job_linux = RNS.Stamps.job_simple
    RNS.Transport.DESTINATION_COST = RNS.Transport.DESTINATION_VALUE = 8.0


def _run_hub(folder, port, passes_on, found_port):
    """A hub that also passes on strangers. ``passes_on``: from guest to guest
    too. ``found_port``: another hub that can be used announces itself."""
    import RNS

    with open(os.path.join(folder, "config"), "w", encoding="utf-8") as fh:
        fh.write(
            f"[reticulum]\n  enable_transport = {passes_on.split(',')[0]}\n  share_instance = No\n"
            f"[interfaces]\n  [[hub]]\n    type = BackboneInterface\n    enabled = yes\n"
            f"    listen_ip = {FOUND_HOST if passes_on == 'Yes' else '127.0.0.1'}\n"
            f"    port = {port}\n    ingress_control = No\n"
        )
        if found_port or passes_on == "Yes, named":
            fh.write("    network_name = qortal-hub\n")
    _cheap_stamps()
    RNS.Reticulum(configdir=folder, logdest=RNS.LOG_FILE)
    assert RNS.Transport.STAMPS_ENFORCED

    def destination(*aspects):
        return RNS.Destination(
            RNS.Identity(), RNS.Destination.IN, RNS.Destination.SINGLE, *aspects
        )

    if found_port:
        from test_presence_host_found_hubs import _info, _stamped

        found = destination("rnstransport", "discovery", "interface")
        about = _stamped(_info(FOUND_HOST, found_port))
    strangers = []
    _say("up")
    for number in range(1 << 30):
        if passes_on == "Yes":
            time.sleep(60)
            continue
        stranger = destination("somebody", "else")
        stranger.announce(app_data=b"a stranger's name")
        strangers.append(stranger)
        if len(strangers) > 10:  # by now it has its stamp and is said
            RNS.Transport.deregister_destination(strangers.pop(0))
        if found_port and number % 10 == 0:
            found.announce(app_data=about)
        time.sleep(1.0 / STRANGERS_A_SECOND)


def _bridge(folder, own=(), found=(), passive=False):
    import qortal_presence_host as h

    h.APP_HUBS = tuple(("made-up hub", "127.0.0.1", port) for port in own)
    h._is_public_address = lambda host: host == FOUND_HOST
    with open(os.path.join(folder, "found_hubs.json"), "w", encoding="utf-8") as fh:
        json.dump([[FOUND_HOST, port] for port in found], fh)
    with open(h._write_reticulum_config(folder), encoding="utf-8") as fh:
        remotes = [line.strip() for line in fh if "remote" in line]
    # Nothing but this computer.
    assert remotes and all(remote.startswith("remote = 127.0.0.") for remote in remotes)
    sys.stderr = open(os.path.join(folder, "log"), "w", encoding="utf-8")
    _cheap_stamps()
    h.start(folder)
    import presence_bridge as pb

    if passive:
        pb._run_overlay_sync_maintenance = lambda *_args: None
        pb._announce_now = pb.announce_local_destination
        pb.announce_local_destination = lambda *_args: None
    start = {"type": "cmd", "id": "1", "action": "start", "payload": {"configDir": folder}}
    h.feed(json.dumps(start))

    def drain():
        while True:
            h.poll(500)

    threading.Thread(target=drain, daemon=True).start()
    while pb._destination is None or not h._any_is_online():
        time.sleep(0.05)
    return h, pb


def _run_peer(folder, port, named):
    """Announces itself only when it is told to, and dials nobody."""
    ports = {"own": [port]} if named == "named" else {"found": [port]}
    _h, pb = _bridge(folder, passive=True, **ports)
    _say("up")
    for _line in sys.__stdin__:  # the bridge has its own sys.stdin
        pb._announce_now("test")


def _run_phone(folder, port):
    import RNS

    checked = []
    check = RNS.Identity.validate_announce
    stranger = RNS.Identity.full_hash(b"somebody.else")[:10]

    def validate_announce(packet, *args, **kwargs):
        if packet.data[64:74] == stranger:
            checked.append(time.monotonic())
        return check(packet, *args, **kwargs)

    RNS.Identity.validate_announce = staticmethod(validate_announce)
    h, pb = _bridge(folder, own=[port])
    _say("up")
    said = set()

    def say_once(word, *more):
        if word not in said:
            said.add(word)
            _say(word, *more)

    limited_since = None
    short_ends = os.path.join(folder, h._SHORT_ENDS_FILE)
    while True:
        time.sleep(0.05)
        hubs = h._hub_interfaces()
        if limited_since is None and any(hub.ic_burst_active for hub in hubs):
            limited_since = time.monotonic()
        # The first few were let in before that, and a hub repeats them.
        if limited_since and time.monotonic() - limited_since > 10.0:
            late = [at for at in checked if at - limited_since > 4.0]
            say_once("strangers", len(late) / 6.0)
        if any(getattr(hub, "_qortal_announced_at", 0) for hub in hubs if h._is_found(hub)):
            say_once("found")
        if "noted" not in said and os.path.exists(short_ends):
            with open(short_ends, encoding="utf-8") as fh:
                if json.load(fh)["young"]:
                    say_once("noted")
        if any(
            pb._overlay_link_is_fanout_usable(state)
            for state in list(pb._overlay_links_by_id.values())
        ):
            say_once("linked")


class Part:
    """One of the processes, and what it says."""

    def __init__(self, *args):
        self.folder = tempfile.mkdtemp(prefix="qortal-first-link-")
        self.process = subprocess.Popen(
            [sys.executable, os.path.abspath(__file__), args[0], self.folder]
            + [str(arg) for arg in args[1:]],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
        )
        self.said = {}
        self.news = threading.Condition()
        threading.Thread(target=self._listen, daemon=True).start()

    def _listen(self):
        for line in self.process.stdout:
            word, _space, rest = line.strip().partition(" ")
            with self.news:
                self.said[word] = rest
                self.news.notify_all()

    def says(self, word, within):
        """How long that took, or None if it was not said."""
        began = time.monotonic()
        with self.news:
            if self.news.wait_for(lambda: word in self.said, within):
                return time.monotonic() - began
        return None

    def tell(self):
        self.process.stdin.write("announce\n")
        self.process.stdin.flush()

    def end(self):
        self.process.kill()
        self.process.wait()
        shutil.rmtree(self.folder, ignore_errors=True)


def _free_port():
    with socket.create_server(("127.0.0.1", 0)) as server:
        return server.getsockname()[1]


class World:
    def __init__(self):
        self.parts = []

    def __enter__(self):
        return self

    def add(self, *args):
        part = Part(*args)
        self.parts.append(part)
        assert part.says("up", 60) is not None, args
        return part

    def __exit__(self, *_exc):
        for part in self.parts:
            part.end()


# ── the tests ──────────────────────────────────────────────────────────────


def test_among_the_announces_of_strangers():
    with World() as world:
        port = _free_port()
        world.add("hub", port, "Yes, named", 0)
        peer = world.add("peer", port, "named")
        phone = world.add("phone", port)
        assert phone.says("strangers", 30) is not None
        checks = float(phone.said["strangers"])
        assert checks < 1.0, f"{checks} signature checks a second"
        assert "linked" not in phone.said
        peer.tell()
        assert phone.says("linked", FIRST_LINK_SECONDS) is not None


def test_when_no_hub_of_its_own_passes_anybody_on():
    with World() as world:
        port, found_port = _free_port(), _free_port()
        world.add("hub", found_port, "Yes", 0)
        world.add("hub", port, "No", found_port)
        peer = world.add("peer", found_port, "open")
        phone = world.add("phone", port)
        assert phone.says("found", 30) is not None
        assert phone.says("noted", 5) is not None, "a young connection, in the file"
        assert "linked" not in phone.said
        peer.tell()
        assert phone.says("linked", FIRST_LINK_SECONDS) is not None


if __name__ == "__main__":
    if len(sys.argv) > 1:
        _role, _folder, _port, *_more = sys.argv[1:]
        if _role == "hub":
            _run_hub(_folder, int(_port), _more[0], int(_more[1]))
        elif _role == "peer":
            _run_peer(_folder, int(_port), _more[0])
        else:
            _run_phone(_folder, int(_port))
        sys.exit(0)
    for _name, _check in list(globals().items()):
        if _name.startswith("test_"):
            _check()
            print("ok  ", _name)
