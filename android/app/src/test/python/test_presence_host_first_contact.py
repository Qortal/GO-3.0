"""How a phone that knows nobody meets its first Hub or GO.

The public hubs pass on three to five announces a second, nearly all of them
strangers', and RNS then limits what it lets in. With the vendored RNS classes
and packets as a hub sends them:

    python3 android/app/src/test/python/test_presence_host_first_contact.py

It also works under pytest. test_presence_host_first_link.py goes all the way,
with a hub, a peer and a phone on this computer.
"""

import os
import sys
import tempfile
import threading
import time
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

import RNS  # noqa: E402
from RNS.Interfaces.Interface import Interface  # noqa: E402
from _host_test_support import _wait_for  # noqa: E402
import qortal_presence_host as h  # noqa: E402
import presence_bridge as pb  # noqa: E402

Transport = RNS.Transport
PEER = (pb.APP_NAMESPACE, pb.PRESENCE_ASPECT, pb.PRESENCE_VERSION)
STUN = (pb.APP_NAMESPACE, pb.COMMUNITY_STUN_ASPECT, pb.COMMUNITY_STUN_VERSION)
HUB = ("rnstransport", "discovery", "interface")
STRANGER = ("nomadnetwork", "node")
_CONFIG = "[reticulum]\n  enable_transport = No\n  share_instance = No\n[interfaces]\n"
_checked = []


def _reticulum():
    """RNS without any interface: nothing here leaves this process."""
    if RNS.Reticulum.get_instance() is None:
        folder = tempfile.mkdtemp(prefix="qortal-first-contact-")
        with open(os.path.join(folder, "config"), "w", encoding="utf-8") as fh:
            fh.write(_CONFIG)
        RNS.Reticulum(configdir=folder, logdest=RNS.LOG_FILE)
        check = RNS.Identity.validate_announce

        def validate_announce(packet, *args, **kwargs):
            _checked.append(packet.destination_hash)
            return check(packet, *args, **kwargs)

        RNS.Identity.validate_announce = staticmethod(validate_announce)
    assert not Transport.interfaces


class HubConnection(Interface):
    """GO's connection to a hub, with the network name's access code."""

    def __init__(self):
        super().__init__()
        self.name = "hub"
        self.IN = self.OUT = self.online = True
        self.announce_rate_target = None
        self.ifac_size = 16
        self.ifac_key = os.urandom(64)
        self.ifac_identity = RNS.Identity.from_bytes(self.ifac_key)

    def __str__(self):
        return "HubConnection"

    def takes(self, raw):
        Transport.inbound(Transport.handle_outgoing_ifac(self, raw), self)

    def is_quiet_again(self):
        self.ia_freq_deque.clear()
        self.ic_burst_active = False
        self.ic_held_release = 0


def _announce(aspects):
    """The packet of a new destination's announce, and the destination's hash."""
    identity = RNS.Identity()
    name = ".".join(aspects)
    destination = types.SimpleNamespace(
        identity=identity,
        type=RNS.Destination.SINGLE,
        hash=RNS.Destination.hash(identity, *aspects),
        name_hash=RNS.Identity.full_hash(name.encode())[:10],
    )
    seed = os.urandom(5) + int(time.time()).to_bytes(5, "big")
    signed = destination.hash + identity.get_public_key() + destination.name_hash + seed
    data = signed[16:] + identity.sign(signed)
    packet = RNS.Packet(
        types.SimpleNamespace(
            identity=identity, type=destination.type, hash=destination.hash
        ),
        data,
        RNS.Packet.ANNOUNCE,
    )
    packet.pack()
    return packet.raw, destination.hash


def _busy_hub(exemption=True):
    """A connection over which so much came in that RNS limits it."""
    _reticulum()
    Transport.ingress_limit_exemption = None
    if exemption:
        h._install_announce_exemption(pb)
    hub = HubConnection()
    for _ in range(8):
        hub.takes(_announce(STRANGER)[0])
    assert hub.ic_burst_active
    hub.held_announces.clear()
    del _checked[:]
    return hub


def _known(destination_hash):
    return Transport.has_path(destination_hash)


# ── what a busy connection lets through ────────────────────────────────────


def test_a_hub_or_go_is_heard_among_strangers():
    hub = _busy_hub()
    raw, peer = _announce(PEER)
    hub.takes(raw)
    assert _known(peer)
    assert RNS.Identity.recall(peer) is not None


def test_strangers_are_dropped_and_cost_no_signature_check():
    hub = _busy_hub()
    strangers = [_announce(STRANGER) for _ in range(30)]
    for raw, _hash in strangers:
        hub.takes(raw)
    assert not _checked, f"{len(_checked)} checks"
    assert not any(_known(hash) for _raw, hash in strangers)
    assert not hub.held_announces
    assert hub.ic_burst_active, "they still count for the limit"


def test_the_name_alone_opens_no_flood_gate():
    hub = _busy_hub()
    allowance = h._allowance_of(hub, h._PEER_ANNOUNCES)
    burst = int(allowance.burst)
    announces = [_announce(PEER) for _ in range(burst + 40)]
    for raw, _hash in announces:
        hub.takes(raw)
    known = [hash for _raw, hash in announces if _known(hash)]
    assert burst <= len(known) <= burst + 5
    assert set(_checked) == set(known), "no check for the others"
    # They wait for a quiet moment, and the next ones get through a second later.
    assert len(hub.held_announces) == len(announces) - len(known)
    allowance.left, allowance.at = 0.0, time.monotonic() - 3.5
    more = [_announce(PEER) for _ in range(10)]
    for raw, _hash in more:
        hub.takes(raw)
    assert sum(_known(hash) for _raw, hash in more) == 3


def test_a_hub_uses_up_only_what_is_its_own():
    greedy, other = _busy_hub(), _busy_hub()
    for _ in range(80):
        greedy.takes(_announce(PEER)[0])
    raw, peer = _announce(PEER)
    other.takes(raw)
    assert _known(peer)


def test_hubs_that_can_be_used_get_through_a_few_at_a_time():
    hub = _busy_hub()
    announces = [_announce(HUB) for _ in range(30)]
    for raw, _hash in announces:
        hub.takes(raw)
    assert sum(_known(hash) for _raw, hash in announces) == 10


def test_an_announce_with_a_wrong_signature_stays_out():
    hub = _busy_hub()
    raw, peer = _announce(PEER)
    hub.takes(raw[:-1] + bytes([raw[-1] ^ 1]))
    assert not _known(peer)


def test_known_and_asked_for_destinations_are_not_limited():
    hub = _busy_hub()
    raw, asked_for = _announce(STRANGER)
    Transport.path_requests[asked_for] = time.time()
    hub.takes(raw)
    assert _known(asked_for)
    Transport.path_requests.pop(asked_for, None)
    del _checked[:]
    hub.takes(raw)
    assert _checked and not hub.held_announces


def test_a_quiet_connection_lets_everybody_in():
    hub = _busy_hub()
    hub.is_quiet_again()
    raw, stranger = _announce(STRANGER)
    hub.takes(raw)
    assert _known(stranger)


def test_what_was_held_comes_in_when_it_is_quieter():
    """Released announces had no access code any more and were dropped."""
    hub = _busy_hub()
    raw, stun = _announce(STUN)
    hub.takes(raw)
    assert not _known(stun) and list(hub.held_announces) == [stun]
    hub.is_quiet_again()
    hub.process_held_announces()
    assert _wait_for(lambda: _known(stun))
    # And nothing else without a code.
    raw, peer = _announce(PEER)
    Transport.inbound(raw, hub)
    assert not _known(peer)


def test_rns_holds_them_all_without_the_app():
    hub = _busy_hub(exemption=False)
    announces = [_announce(aspects) for aspects in (PEER, STUN, STRANGER)]
    for raw, _hash in announces:
        hub.takes(raw)
    assert set(hub.held_announces) == {hash for _raw, hash in announces}


def test_the_guard_passes_a_released_announce_on():
    hub = _busy_hub()
    saved = Transport.inbound
    try:
        h._install_inbound_guard()
        raw, peer = _announce(PEER)
        Transport.inbound(raw, hub, ifac_handled=True)
        assert _known(peer)
    finally:
        Transport.inbound = staticmethod(saved)


# ── what GO does about it ──────────────────────────────────────────────────


class Bridge:
    """The bridge's own handler and announce, with its passes written down."""

    def __init__(self):
        self.passes, self.announced = [], []
        self.saved = {
            name: getattr(pb, name)
            for name in ("_run_overlay_sync_maintenance", "announce_local_destination")
        }
        self.received = pb.PresenceAnnounceHandler.received_announce
        pb._run_overlay_sync_maintenance = self.passes.append
        pb.announce_local_destination = self.announced.append
        pb._overlay_links_by_id.clear()
        h._heard_peers.clear()
        h._install_first_contact(pb)
        self.handler = pb.PresenceAnnounceHandler(b"own" + bytes(13))

    def hears(self, destination_hash=None):
        identity = RNS.Identity()
        destination_hash = destination_hash or RNS.Destination.hash(identity, *PEER)
        self.handler.received_announce(destination_hash, identity, b"presence-open")

    def __enter__(self):
        return self

    def __exit__(self, *_exc):
        for name, value in self.saved.items():
            setattr(pb, name, value)
        pb.PresenceAnnounceHandler.received_announce = self.received
        pb._overlay_links_by_id.clear()
        h._hub_interfaces = _HUBS


_HUBS = h._hub_interfaces


def _links(**changes):
    state = {
        "established": True,
        "link": object(),
        "overlay_transport_admitted": True,
        **changes,
    }
    pb._overlay_links_by_id["link"] = state


def test_the_first_one_heard_is_dialled_at_once():
    with Bridge() as bridge:
        bridge.hears(bridge.handler.local_hash)
        assert not bridge.passes and not h._heard_peers, "that was GO itself"
        bridge.hears()
        assert bridge.passes == ["peer_heard"]
        _links(established=False)
        bridge.hears()
        assert len(bridge.passes) == 2, "nobody has answered yet"
        _links()
        bridge.hears()
        assert len(bridge.passes) == 2, "no hurry with a link up"
        assert len(h._heard_peers) == 3


def test_an_announce_that_no_hub_carried_is_said_again():
    saved = h._LOST_ANNOUNCE_WAIT_SECONDS
    h._LOST_ANNOUNCE_WAIT_SECONDS = 0.05
    hub = types.SimpleNamespace(name="hub", online=False)
    try:
        with Bridge() as bridge:
            h._hub_interfaces = lambda: [hub]
            pb.announce_local_destination("transport_initial")
            h._announce_when_up(hub)
            time.sleep(0.2)
            assert bridge.announced == ["transport_initial"], "that hub hung up"
            hub.online = True
            h._announce_when_up(hub)
            h._announce_when_up(hub)  # two hubs at the same time
            assert _wait_for(lambda: len(bridge.announced) > 1)
            time.sleep(0.2)
            assert bridge.announced == ["transport_initial", "hub_up"]
            h._announce_when_up(hub)
            time.sleep(0.2)
            assert len(bridge.announced) == 2, "a hub has it"
    finally:
        h._LOST_ANNOUNCE_WAIT_SECONDS = saved


def test_a_hub_that_comes_up_asks_for_it():
    asked = []
    saved = h._announce_when_up, h._dial
    h._announce_when_up = asked.append
    hub = types.SimpleNamespace(online=False, detached=False, socket=None)
    try:
        for sock in (None, object()):
            h._dial = lambda *_args, sock=sock: sock
            assert h._connect_current(hub, h._generation_of(hub)) is sock
        assert asked == [hub]
    finally:
        h._announce_when_up, h._dial = saved


if __name__ == "__main__":
    for _name, _check in list(globals().items()):
        if _name.startswith("test_"):
            _check()
            print("ok  ", _name)
    sys.stdout.flush()
    os._exit(0)
