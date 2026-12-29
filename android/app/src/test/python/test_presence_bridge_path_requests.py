"""How often GO asks the network for the way to somebody.

Runs the real Android presence_bridge:

    python3 android/app/src/test/python/test_presence_bridge_path_requests.py

It also works under pytest.
"""

import os
import sys
import time
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

import presence_bridge as pb  # noqa: E402  (the real Android bridge)

PEER, OTHER = "ab" * 16, "cd" * 16
FAKED = (
    "threading",
    "time",
    "build_outbound_destination",
    "_resource_session_create_link",
    "_resource_session_failed_path_ready",
    "_reticulum_has_path",
    "_reticulum_local_has_path",
)


class _Network:
    """Seconds pass and sessions look again, without waiting for either."""

    def __init__(self):
        self.now = time.time()
        self.asked = []
        self.known = set()
        self.opened = []
        self.timers = []

    def __enter__(self):
        self.saved = {name: getattr(pb, name) for name in FAKED}
        self.hub = types.SimpleNamespace(online=True)
        self.interfaces = pb.RNS.Transport.interfaces
        pb.RNS.Transport.interfaces = [self.hub]
        self.request_path = pb.RNS.Transport.request_path
        pb.RNS.Transport.request_path = staticmethod(
            lambda destination, *a, **k: self.asked.append(
                (round(self.now - self.start), destination.hex())
            )
        )
        self.start = self.now
        pb.time = types.SimpleNamespace(
            time=lambda: self.now, monotonic=lambda: self.now, sleep=lambda s: None
        )
        pb.threading = types.SimpleNamespace(Timer=self._timer)
        pb.build_outbound_destination = lambda identity: types.SimpleNamespace(
            hash=bytes.fromhex(identity)
        )
        pb._resource_session_create_link = lambda state, outbound: self.opened.append(
            state["name"]
        )
        pb._resource_session_failed_path_ready = lambda destination, peer: None
        has = lambda destination: destination.hex() in self.known  # noqa: E731
        pb._reticulum_has_path = pb._reticulum_local_has_path = has
        return self

    def __exit__(self, *_error):
        for name, value in self.saved.items():
            setattr(pb, name, value)
        pb.RNS.Transport.request_path = self.request_path
        pb.RNS.Transport.interfaces = self.interfaces
        pb._peer_lifecycle.clear()
        pb._resource_session_path_asked.clear()

    def _timer(self, seconds, run, args=()):
        timer = types.SimpleNamespace(start=lambda: self.timers.append((run, args)))
        return timer

    def look(self, peer, name):
        pb._resource_session_poll_path(
            {
                "name": name,
                "peerPresenceHash": peer,
                "peerIdentity": peer,
                "path_wait_started_at": self.now,
            }
        )

    def seconds(self, count):
        for _ in range(count):
            self.now += 1
            due, self.timers = self.timers, []
            for run, args in due:
                run(*args)


def test_waiting_sessions_share_one_request():
    with _Network() as network:
        for name in ("fast", "bulk", "bulk 2"):
            network.look(PEER, name)
        network.look(OTHER, "fast")
        network.seconds(12)
        # Every five seconds, however many sessions of one peer wait.
        assert [at for at, peer in network.asked if peer == PEER] == [0, 5, 10]
        assert [at for at, peer in network.asked if peer == OTHER] == [0, 5, 10]


def test_all_of_them_open_as_soon_as_the_way_is_known():
    with _Network() as network:
        for name in ("fast", "bulk"):
            network.look(PEER, name)
        network.seconds(2)
        network.known.add(PEER)
        assert network.opened == []
        network.seconds(1)
        assert network.opened == ["fast", "bulk"]


def test_without_a_hub_nothing_is_asked_and_nothing_waits_for_it():
    with _Network() as network:
        network.hub.online = False
        network.look(PEER, "fast")
        network.seconds(3)
        assert network.asked == []
        network.hub.online = True
        network.seconds(1)
        assert network.asked == [(4, PEER)]


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
    print("ALL OK")
