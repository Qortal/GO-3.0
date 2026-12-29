"""The corrected clock of the bridge (qortal_presence_host.set_clock).

Runs the real host, bridge and vendored RNS code, with the phone's clock
replaced by one the checks can set. No Chaquopy and no network:

    python3 android/app/src/test/python/test_presence_host_clock.py

It also works under pytest.
"""

import contextlib
import inspect
import os
import re
import sys
import tempfile
import threading
import time
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

import RNS  # noqa: E402
import presence_bridge as pb  # noqa: E402
import qortal_presence_host as host  # noqa: E402

HOUR = 3600.0
DAY = 24 * HOUR
TRUE_TIME = time.time
Transport = RNS.Transport


def _true_anchor_ms():
    return (TRUE_TIME() - host._since_boot()) * 1000.0


def _near(value, expected, within=0.5):
    return abs(value - expected) < within


class Phone:
    """The phone's clock: ``ahead`` seconds off."""

    def __init__(self, ahead):
        self.ahead = ahead
        self.network = []

    def time(self):
        return TRUE_TIME() + self.ahead


@contextlib.contextmanager
def _phone(ahead=0.0):
    phone = Phone(ahead)
    saved = (time._go_phone_time, host.pause_network, host.resume_network)

    def pause(keep_heartbeats=False):
        phone.kept_heartbeats = keep_heartbeats
        phone.network.append(("pause", time.time()))
        return not host._network_paused

    def resume():
        phone.network.append(("resume", time.time()))
        return True

    time._go_phone_time = phone.time
    host.pause_network, host.resume_network = pause, resume
    host._use_clock(None)
    try:
        yield phone
    finally:
        time._go_phone_time, host.pause_network, host.resume_network = saved
        host._use_clock(None)


def test_right_clock_is_left_alone():
    with _phone() as phone:
        ahead = time.time() + 20.0
        Transport.links_last_checked = ahead
        for moved in (0.0, 2.0, 0.5):  # Android's own small corrections
            phone.ahead = moved
            host.set_clock(None)
            assert time.time == phone.time
        assert Transport.links_last_checked == ahead
        assert phone.network == []
    assert time.time is TRUE_TIME


def test_corrected_clock_does_not_follow_the_phone():
    with _phone(ahead=HOUR) as phone:
        assert _near(time.time(), TRUE_TIME() + HOUR)
        host.set_clock(_true_anchor_ms())
        assert _near(time.time(), TRUE_TIME())
        phone.ahead = -5 * HOUR
        assert _near(time.time(), TRUE_TIME())
        # The phone was set right: nothing moves, its own clock is used again.
        phone.ahead = 0.0
        phone.network.clear()
        host.set_clock(None)
        assert time.time == phone.time
        assert phone.network == []


def test_start_corrects_before_anything_else():
    class Stop(Exception):
        pass

    seen = []

    def write_config(_config_dir):
        seen.append(time.time())
        raise Stop

    original = host._write_reticulum_config
    host._write_reticulum_config = write_config
    try:
        with _phone(ahead=HOUR):
            try:
                host.start("unused", _true_anchor_ms())
            except Stop:
                pass
            assert _near(seen[0], TRUE_TIME()), seen
            assert _near(time._go_phone_time(), TRUE_TIME() + HOUR)
    finally:
        host._write_reticulum_config = original


def test_small_step_only_assigns():
    with _phone(ahead=HOUR) as phone:
        host.set_clock(_true_anchor_ms())
        phone.network.clear()
        ahead = time.time() + 20.0
        Transport.links_last_checked = ahead
        host.set_clock(_true_anchor_ms() - 2_000)
        assert _near(time.time(), TRUE_TIME() - 2.0)
        assert Transport.links_last_checked == ahead
        assert phone.network == []


def test_the_named_times_exist():
    def assigned(name, *classes):
        return any(f".{name} = " in " ".join(inspect.getsource(c).split()) for c in classes)

    for name in host._RNS_JOB_TIMES:
        assert name in vars(Transport), name
    for name in host._RNS_LINK_TIMES:
        assert assigned(name, RNS.Link), name
    for name in host._RNS_INTERFACE_TIMES:
        assert assigned(name, RNS.Interfaces.Interface.Interface, Transport), name
    assert assigned("sent_at", RNS.PacketReceipt)
    for name in host._BRIDGE_TIMES + host._BRIDGE_TIMES_BY_KEY + host._BRIDGE_RECORDS_BY_KEY:
        assert name in vars(pb), name
    assert "_last_live_presence_publish_at" in vars(host)


def test_no_time_that_rns_writes_down_is_left_out():
    """A new RNS brings new ones."""

    def written(who, *classes):
        source = " ".join(inspect.getsource(c) for c in classes)
        return set(re.findall(r"(?<!\w)" + who + r"\.(\w+)\s*=\s*time\.time\(\)", source))

    assert written("Transport", Transport) - set(host._RNS_JOB_TIMES) == {"start_time"}
    interface, backbone = RNS.Interfaces.Interface.Interface, RNS.Interfaces.BackboneInterface
    names = written("self", interface) | written("interface", backbone.BackboneInterface)
    assert len(names) > 6 and names <= set(host._RNS_INTERFACE_TIMES), names


def _fill_times(at):
    """Times as RNS and the bridge store them; returns what holds them."""
    for name in host._RNS_JOB_TIMES:
        setattr(Transport, name, at)
    Transport.path_requests[b"peer"] = at
    Transport.inflight_path_requests[b"peer"] = at
    link = types.SimpleNamespace(**{name: at for name in host._RNS_LINK_TIMES}, rtt=0.2)
    hub = types.SimpleNamespace(**{name: at for name in host._RNS_INTERFACE_TIMES})
    receipt = types.SimpleNamespace(sent_at=at)
    Transport.active_links.append(link)
    Transport.interfaces.append(hub)
    Transport.receipts.append(receipt)
    for name in host._BRIDGE_TIMES:
        setattr(pb, name, at)
    for name in host._BRIDGE_TIMES_BY_KEY:
        getattr(pb, name)["peer"] = at
    record = {
        "suppress_until": at + 30.0,
        "last_rx_at": at,
        "failures": 3,
        "bytes_in": at + 1,
        "closing": True,  # as an audio link: not a call
    }
    for name in host._BRIDGE_RECORDS_BY_KEY:
        getattr(pb, name)["peer"] = dict(record)
    host._last_live_presence_publish_at = at
    return link, hub, receipt


def _clear_times():
    Transport.path_requests.clear()
    Transport.inflight_path_requests.clear()
    for held in (Transport.active_links, Transport.interfaces, Transport.receipts):
        del held[:]
    for name in host._BRIDGE_TIMES_BY_KEY + host._BRIDGE_RECORDS_BY_KEY:
        getattr(pb, name).clear()


def _stored_times(held):
    link, hub, receipt = held
    times = [getattr(Transport, name) for name in host._RNS_JOB_TIMES]
    times += [getattr(link, name) for name in host._RNS_LINK_TIMES]
    times += [getattr(hub, name) for name in host._RNS_INTERFACE_TIMES]
    times += [receipt.sent_at, Transport.path_requests[b"peer"]]
    times += [Transport.inflight_path_requests[b"peer"]]
    times += [getattr(pb, name) for name in host._BRIDGE_TIMES]
    times += [getattr(pb, name)["peer"] for name in host._BRIDGE_TIMES_BY_KEY]
    for name in host._BRIDGE_RECORDS_BY_KEY:
        record = getattr(pb, name)["peer"]
        times += [record["suppress_until"], record["last_rx_at"]]
    return times + [host._last_live_presence_publish_at]


def test_step_back_leaves_nothing_waiting():
    with _phone(ahead=HOUR) as phone:
        held = _fill_times(time.time())
        try:
            host.set_clock(_true_anchor_ms())
            assert max(_stored_times(held)) <= time.time()
            record = pb._peer_lifecycle["peer"]
            assert record["failures"] == 3
            assert record["bytes_in"] > TRUE_TIME() + HOUR / 2, "not a time"
            # Closed under the old time, dialled again under the new one.
            assert [name for name, _at in phone.network] == ["pause", "resume"]
            assert _near(phone.network[0][1], TRUE_TIME() + HOUR)
            assert _near(phone.network[1][1], TRUE_TIME())
        finally:
            _clear_times()


def test_step_forward_keeps_the_times():
    with _phone(ahead=-HOUR) as phone:
        before = time.time()
        held = _fill_times(before)
        try:
            host.set_clock(_true_anchor_ms())
            assert Transport.links_last_checked == before
            assert min(_stored_times(held)) == before
            assert [name for name, _at in phone.network] == ["pause", "resume"]
        finally:
            _clear_times()


def test_clock_set_while_running_with_a_known_time():
    """The phone jumps an hour, the correction follows a moment later: GO's
    time did not move, so the links stay."""
    with _phone() as phone:
        phone.ahead = HOUR
        held = _fill_times(time.time())  # a packet came in between
        try:
            host.set_clock(_true_anchor_ms())
            assert _near(time.time(), TRUE_TIME())
            assert max(_stored_times(held)) <= time.time()
            assert phone.network == []
        finally:
            _clear_times()


def test_signed_heartbeats_outlive_a_step():
    """The page that signed them is still there, but frozen: it cannot sign
    new ones."""
    kept = []
    saved = (host._replace_scheduled_heartbeats, host._started)
    host._replace_scheduled_heartbeats = lambda beats: kept.append(beats)
    host._started = True
    try:
        for keep in (True, False):
            assert host.pause_network(keep_heartbeats=keep)
            host._network_paused = False
    finally:
        host._replace_scheduled_heartbeats, host._started = saved
    assert kept == [[]]
    with _phone(ahead=HOUR) as phone:
        host.set_clock(_true_anchor_ms())
        assert phone.kept_heartbeats


def test_paused_network_stays_paused():
    with _phone(ahead=HOUR) as phone:
        host._network_paused = True
        try:
            host.set_clock(_true_anchor_ms())
        finally:
            host._network_paused = False
        assert _near(time.time(), TRUE_TIME())
        assert [name for name, _at in phone.network] == ["pause"]


def test_call_keeps_its_links():
    with _phone(ahead=HOUR) as phone:
        pb._audio_links_by_id["call"] = {"closing": False}
        try:
            host.set_clock(_true_anchor_ms())
        finally:
            pb._audio_links_by_id.clear()
        assert _near(time.time(), TRUE_TIME())
        assert phone.network == []


def test_file_ages_use_the_phones_clock():
    def written_now(path):
        phone_now = time._go_phone_time()
        os.utime(path, (phone_now, phone_now))

    with tempfile.TemporaryDirectory() as folder:
        with _phone(ahead=HOUR):
            host.set_clock(_true_anchor_ms())
            first = pb._load_rotating_community_stun_identity(folder)
            written_now(os.path.join(folder, pb.COMMUNITY_STUN_IDENTITY_FILENAME))
            again = pb._load_rotating_community_stun_identity(folder)
            assert again.hash == first.hash, "made anew although it was just written"

        with _phone(ahead=-2 * DAY):
            host.set_clock(_true_anchor_ms())
            reticulum = object.__new__(RNS.Reticulum)
            reticulum.resourcepath = os.path.join(folder, "resources")
            reticulum.cachepath = os.path.join(folder, "cache")
            os.mkdir(reticulum.resourcepath)
            os.mkdir(reticulum.cachepath)
            running = os.path.join(
                reticulum.resourcepath, "a" * (RNS.Identity.HASHLENGTH // 8 * 2)
            )
            with open(running, "w"):
                pass
            written_now(running)
            reticulum._Reticulum__clean_caches()
            assert os.path.exists(running), "a transfer in progress lost its file"


def test_announce_times_keep_rising():
    Destination = RNS.Destination
    saved = (RNS.Reticulum.storagepath, Destination.last_announce_time)
    with tempfile.TemporaryDirectory() as folder:
        RNS.Reticulum.storagepath = folder
        Destination.last_announce_time = None
        try:
            with _phone(ahead=HOUR):
                early = Destination.next_announce_time()
                assert _near(early, TRUE_TIME() + HOUR, within=2.0)
                host.set_clock(_true_anchor_ms())
                assert Destination.next_announce_time() == early + 1
                Destination.last_announce_time = None  # GO started again
                assert Destination.next_announce_time() == early + 2
            with _phone(ahead=2 * HOUR):
                caught_up = Destination.next_announce_time()
                assert _near(caught_up, TRUE_TIME() + 2 * HOUR, within=2.0)
        finally:
            RNS.Reticulum.storagepath, Destination.last_announce_time = saved


def test_waits_do_not_stretch():
    with _phone(ahead=HOUR) as phone:
        waits = [
            threading.Thread(
                target=pb._await_destination_path, args=(b"\0" * 16, 0.3), daemon=True
            ),
            threading.Thread(
                target=pb._await_fresh_destination_path,
                args=(b"\0" * 16, 0.3, {}, time.time()),
                daemon=True,
            ),
        ]
        for wait in waits:
            wait.start()
        phone.ahead = 0.0
        for wait in waits:
            wait.join(3.0)
            assert not wait.is_alive()


if __name__ == "__main__":
    for name, check in list(globals().items()):
        if name.startswith("test_"):
            check()
    print("ok")
