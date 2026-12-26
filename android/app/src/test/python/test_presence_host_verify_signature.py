"""Checks for verify_signature in qortal_presence_host.py.

Native code asks it whether a friend really signed an announcement before it
wakes the page (MessageWake.java). Runs against the real presence_bridge and
the announcements the chat engine made (src/test/resources):

    python3 android/app/src/test/python/test_presence_host_verify_signature.py

It also works under pytest.
"""

import io
import json
import os
import sys

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

import presence_bridge as pb  # noqa: E402
import qortal_presence_host as host  # noqa: E402

FIXTURE = os.path.join(HERE, "..", "resources", "dm-announcements.tsv")


def _announcements():
    with open(FIXTURE, encoding="utf-8") as lines:
        for line in lines:
            if line.strip() and not line.startswith("#"):
                wire, _author, signed_text = line.rstrip("\n").split("\t")
                yield json.loads(wire), signed_text


def test_announcements_reach_native_code_in_the_form_it_looks_for():
    """FRAME_PREFIX and KIND_MARKER in DmAnnouncement.java: a plain text check."""
    wire, _signed_text = next(_announcements())
    pb.emit_event(
        "reticulum_chat_message",
        {"wire": {"t": "RCHAT", "k": "dm_notify", "d": wire}, "peerPresenceHash": "ab"},
    )
    pb._json_resp_queue.put(None)
    pb._json_event_queue.put(None)
    stdout, sys.stdout = sys.stdout, io.StringIO()
    try:
        pb._stdout_writer_loop()
        written = sys.stdout.getvalue()
    finally:
        sys.stdout = stdout
    frame = [line for line in written.splitlines() if "dm_notify" in line][0]
    assert frame.startswith('{"type":"event","event":"reticulum_chat_message"')
    assert '"k":"dm_notify"' in frame
    assert len(frame) <= 4096


def test_accepts_what_the_chat_engine_signed():
    announcements = list(_announcements())
    assert len(announcements) == 5
    for wire, signed_text in announcements:
        assert host.verify_signature(wire["p"], wire["z"], signed_text) is True


def test_refuses_another_text_key_or_signature():
    (wire, signed_text), (_, _), (unnamed, unnamed_text) = list(_announcements())[:3]
    assert host.verify_signature(wire["p"], wire["z"], signed_text + " ") is False
    assert host.verify_signature(wire["p"], unnamed["z"], signed_text) is False
    assert host.verify_signature(wire["p"], wire["z"], unnamed_text) is False
    assert host.verify_signature(wire["b"], wire["z"], signed_text) is False


def test_never_raises():
    wire, signed_text = next(_announcements())
    for bad in ("", "0OIl", "1", wire["b"], None, 7):
        assert host.verify_signature(bad, wire["z"], signed_text) is False
        assert host.verify_signature(wire["p"], bad, signed_text) is False
    assert host.verify_signature(wire["p"], wire["z"], None) is False


if __name__ == "__main__":
    for name, check in sorted(globals().items()):
        if name.startswith("test_") and callable(check):
            check()
            print(f"ok {name}")
