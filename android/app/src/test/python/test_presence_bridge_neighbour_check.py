"""The check of the overlay neighbours comes to rest.

Runs the real Android presence_bridge:

    python3 android/app/src/test/python/test_presence_bridge_neighbour_check.py

It also works under pytest.
"""

import os
import sys
import time

HERE = os.path.dirname(os.path.abspath(__file__))
sys.path.insert(0, os.path.join(HERE, "..", "..", "main", "python"))
sys.dont_write_bytecode = True

import presence_bridge as pb  # noqa: E402  (the real Android bridge)

TABLES = (
    "_overlay_links_by_id",
    "_active_overlay_link_id_by_peer_hash",
    "_active_overlay_neighbors",
    "_inbound_overlay_neighbors",
    "_candidate_peers",
    "_known_peers",
    "_overlay_open_pending_by_peer_hash",
    "_overlay_dedup_pending_by_peer_hash",
    "_overlay_close_pending_link_ids",
)


def _peer(number):
    return f"{number:02x}" * 16


def _link(peer, **extra):
    now = time.time()
    return dict(
        {
            "linkId": "",
            "link": object(),
            "peerPresenceHash": peer,
            "incoming": False,
            "established": True,
            "established_at": now - 60,
            "created_at": now - 61,
            "last_rx_at": now,
            "last_activity_at": now,
        },
        **extra,
    )


def _check(neighbours, links, candidates=(), known=None, after=None):
    """Runs one check; returns the names of the jobs it queued."""
    jobs = []
    saved = {
        name: getattr(pb, name)
        for name in (
            "_enqueue_scheduler_task",
            "_bootstrap_overlay_neighbors_if_degraded",
            "_recover_zero_overlay_fanout",
        )
    }
    pb._enqueue_scheduler_task = lambda lane, name, *a, **k: jobs.append(name) or True
    pb._bootstrap_overlay_neighbors_if_degraded = lambda reason: 0
    pb._recover_zero_overlay_fanout = lambda reason: 0
    now = time.time()
    try:
        for peer in neighbours:
            pb._active_overlay_neighbors[peer] = now
        for peer in candidates:
            pb._candidate_peers[peer] = {"proof_deadline_at": now + 60}
        for peer in known if known is not None else [*neighbours, *candidates]:
            pb._known_peers[peer] = object()
        for link_id, peer, extra in links:
            pb._overlay_links_by_id[link_id] = _link(peer, linkId=link_id, **extra)
            pb._active_overlay_link_id_by_peer_hash.setdefault(peer, link_id)
        pb._sync_overlay_links()
        if after:
            after()
        return jobs
    finally:
        for name, value in saved.items():
            setattr(pb, name, value)
        for name in TABLES:
            getattr(pb, name).clear()


def _continues(jobs):
    return any("continuation" in name for name in jobs)


def test_rests_when_every_neighbour_has_its_link():
    # More neighbours than one check looks at for double links.
    peers = [_peer(n) for n in range(1, pb._OVERLAY_RECONCILE_MAX_DEDUPES + 4)]
    jobs = _check(peers, [(f"link-{p[:2]}", p, {}) for p in peers])
    assert jobs == [], jobs


def test_two_links_to_one_neighbour_are_still_found():
    peers = [_peer(n) for n in range(1, 8)]
    links = [(f"link-{p[:2]}", p, {}) for p in peers]
    links.append(("second", peers[-1], {"incoming": True}))
    jobs = _check(peers, links)
    assert [n for n in jobs if "overlay-dedup" in n] == [
        f"overlay-dedup:dedup_same_peer:{peers[-1][:8]}"
    ], jobs


def test_goes_on_while_double_links_are_left():
    peers = [_peer(n) for n in range(1, pb._OVERLAY_RECONCILE_MAX_DEDUPES + 3)]
    links = [(f"{way}-{p[:2]}", p, {}) for p in peers for way in ("a", "b")]
    jobs = _check(peers, links)
    dedupes = [n for n in jobs if "overlay-dedup" in n]
    assert len(dedupes) == pb._OVERLAY_RECONCILE_MAX_DEDUPES, jobs
    assert _continues(jobs), jobs


def test_a_link_that_is_not_the_active_one_yet_is_taken_over():
    peers = [_peer(n) for n in range(1, 8)]
    links = [(f"link-{p[:2]}", p, {}) for p in peers]
    # The active one is gone from the list, the other one still stands.
    pb._active_overlay_link_id_by_peer_hash[peers[0]] = "gone"
    jobs = _check(peers, links)
    assert any("overlay-dedup" in n and peers[0][:8] in n for n in jobs), jobs


def test_a_neighbour_without_a_known_key_gives_its_place_away():
    peers = [_peer(n) for n in range(1, 4)]
    left = []
    jobs = _check(
        peers,
        [(f"link-{p[:2]}", p, {}) for p in peers[1:]],
        known=peers[1:],
        after=lambda: left.extend(pb._active_overlay_neighbors),
    )
    # It was tried on every check before, and never let go.
    assert jobs == [], jobs
    assert left == peers[1:], left


def test_an_own_device_without_a_known_key_keeps_its_place():
    own = _peer(1)
    left = []
    saved = pb._prune_pinned_overlay_peers
    pb._prune_pinned_overlay_peers = lambda now=None: {own}
    try:
        jobs = _check(
            [own], [], known=[], after=lambda: left.extend(pb._active_overlay_neighbors)
        )
    finally:
        pb._prune_pinned_overlay_peers = saved
    assert jobs == [], jobs
    assert left == [own], left


def test_a_known_neighbour_without_a_link_is_tried():
    jobs = _check([_peer(1)], [])
    assert jobs == [f"overlay-open:sync:{_peer(1)[:8]}"], jobs


def test_rests_while_own_devices_have_just_gone():
    """Two devices whose links have just timed out: they have to wait."""
    gone = [_peer(n) for n in (101, 102)]
    fine = _peer(1)
    for peer in gone:
        pb._pinned_chat_overlay_peers[peer] = time.time() + 600
        pb._note_overlay_peer_failure(peer, "rx_idle_timeout")
    try:
        links = [("link", fine, {})]
        assert _check([fine], links, known=[fine, *gone]) == []
        pb._overlay_peer_failures.clear()
        jobs = _check([fine], links, known=[fine, *gone])
        assert len([n for n in jobs if "overlay-open" in n]) == 2, jobs
    finally:
        pb._pinned_chat_overlay_peers.clear()
        pb._overlay_peer_failures.clear()


def test_rests_when_it_took_long_and_found_nothing():
    budget, pb._OVERLAY_RECONCILE_MAX_SECONDS = pb._OVERLAY_RECONCILE_MAX_SECONDS, 0.0
    try:
        assert _check([_peer(1)], [("link", _peer(1), {})]) == []
    finally:
        pb._OVERLAY_RECONCILE_MAX_SECONDS = budget


if __name__ == "__main__":
    for name, test in list(globals().items()):
        if name.startswith("test_"):
            test()
            print("ok", name)
    print("ALL OK")
