"""GO makes the stamps that Reticulum asks for since 1.6, and asks nobody for one.

The search (cpp/stamps) is built with this computer's compiler. Everything else is
the vendored RNS and packets as a hub sends them; nothing leaves this process:

    python3 android/app/src/test/python/test_presence_host_stamps.py

It also works under pytest. test_presence_host_first_link.py goes all the way.
"""

import ctypes
import glob
import inspect
import os
import subprocess
import sys
import tempfile
import threading
import time
import types
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

import RNS  # noqa: E402
from RNS import Stamps  # noqa: E402
from _host_test_support import _wait_for  # noqa: E402
from test_presence_host_first_contact import (  # noqa: E402
    PEER,
    HubConnection,
    _announce,
    _known,
    _reticulum,
)
import qortal_presence_host as h  # noqa: E402
import qortal_stamps  # noqa: E402

Transport = RNS.Transport
SOURCES = glob.glob(os.path.join(HERE, "..", "..", "main", "cpp", "stamps", "*.c"))
MARK = bytes([RNS.Identity.EXTPAYLOADMARKER, 0])
LINK_REQUEST, PATH_REQUEST, PROOF_OF_LINK = 0x02, 0x08, 0x0F
_SEARCHES = ("job_android", "job_linux", "job_linux_managed", "job_simple")
_PYTHON = {name: getattr(Stamps, name) for name in _SEARCHES}


def _library():
    path = os.path.join(tempfile.mkdtemp(prefix="qortal-stamps-"), "libqortal_stamps.so")
    subprocess.run(
        ["cc", "-O3", "-std=c11", "-shared", "-fPIC", "-o", path, *SOURCES], check=True
    )
    return path


qortal_stamps.LIBRARY = _library()


def _setup():
    """RNS as GO starts it."""
    Transport.interfaces.clear()
    _reticulum()
    Transport.enqueue_stamped_announce = staticmethod(_LOST)
    for name, search in _PYTHON.items():
        setattr(Stamps, name, search)
    assert qortal_stamps.install(RNS)


def _LOST(*_args, **_kwargs):
    raise AssertionError("an announce of the test before")


class Hub(HubConnection):
    """What GO sends over it is written down, as packets."""

    def __init__(self):
        super().__init__()
        self.ifac_identity = None
        self.sent = []
        RNS.Reticulum.get_instance()._add_interface(self, configured_bitrate=5e6)

    def process_outgoing(self, raw):
        packet = RNS.Packet(None, raw)
        assert packet.unpack()
        packet.receiving_interface = self
        self.sent.append(packet)

    def takes(self, raw):
        Transport.inbound(raw, self)

    def of(self, kind, destination_hash=None):
        return [
            packet
            for packet in list(self.sent)
            if packet.packet_type == kind
            and destination_hash in (None, packet.destination_hash)
        ]


def _destination(*aspects):
    return RNS.Destination(
        RNS.Identity(), RNS.Destination.IN, RNS.Destination.SINGLE, *(aspects or ("app", "test"))
    )


def _raw(flags, destination_hash, data, context=0, hops=0):
    return bytes([flags, hops]) + destination_hash + bytes([context]) + data


# ── the search ─────────────────────────────────────────────────────────────


def test_stamps_of_the_library_are_right():
    library = qortal_stamps._load(qortal_stamps.LIBRARY)
    target = Stamps.target_from_cost(8).to_bytes(32, "big")
    for plain in (0, 1):  # with the processor's own instructions, and without
        for length in range(130):
            for size in (8, 14, 32):
                material = os.urandom(length)
                stamp = ctypes.create_string_buffer(os.urandom(size), size)
                tries = ctypes.c_uint64(1 << 20)
                assert library.qortal_stamp_search(
                    material, length, stamp, size, target, ctypes.byref(tries), plain
                ) == 1, (plain, length, size)
                assert Stamps.stamp_valid(stamp.raw, 8, material), (plain, length, size)
                assert 0 < tries.value <= 1 << 20


def test_link_keys_of_the_library_are_right():
    library = qortal_stamps._load(qortal_stamps.LIBRARY)
    key_of = RNS.Cryptography.X25519PrivateKey.from_private_bytes
    for plain in (0, 1):
        for number in range(60):
            cost, material = 1 + number % 9, os.urandom(number)
            target = Stamps.target_from_cost(cost).to_bytes(32, "big")
            key = ctypes.create_string_buffer(os.urandom(32), 32)
            public = ctypes.create_string_buffer(32)
            tries = ctypes.c_uint64(1 << 16)
            assert library.qortal_link_key_search(
                material, number, key, public, target, ctypes.byref(tries), plain
            ) == 1
            assert key_of(key.raw).public_key().public_bytes() == public.raw
            assert Stamps.stamp_valid(public.raw, cost, material)
    # Not the same one twice: each search begins at a place of its own.
    _setup()
    found = {qortal_stamps._search_link_key(b"x", b"\xff" * 32, lambda: True)[0] for _ in range(8)}
    assert len(found) == 8


def test_reticulum_searches_with_it():
    _setup()
    material = os.urandom(90)
    stamp, value = Stamps.generate_stamp(material, 18.5, expand_rounds=0, size=14)
    assert len(stamp) == 14 and value >= 18.5 and Stamps.stamp_valid(stamp, 18.5, material)
    (key, public), value = Stamps.generate_stamped_key(material[:48], 12.5)
    assert value >= 12.5 and Stamps.stamp_value(material[:48], public) == value
    assert RNS.Cryptography.X25519PrivateKey.from_private_bytes(key).public_key().public_bytes() == public
    assert Stamps.generate_stamp(b"", 0, expand_rounds=0, size=14)[0]
    assert not Stamps.active_jobs


def test_a_search_can_be_called_off():
    _setup()
    out = []
    search = threading.Thread(
        target=lambda: out.append(Stamps.generate_stamp(b"never", 60, expand_rounds=0, size=14))
    )
    search.start()
    assert _wait_for(lambda: b"never" in Stamps.active_jobs)
    began = time.monotonic()
    Stamps.cancel_work(b"never")
    search.join(5)
    assert out == [(None, None)] and time.monotonic() - began < 2.0
    assert not Stamps.active_jobs


def test_a_long_one_stands_back_for_everything_else():
    _setup()
    usual = os.getpriority(os.PRIO_PROCESS, 0)
    seen = {}
    real = qortal_stamps._search_stamp

    def search(material, *more):
        seen[material] = os.getpriority(os.PRIO_PROCESS, threading.get_native_id())
        return real(material, *more)

    with mock.patch.object(qortal_stamps, "_search_stamp", search):
        Stamps.generate_stamp(b"a way", Transport.PR_VALUE, expand_rounds=0, size=14)
        Stamps.generate_stamp(b"an announce", 20.0, expand_rounds=0, size=14)
    assert seen == {b"a way": usual, b"an announce": max(usual, 10)}
    assert os.getpriority(os.PRIO_PROCESS, 0) == usual


def test_without_the_library_python_does_it():
    """In this process: forks of an app are none of Android's ways."""
    _setup()
    saved = Transport.DESTINATION_VALUE
    try:
        for name, search in _PYTHON.items():
            setattr(Stamps, name, search)
        assert not qortal_stamps.install(RNS, "/nothing/here.so")
        # A third of the work, and what a hub asks for.
        assert Transport.DESTINATION_VALUE == Transport.DESTINATION_COST == 23.5
        with mock.patch.object(os, "fork", _LOST):
            for name in _SEARCHES:
                stamp, _tries = getattr(Stamps, name)(8 * 256, b"material", name.encode(), 14)
                assert Stamps.stamp_valid(stamp, 8, b"material"), name
    finally:
        Transport.DESTINATION_VALUE = saved


# ── what GO sends ──────────────────────────────────────────────────────────


def test_announces_have_the_stamp_hubs_ask_for():
    _setup()
    hub = Hub()
    destination = _destination()
    destination.announce(app_data=b"presence")
    assert _wait_for(lambda: hub.of(RNS.Packet.ANNOUNCE), 60)
    (packet,) = hub.sent
    assert packet.data[-18:-16] == MARK
    # The hub's own check, with all of its strictness.
    with mock.patch.object(Transport, "STAMPS_ENFORCED", True):
        check = RNS.Identity.validate_announce
        assert check(packet, only_validate_signature=True, signal_stamp=True) is True
        assert check(packet)
        assert RNS.Identity.recall_app_data(destination.hash) == b"presence"
        assert RNS.Identity.recall_link_cost(destination.hash) == 0.0
        poor = RNS.Packet(None, packet.raw)
        assert poor.unpack()
        poor.receiving_interface = mock.Mock(destination_cost=60.0)
        assert check(poor, only_validate_signature=True, signal_stamp=True) == "invalid_stamp"
    assert destination.stamp_value >= Transport.DESTINATION_VALUE == 25.0
    # It is kept: the same address needs none after the next start.
    kept = Stamps.load_destination_stamp(
        destination.hash, destination.stamp_material(), Transport.DESTINATION_COST
    )
    assert kept[0] == destination.stamp


def test_a_question_for_a_way_does_not_wait_for_an_announce():
    _setup()
    hub = Hub()
    wanted = os.urandom(16)
    with mock.patch.object(Transport, "DESTINATION_VALUE", 60.0):
        destination = _destination()
        destination.announce()
        material = destination.stamp_material()
        assert _wait_for(lambda: material in Stamps.active_jobs)
        began = time.monotonic()
        Transport.request_path(wanted)
        assert _wait_for(lambda: hub.sent, 5)
        assert time.monotonic() - began < 2.0
        (question,) = hub.sent
        assert question.data[:16] == wanted and len(question.data) == Transport.PR_STAMPED_LENGTH
        assert Transport.validate_pr_stamp(
            question.data[-14:], wanted, question.data[32:48], required_value=Transport.PR_COST
        )
        assert material in Stamps.active_jobs
        Stamps.cancel_work(material)
        assert _wait_for(lambda: material not in Stamps.active_jobs)
        time.sleep(0.1)
        assert not hub.of(RNS.Packet.ANNOUNCE), "without a stamp nothing is sent"


def test_none_that_wait_for_a_stamp_get_lost():
    """RNS keeps one for each destination: the last hub that asked would be the
    only one to hear of it. The same one twice is said once, the newer one."""
    _setup()
    first, second = Hub(), Hub()
    let_go = threading.Event()
    real = RNS.Destination._await_stamp

    def await_stamp(self):
        let_go.wait(5)
        return real(self)

    with mock.patch.object(Transport, "DESTINATION_VALUE", 8.0), mock.patch.object(
        RNS.Destination, "_await_stamp", await_stamp
    ):
        destination, other = _destination(), _destination()
        destination.announce(app_data=b"older", attached_interface=first)
        destination.announce(app_data=b"only one", attached_interface=second)
        destination.announce(app_data=b"newer", attached_interface=first)
        other.announce(app_data=b"another")
        for tag in (b"1" * 16, b"2" * 16):
            destination.announce(path_response=True, tag=tag, attached_interface=second)
        let_go.set()
        assert _wait_for(lambda: len(first.sent) + len(second.sent) == 6, 10)
        time.sleep(0.2)
    said = [
        [packet.data[148:-18] for packet in hub.of(RNS.Packet.ANNOUNCE, destination.hash)]
        for hub in (first, second)
    ]
    assert said == [[b"newer"], [b"only one", b"", b""]]
    for hub in (first, second):
        assert len(hub.of(RNS.Packet.ANNOUNCE, other.hash)) == 1


def test_one_that_fails_stops_no_other():
    _setup()
    hub = Hub()
    logged = []
    announcements = qortal_stamps._Announcements(logged.append)
    with mock.patch.object(Transport, "DESTINATION_VALUE", 8.0):
        bad, worse, good = _destination(), _destination(), _destination()
        bad._await_stamp = lambda: 1 / 0
        worse._announce = lambda **_kwargs: 1 / 0
        for destination in (bad, worse, good):
            announcements.add(destination)
        assert _wait_for(lambda: hub.of(RNS.Packet.ANNOUNCE, good.hash), 10)
    assert len(logged) == 2 and all("ZeroDivisionError" in line for line in logged)
    assert len(hub.sent) == 1


def test_the_thread_could_not_start():
    """Too many threads for a moment: the next announce tries again."""
    _setup()
    hub = Hub()
    announcements = qortal_stamps._Announcements(lambda _text: None)
    with mock.patch.object(Transport, "DESTINATION_VALUE", 8.0):
        destination = _destination()
        with mock.patch.object(threading.Thread, "start", side_effect=RuntimeError("can't start new thread")):
            try:
                announcements.add(destination, app_data=b"first")
                raise AssertionError("it started")
            except RuntimeError:
                pass
        announcements.add(destination, app_data=b"second")
        assert _wait_for(lambda: hub.of(RNS.Packet.ANNOUNCE, destination.hash), 10)
    assert hub.sent[0].data[148:-18] == b"second"


def test_an_announce_does_not_overtake_the_one_that_waits():
    """Others would keep what the older one says: it is sent last."""
    _setup()
    hub, stored = Hub(), threading.Event()
    module = sys.modules["RNS.Destination"]
    real = module.store_destination_stamp

    def store(*args):
        stored.wait(5)
        return real(*args)

    with mock.patch.object(Transport, "DESTINATION_VALUE", 8.0), mock.patch.object(
        module, "store_destination_stamp", store
    ):
        destination = _destination()
        destination.announce(app_data=b"older")
        assert _wait_for(lambda: destination.stamp is not None, 10)
        destination.announce(app_data=b"newer")
        assert not hub.sent
        stored.set()
        assert _wait_for(lambda: hub.sent, 10)
        assert _wait_for(lambda: not destination.announces_waiting)
        assert [packet.data[148:-18] for packet in hub.sent] == [b"newer"]
        time.sleep(1.1)  # not within the same second
        destination.announce(app_data=b"at once")
        assert hub.sent[-1].data[148:-18] == b"at once"


def test_nobody_who_announces_waits_for_a_better_stamp():
    """One of a start without the library is worth less than GO makes now."""
    _setup()
    hub = Hub()
    with mock.patch.object(Transport, "DESTINATION_VALUE", 8.0):
        destination = _destination()
        destination.announce()
        assert _wait_for(lambda: hub.sent, 10)
    with mock.patch.object(Transport, "DESTINATION_VALUE", 60.0):
        time.sleep(1.1)
        began = time.monotonic()
        destination.announce()
        assert time.monotonic() - began < 0.5
        assert _wait_for(lambda: destination.stamp_material() in Stamps.active_jobs)
        Stamps.cancel_work(destination.stamp_material())
        assert _wait_for(lambda: not destination.announces_waiting)
    assert len(hub.sent) == 1


def test_announces_in_the_same_second():
    """One to each of the hubs that came up just now, and the newest to all."""
    _setup()
    hubs = [Hub() for _ in range(3)]
    with mock.patch.object(Transport, "DESTINATION_VALUE", 8.0):
        destination = _destination()
        assert destination._await_stamp()
        now = time.time()
        with mock.patch.object(time, "time", lambda: now):
            for hub in hubs:
                destination.announce(app_data=b"open", attached_interface=hub)
            assert [len(hub.sent) for hub in hubs] == [1, 1, 1]
            for app_data in (b"older", b"newest"):
                destination.announce(app_data=app_data)
            assert [len(hub.sent) for hub in hubs] == [1, 1, 1]
        assert _wait_for(lambda: all(len(hub.sent) == 2 for hub in hubs), 6)
        time.sleep(0.1)
    for hub in hubs:
        assert [packet.data[148:-18] for packet in hub.sent] == [b"open", b"newest"]


def test_the_clock_was_set_back():
    """Everybody ignores an announce that is older than the last one."""
    _setup()
    hub = Hub()

    def emitted():
        return int.from_bytes(hub.sent[-1].data[79:84], "big")

    with mock.patch.object(Transport, "DESTINATION_VALUE", 8.0):
        destination = _destination()
        destination.announce()
        assert _wait_for(lambda: len(hub.sent) == 1, 10)
        before, real = emitted(), time.time
        with mock.patch.object(time, "time", lambda: real() - 3600):
            destination.announce()
            assert _wait_for(lambda: len(hub.sent) == 2)
            assert emitted() == before + 1


# ── what GO takes ──────────────────────────────────────────────────────────


def _strict():
    return mock.patch.multiple(Transport, STAMPS_ENFORCED=True, LR_STAMPS_ENFORCED=True)


def test_the_switches_are_off_before_reticulum_starts():
    lines = [line.strip() for line in inspect.getsource(h.start).splitlines()]
    stamps = lines.index("_install_stamps()")
    assert stamps < min(
        number for number, line in enumerate(lines) if "presence_bridge" in line and "import" in line
    ), "the bridge starts Reticulum"
    with _strict():
        h._install_stamps()
        assert not Transport.STAMPS_ENFORCED and not Transport.LR_STAMPS_ENFORCED
    # And nothing in Reticulum's own start turns them on again.
    _setup()
    assert not Transport.STAMPS_ENFORCED and not Transport.LR_STAMPS_ENFORCED


def test_announces_without_a_stamp_are_heard():
    """From older Hubs and GOs, while a hub passes them on."""
    _setup()
    hub = Hub()
    raw, peer = _announce(PEER)
    with _strict():
        hub.takes(raw)
        assert not _known(peer), "what RNS does by itself"
    raw, peer = _announce(PEER)
    hub.takes(raw)
    assert _known(peer)


def test_who_waits_for_an_announce_hears_of_it_at_once():
    """RNS tells them in its next job loop, up to a second later in GO."""
    _setup()
    h._tune_rns_for_battery()
    hub, seen = Hub(), []
    handler = types.SimpleNamespace(
        aspect_filter=".".join(PEER),
        received_announce=lambda destination_hash, announced_identity, app_data: seen.append(destination_hash),
    )
    Transport.register_announce_handler(handler)
    try:
        with mock.patch.object(Transport, "jobs", lambda: None):
            time.sleep(0.05)  # one that had begun is through
            raw, peer = _announce(PEER)
            hub.takes(raw)
            assert _wait_for(lambda: seen == [peer])
    finally:
        Transport.deregister_announce_handler(handler)


def test_links_without_a_stamp_are_taken():
    _setup()
    hub = Hub()
    with mock.patch.object(Transport, "DESTINATION_VALUE", 8.0):
        destination = _destination()
    request = _raw(LINK_REQUEST, destination.hash, os.urandom(32) + os.urandom(32))
    with _strict(), mock.patch.object(Transport, "LR_COST", 40.0):
        hub.takes(request)
        assert not hub.sent, "what RNS does by itself"
    request = _raw(LINK_REQUEST, destination.hash, os.urandom(32) + os.urandom(32))
    hub.takes(request)
    assert _wait_for(lambda: hub.of(RNS.Packet.PROOF))


def test_who_links_to_go_need_not_search():
    """GO looks at no stamp of theirs, so it asks for none."""
    _setup()
    destination = _destination()
    assert destination.get_link_cost() == 0.0
    with _strict():
        assert destination.get_link_cost() == Transport.LR_COST, "once it does look"
        destination.set_link_cost(7)
        assert destination.get_link_cost() == 7.0
    h._install_stamps()
    h._install_stamps()
    assert destination.get_link_cost() == 0.0


def test_questions_for_a_way_without_a_stamp_are_answered():
    _setup()
    hub = Hub()
    with mock.patch.object(Transport, "DESTINATION_VALUE", 8.0):
        destination = _destination()

        def asks():
            data = destination.hash + os.urandom(16) + os.urandom(16)
            hub.takes(_raw(PATH_REQUEST, Transport.pr_destination_hash, data))

        with _strict():
            asks()
            time.sleep(0.8)
            assert not hub.sent, "what RNS does by itself"
        asks()
        assert _wait_for(lambda: hub.of(RNS.Packet.ANNOUNCE, destination.hash), 10)
    assert hub.sent[0].context == RNS.Packet.PATH_RESPONSE


def test_an_answer_may_come_over_another_number_of_hops():
    """The path a link was asked for over may be out of date after a switch."""
    _setup()
    hub = Hub()
    peer = RNS.Identity()
    raw, there = _announce(PEER, peer)
    hub.takes(raw[:1] + bytes([1]) + raw[2:])
    assert _known(there) and Transport.hops_to(there) == 2

    def opened(hops, balanced=False):
        out = RNS.Destination(peer, RNS.Destination.OUT, RNS.Destination.SINGLE, *PEER)
        del hub.sent[:]
        link = RNS.Link(out)
        assert _wait_for(lambda: hub.of(RNS.Packet.LINKREQUEST), 5)
        assert link.status == RNS.Link.PENDING
        key = RNS.Cryptography.X25519PrivateKey.generate().public_key().public_bytes()
        mtu = RNS.Link.signalling_bytes(link.mtu, link.mode)
        signature = peer.sign(link.link_id + key + peer.get_public_key()[32:] + mtu)
        proof = _raw(PROOF_OF_LINK, link.link_id, signature + key + mtu, RNS.Packet.LRPROOF, hops - 1)
        with mock.patch.object(Transport, "ALLOW_LINK_PATH_REBALANCE", not balanced):
            hub.takes(proof)
        time.sleep(0.05)
        active = link.status == RNS.Link.ACTIVE
        link.teardown()
        return active

    assert opened(2) and opened(1)
    assert Transport.hops_to(there) == 1, "RNS learns from it"
    assert opened(5)
    assert not opened(3, balanced=True), "what this is about"


if __name__ == "__main__":
    for _name, _check in list(globals().items()):
        if _name.startswith("test_"):
            _check()
            print("ok  ", _name)
    sys.stdout.flush()
    os._exit(0)
