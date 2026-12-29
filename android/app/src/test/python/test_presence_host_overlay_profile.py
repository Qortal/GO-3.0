"""Checks for the runtime overlay profile in qortal_presence_host.py.

The bridge command ``configure_overlay_profile`` switches the overlay caps
between the phone ("leaf" and, on mobile data, "metered", 6 + 6) and desktop
("full", 12 + 8) sizes. This runs the host's wrapper against a small stand-in
for presence_bridge:

    python3 android/app/src/test/python/test_presence_host_overlay_profile.py

It also works under pytest.
"""

import os
import sys
import threading
import types

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True


def _fake_bridge():
    pb = types.ModuleType("presence_bridge_overlay_stub")
    pb._OVERLAY_MAX_OUTBOUND_NEIGHBORS = 12
    pb._OVERLAY_MAX_INBOUND_NEIGHBORS = 8
    pb._OVERLAY_BOOTSTRAP_MAX_OUTBOUND_NEIGHBORS = 12
    pb._OVERLAY_MIN_HEALTHY_FANOUT = 8
    pb._OVERLAY_MAX_PINNED_CHAT_PEERS = 4
    pb._OVERLAY_MAX_PINNED_CALL_PEERS = 4
    pb._OVERLAY_MAX_TOTAL_LINKS = 32
    pb.handled = []
    pb.responses = []

    def handle_command(message):
        pb.handled.append(message.get("action"))

    def emit_resp(req_id, ok, payload=None, error=None):
        pb.responses.append((req_id, ok, payload, error))

    pb.handle_command = handle_command
    pb.emit_resp = emit_resp
    return pb


def _caps(pb):
    return (
        pb._OVERLAY_MAX_OUTBOUND_NEIGHBORS,
        pb._OVERLAY_MAX_INBOUND_NEIGHBORS,
        pb._OVERLAY_BOOTSTRAP_MAX_OUTBOUND_NEIGHBORS,
        pb._OVERLAY_MIN_HEALTHY_FANOUT,
        pb._OVERLAY_MAX_TOTAL_LINKS,
    )


def _cmd(req_id, profile):
    return {
        "type": "cmd",
        "id": req_id,
        "action": "configure_overlay_profile",
        "payload": {"profile": profile},
    }


def test_overlay_profile_switch():
    import qortal_presence_host as h

    pb = _fake_bridge()
    # Startup: the phone caps, as before this command existed.
    h._apply_mobile_overlay_limits(pb)
    assert _caps(pb) == (6, 6, 6, 4, 24), _caps(pb)

    h._install_overlay_profile_command(pb)
    wrapped = pb.handle_command
    h._install_overlay_profile_command(pb)
    assert pb.handle_command is wrapped, "installing twice must not double-wrap"

    # Other commands still reach the bridge.
    pb.handle_command({"id": "1", "action": "publish_presence", "payload": {}})
    assert pb.handled == ["publish_presence"], pb.handled

    pb.handle_command(_cmd("2", "full"))
    assert _caps(pb) == (12, 8, 12, 8, 32), _caps(pb)
    req_id, ok, payload, _error = pb.responses[-1]
    assert req_id == "2" and ok and payload["changed"] is True
    assert payload["outbound"] == 12 and payload["inbound"] == 8

    # Idempotent: the same profile again changes nothing.
    pb.handle_command(_cmd("3", "full"))
    assert _caps(pb) == (12, 8, 12, 8, 32)
    assert pb.responses[-1][1] is True and pb.responses[-1][2]["changed"] is False

    pb.handle_command(_cmd("4", "leaf"))
    assert _caps(pb) == (6, 6, 6, 4, 24), _caps(pb)
    assert pb.responses[-1][2]["changed"] is True

    # Unknown profile: refused, caps untouched.
    pb.handle_command(_cmd("5", "huge"))
    assert _caps(pb) == (6, 6, 6, 4, 24)
    assert pb.responses[-1][0] == "5" and pb.responses[-1][1] is False

    # Missing payload is refused too, without raising.
    pb.handle_command({"id": "6", "action": "configure_overlay_profile"})
    assert pb.responses[-1][1] is False

    # The command never reached the bridge's own handler.
    assert pb.handled == ["publish_presence"], pb.handled


def test_native_frame_without_id_applies_silently():
    """Native feeds the "leaf" change itself (KeepAlivePolicy
    .nativeOverlayProfileFrame) with no id: applied, no reply frame."""
    import json

    import qortal_presence_host as h

    pb = _fake_bridge()
    h._install_overlay_profile_command(pb)
    pb.handle_command(_cmd("1", "full"))
    assert _caps(pb) == (12, 8, 12, 8, 32), _caps(pb)
    replies = len(pb.responses)

    native = json.loads(
        '{"type":"cmd","action":"configure_overlay_profile",'
        '"payload":{"profile":"leaf"}}'
    )
    pb.handle_command(native)
    assert _caps(pb) == (6, 6, 6, 4, 24), _caps(pb)
    assert len(pb.responses) == replies, pb.responses
    assert pb.handled == [], pb.handled


def _with_links(pb, *links):
    """links: (peer, incoming, how useful), as the bridge keeps them."""
    pb._state_lock = threading.RLock()
    pb._overlay_links_by_id = {
        f"link-{peer}": {"peerPresenceHash": peer, "incoming": incoming, "use": use}
        for peer, incoming, use in links
    }
    pb._active_overlay_neighbors = {p: 0.0 for p, incoming, _ in links if not incoming}
    pb._inbound_overlay_neighbors = {p: 0.0 for p, incoming, _ in links if incoming}
    pb.pinned = set()
    pb._prune_pinned_overlay_peers = lambda: set(pb.pinned)
    pb._overlay_link_pressure_sort_key = lambda item: item[1]["use"]
    pb.closed = []
    pb._overlay_enqueue_close = lambda link_id, reason: pb.closed.append(
        (link_id, reason)
    )


def test_on_mobile_data_there_are_as_many_neighbours_as_on_wifi():
    """Only Hubs pass on who else is there. With fewer neighbours all of them
    can be phones, and then GO sees nobody for as long as the links last."""
    import qortal_presence_host as h

    pb = _fake_bridge()
    h._apply_mobile_overlay_limits(pb)
    h._install_overlay_profile_command(pb)
    on_wifi = _caps(pb)
    links = [(f"out{n}", False, n) for n in range(6)]
    links += [(f"in{n}", True, n) for n in range(6)]
    _with_links(pb, *links)
    pb.handle_command(_cmd("1", "metered"))
    assert _caps(pb) == on_wifi == (6, 6, 6, 4, 24), _caps(pb)
    assert pb.closed == [], pb.closed
    assert len(pb._active_overlay_neighbors) == 6
    assert len(pb._inbound_overlay_neighbors) == 6


def test_from_the_charger_to_mobile_data_the_least_useful_links_are_closed():
    import qortal_presence_host as h

    pb = _fake_bridge()
    h._install_overlay_profile_command(pb)
    pb.handle_command(_cmd("0", "full"))
    _with_links(
        pb,
        *[(f"out{n}", False, n) for n in range(10, 18)],
        *[(f"in{n}", True, n) for n in range(10, 17)],
        ("own", False, 0),
        ("call", True, 0),
    )
    pb._active_overlay_neighbors["no link now"] = 0.0
    pb.pinned = {"own", "call", "pinned, no link yet"}
    pb.handle_command(_cmd("1", "metered"))
    assert _caps(pb) == (6, 6, 6, 4, 24), _caps(pb)
    assert pb.closed == [
        ("link-out10", "link_pressure"),
        ("link-out11", "link_pressure"),
        ("link-in10", "link_pressure"),
    ], pb.closed
    # They aren't linked again: the lists hold only the ones that stay.
    assert set(pb._active_overlay_neighbors) == {
        *(f"out{n}" for n in range(12, 18)),
        "own",
    }
    assert set(pb._inbound_overlay_neighbors) == {
        *(f"in{n}" for n in range(11, 17)),
        "call",
    }

    # Said again, or back on Wi-Fi: nothing is closed.
    pb.closed.clear()
    pb.handle_command(_cmd("2", "metered"))
    pb.handle_command(_cmd("3", "leaf"))
    assert pb.closed == [] and _caps(pb) == (6, 6, 6, 4, 24)


def test_on_mobile_data_who_is_in_a_call_keeps_the_link():
    import qortal_presence_host as h

    pb = _fake_bridge()
    h._apply_mobile_overlay_limits(pb)
    h._install_overlay_profile_command(pb)
    _with_links(
        pb, *[(f"p{n}", False, n) for n in range(1, 7)], ("talking", False, 0)
    )
    pb._audio_links_by_id = {"audio": {"peerPresenceHash": "TALKING"}}
    pb.handle_command(_cmd("1", "metered"))
    assert pb.closed == [] and "talking" in pb._active_overlay_neighbors


def test_on_mobile_data_a_second_old_link_does_not_count():
    import qortal_presence_host as h

    pb = _fake_bridge()
    h._apply_mobile_overlay_limits(pb)
    h._install_overlay_profile_command(pb)
    _with_links(
        pb,
        *[(f"p{n}", False, n) for n in range(4, 9)],
        ("best", False, 9),
        ("c", False, 3),
    )
    links = pb._overlay_links_by_id
    links["old-best"] = {"peerPresenceHash": "best", "incoming": False, "use": 1}
    links["old-c"] = {"peerPresenceHash": "c", "incoming": False, "use": 0}
    links["nobody yet"] = {"peerPresenceHash": "", "incoming": False, "use": 0}
    pb.handle_command(_cmd("1", "metered"))
    # Whoever leaves does so with every link.
    assert [link for link, _why in pb.closed] == ["old-c", "link-c"], pb.closed
    assert set(pb._active_overlay_neighbors) == {
        "best",
        *(f"p{n}" for n in range(4, 9)),
    }


def test_on_mobile_data_while_somebody_else_comes_in():
    import qortal_presence_host as h

    class Meanwhile(dict):
        """Another thread adds a neighbour between two steps."""

        def __iter__(self):
            for step, key in enumerate(super().__iter__()):
                if step == 1:
                    dict.__setitem__(self, "new", 0.0)
                yield key

    pb = _fake_bridge()
    h._apply_mobile_overlay_limits(pb)
    h._install_overlay_profile_command(pb)
    _with_links(pb, *[(name, False, use) for use, name in enumerate("abcdefghij")])
    pb._active_overlay_neighbors = Meanwhile(pb._active_overlay_neighbors)
    pb.handle_command(_cmd("1", "metered"))
    assert len(pb.closed) == 4, pb.closed


def test_on_mobile_data_before_there_is_a_link():
    import qortal_presence_host as h

    pb = _fake_bridge()
    h._apply_mobile_overlay_limits(pb)
    h._install_overlay_profile_command(pb)
    pb.handle_command(_cmd("1", "metered"))
    assert pb.responses[-1][1] is True and _caps(pb)[:2] == (6, 6)


if __name__ == "__main__":
    test_overlay_profile_switch()
    test_on_mobile_data_there_are_as_many_neighbours_as_on_wifi()
    test_from_the_charger_to_mobile_data_the_least_useful_links_are_closed()
    test_on_mobile_data_who_is_in_a_call_keeps_the_link()
    test_on_mobile_data_a_second_old_link_does_not_count()
    test_on_mobile_data_while_somebody_else_comes_in()
    test_on_mobile_data_before_there_is_a_link()
    test_native_frame_without_id_applies_silently()
    print("ok")
