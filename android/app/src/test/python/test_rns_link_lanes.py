"""What comes in over a link goes into the bridge's lanes, not to a thread of RNS.

The lanes have a limit and an order for each kind of packet, and nobody waits in
them. RNS 1.6 has a thread for each link, which looks five times a second for as
long as the link is open.

    python3 android/app/src/test/python/test_rns_link_lanes.py

It also works under pytest.
"""

import os
import sys
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

import RNS  # noqa: E402
from _host_test_support import _wait_for  # noqa: E402

RNS.loglevel = -1


class _Link(RNS.Link):
    """An open one, without the other side."""

    def __init__(self):
        there = types.SimpleNamespace(
            hash=b"\x01" * 16, proof_strategy=RNS.Destination.PROVE_NONE, type=RNS.Destination.SINGLE,
            identity=RNS.Identity(),
        )  # fmt: skip
        super().__init__(owner=there, peer_pub_bytes=os.urandom(32), peer_sig_pub_bytes=os.urandom(32))
        self.destination, self.attached_interface = there, "a hub"
        self.status = RNS.Link.ACTIVE

    def decrypt(self, data):
        return data[::-1]

    def takes(self, data):
        self.receive(types.SimpleNamespace(
            context=RNS.Packet.NONE, packet_type=RNS.Packet.DATA, data=data, raw=data,
            receiving_interface="a hub", rssi=None, snr=None, q=None,
        ))  # fmt: skip


def _packets(link):
    seen = []
    link.set_packet_callback(lambda message, packet: seen.append(message))
    return seen


def test_they_go_into_the_lanes():
    link, lanes = _Link(), []
    seen = _packets(link)
    link.set_packet_callback_dispatcher(lambda *waiting: lanes.append(waiting))
    link.takes(b"abc")
    link.takes(b"def")
    assert link.callback_thread is None and not seen
    for callback, message, packet in lanes:
        callback(message, packet)
    assert seen == [b"cba", b"fed"]


def test_none_is_lost_when_the_lanes_fail():
    link = _Link()
    seen = _packets(link)
    link.set_packet_callback_dispatcher(lambda *_: 1 / 0)
    link.takes(b"abc")
    assert _wait_for(lambda: seen == [b"cba"])


def test_without_lanes_it_is_as_before():
    link = _Link()
    seen = _packets(link)
    link.set_packet_callback_dispatcher(lambda *_: 1 / 0)
    link.set_packet_callback_dispatcher(None)
    link.takes(b"abc")
    assert _wait_for(lambda: seen == [b"cba"])
    link.status = RNS.Link.CLOSED
    try:
        link.set_packet_callback_dispatcher("no function")
        raise AssertionError("taken")
    except TypeError:
        pass


if __name__ == "__main__":
    for _name, _check in list(globals().items()):
        if _name.startswith("test_"):
            _check()
            print("ok  ", _name)
