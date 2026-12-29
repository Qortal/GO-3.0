"""How GO finds hubs over which there is somebody (_look_for_people).

Step by step with stand-ins for the hubs and a clock of its own, and with made-up
hubs on this computer for the connections. No other address is ever dialled:

    python3 android/app/src/test/python/test_presence_host_found_hubs.py

It also works under pytest. test_presence_host_first_link.py goes all the way.
"""

import json
import os
import socket
import sys
import tempfile
import time
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

import RNS  # noqa: E402
from RNS import Discovery  # noqa: E402
from RNS.Interfaces.BackboneInterface import (  # noqa: E402
    BackboneClientInterface as Client,
    BackboneInterface as Backbone,
)
from RNS.vendor import umsgpack  # noqa: E402
from _host_test_support import _wait_for  # noqa: E402
import qortal_presence_host as h  # noqa: E402

_SAVED = {
    name: getattr(h, name)
    for name in (
        "time",
        "_hub_interfaces",
        "_links_over",
        "_leave_found_hub",
        "_dial_found_hub",
        "_add_found_hub",
        "_is_public_address",
        "_in_call",
        "_LOST_ANNOUNCE_WAIT_SECONDS",
    )
}


class Clock:
    """time.monotonic() for the host, moved by hand."""

    def __init__(self):
        self.now = 10_000.0

    def monotonic(self):
        return self.now

    def __getattr__(self, name):
        return getattr(time, name)


class Hub:
    def __init__(self, number, up_since=None, found=True):
        self.target_ip, self.target_port = f"9.9.9.{number}", 4242
        name = h._found_hub_name(self.target_ip, self.target_port)
        self.name = name if found else "a hub of GO's own"
        self.online = up_since is not None
        self.detached = False
        self._qortal_connected_at = up_since
        self.links = 0


class Rig:
    """The host with these hubs; the dials and goodbyes are written down."""

    def __init__(self, *hubs, met=False, linked=False):
        self.clock = h.time = Clock()
        self.hubs = [Hub(0, 0.0, found=False), *hubs]
        self.dialled, self.left = [], []
        self.pb = types.SimpleNamespace(
            _known_peers={"peer": object()} if met else {},
            _candidate_peers={},
            _overlay_links_by_id={},
            _overlay_link_is_fanout_usable=lambda state: state is not False,
            collect_transport_state=lambda: "state",
        )
        h._hub_interfaces = lambda: list(self.hubs)
        h._links_over = lambda hub, unrouted=True: [object()] * hub.links
        h._leave_found_hub = self._leave
        h._add_found_hub = self._dial
        for known in (h._found_candidates, h._found_hubs_left, h._found_hubs_asked):
            known.clear()
        h._alone_since = None
        h._network_paused = False
        h._own_hubs_enough_since = None
        h._found_hubs_saved = []
        h._in_call = lambda: False
        self.link(linked)
        self.folder = tempfile.mkdtemp(prefix="qortal-found-hubs-")
        os.environ["QORTAL_RETICULUM_CONFIG_DIR"] = self.folder

    def _dial(self, *endpoint):
        self.dialled.append(endpoint)
        h._found_hubs_asked.discard(endpoint[0])

    def _leave(self, hub):
        self.left.append(hub)
        self.hubs.remove(hub)

    def hears_of(self, *numbers):
        for number in numbers:
            h._found_candidates[f"8.8.8.{number}"] = 4242

    def link(self, up=True, over=()):
        self.pb._overlay_links_by_id = {"link": up and {}}
        for number, hub in enumerate(over):
            link = types.SimpleNamespace(attached_interface=hub)
            self.pb._overlay_links_by_id[number] = {"link": link}

    def look(self, after=0.0):
        """What is dialled and let go ``after`` seconds from the last look."""
        self.clock.now += after
        dialled, left = len(self.dialled), len(self.left)
        h._look_for_people(self.pb)
        assert _wait_for(lambda: not h._found_hubs_asked)
        return self.dialled[dialled:], self.left[left:]

    def saved(self):
        try:
            with open(os.path.join(self.folder, h._FOUND_HUBS_FILE)) as fh:
                return [tuple(endpoint) for endpoint in json.load(fh)]
        except OSError:
            return None

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        for name, value in _SAVED.items():
            setattr(h, name, value)
        h._network_paused = False


# How the stamp in such an announce is made since Reticulum 1.6, and before.
_ROUNDS = Discovery.InterfaceAnnouncer.WORKBLOCK_EXPAND_ROUNDS
_ROUNDS_BEFORE = Discovery.InterfaceAnnouncer.WORKBLOCK_EXPAND_ROUNDS_LEGACY


def _stamped(info, value=Discovery.InterfaceAnnouncer.DEFAULT_STAMP_VALUE, rounds=_ROUNDS):
    """What a hub that can be used puts into its announce."""
    packed = umsgpack.packb(info)
    block = RNS.Stamps.stamp_workblock(RNS.Identity.full_hash(packed), rounds)
    for number in range(1 << 24):
        stamp = number.to_bytes(32, "big")
        found = RNS.Stamps.stamp_value(block, stamp)
        if found >= value if value else found < 5:
            return bytes([0]) + packed + stamp
    raise AssertionError("no stamp found")


def _info(host="9.9.9.9", port=4242, **changes):
    info = {
        Discovery.INTERFACE_TYPE: "BackboneInterface",
        Discovery.TRANSPORT: True,
        Discovery.TRANSPORT_ID: bytes(16),
        Discovery.NAME: "Somebody's hub",
        Discovery.LATITUDE: None,
        Discovery.LONGITUDE: None,
        Discovery.HEIGHT: None,
        Discovery.REACHABLE_ON: host,
        Discovery.PORT: port,
    }
    info.update({getattr(Discovery, name): value for name, value in changes.items()})
    return info


def _hears(pb, app_data):
    """GO's own handler gets the announce of a hub."""
    _reticulum()
    RNS.Transport.announce_handlers.clear()
    # RNS looks for the way to it, which the announce itself would have made.
    RNS.Transport.hops_to = staticmethod(lambda _hash: 1)
    h._install_hub_search(pb)
    h._install_hub_search(pb)
    ((handler,),) = RNS.Transport.announce_handlers.values()
    assert handler.aspect_filter == "rnstransport.discovery.interface"
    h._found_candidates.clear()
    identity = types.SimpleNamespace(hash=bytes(16))
    handler.received_announce(bytes(16), identity, app_data)
    return list(h._found_candidates.items())


# ── which hubs can be used ─────────────────────────────────────────────────


def test_a_hub_that_announces_itself_is_remembered():
    with Rig() as rig:
        assert _hears(rig.pb, _stamped(_info())) == [("9.9.9.9", 4242)]
        server = _info(port=4343, INTERFACE_TYPE="TCPServerInterface")
        assert _hears(rig.pb, _stamped(server)) == [("9.9.9.9", 4343)]
        older = _stamped(_info(), rounds=_ROUNDS_BEFORE)
        assert _hears(rig.pb, older) == [("9.9.9.9", 4242)], "one with Reticulum 1.5"


def test_one_address_is_one_hub():
    """Whatever else stands with it, and however it is written."""
    with Rig() as rig:
        assert _hears(rig.pb, _stamped(_info(host="2620:00FE:0::fe"))) == [
            ("2620:fe::fe", 4242)
        ]
        ((handler,),) = RNS.Transport.announce_handlers.values()
        for host, port in (("2620:fe::fe", 4343), ("Hub.example.net", 1), ("hub.EXAMPLE.net", 2)):
            handler.received_announce(
                bytes(16), types.SimpleNamespace(hash=bytes(16)), _stamped(_info(host, port))
            )
        assert h._found_candidates == {"2620:fe::fe": 4343, "hub.example.net": 2}


def test_only_with_the_work_done_for_it():
    with Rig() as rig:
        assert _hears(rig.pb, _stamped(_info()))
        assert _hears(rig.pb, _stamped(_info(), value=0)) == []


def test_not_one_that_is_no_use():
    with Rig() as rig:
        assert _hears(rig.pb, _stamped(_info()))
        asks = _info(DST_COST=RNS.Transport.DESTINATION_COST, PR_COST=RNS.Transport.PR_COST)
        assert _hears(rig.pb, _stamped(asks)) == [("9.9.9.9", 4242)]
        for info in (
            _info(TRANSPORT=False),
            _info(IFAC_NETNAME="another network"),
            _info(INTERFACE_TYPE="RNodeInterface", FREQUENCY=1, BANDWIDTH=1,
                  SPREADINGFACTOR=7, CODINGRATE=5),
            _info(host="192.168.1.1"),
            # It passes on nothing with less work in it than GO's.
            _info(DST_COST=RNS.Transport.DESTINATION_VALUE + 1),
            _info(PR_COST=RNS.Transport.PR_VALUE + 1),
        ):
            assert _hears(rig.pb, _stamped(info)) == [], info


def test_only_addresses_on_the_internet():
    for host in ("9.9.9.9", "2620:fe::fe", "hub.example.net", "a-b.example.org"):
        assert h._is_usable_endpoint(host, 4242), host
    for host in (
        "127.0.0.1", "192.168.1.1", "10.0.0.1", "172.16.3.4", "169.254.1.1",
        "100.64.0.1", "0.0.0.0", "224.0.0.1", "::1", "fe80::1", "fd00::1",
        "::ffff:192.168.1.1", "200:1234::1", "localhost", "router", "nas.local",
        "x.onion", "a.i2p", "hub.example.net\n  passphrase = x", "", None, 5,
        "-.-", "9.9.9", "9.9.9.9.", "2620:fe::fe%1", "2620:fe::fe%\n5",
    ):  # fmt: skip
        assert not h._is_usable_endpoint(host, 4242), host
    for port in (0, -1, 65536, "4242", None):
        assert not h._is_usable_endpoint("9.9.9.9", port), port


def test_a_name_that_stands_for_the_home_is_not_dialled():
    made = []
    saved = socket.getaddrinfo, Client.__init__
    Client.__init__ = lambda *_args, **_kwargs: made.append(1)
    try:
        for found in (["192.168.1.1"], ["9.9.9.9", "10.0.0.1"], []):
            socket.getaddrinfo = lambda *_args, found=found, **_kwargs: [
                (socket.AF_INET, socket.SOCK_STREAM, 6, "", (host, 4242)) for host in found
            ]
            h._found_hubs_asked.add("hub.example.net")
            h._add_found_hub("hub.example.net", 4242)
            assert not made and not h._found_hubs_asked
        # One that was tried already is not tried again under another name.
        socket.getaddrinfo = lambda *_args, **_kwargs: [
            (socket.AF_INET, socket.SOCK_STREAM, 6, "", ("9.9.9.9", 4242))
        ]
        h._found_hubs_left.clear()
        for name in ("one.example.net", "two.example.net"):
            h._add_found_hub(name, 4242)
        assert len(made) == 1
    finally:
        h._found_hubs_left.clear()
        socket.getaddrinfo, Client.__init__ = saved


def test_a_name_may_stand_for_something_else_later():
    """Each dial looks at the address it is going to use, also in a call."""
    _reticulum()
    server = socket.create_server(("127.0.0.1", 0))
    server.settimeout(0.3)
    port = server.getsockname()[1]
    hub = types.SimpleNamespace(
        name=h._found_hub_name("hub.example.net", port), target_ip="127.0.0.1",
        target_port=port, prefer_ipv6=False, online=False,
    )  # fmt: skip
    hub.usable_addresses = lambda found: Client.usable_addresses(hub, found)
    try:
        Client.connect(hub, initial=False)
        raise AssertionError("connected")
    except OSError as exc:
        assert "no address on the internet" in str(exc)
    assert h._look_up(hub, lambda: False) == []
    try:
        server.accept()
        raise AssertionError("dialled")
    except TimeoutError:
        pass
    # GO's own hubs may be anywhere.
    hub.name = "a hub of GO's own"
    assert h._look_up(hub, lambda: False)
    server.close()


# ── when GO looks for them ─────────────────────────────────────────────────


def test_a_phone_that_has_met_nobody_looks_at_once():
    with Rig() as rig:
        rig.hears_of(1, 2, 3, 4, 5)
        dialled, _left = rig.look()
        assert len(set(dialled)) == h._FOUND_HUBS_AT_ONCE == 3


def test_a_phone_that_knows_people_waits_for_them_first():
    with Rig(met=True) as rig:
        rig.hears_of(1)
        assert rig.look() == ([], [])
        assert rig.look(after=15) == ([], [])
        rig.link()
        rig.look(after=2)
        rig.link(up=False)
        assert rig.look(after=10) == ([], []), "counted from when it was alone"
        assert rig.look(after=21) == ([("8.8.8.1", 4242)], [])


def test_a_phone_that_stays_alone_goes_on_with_one_at_a_time():
    with Rig() as rig:
        assert rig.look() == ([], [])
        rig.hears_of(1, 2, 3)
        assert len(rig.look(after=h._LONG_ALONE_SECONDS + 1)[0]) == 1


def test_without_the_last_link_everybody_is_looked_for_quickly_again():
    with Rig(linked=True) as rig:
        rig.look()
        h._looked_for["a1"] = h._Tries(h._LOOK_AGAIN_WAITS)
        h._look_announces.count = 5
        rig.look()
        assert h._looked_for and h._look_announces.count == 5
        rig.link(up=False)
        rig.look()
        assert not h._looked_for and h._look_announces.count == 1
        h._looked_for["a1"] = h._Tries(h._LOOK_AGAIN_WAITS)
        rig.look()
        assert h._looked_for, "only once"
        h._looked_for.clear()


def test_no_search_with_a_link_or_in_a_pause():
    with Rig(linked=True) as rig:
        rig.hears_of(1)
        assert rig.look(after=600) == ([], [])
        rig.link(up=False)
        h._network_paused = True
        assert rig.look(after=600) == ([], [])


def test_it_looks_whenever_the_bridge_looks_at_its_hubs():
    with Rig() as rig:
        _hears(rig.pb, _stamped(_info()))
        rig.dialled.clear()
        rig.clock.now += 9_000
        assert rig.pb.collect_transport_state() == "state"
        assert _wait_for(lambda: rig.dialled == [("9.9.9.9", 4242)])
        assert not h._found_hubs_asked
        del rig.pb._overlay_links_by_id
        assert rig.pb.collect_transport_state() == "state", "whatever happens"


def test_never_more_than_a_few_and_none_twice():
    with Rig(Hub(1, 9_999.0), Hub(2, 9_999.0)) as rig:
        rig.hears_of(1, 2)
        h._found_candidates["9.9.9.1"] = 4242  # in use
        dialled, _left = rig.look()
        assert len(dialled) == 1
        rig.hubs.pop()
        assert len(rig.look(after=5)[0]) == 1
        rig.hubs.pop()
        h._found_candidates.pop("9.9.9.1")
        assert rig.look(after=600) == ([], []), "both were tried"
        rig.link()
        rig.look()
        rig.link(up=False)
        assert len(rig.look(after=3600)[0]) == 2


# ── which ones stay ────────────────────────────────────────────────────────


def test_a_hub_that_stays_silent_is_let_go():
    with Rig() as rig:
        silent, heard, linked = (Hub(n, rig.clock.now) for n in (1, 2, 3))
        rig.hubs += [silent, heard, linked]
        linked.links = 1
        assert rig.look(after=290) == ([], [])
        heard._qortal_peer_heard_at = rig.clock.now
        assert rig.look(after=20) == ([], [silent])
        assert rig.look(after=800) == ([], [])
        # Somebody is there, but nobody has answered all the time.
        assert rig.look(after=100) == ([], [heard])
        assert rig.look(after=9_000) == ([], [])


def test_a_good_one_may_be_quiet_for_longer():
    """Everybody announces themselves every quarter of an hour."""
    with Rig(linked=True) as rig:
        good = Hub(1, rig.clock.now)
        kept = Hub(2, rig.clock.now)
        rig.hubs += [good, kept]
        good._qortal_peer_heard_at = rig.clock.now
        h._found_hubs_saved = [("9.9.9.2", 4242)]
        assert rig.look(after=2_000) == ([], [])
        assert rig.look(after=200)[1] == [good, kept]


def test_none_is_let_go_in_a_call():
    with Rig(linked=True) as rig:
        silent = Hub(1, rig.clock.now)
        rig.hubs.append(silent)
        h._in_call = lambda: True
        assert rig.look(after=2_000) == ([], [])
        h._in_call = lambda: False
        assert rig.look() == ([], [silent])


def test_none_is_needed_once_the_own_hubs_do():
    with Rig() as rig:
        found = Hub(1, rig.clock.now)
        rig.hubs.append(found)
        found.links = 1
        own = rig.hubs[0]
        rig.link(over=[own, own, found])
        assert rig.look(after=900) == ([], [])
        rig.link(over=[own, own, own, found])
        assert rig.look() == ([], []), "it has to last"
        assert rig.look(after=290) == ([], [])
        rig.link(over=[own, found])
        rig.look()
        rig.link(over=[own, own, own, found])
        assert rig.look(after=20) == ([], []), "from the beginning"
        assert rig.look(after=301) == ([], [found])


def test_with_a_link_two_are_enough():
    with Rig(linked=True) as rig:
        hubs = [Hub(n, rig.clock.now - 60) for n in (1, 2, 3, 4)]
        rig.hubs += hubs
        hubs[1]._qortal_peer_heard_at = rig.clock.now - 5
        hubs[2].links = 1
        _dialled, left = rig.look()
        assert set(left) == {hubs[0], hubs[3]}
        assert rig.saved() == [("9.9.9.2", 4242)]


def test_a_young_connection_is_never_closed():
    with Rig(linked=True) as rig:
        hubs = [Hub(n, rig.clock.now) for n in (1, 2, 3, 4)]
        rig.hubs += hubs
        assert rig.look(after=h._HUB_YOUNG_SECONDS - 2) == ([], [])
        assert len(rig.look(after=3)[1]) == 2


def test_a_hub_that_does_not_answer_makes_room():
    with Rig() as rig:
        dead, good, refuses = Hub(1), Hub(2), Hub(3)
        rig.hubs += [dead, good, refuses]
        dead._qortal_offline_since = good._qortal_offline_since = rig.clock.now
        good._qortal_peer_heard_at = rig.clock.now - 30
        refuses._qortal_refused = 2
        assert rig.look() == ([], [refuses])
        assert rig.look(after=31) == ([], [dead])
        assert rig.look(after=540) == ([], []), "it was good before"
        assert rig.look(after=40) == ([], [good])


def test_a_phone_without_network_lets_none_go():
    with Rig() as rig:
        hub = Hub(1)
        hub._qortal_offline_since = rig.clock.now
        hub._qortal_last_dial_failed = ("no route", rig.clock.now)
        rig.hubs = [hub]
        assert rig.look(after=3_000) == ([], [])
        rig.hubs.append(Hub(0, 0.0, found=False))
        assert rig.look() == ([], [hub])


def test_a_good_one_gets_its_time_once_the_network_is_back():
    with Rig() as rig:
        heard, kept = Hub(1), Hub(2)
        for hub in (heard, kept):
            hub._qortal_offline_since = rig.clock.now
        heard._qortal_peer_heard_at = rig.clock.now
        h._found_hubs_saved = [("9.9.9.2", 4242)]
        rig.hubs = [heard, kept]
        assert rig.look(after=3_000) == ([], [])
        rig.hubs.append(Hub(0, rig.clock.now, found=False))
        assert rig.look() == ([], [])
        assert rig.look(after=590) == ([], [])
        assert rig.look(after=20) == ([], [heard, kept])


# ── the next start ─────────────────────────────────────────────────────────


def _configured(folder):
    with open(h._write_reticulum_config(folder)) as fh:
        text = fh.read()
    return text.split(f"  [[{h._FOUND_HUB_NAME}")[1:]


def test_the_good_ones_are_there_from_the_start():
    with Rig() as rig:
        assert _configured(rig.folder) == []
        hubs = [Hub(n, rig.clock.now) for n in (1, 2, 3)]
        rig.hubs += hubs
        for hub, ago in zip(hubs, (30, 20, 10)):
            hub._qortal_peer_heard_at = rig.clock.now - ago
        rig.look()
        assert rig.saved() == [("9.9.9.3", 4242), ("9.9.9.2", 4242)]
        first, second = _configured(rig.folder)
        assert "    remote = 9.9.9.3\n    target_port = 4242\n" in first
        assert "    remote = 9.9.9.2\n" in second
        assert "network_name" not in first + second, "theirs is the open network"

        # It is still there after the start, before anybody was heard over it.
        rig.hubs = [rig.hubs[0], Hub(3, rig.clock.now)]
        rig.look()
        assert rig.saved() == [("9.9.9.3", 4242)]
        rig.look(after=h._FOUND_HUB_QUIET_SECONDS + 1)
        assert rig.saved() == []


def test_a_damaged_list_is_no_list():
    with Rig() as rig:
        path = os.path.join(rig.folder, h._FOUND_HUBS_FILE)
        for text in ("", "{", "5", "[1]", "{}", '[["192.168.1.1", 4242]]', '[["9.9.9.9"]]'):
            with open(path, "w") as fh:
                fh.write(text)
            assert _configured(rig.folder) == [], text


# ── connections ────────────────────────────────────────────────────────────


class MadeUpHub:
    """A hub on this computer that takes connections and says nothing."""

    def __init__(self):
        self.server = socket.create_server(("127.0.0.1", 0))
        self.server.settimeout(3)
        self.port = self.server.getsockname()[1]

    def takes_one(self):
        return self.server.accept()[0]


def _made_up_hubs_only():
    _reticulum()
    h._is_public_address = lambda host: host == "127.0.0.1"
    h._hub_interfaces = _SAVED["_hub_interfaces"]
    h._links_over = _SAVED["_links_over"]


def _reticulum():
    """RNS without any interface: nothing here leaves this process."""
    if RNS.Reticulum.get_instance() is None:
        folder = tempfile.mkdtemp(prefix="qortal-found-hubs-")
        with open(os.path.join(folder, "config"), "w", encoding="utf-8") as fh:
            fh.write("[reticulum]\n  enable_transport = No\n  share_instance = No\n")
            fh.write("[interfaces]\n")
        h._tune_rns_for_battery()
        RNS.Reticulum(configdir=folder, logdest=RNS.LOG_FILE)


def test_one_is_added_and_left_again():
    young = h._HUB_YOUNG_SECONDS
    with Rig():
        _made_up_hubs_only()
        h.time = time
        h._add_found_hub = _SAVED["_add_found_hub"]
        made_up = MadeUpHub()
        tunnels, logged = [], []
        saved = RNS.Transport.synthesize_tunnel, h._log_host
        RNS.Transport.synthesize_tunnel = lambda hub: tunnels.append(hub)
        h._log_host = logged.append
        try:
            h._add_found_hub("127.0.0.1", made_up.port)
            far = made_up.takes_one()
            (hub,) = h._hub_interfaces()
            assert _wait_for(lambda: hub.online and hub.IN and hub.OUT)
            # Or the hub does not know the phone again on the next connection.
            assert _wait_for(lambda: tunnels and set(tunnels) == {hub}), tunnels
        finally:
            RNS.Transport.synthesize_tunnel, h._log_host = saved
        assert not [line for line in logged if "failed" in line or "could not" in line], logged
        assert h._is_found(hub) and "127.0.0.1" not in hub.name
        assert h._hub_detail(hub)["name"] == hub.name
        try:
            h._HUB_YOUNG_SECONDS = 1.0
            _SAVED["_leave_found_hub"](hub)
            assert not h._hub_interfaces()
            # Not for the hub to see before the connection is old enough.
            far.settimeout(0.5)
            try:
                gone = far.recv(1024) == b""
            except TimeoutError:
                gone = False
            assert not gone, "closed young"
            far.settimeout(3)
            assert far.recv(1024) == b""
            made_up.server.settimeout(0.5)
            try:
                made_up.takes_one()
                raise AssertionError("dialled again")
            except TimeoutError:
                pass
        finally:
            h._HUB_YOUNG_SECONDS = young
            far.close()
            made_up.server.close()


def test_a_pause_is_no_time_offline():
    with Rig():
        _made_up_hubs_only()
        h.time = time
        made_up = MadeUpHub()
        saved = RNS.Transport.synthesize_tunnel
        RNS.Transport.synthesize_tunnel = lambda _hub: None
        try:
            _SAVED["_add_found_hub"]("127.0.0.1", made_up.port)
            far = made_up.takes_one()
            (hub,) = h._hub_interfaces()
            assert _wait_for(lambda: hub.online)
            assert hub._qortal_offline_since is None, "it was, before the dial"
            hub._qortal_offline_since = 1.0
            assert far.fileno() > 0
            h._detach_for_pause(hub)
            assert hub._qortal_offline_since is None
        finally:
            RNS.Transport.synthesize_tunnel = saved
            for hub in h._hub_interfaces():
                RNS.Transport.remove_interface(hub)
            made_up.server.close()


def test_everybody_counts_once_for_a_hub():
    saved = RNS.Transport.next_hop_interface
    hub = Hub(1, 1.0)
    RNS.Transport.next_hop_interface = lambda _hash: hub
    try:
        for peer in (b"one", b"two", b"one", b"one"):
            h._note_peer_heard_over(peer)
    finally:
        RNS.Transport.next_hop_interface = saved
    assert hub._qortal_peers_heard == 2


def test_the_start_does_not_wait_for_one():
    """GO dials the hubs of its configuration one after the other."""
    with Rig():
        _made_up_hubs_only()
        saved = h._connect_current
        asked = []

        def slow(interface, *_args, **_kwargs):
            asked.append(interface.name)
            time.sleep(1.0)
            interface.detached = True

        h._connect_current = slow
        try:
            began = time.monotonic()
            hub = Client(RNS.Transport, {
                "name": h._found_hub_name("127.0.0.1", 9),
                "target_host": "127.0.0.1", "target_port": 9,
            })  # fmt: skip
            hub.final_init()
            assert time.monotonic() - began < 0.5
            assert _wait_for(lambda: asked == [hub.name])
            time.sleep(1.1)
        finally:
            h._connect_current = saved


def test_go_announces_itself_over_a_new_one_only():
    with Rig() as rig:
        h._LOST_ANNOUNCE_WAIT_SECONDS = 0.05
        h._announce_was_lost = False
        import presence_bridge as pb

        sent = []
        saved = pb._destination
        pb._destination = types.SimpleNamespace(
            announce=lambda app_data, attached_interface: sent.append(attached_interface)
        )
        found, own = Hub(1, rig.clock.now), Hub(0, rig.clock.now, found=False)
        try:
            for hub in (own, found):
                h._announce_when_up(hub)
                time.sleep(0.2)
            assert sent == [found]
            h._announce_when_up(found)  # its connection was new again
            time.sleep(0.2)
            assert sent == [found]
            rig.clock.now += h._FOUND_HUB_ANNOUNCE_SECONDS + 1
            h._announce_when_up(found)
            assert _wait_for(lambda: sent == [found, found])
        finally:
            pb._destination = saved


if __name__ == "__main__":
    for _name, _check in list(globals().items()):
        if _name.startswith("test_"):
            _check()
            print("ok  ", _name)
    sys.stdout.flush()
    os._exit(0)
