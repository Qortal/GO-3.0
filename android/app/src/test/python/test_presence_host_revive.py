"""Hubs that count as online although nothing comes over them any more.

After some time without network both ends of a connection repeat what was lost
at ever longer intervals: it looks as it did and is deaf for up to a minute
after the network is back. Same RNS stand-ins as test_presence_host_refresh.py:

    python3 android/app/src/test/python/test_presence_host_revive.py

It also works under pytest.
"""

import os
import sys
import threading
import time
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, HERE)
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

from _host_test_support import _wait_for  # noqa: E402
from test_presence_host_refresh import (  # noqa: E402
    Iface,
    Link,
    Transport,
    _install_stubs,
)


class Hub(Iface):
    rxb = 0


pb = _install_stubs()
pb._destination = types.SimpleNamespace(hash=b"own")
import qortal_presence_host as h  # noqa: E402

h._install_network_pause_gates(pb)
h._install_reconnect_backoff(Hub)
h._started = Transport.ready = True
h._REVIVE_ANSWER_SECONDS = 0.3

# Hubs that answer, hubs whose kernel takes what is sent, and who was asked.
answering, taking, asked = set(), set(), []


def _name_of(sock):
    return next((i.name for i in Transport.interfaces if i.socket is sock), "")


h._connection_state = lambda sock: (0, 0 if _name_of(sock) in taking else 10**6, 0, 0)
h._backlog = lambda hub, _sock: 0 if hub.name in taking else 100


def _request_path(destination, on_interface=None):
    assert destination == b"own"
    asked.append(on_interface.name)
    if on_interface.name in answering:
        on_interface.rxb += 199


Transport.request_path = staticmethod(_request_path)


def _connected(*names, quiet=60.0, answers=(), takes=()):
    """Hubs that have been connected for five minutes, quiet for ``quiet`` s."""
    answering.clear()
    answering.update(answers)
    taking.clear()
    taking.update(takes)
    asked.clear()
    h._revive_again = None
    h._soon_at = h._all_quiet_is_usual_until = float("-inf")
    hubs = Transport.interfaces = [Hub(name) for name in names]
    for hub in hubs:
        assert hub.connect()
        now = time.monotonic()
        hub._qortal_dialed_at = hub._qortal_connected_at = now - 300
        hub._qortal_heard_at = now - quiet
        hub._qortal_heard_rxb = hub.rxb = 1000
    return hubs


def _asking():
    return [t for t in threading.enumerate() if t.name == "presence-host-revive"]


def _settle():
    assert _wait_for(lambda: not _asking(), 2)
    time.sleep(0.15)


def test_silent_ones_are_dialled_anew_and_the_others_stay():
    a, b, c = _connected("a", "b", "c", answers=("b",))
    sockets = {hub: hub.socket for hub in (a, b, c)}
    assert h.revive_hubs("unblocked") == 0
    time.sleep(0.05)
    c.rxb += 1  # this one sends by itself
    _settle()
    assert sorted(asked) == ["a", "b", "c"]
    assert a.online and a.socket is not sockets[a] and a.dials == 2
    assert b.socket is sockets[b] and c.socket is sockets[c]


def test_their_links_are_closed_as_after_a_change_of_network():
    (a,) = _connected("a")
    link = Link(1, a)
    Transport.active_links = [link]
    try:
        h.revive_hubs("unblocked")
        assert _wait_for(lambda: link.status == Link.CLOSED, 2)
        _settle()
        assert a.dials == 2
    finally:
        Transport.active_links = []


def test_in_the_front_only_the_ones_that_have_been_quiet():
    a, b = _connected("a", "b", quiet=h._REVIVE_QUIET_SECONDS - 3)
    a._qortal_heard_at -= 5
    h.revive_hubs("front")
    _settle()
    assert asked == ["a"] and (a.dials, b.dials) == (2, 1)
    # Android had GO frozen: what has come in counts, seen by the watch or not.
    (a,) = _connected("a")
    a.rxb += 50
    h.revive_hubs("front")
    _settle()
    assert asked == [] and a.dials == 1


def test_all_quiet_at_once_is_noticed_by_the_watch():
    a, b = _connected("a", "b", quiet=h._REVIVE_ALL_QUIET_SECONDS + 1)
    h._silent_looked_at = time.monotonic() - 20
    h._look_at_quiet_hubs(pb)
    _settle()
    assert (a.dials, b.dials) == (2, 2)
    # One of them still sends: that is not the network.
    a, b = _connected("a", "b", quiet=h._REVIVE_ALL_QUIET_SECONDS + 1)
    b.rxb += 10
    h._silent_looked_at = time.monotonic() - 20
    h._look_at_quiet_hubs(pb)
    _settle()
    assert asked == [] and (a.dials, b.dials) == (1, 1)


def test_quiet_hubs_that_answer_are_not_asked_all_the_time():
    (a,) = _connected("a", answers=("a",))
    for _ in range(3):
        a._qortal_heard_at = time.monotonic() - 40
        a._qortal_heard_rxb = a.rxb
        h._look_whether_all_are_quiet(time.monotonic())
        _settle()
    assert asked == ["a"] and a.dials == 1
    # GO in the front, or the network back: that is another question.
    a._qortal_heard_rxb = a.rxb
    h.revive_hubs("front")
    _settle()
    assert asked == ["a", "a"] and a.dials == 1


def test_a_hub_that_is_only_slow_keeps_its_connection():
    a, b = _connected("a", "b", takes=("a",))
    h.revive_hubs("front")
    _settle()
    assert (a.dials, b.dials) == (1, 2)
    backlog = h._backlog
    try:
        # More is on its way, but what was asked has got through.
        (a,) = _connected("a", takes=("a",))
        h._backlog = lambda _hub, _sock: 100
        h.revive_hubs("front")
        _settle()
        assert a.dials == 1
        # Nothing to get across: nothing was lost.
        (a,) = _connected("a")
        h._backlog = lambda _hub, _sock: 0
        h.revive_hubs("front")
        _settle()
        assert a.dials == 1
    finally:
        h._backlog = backlog


def test_one_that_ended_is_no_answer():
    (a,) = _connected("a", quiet=20)
    h._look_whether_all_are_quiet(time.monotonic())
    time.sleep(0.05)
    a.online = False
    _settle()
    assert h._all_quiet_is_usual_until < time.monotonic()
    a.detached = True


def test_a_hub_known_as_silent_stays_that():
    (a,) = _connected("a", quiet=200)
    a._qortal_silent, a._qortal_silent_dials = True, 5
    h.revive_hubs("front")
    _settle()
    assert a.dials == 2 and h._is_silent(a) and a._qortal_silent_dials == 5
    a.rxb += 1
    assert not h._is_silent(a)
    # Another network: it may work there.
    a._qortal_heard_rxb = a.rxb
    h.refresh_network("switch")
    assert _wait_for(lambda: a.online and a.dials == 3, 2)
    assert not h._is_silent(a) and a._qortal_silent_dials == 0


def test_the_network_comes_back_while_they_are_asked():
    a, b = _connected("a", "b")
    b._qortal_heard_at = time.monotonic() - 3
    h.revive_hubs("front")
    time.sleep(0.1)
    assert asked == ["a"]
    h.revive_hubs("unblocked")
    time.sleep(0.1)
    _settle()
    assert (a.dials, b.dials) == (3, 2), "b is asked as well then"


def test_a_hub_that_never_answers_is_left_alone_after_a_few():
    (a,) = _connected("a")
    for _ in range(h._REVIVE_MOST + 3):
        h.revive_hubs("unblocked")
        _settle()
        assert a.online
    assert a.dials == 1 + h._REVIVE_MOST
    a._qortal_revived = (time.monotonic() - h._REVIVE_WINDOW_SECONDS - 1,) * 4
    h.revive_hubs("unblocked")
    _settle()
    assert a.dials == 2 + h._REVIVE_MOST


def test_a_young_connection_does_not_end_young():
    (a,) = _connected("a")
    old = a.socket
    a._qortal_connected_at = time.monotonic() - h._HUB_YOUNG_SECONDS + 1
    h.revive_hubs("unblocked")
    _settle()
    assert a.dials == 2 and not old.closed
    assert _wait_for(lambda: old.closed, 2)


def test_not_while_paused_or_in_a_call():
    (a,) = _connected("a")
    h._network_paused = True
    try:
        h.revive_hubs("unblocked")
    finally:
        h._network_paused = False
    in_call, h._in_call = h._in_call, lambda: True
    try:
        h.revive_hubs("unblocked")
    finally:
        h._in_call = in_call
    _settle()
    assert asked == [] and a.dials == 1


def test_a_connection_that_was_replaced_meanwhile_stays():
    (a,) = _connected("a")
    h.revive_hubs("unblocked")
    time.sleep(0.05)
    h.refresh_network("switch")
    assert _wait_for(lambda: a.online and a.dials == 2, 2)
    _settle()
    assert a.dials == 2


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
    print("ALL OK")
