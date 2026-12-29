"""Announcements that end in a stamp, as Reticulum 1.6 sends them.

Reticulum 1.6 signs 18 bytes onto the end of an announcement's data. RNS takes
them off when the stamp is worth what is asked for, and otherwise hands them on
as if the sender had written them, so the bridge cuts them off before it reads
presence and community STUN announcements. These checks run the REAL Android
presence_bridge.py and the vendored RNS:

    python3 android/app/src/test/python/test_presence_bridge_stamped_announce.py
    python3 -m pytest android/app/src/test/python/test_presence_bridge_stamped_announce.py -q
"""

import json
import os
import sys
import time
from unittest import mock

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

import presence_bridge as pb  # noqa: E402  (the real Android bridge)
import RNS  # noqa: E402  (the vendored RNS the bridge imported)

# Ends like text that strip() would shorten.
STAMP = b"\xc1\x00" + bytes(range(200, 214)) + b" \n"


def _heard_by_rns(app_data):
    """What the vendored RNS hands on of a signed announcement with this data."""
    identity = RNS.Identity()
    name = f"{pb.APP_NAMESPACE}.test"
    address = RNS.Destination.hash_from_name_and_identity(name, identity)
    head = (
        identity.get_public_key()
        + RNS.Identity.full_hash(name.encode())[:10]
        + bytes(5)
        + int(time.time()).to_bytes(5, "big")
    )
    signature = identity.sign(address + head + app_data)
    announce = bytes([RNS.Packet.ANNOUNCE, 0]) + address + bytes(1)
    packet = RNS.Packet(None, announce + head + signature + app_data)
    assert packet.unpack()
    with mock.patch.dict(RNS.Identity.known_destinations):
        assert RNS.Identity.validate_announce(packet)
        return RNS.Identity.recall_app_data(address, _no_use=True)


def test_rns_hands_a_poor_stamp_on():
    with mock.patch.object(RNS.Transport, "STAMPS_ENFORCED", False):
        assert _heard_by_rns(b"presence" + STAMP) == b"presence" + STAMP
        with mock.patch.object(RNS.Transport, "DESTINATION_COST", 0.0):
            assert _heard_by_rns(b"presence" + STAMP) == b"presence"


def test_only_a_stamp_is_cut_off():
    cut = pb._without_announce_stamp
    assert cut(b"presence" + STAMP) == b"presence"
    assert cut(STAMP) == b""
    for data in (
        None,
        b"",
        b"presence",
        b"\xc1\x00",
        STAMP[1:],
        b"presence" + STAMP + b"!",
        b"presence" + b"\xc1\x01" + STAMP[2:],
        "presence with a good deal of text",
    ):
        assert cut(data) is data, data


def test_presence_says_whether_there_is_room():
    read = pb._parse_presence_announce_capacity
    assert read(b"presence" + STAMP) is False
    assert read(b"presence-full" + STAMP) is True
    assert read(b'{"inboundFree":0}' + STAMP) is True
    assert read(STAMP) is None


def _stun(app_data, **state):
    """The events and timers one community STUN announcement leads to."""
    events, timers = [], []
    clean = {
        "_community_stun_seen_endpoints": {},
        "_community_stun_recent_endpoints": {},
        "_community_stun_last_query_response_at": 0.0,
        "emit_event": lambda *event: events.append(event),
        **state,
    }
    pb._community_stun_event_times.clear()
    with mock.patch.multiple(pb, **clean), mock.patch.object(
        pb.threading, "Timer", lambda *args: timers.append(args) or mock.MagicMock()
    ):
        pb.CommunityStunAnnounceHandler().received_announce(b"a" * 16, None, app_data)
    return events, timers


def test_stun_endpoint_and_question_are_read():
    expiry = int(time.time()) + 600
    endpoint = {"v": 1, "h": "8.8.8.8", "p": pb.COMMUNITY_STUN_PORT, "x": expiry}
    heard = {
        "host": "8.8.8.8",
        "port": pb.COMMUNITY_STUN_PORT,
        "expiresAt": expiry * 1000,
    }
    events, _ = _stun(json.dumps(endpoint).encode() + STAMP)
    assert events == [("community_stun_endpoint", heard)]
    _, timers = _stun(b'{"v":1,"q":true}' + STAMP, _community_stun_local_endpoint=heard)
    assert len(timers) == 1


def test_the_stamp_does_not_count_towards_the_size_limit():
    value = {
        "v": 1,
        "h": "8.8.8.8",
        "p": pb.COMMUNITY_STUN_PORT,
        "x": int(time.time()) + 600,
    }
    payload = json.dumps(value).encode().ljust(256)
    assert _stun(payload + b" ")[0] == []
    assert len(_stun(payload + STAMP)[0]) == 1


if __name__ == "__main__":
    for name, fn in sorted(globals().items()):
        if name.startswith("test_") and callable(fn):
            fn()
            print(f"ok {name}")
