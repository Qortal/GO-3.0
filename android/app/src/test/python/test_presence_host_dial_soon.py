"""GO is back in the front: the hubs that are offline are dialled at once.

Android takes the network away from an app in the background. The hubs are
offline then, and the waits between the dials grow up to a minute. Same RNS
stand-ins as test_presence_host_refresh.py:

    python3 android/app/src/test/python/test_presence_host_dial_soon.py

It also works under pytest.
"""

import os
import sys
import threading
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

from _host_test_support import _wait_for  # noqa: E402
from test_presence_host_refresh import Iface, Transport, _install_stubs  # noqa: E402

LONG = 30.0  # a wait that no check here sits through


class Hub(Iface):
    RECONNECT_WAIT = LONG


pb = _install_stubs()
import qortal_presence_host as h  # noqa: E402

h._install_network_pause_gates(pb)
h._install_reconnect_backoff(Hub)
h._started = Transport.ready = True
h._SOON_WAITS = (0.0, 0.05, 0.05, 0.05)


def _offline(*names, short_ends=0):
    """Hubs whose connections Android has just ended, with no network yet."""
    h._soon_at = float("-inf")
    hubs = [Hub(name) for name in names]
    Transport.interfaces = hubs
    for hub in hubs:
        hub.fail = True
        hub._qortal_cut_short = (time.monotonic(),) * short_ends
        threading.Thread(target=hub.reconnect, daemon=True).start()
    assert _wait_for(lambda: all(hub.reconnecting for hub in hubs))
    time.sleep(0.05)
    assert [hub.dials for hub in hubs] == [0] * len(hubs), "each one waits"
    return hubs


def test_dials_at_once_and_a_few_times():
    a, b = _offline("a", "b")
    waits, wait = [], h._wait_for_next_dial
    h._wait_for_next_dial = lambda seconds, *a: waits.append(seconds) or wait(seconds, *a)
    began = time.monotonic()
    assert h.dial_offline_hubs("front") == 2
    # Android gives the network back a moment later: the next dials find it.
    assert _wait_for(lambda: a.dials == 4 and b.dials == 4, 2)
    assert time.monotonic() - began < 1.0
    # Then the usual waits, from the beginning.
    time.sleep(0.2)
    h._wait_for_next_dial = wait
    assert a.dials == 4 and waits == [LONG, LONG]
    a.fail = b.fail = False
    assert h.dial_offline_hubs("unblocked") == 2
    assert _wait_for(lambda: a.online and b.online, 1)
    # A hub that is connected stays as it is.
    socket, dials = a.socket, a.dials
    assert h.dial_offline_hubs("front") == 0
    time.sleep(0.1)
    assert a.socket is socket and a.dials == dials


def test_connections_noticed_as_gone_a_moment_later():
    Transport.interfaces = [Hub("a")]
    (a,) = Transport.interfaces
    assert a.connect()
    assert h.dial_offline_hubs("front") == 0
    a.online = False  # what Android ended while GO stood still
    threading.Thread(target=a.reconnect, daemon=True).start()
    assert _wait_for(lambda: a.online, 1)
    # Not when that was long ago.
    h._soon_at = time.monotonic() - h._SOON_SECONDS - 1
    a.online, dials = False, a.dials
    threading.Thread(target=a.reconnect, daemon=True).start()
    time.sleep(0.2)
    assert not a.online and a.dials == dials
    a.detached = True


def test_a_dial_under_way_does_not_swallow_it():
    (a,) = _offline("a")
    gate = threading.Event()
    a.gates = [gate]
    h.dial_offline_hubs("front")
    assert _wait_for(lambda: not a.gates)  # it hangs in the first dial
    h._SOON_WAITS, waits = (0.0,), h._SOON_WAITS
    try:
        time.sleep(0.05)
        h.dial_offline_hubs("unblocked")
        gate.set()
        a.fail = False
        assert _wait_for(lambda: a.online, 1)
    finally:
        h._SOON_WAITS = waits


def test_a_hub_that_has_seen_short_ones_waits():
    # It turns an address away for 12 hours after the sixth.
    (a,) = _offline("a", short_ends=h._SOON_SHORT_ENDS)
    h.dial_offline_hubs("front")
    time.sleep(0.3)
    assert a.dials == 0, "as long as it would have without"
    a.detached = True


def test_a_connection_android_ends_early_counts():
    Transport.interfaces = [Hub("a")]
    (a,) = Transport.interfaces
    for count in (1, 2, 3, 3):
        a._qortal_connected_at = time.monotonic() - 1
        assert h._note_connection_end(a) >= 1
        assert len(a._qortal_cut_short) == count
        assert h._may_dial_soon(a) is (count < 3)
    # A hub that keeps the time forgets it after 12 hours.
    a._qortal_cut_short = (time.monotonic() - h._SHORT_ENDS_KEPT_SECONDS - 1,) * 3
    assert h._may_dial_soon(a)
    # One that lasted doesn't count, and neither does one that GO replaces.
    a._qortal_cut_short = ()
    a._qortal_connected_at = time.monotonic() - h._HUB_YOUNG_SECONDS - 1
    h._note_connection_end(a)
    a._qortal_connected_at = time.monotonic() - 1
    h._note_connection_end(a, replaced=True)
    assert a._qortal_cut_short == ()


def test_not_while_paused():
    (a,) = _offline("a")
    h._network_paused = True
    try:
        assert h.dial_offline_hubs("front") == 0
        time.sleep(0.1)
        assert a.dials == 0
    finally:
        h._network_paused = False
    a.detached = True


def test_after_a_pause_the_network_may_take_a_moment_more():
    Transport.interfaces = [Hub("a")]
    (a,) = Transport.interfaces
    assert a.connect()
    h._soon_at = float("-inf")
    h.pause_network()
    a.fail = True
    h.resume_network()
    assert _wait_for(lambda: a.dials >= 3, 2)
    a.fail = False
    assert _wait_for(lambda: a.online, 1)


def test_one_that_is_gone_before_it_was_up_counts():
    for raises in (False, True):
        Transport.interfaces = [Hub("short")]
        (a,) = Transport.interfaces
        connect = a.connect

        def ends_at_once(initial=False):
            connect(initial)
            a.socket.close()
            if raises:
                raise OSError(9, "Bad file descriptor")
            return True

        a.connect = ends_at_once
        h._short_ends.pop("short", None)
        assert h._connect_current(a, h._generation_of(a), initial=True) is None
        assert h._short_ends["short"][0] == 1 and not a.online
    # One that never came up is none.
    a.connect = connect
    a.fail = True
    h._connect_current(a, h._generation_of(a), initial=True)
    assert h._short_ends["short"][0] == 1


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
    print("ALL OK")
