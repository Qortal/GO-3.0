"""GO ends none of its hub connections young, and remembers those that did.

RNS hubs take no more from an address for 12 hours after six connections that
ended within 20 s, however far apart. The hub is played by a socket on
127.0.0.1, with the vendored RNS:

    python3 android/app/src/test/python/test_presence_host_short_connections.py

It also works under pytest.
"""

import json
import os
import socket
import sys
import tempfile
import threading
import time
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

import RNS  # noqa: E402
from _host_test_support import _wait_for  # noqa: E402
from RNS.Interfaces import BackboneInterface as backbone_module  # noqa: E402
import qortal_presence_host as h  # noqa: E402

FOLDER = tempfile.mkdtemp()
FILE = os.path.join(FOLDER, h._SHORT_ENDS_FILE)
# This name stands for nothing: no hub of any other config is ever dialled.
NAME = "Community Hub"
tunnels = []


class Hub:
    """The hub's side: how long each connection lasted, and what was sent."""

    def __init__(self):
        self.server = socket.create_server(("127.0.0.1", 0))
        self.port = self.server.getsockname()[1]
        self.lasted = []
        self.open = []
        threading.Thread(target=self._serve, daemon=True).start()

    def _serve(self):
        while True:
            sock, _ = self.server.accept()
            self.open.append(sock)
            threading.Thread(target=self._watch, args=(sock,), daemon=True).start()

    def _watch(self, sock):
        began = time.monotonic()
        try:
            while sock.recv(4096):
                pass
        except OSError:
            pass
        self.lasted.append(time.monotonic() - began)
        sock.close()


def _interface(hub):
    config = {
        "name": NAME,
        "target_host": "127.0.0.1",
        "target_port": str(hub.port),
        "interface_enabled": "True",
        "selected_interface_mode": 1,
        "configured_bitrate": None,
    }
    interface = backbone_module.BackboneClientInterface(RNS.Transport, config)
    interface.IN = interface.OUT = True
    interface.name = NAME
    interface.ifac_identity = None
    interface.final_init()
    return interface


def _setup(young):
    if RNS.Reticulum.get_instance() is None:
        folder = tempfile.mkdtemp()
        with open(os.path.join(folder, "config"), "w", encoding="utf-8") as fh:
            fh.write("[reticulum]\n  share_instance = No\n[interfaces]\n")
        RNS.Reticulum(folder, loglevel=0)
        assert not RNS.Transport.interfaces, "none but the one of the test"
    backbone_module.BackboneInterface.start()
    h._tune_rns_for_battery()
    h._install_hub_socket_guards(
        backbone_module.BackboneInterface, backbone_module.BackboneClientInterface
    )
    sys.modules["presence_bridge"] = types.SimpleNamespace(
        _rns_announce_on_auth_session_end=lambda: None,
        maybe_emit_transport_state=lambda force=False: None,
        _run_overlay_sync_maintenance=lambda reason="": None,
    )
    RNS.Transport.synthesize_tunnel = tunnels.append
    os.environ["QORTAL_RETICULUM_CONFIG_DIR"] = FOLDER
    h._started = True
    h._HUB_YOUNG_SECONDS = young
    h._read_short_ends(FOLDER)


def test_closed_and_opened_again():
    """Swiped away and opened again, several times: nothing ends young."""
    young = 1.0
    _setup(young)
    hub = Hub()
    interface = _interface(hub)
    RNS.Transport.interfaces = [interface]
    assert _wait_for(lambda: interface.online)
    assert _wait_for(lambda: [young[0] for young in h._young_connections] == [NAME])
    for _ in range(3):
        time.sleep(0.2)
        began = time.monotonic()
        assert h.pause_network()
        assert time.monotonic() - began < 0.5, "a pause waits for nothing"
        assert not interface.online and interface.socket is None
        time.sleep(0.1)
        assert interface.detached and not interface.online, "nobody dials it"
        assert h.resume_network()
        assert _wait_for(lambda: interface.online)
    # Closed just when it had come up, by a dial that was still under way.
    assert h.pause_network()
    interface.connect(initial=True)
    h._drop_stale_socket(interface, interface.socket)
    assert interface.detached and not interface.online and interface.socket is None
    assert _wait_for(lambda: len(hub.lasted) == 5, 5), hub.lasted
    assert min(hub.lasted) >= young * 0.9, hub.lasted

    # One that is old goes at once.
    assert h.resume_network()
    assert _wait_for(lambda: interface.online)
    time.sleep(young)
    assert h.pause_network()
    assert _wait_for(lambda: len(hub.lasted) == 6, 0.5)
    h.resume_network()
    assert _wait_for(lambda: interface.online)


def test_little_comes_in_over_one_laid_aside():
    """Android stops a closed app at any moment, also before the close: the
    radio must not go on for data that nobody reads."""
    hub = Hub()
    ours = socket.create_connection(("127.0.0.1", hub.port))
    assert _wait_for(lambda: hub.open)
    theirs = hub.open[0]
    h._lay_aside(ours)
    theirs.settimeout(0.5)
    sent = 0
    try:
        while sent < 4_000_000:
            sent += theirs.send(b"x" * 512)
    except TimeoutError:
        pass
    ours.settimeout(0.5)
    came = 0
    ours.setblocking(False)
    try:
        while True:
            chunk = ours.recv(65536)
            came += len(chunk)
            if not chunk or came > 200_000:
                break
    except BlockingIOError:
        pass
    assert came < 100_000, came
    ours.close()


def _saved():
    with open(FILE, encoding="utf-8") as fh:
        return json.load(fh)


def test_what_a_start_leaves_for_the_next():
    _setup(1.0)
    h._short_ends.clear()
    del h._young_connections[:]
    hub = types.SimpleNamespace(name=NAME)
    h._note_young_connection(hub)
    left = h._save_short_ends()
    assert 0.5 < left <= 1.0
    assert [name for name, _ in _saved()["young"]] == [NAME]
    # GO is ended by Android now. The next starts know, and one after the
    # other adds its own; the hub is left alone at the start from the third on.
    other = types.SimpleNamespace(name="another")
    for ended in (1, 2, 3):
        assert h._wait_at_start(other) == h._wait_at_start(hub) == 0.0
        h._read_short_ends(FOLDER)
        assert h._short_ends[NAME][0] == ended
        h._note_young_connection(hub)
        h._save_short_ends()
    # Unless GO would have no hub at all for so long.
    assert h._wait_at_start(hub) == 0.0
    assert 0.9 < h._wait_at_start(hub) <= 1.0
    h._read_short_ends(FOLDER)
    assert h._wait_at_start(other) == 0.0 < h._wait_at_start(hub)
    h._note_young_connection(hub)
    h._save_short_ends()
    # A connection that became old has not ended young.
    time.sleep(1.1)
    assert h._save_short_ends() is None and _saved()["young"] == []
    h._read_short_ends(FOLDER)
    assert h._short_ends[NAME][0] == 4
    # One more than it has seen now, and the hub would refuse the address.
    h._short_ends[NAME][0] = 5
    assert h._wait_at_start(hub) > 0.0
    h._short_ends[NAME][0] = 3

    # Ended by the hub, as told by the socket; not one that GO replaced or
    # that broke with the network.
    for how, replaced, counted in (
        ("closed by the hub", False, 4),
        ("reset", False, 4),
        ("closed by the hub", True, 4),
    ):
        hub = types.SimpleNamespace(name=NAME, rxb=0)
        hub._qortal_connected_at, hub._qortal_ended_how = time.monotonic(), how
        h._note_young_connection(hub)
        h._note_connection_end(hub, replaced=replaced)
        assert h._short_ends[NAME][0] == counted, how

    # The hub forgets after 12 hours, and so does GO.
    h._short_ends[NAME][1] -= h._SHORT_ENDS_KEPT_SECONDS + 1
    del h._young_connections[:]
    h._save_short_ends()
    h._short_ends[NAME][0] = 5
    assert h._wait_at_start(hub) == 0.0
    h._read_short_ends(FOLDER)
    assert h._short_ends == {}
    # A file that is broken or from a wrong clock does no harm.
    for text in ("", "[]", '{"ended": {"a": 1}, "young": []}', '{"ended": {}}'):
        with open(FILE, "w", encoding="utf-8") as fh:
            fh.write(text)
        h._read_short_ends(FOLDER)
    with open(FILE, "w", encoding="utf-8") as fh:
        json.dump({"ended": {NAME: [5, time.time() + 9e6]}, "young": []}, fh)
    h._read_short_ends(FOLDER)
    assert h._short_ends[NAME][1] <= time.time()


def test_such_a_hub_is_dialled_later():
    """Only once GO has been running for as long as a connection has to last."""
    young = 1.5
    _setup(young)
    hub = Hub()
    del h._young_connections[:]
    for count, waits in ((2, False), (5, True)):
        h._read_short_ends(FOLDER)
        h._short_ends[NAME] = [count, time.time()]
        began = time.monotonic()
        interface = _interface(hub)
        assert time.monotonic() - began < 1.0, "the start does not wait"
        RNS.Transport.interfaces = [interface]
        assert interface.online is not waits
        assert _wait_for(lambda: interface.online, 5)
        assert (time.monotonic() - began >= young * 0.9) is waits
        assert _wait_for(lambda: tunnels[-1:] == [interface])


if __name__ == "__main__":
    for _name, _check in list(globals().items()):
        if _name.startswith("test_"):
            _check()
            print("ok  ", _name)
