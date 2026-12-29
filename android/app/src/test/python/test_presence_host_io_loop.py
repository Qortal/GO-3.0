"""The thread that reads every hub stays idle while nothing comes in.

epoll reports a socket that ended, or has data, again and again until somebody
reads it. With the vendored I/O loop on real sockets, and with made-up hubs on
this computer of which one takes a connection and hangs up:

    python3 android/app/src/test/python/test_presence_host_io_loop.py

It also works under pytest.
"""

import os
import select
import socket
import struct
import sys
import threading
import time
import types
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

import RNS  # noqa: E402
from RNS.Interfaces import BackboneInterface as backbone_module  # noqa: E402
from _host_test_support import _as_rns_sets_it_up, _wait_for  # noqa: E402
import qortal_presence_host as h  # noqa: E402

Backbone = backbone_module.BackboneInterface
Client = backbone_module.BackboneClientInterface
_LOOP = Backbone._BackboneInterface__job
# Of one core. A loop that goes round and round takes all it can get.
_IDLE_PERCENT = 2.0


class Hub(Client):
    """One of GO's hubs, dialled by hand."""

    def __init__(self, name="hub", port=0):
        self.name, self.target_ip, self.target_port = name, "127.0.0.1", port
        self.initiator = True
        self.online = self.detached = self.reconnecting = False
        self.never_connected = True
        self.IN = self.OUT = True
        self.prefer_ipv6 = False
        self.max_reconnect_tries = None
        self.socket = None
        _as_rns_sets_it_up(self)


def _setup():
    RNS.Reticulum.panic_on_interface_error = False
    h._tune_rns_for_battery()
    _as_rns_sets_it_up(types.SimpleNamespace())
    Backbone.start()
    assert _wait_for(lambda: Backbone.epoll is not None and _loop_thread())


def _loop_thread():
    for thread in threading.enumerate():
        if getattr(thread, "_target", None) is _LOOP and thread.is_alive():
            return thread
    return None


def _loop_percent(seconds):
    """Processor time of the I/O loop, in percent of one core."""

    def ticks():
        with open(f"/proc/self/task/{_loop_thread().native_id}/schedstat") as fh:
            return int(fh.read().split()[0])

    began, before = time.monotonic(), ticks()
    time.sleep(seconds)
    return (ticks() - before) / 1e7 / (time.monotonic() - began)


def _in_epoll(sock):
    with open(f"/proc/self/fdinfo/{Backbone.epoll.fileno()}") as fh:
        numbers = [int(line.split()[1]) for line in fh if line.startswith("tfd")]
    return sock.fileno() in numbers


def _pair():
    server = socket.create_server(("127.0.0.1", 0))
    near = socket.create_connection(server.getsockname())
    far = server.accept()[0]
    server.close()
    return near, far


def _connected(hub):
    hub.socket, far = _pair()
    hub.online = True
    Backbone.add_client_socket(hub.socket, hub)
    return far


class MadeUpHub:
    """Takes connections on this computer. ``after``: hangs up so long after."""

    def __init__(self, after=None):
        self.after = after
        self.taken = 0
        self.server = socket.create_server(("127.0.0.1", 0))
        self.port = self.server.getsockname()[1]
        self.kept = []
        threading.Thread(target=self._run, daemon=True).start()

    def _run(self):
        while True:
            try:
                sock = self.server.accept()[0]
            except OSError:
                return
            self.taken += 1
            self.kept.append(sock)
            if self.after is not None:
                time.sleep(self.after)
                sock.setsockopt(
                    socket.SOL_SOCKET, socket.SO_LINGER, struct.pack("ii", 1, 0)
                )
                sock.close()

    def close(self):
        self.server.close()
        for sock in self.kept:
            sock.close()


# ── a socket that nobody reads any more ────────────────────────────────────


def test_a_number_that_belongs_to_nobody():
    _setup()
    near, far = _pair()
    Backbone.epoll.register(near.fileno())  # and no hub in the table for it
    far.close()
    assert _wait_for(lambda: not _in_epoll(near))
    assert _loop_percent(0.5) < _IDLE_PERCENT
    near.close()


def test_a_hub_that_has_another_connection_by_now():
    _setup()
    hub = Hub()
    old_far = _connected(hub)
    old = hub.socket
    far = _connected(hub)  # the old one was never taken out
    old_far.sendall(b"x")
    assert _wait_for(lambda: not _in_epoll(old))
    assert _loop_percent(0.5) < _IDLE_PERCENT
    # The one it has now is read as before.
    far.sendall(b"\x7e\x01\x02\x7e")
    assert _wait_for(lambda: hub.frames == [b"\x01\x02"]) and hub.online
    for sock in (old, old_far, hub.socket, far):
        sock.close()


def test_a_new_connection_that_gets_the_number_meanwhile():
    """Put into the table and epoll by another thread, just when the loop takes
    the number out: it has to be read."""
    _setup()
    hub = Hub()
    near, far = _pair()
    number = near.fileno()
    hub.socket = near
    seen = []
    deregister = Backbone.deregister_fileno

    def deregister_fileno(fileno):
        if fileno == number and not seen:
            seen.append(fileno)
            Backbone.add_client_socket(near, hub)
        deregister(fileno)

    Backbone.deregister_fileno = staticmethod(deregister_fileno)
    try:
        Backbone.stop_reading(number)
    finally:
        Backbone.deregister_fileno = staticmethod(deregister)
    assert seen and _in_epoll(near)
    Backbone.stop_reading(number)
    assert _in_epoll(near), "somebody reads it"
    Backbone.spawned_interface_filenos.pop(number, None)
    Backbone.stop_reading(number)
    assert not _in_epoll(near)
    near.close()
    far.close()


def test_the_number_of_a_connection_that_just_ended():
    """Another hub's next connection has it at once. What epoll said about the
    one before must not end that one, or GO never hears from the hub again."""
    _setup()
    other = Hub("other")
    kept = []

    class Ends(Hub):
        def receive(self, data):
            if not data and not kept:
                kept.append(_connected(other))

    hub = Ends()
    far = _connected(hub)
    number = hub.socket.fileno()
    Backbone.deregister_fileno(number)
    hub.transmit_buffer.append(b"not sent yet")
    far.close()
    Backbone.epoll.register(number, select.EPOLLIN | select.EPOLLOUT)
    assert _wait_for(lambda: kept and other.socket is not None)
    assert other.socket.fileno() == number, "the lowest free one"
    kept[0].sendall(b"\x7e\x01\x02\x7e")
    assert _wait_for(lambda: other.frames == [b"\x01\x02"]) and other.online
    other.socket.close()
    kept[0].close()


def test_a_number_that_is_taken_out_while_the_loop_looks():
    """By a redial. An exception would end the loop, and no hub is read again."""
    _setup()
    hub, stays = Hub(), Hub("stays")
    far, stays_far = _connected(hub), _connected(stays)
    number = hub.socket.fileno()

    class Table(dict):
        def __contains__(self, key):
            found = super().__contains__(key)
            if key == number:
                self.pop(number, None)
            return found

    saved = Backbone.spawned_interface_filenos
    Backbone.spawned_interface_filenos = Table(saved)
    try:
        far.sendall(b"\x7e\x01\x02\x7e")
        time.sleep(0.2)
        stays_far.sendall(b"\x7e\x03\x04\x7e")
        assert _wait_for(lambda: stays.frames == [b"\x03\x04"])
        assert _loop_thread()
    finally:
        saved.pop(number, None)
        Backbone.spawned_interface_filenos = saved
    for sock in (hub.socket, far, stays.socket, stays_far):
        sock.close()


# ── a hub that sends more than GO can keep up with ─────────────────────────


def test_it_is_read_again_after_some_seconds():
    """RNS stops reading it for 48 times the time since it last looked."""
    _setup()
    seconds = Backbone.DP_IC_MAX_HOLD
    assert seconds <= 12.0
    queue = types.SimpleNamespace(qsize=lambda *_: 0)
    with mock.patch.object(RNS.Transport, "inbound_queues", queue):
        for at_once in (True, False):
            for counted in (5000, 0):  # nothing yet: just after a look
                hub = Hub()
                far = _connected(hub)
                queue.qsize = lambda *_: 0 if at_once else 900
                hub.dp_ingress_bytes = counted
                Backbone._dp_ic_snapshot = time.time() - 600  # it slept
                hub.dp_ingress_packets = 50  # from here on a look finds it
                if at_once:
                    Backbone._throttle_immediate(900)
                assert _wait_for(lambda: hub.dp_ingress_hold if counted else hub.dp_ingress_gated)
                assert (hub.dp_ingress_hold or 0) - time.time() <= seconds
                Backbone.spawned_interface_filenos.pop(hub.socket.fileno())
                hub.socket.close()
                far.close()


def test_taken_out_whatever_the_table_says():
    """The old connection stays open for a while (_HUB_YOUNG_SECONDS)."""
    _setup()
    for other in (Hub("another"), None):
        hub = Hub()
        far = _connected(hub)
        old, number = hub.socket, hub.socket.fileno()
        table = Backbone.spawned_interface_filenos
        if other is None:
            table.pop(number, None)
        else:
            table[number] = other
        h._forget_socket(hub, old)
        assert not _in_epoll(old)
        assert table.get(number) is other, "not this hub's to take out"
        hub.socket = None
        far.close()
        assert _loop_percent(0.3) < _IDLE_PERCENT
        table.pop(number, None)
        old.close()


def test_the_table_gives_back_what_was_not_meant():
    """Another hub gets the number between the look and the taking out."""
    _setup()
    ended, other = Hub("ended"), Hub("other")
    other.socket, far = _pair()
    number = other.socket.fileno()

    class Table(h._HubSockets):
        def get(self, key, *default):
            found = super().get(key, *default)
            if found is ended:
                self[key] = other
            return found

    table = Table({number: ended})
    table.pop(number)
    assert dict(table) == {number: other}
    other.socket.close()
    far.close()
    assert table.pop(number) is other and not table


# ── a hub that hangs up, beside one that stays ─────────────────────────────


def test_a_hub_that_hangs_up_beside_one_that_stays():
    _setup()
    hangs_up, stays = MadeUpHub(after=0.1), MadeUpHub()
    hubs = [Hub("hangs up", hangs_up.port), Hub("stays", stays.port)]
    saved = Client.RECONNECT_WAIT, h._hub_interfaces, RNS.Transport.synthesize_tunnel
    Client.RECONNECT_WAIT = 0.5
    h._hub_interfaces = lambda: list(hubs)
    RNS.Transport.synthesize_tunnel = staticmethod(
        lambda hub: hub.process_outgoing(b"tunnel")
    )
    try:
        for hub in hubs:
            hub.initial_connect()
        busy = _loop_percent(4.0)
        assert busy < _IDLE_PERCENT, f"{busy:.1f} % of a core"
        assert hangs_up.taken == 2, "once, and once again: then it is left alone"
        assert stays.taken == 1 and hubs[1].online and not hubs[0].online
        assert hubs[0]._qortal_young_ends == 2
    finally:
        for hub in hubs:
            hub.detached = True
        hangs_up.close()
        stays.close()
        Client.RECONNECT_WAIT, h._hub_interfaces, RNS.Transport.synthesize_tunnel = saved


def test_a_hub_is_used_again_after_an_error():
    """Something is sent just when its connection ends: RNS tears the hub down.
    The next connection has to send again, or GO only hears from then on."""
    _setup()
    made_up = MadeUpHub()
    hub = Hub("hub", made_up.port)
    far = _connected(hub)
    Backbone.deregister_fileno(hub.socket.fileno())
    hub.process_outgoing(b"x")
    assert not hub.online and not hub.OUT and not hub.IN
    hub.socket.close()
    far.close()
    try:
        assert h._connect_current(hub, h._generation_of(hub), initial=True)
        assert hub.online and hub.OUT and hub.IN
    finally:
        hub.detach()
        made_up.close()


if __name__ == "__main__":
    for _name, _check in list(globals().items()):
        if _name.startswith("test_"):
            _check()
            print("ok  ", _name)
