"""Hubs that keep a connection up and send nothing (qortal_presence_host.py).

First step by step with stand-ins and a clock of its own, then on real sockets
with the vendored RNS classes for how a connection ended:

    python3 android/app/src/test/python/test_presence_host_silent_hub.py

It also works under pytest.
"""

import json
import os
import socket
import struct
import sys
import threading
import time
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

import RNS  # noqa: E402
from RNS.Interfaces import BackboneInterface as backbone_module  # noqa: E402
from _host_test_support import _wait_for  # noqa: E402
import qortal_presence_host as h  # noqa: E402


class Clock:
    """time.monotonic() for the host, moved by hand."""

    def __init__(self):
        self.now = 10_000.0

    def monotonic(self):
        return self.now

    def sleep(self, _seconds):
        pass

    def __getattr__(self, name):
        return getattr(time, name)


class Hub:
    def __init__(self, name):
        self.name = name
        self.online = True
        self.detached = False
        self.socket = object()
        self.rxb = self.txb = 0

    def __str__(self):
        return f"BackboneInterface[{self.name}/hub.example:4444]"


class Rig:
    """The host with these hubs, a clock, and what it asked and redialled."""

    def __init__(self, *names):
        self.clock = Clock()
        self.hubs = [Hub(name) for name in names]
        self.asked = []
        self.redialled = []
        self.answers = set()
        self.in_call = False
        self.pb = types.SimpleNamespace(
            _destination=types.SimpleNamespace(hash=b"own"),
            collect_transport_state=self._state,
        )
        for hub in self.hubs:
            self.connect(hub)

    def connect(self, hub):
        hub.socket = object()
        hub.online = True
        hub._qortal_connected_at = self.clock.now
        hub._qortal_connected_rxb, hub._qortal_connected_txb = hub.rxb, hub.txb

    def _state(self):
        online = [hub for hub in self.hubs if hub.online]
        return {
            "onlineHubInterfaces": len(online),
            "onlineRemoteHubInterfaces": len(online),
            "reachability": "hub-connected" if online else "disconnected",
            "hubSummary": ",".join(
                f"{hub}={'online' if hub.online else 'offline'}" for hub in self.hubs
            ),
        }

    def _request_path(self, destination, on_interface=None):
        assert destination == b"own"
        self.asked.append((on_interface.name, self.clock.now))
        if on_interface.name in self.answers:
            on_interface.rxb += 199

    def _refresh(self, hub, _generation, drop=False, **_kwargs):
        assert drop, "reset, never closed: it may only have hung"
        self.redialled.append((hub.name, self.clock.now - hub._qortal_connected_at))
        self.connect(hub)

    def __enter__(self):
        self.saved = {
            name: getattr(h, name)
            for name in (
                "time",
                "_hub_interfaces",
                "_refresh_interface",
                "_move_links_off",
                "_begin_redial",
                "_in_call",
                "_network_paused",
                "_silent_looked_at",
            )
        }
        self.request_path = RNS.Transport.request_path
        RNS.Transport.request_path = staticmethod(self._request_path)
        h.time = self.clock
        h._hub_interfaces = lambda: list(self.hubs)
        h._refresh_interface = self._refresh
        h._move_links_off = lambda _hub: 0
        h._begin_redial = lambda _hub: 1
        h._in_call = lambda: self.in_call
        h._silent_looked_at = self.clock.now
        h._install_silent_hub_watch(self.pb)
        return self

    def __exit__(self, *_exc):
        for name, value in self.saved.items():
            setattr(h, name, value)
        RNS.Transport.request_path = self.request_path

    def run(self, seconds, step=20.0, each=None):
        """Let the monitor loop look every ``step`` seconds."""
        state = None
        for _ in range(int(seconds / step)):
            self.clock.now += step
            if each:
                each()
            redials = len(self.redialled)
            state = self.pb.collect_transport_state()
            for thread in threading.enumerate():
                if thread.name == "presence-host-refresh":
                    thread.join(5)
            if len(self.redialled) != redials:
                state = self.pb.collect_transport_state()
        return state


def test_silent_from_the_start():
    with Rig("a", "b") as rig:
        rig.answers.add("b")
        state = rig.run(80)
        # Not sure yet: it still counts, and it was asked.
        assert state["onlineRemoteHubInterfaces"] == 2
        assert [name for name, _ in rig.asked].count("a") == 2
        state = rig.run(40)
        assert state["onlineRemoteHubInterfaces"] == state["onlineHubInterfaces"] == 1
        assert state["reachability"] == "hub-connected"
        assert "a/hub.example:4444]=silent" in state["hubSummary"]
        assert "b/hub.example:4444]=online" in state["hubSummary"]
        assert [name for name, _ in rig.redialled] == ["a"]
        # The new connection has to prove itself first.
        assert h._is_silent(rig.hubs[0]) and not h._is_silent(rig.hubs[1])
        rig.hubs[0].rxb += 1
        assert not h._is_silent(rig.hubs[0])
        assert rig.run(20)["onlineRemoteHubInterfaces"] == 2
        assert rig.hubs[0]._qortal_silent_dials == 0


def test_packets_of_no_use_are_no_silence():
    """Announces RNS has heard already, or lets nobody through with."""
    with Rig("a", "b") as rig:
        a, b = rig.hubs
        a.frxb = b.frxb = 0

        def comes_in():
            a.frxb += 199

        rig.run(200, each=comes_in)
        assert [name for name, _ in rig.redialled] == ["b"]
        assert h._hub_detail(a)["rx"] == a.frxb > 0


def test_the_wait_grows_and_no_connection_ends_young():
    with Rig("a") as rig:
        rig.run(4 * 3600)
        ages = [age for _, age in rig.redialled]
        assert min(ages) >= h._SILENT_SECONDS > 4 * h._HUB_YOUNG_SECONDS
        assert ages == sorted(ages) and ages[1] >= 1.7 * ages[0]
        assert ages[-1] >= h._SILENT_MAX_SECONDS
        assert len(ages) <= 12, "4 hours: a dozen connections at most"
        state = rig.run(20)
        assert state["onlineRemoteHubInterfaces"] == 0
        assert state["reachability"] == "disconnected"


def test_a_quiet_hub_that_answers_is_left_alone():
    with Rig("a") as rig:
        rig.answers.add("a")
        state = rig.run(3600)
        assert not rig.redialled and state["onlineRemoteHubInterfaces"] == 1
        assert 40 <= len(rig.asked) <= 80, "one small packet a minute at most"


def test_a_hub_with_traffic_is_never_asked():
    with Rig("a") as rig:
        def traffic():
            rig.hubs[0].rxb += 100

        rig.run(3600, each=traffic)
        assert not rig.asked and not rig.redialled


def test_silent_later_on():
    with Rig("a") as rig:
        rig.hubs[0].rxb = 5000
        rig.run(600, each=lambda: setattr(rig.hubs[0], "rxb", rig.hubs[0].rxb + 1))
        rig.run(80)
        assert not rig.redialled
        rig.run(40)
        assert len(rig.redialled) == 1


def test_not_in_a_call_and_not_while_paused():
    with Rig("a") as rig:
        rig.in_call = True
        state = rig.run(600)
        assert not rig.redialled and state["onlineRemoteHubInterfaces"] == 0
        rig.in_call = False
        h._network_paused = True
        rig.run(600)
        assert not rig.redialled
        h._network_paused = False
        rig.run(120)
        assert len(rig.redialled) == 1


def test_after_a_freeze_it_is_asked_again():
    with Rig("a") as rig:
        rig.run(60)
        assert len(rig.asked) == 1
        rig.clock.now += 3600
        rig.run(20)
        rig.run(20)
        assert not rig.redialled and not h._is_silent(rig.hubs[0])
        rig.run(60)
        assert len(rig.redialled) == 1


def test_another_network_starts_over():
    with Rig("a") as rig:
        rig.run(400)
        assert rig.hubs[0]._qortal_silent_dials >= 1
        h._forget_silence(rig.hubs[0])
        assert not h._is_silent(rig.hubs[0])


def test_a_silent_hub_is_not_the_one_that_is_up():
    with Rig("a", "b") as rig:
        a, b = rig.hubs
        rig.answers.add("b")
        for hub in (a, b):
            hub._qortal_dial_seconds = 0.1
        rig.run(120)
        assert h._is_settled(b) and not h._is_settled(a)
        assert h._another_is_up(a) and not h._another_is_up(b)
        b.online = False
        assert not h._any_is_online()


# ── how a connection ended, on real sockets ────────────────────────────────


def _pair():
    server = socket.create_server(("127.0.0.1", 0))
    near = socket.create_connection(server.getsockname())
    far = server.accept()[0]
    server.close()
    return near, far


def test_how_it_ended():
    near, far = _pair()
    assert h._how_it_ended(near) is None, "still up"
    far.close()
    assert near.recv(1) == b"" and h._how_it_ended(near) == "closed by the hub"
    near.close()
    assert h._how_it_ended(near) is None and h._how_it_ended(None) is None

    near, far = _pair()
    far.setsockopt(socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0))
    far.close()
    try:
        near.recv(1)
    except ConnectionResetError:
        pass
    assert h._how_it_ended(near) == "reset"
    near.close()


def test_the_hub_socket_guard_notes_it():
    Backbone = backbone_module.BackboneInterface
    Backbone._job_active = True  # no loop: this check is it

    class Client(backbone_module.BackboneClientInterface):
        def __init__(self):
            self.initiator = True

    class Spawned(Client):
        def __init__(self):
            self.initiator = False

    h._install_hub_socket_guards(Backbone, Client)
    for hub, noted in ((Client(), "closed by the hub"), (Spawned(), None)):
        near, far = _pair()
        hub.socket = near
        Backbone.add_client_socket(near, hub)
        far.close()
        near.recv(1)
        Backbone.deregister_fileno(near.fileno())
        assert getattr(hub, "_qortal_ended_how", None) == noted
        Backbone.spawned_interface_filenos.pop(near.fileno(), None)
        near.close()


def test_why_it_could_not_be_dialled():
    hub = Hub("a")
    for exc, why in (
        (ConnectionRefusedError(111, "x"), "refused"),
        (TimeoutError("timed out"), "no answer"),
        (socket.gaierror(-2, "x"), "name not found"),
        (OSError(101, "x"), "no route"),
        (OSError(9, "x"), "closed at once"),
        (ValueError("a host name"), "ValueError"),
    ):
        h._note_dial_failed(hub, exc)
        assert hub._qortal_last_dial_failed[0] == why
    h._note_dial_failed(hub, InterruptedError())
    assert hub._qortal_last_dial_failed[0] == "ValueError", "a newer dial took over"


def test_hub_detail():
    near, far = _pair()
    hub = Hub("Community Hub")
    hub.socket = near
    hub.rxb, hub.txb = 5000, 9000
    hub._qortal_connected_rxb, hub._qortal_connected_txb = 5000, 8000
    hub._qortal_connected_at = time.monotonic() - 65
    detail = h._hub_detail(hub)
    assert detail["name"] == "Community Hub" and detail["state"] == "online"
    assert 65_000 <= detail["forMs"] < 66_000
    assert (detail["rx"], detail["rxRaw"], detail["tx"]) == (0, 0, 1000)
    assert "lastDataMs" not in detail and "lastEnd" not in detail
    far.sendall(b"hello")
    assert _wait_for(lambda: h._hub_detail(hub)["rxRaw"] == 5)
    assert h._hub_detail(hub)["lastDataMs"] < 5_000
    assert "version" not in detail and "asksTooMuch" not in detail
    hub.remote_vers, hub.remote_dst_cost, hub.remote_pr_cost = (1, 6, 2), 23.5, 15.8
    detail = h._hub_detail(hub)
    assert (detail["version"], detail["asksTooMuch"]) == ("1.6.2", False)
    hub.remote_dst_cost = 25.5
    assert h._hub_detail(hub)["asksTooMuch"] is True

    hub.online = False
    hub._qortal_ended_how = "timed out"
    h._note_connection_end(hub)
    h._note_dial_failed(hub, ConnectionRefusedError())
    detail = h._hub_detail(hub)
    assert detail["state"] == "offline" and detail["forMs"] < 5_000
    assert detail["lastEnd"]["how"] == "timed out"
    assert 65_000 <= detail["lastEnd"]["afterMs"] < 70_000
    assert detail["lastDialFailed"]["why"] == "refused"
    assert "example" not in json.dumps(detail), "no address"
    near.close()
    far.close()


def _connection(hub, seconds, received=0):
    """One connection of ``hub`` that lasted for ``seconds``."""
    hub._qortal_connected_at = time.monotonic() - seconds
    hub._qortal_connected_rxb = hub.rxb
    hub.rxb += received
    hub.online = False
    h._note_connection_end(hub)


def test_a_hub_that_turns_the_address_away():
    """It takes the connection and closes it at once, again and again."""
    hub = Hub("Community Hub")
    _connection(hub, 0.1)
    assert h._hub_state(hub) == "offline", "once can be anything"
    _connection(hub, 0.1)
    assert h._hub_detail(hub)["state"] == h._hub_summary(hub)["state"] == "turned away"
    # On another network it answers, or cannot be reached at all.
    h._note_dial_failed(hub, ConnectionRefusedError())
    assert h._hub_state(hub) == "offline"
    _connection(hub, 0.1)
    assert h._hub_state(hub) == "turned away"
    hub.online, hub._qortal_connected_at = True, time.monotonic()
    assert h._hub_state(hub) == "online"
    _connection(hub, 30, received=100)
    assert h._hub_state(hub) == "offline"

    # Neither one that ends a connection later, nor one that said something.
    for seconds, received in ((12, 0), (0.1, 50)):
        other = Hub("another")
        for _ in range(3):
            _connection(other, seconds, received)
        assert h._hub_state(other) == "offline", (seconds, received)


def test_such_a_hub_is_dialled_less_and_less():
    waits = []
    saved = h._wait_while_another_is_up, h._another_is_up
    h._tune_rns_for_battery()

    def wait(hub, seconds, _generation):
        waits.append(round(seconds))
        h._begin_redial(hub)  # somebody else dials it: this loop ends

    h._wait_while_another_is_up, h._another_is_up = wait, lambda _hub: True
    try:
        for seconds in (0.1, 12):
            hub = Hub("Community Hub")
            hub.initiator, hub.reconnecting = True, False
            hub._qortal_young_ends = hub._qortal_refused = 1
            for _ in range(8):
                hub.reconnecting = hub.detached = hub.online = False
                hub._qortal_connected_at = time.monotonic() - seconds
                backbone_module.BackboneClientInterface.reconnect(hub)
    finally:
        h._wait_while_another_is_up, h._another_is_up = saved
    assert waits[:8] == [22, 44, 88, 176, 352, 704, 900, 900], waits
    assert waits[8:] == [22, 44, 60, 60, 60, 60, 60, 60], waits


if __name__ == "__main__":
    for _name, _check in list(globals().items()):
        if _name.startswith("test_"):
            _check()
            print("ok  ", _name)
