package com.github.Qortal.qortalMobile;

import java.util.ArrayDeque;
import java.util.Collection;
import java.util.HashMap;
import java.util.LinkedHashMap;
import java.util.Map;

/**
 * Which announcements of friends ({@link DmAnnouncement}) wake the frozen
 * page, for how long and how often. No Android types, so the rules run in
 * plain JVM tests; {@link MessageWake} feeds it and carries out what it says.
 *
 * Anyone on the network can send announcements, so nothing is remembered (no
 * attempt, no spent time) before the signature of a friend was checked.
 *
 * Not thread-safe: the owner serialises calls. Times are elapsedRealtime
 * unless a name says wall clock.
 */
public final class MessageWakePolicy {
    private static final long MINUTE_MS = 60_000L;

    /** How long an announcement keeps the page running, unless the page is done sooner. */
    static final long WAKE_MS = 45_000L;
    /**
     * At most this long while a message is there but its alert still waits
     * its turn (the page spaces the alerts of a catch-up, see
     * src/utils/reticulumChatAlerts.ts).
     */
    static final long MAX_WAKE_MS = 75_000L;
    /** After the page's last answer: its alert may still wait for an avatar. */
    static final long RESULT_GRACE_MS = 8_000L;
    /** The chat engine refuses announcements outside this window (wall clock). */
    static final long MAX_AGE_MS = 120_000L;
    static final long MAX_AHEAD_MS = 30_000L;
    /**
     * The same event may wake the page again when the page could not fetch it
     * (the sender's Hub repeats the announcement about every 15 minutes).
     * One entry per attempt: the least time since the attempt before.
     */
    private static final long[] ATTEMPT_GAPS_MS = {0L, 2 * MINUTE_MS, 10 * MINUTE_MS};
    /** An announcement that names no event: no telling whether it is a repeat. */
    static final long UNNAMED_GAP_MS = 30 * MINUTE_MS;
    /** All wakes together: this much per rolling hour. */
    static final long BUDGET_MS = 12 * MINUTE_MS;
    static final long BUDGET_WINDOW_MS = 60 * MINUTE_MS;
    /** Signature checks per minute: from one neighbour, and from all. */
    static final int CHECKS_PER_PEER = 10;
    static final int CHECKS_IN_ALL = 60;

    /** The event was found and dealt with: alerted, or nothing to alert about. */
    public static final String RESULT_HELD = "held";
    /** Stored, but the page's alert for it still waits its turn. */
    public static final String RESULT_WAITING = "waiting";
    /** The page could not fetch it. */
    public static final String RESULT_MISSING = "missing";

    /** A friend whose messages may alert, as the page reported them. */
    public static final class Friend {
        public final String address;
        public final String name;
        /** Base58; the page made sure it belongs to {@link #address}. */
        public final String publicKey;

        public Friend(String address, String name, String publicKey) {
            this.address = address;
            this.name = name;
            this.publicKey = publicKey;
        }
    }

    /** An announcement the page is fetching right now. */
    private static final class Pending {
        String cursor;
        long startedAtMs;
    }

    private static final class Attempts {
        int count;
        long lastAtMs;
    }

    /** Fixed one-minute window. */
    private static final class Checks {
        long windowStartMs;
        int count;

        boolean full(long nowMs, int limit) {
            return nowMs - windowStartMs < MINUTE_MS && count >= limit;
        }

        void add(long nowMs) {
            if (count == 0 || nowMs - windowStartMs >= MINUTE_MS) {
                windowStartMs = nowMs;
                count = 0;
            }
            count += 1;
        }
    }

    /** Drops the entry used longest ago once over {@code max}. */
    private static final class Lru<V> extends LinkedHashMap<String, V> {
        private final int max;

        Lru(int max) {
            super(64, 0.75f, true);
            this.max = max;
        }

        @Override
        protected boolean removeEldestEntry(Map.Entry<String, V> eldest) {
            return size() > max;
        }
    }

    private String ownAddress = "";
    private boolean alertsOn;
    private final Map<String, Friend> friendsByKey = new HashMap<>();
    /** The newest event the page knows of each friend's chat; never evicted. */
    private final Map<String, String> newestKnown = new HashMap<>();
    /** Events dealt with, whoever they are from ({@link #eventKey}). */
    private final Lru<Boolean> settled = new Lru<>(2048);
    private final Lru<Attempts> attempts = new Lru<>(1024);
    private final Map<String, Pending> pending = new HashMap<>();
    private final Lru<Checks> checksByPeer = new Lru<>(256);
    private final Checks checksInAll = new Checks();
    /** Wakes of the last hour as {from, until}, oldest first. */
    private final ArrayDeque<long[]> wakes = new ArrayDeque<>();

    // ── What the page reports ───────────────────────────────────────────────

    /**
     * The signed-in account, whether its message alerts are on, the friends
     * they are on for and the newest event of each chat ({@code newest}:
     * address to cursor). Adds to what is known: a page that reports again
     * must not make an old announcement look new.
     */
    public void setContext(
        String address,
        boolean on,
        Collection<Friend> friends,
        Map<String, String> newest
    ) {
        if (!ownAddress.equals(address)) clear();
        ownAddress = address;
        alertsOn = on;
        friendsByKey.clear();
        for (Friend friend : friends) {
            friendsByKey.put(friend.publicKey, friend);
        }
        for (Map.Entry<String, String> entry : newest.entrySet()) {
            settle(entry.getKey(), entry.getValue());
        }
    }

    /** Signed out: forget everything, the friends' names included. */
    public void clear() {
        ownAddress = "";
        alertsOn = false;
        friendsByKey.clear();
        newestKnown.clear();
        settled.clear();
        onScreen();
    }

    /** GO is on screen: the page runs, and later announcements start afresh. */
    public void onScreen() {
        attempts.clear();
        pending.clear();
        wakes.clear();
    }

    /**
     * What came of an announcement, or (with nothing pending) an event the
     * page dealt with on its own while GO is off screen.
     *
     * @return the time since the announcement, or -1 when the page is not
     *     being kept awake for this event
     */
    public long onPageResult(String address, String cursor, String result, long nowMs) {
        if (RESULT_HELD.equals(result)) settle(address, cursor);
        Pending current = pending.get(address);
        if (current == null || !current.cursor.equals(cursor)) return -1L;
        if (RESULT_WAITING.equals(result)) {
            extendWake(nowMs, current.startedAtMs + MAX_WAKE_MS);
        } else {
            pending.remove(address);
            if (pending.isEmpty()) endWake(nowMs + RESULT_GRACE_MS);
        }
        return nowMs - current.startedAtMs;
    }

    // ── Announcements ───────────────────────────────────────────────────────

    /**
     * Whether an announcement is worth checking the signature of: the friend
     * it claims to come from, or null to ignore it. Counts as one signature
     * check of {@code peer}, the neighbour that handed it over.
     *
     * @param needsWake {@link KeepAlivePolicy#messageNeedsWake}
     */
    public Friend candidate(
        DmAnnouncement announcement,
        String peer,
        boolean needsWake,
        long nowMs,
        long wallClockMs
    ) {
        if (!needsWake || !alertsOn || announcement.answer) return null;
        if (ownAddress.isEmpty() || !ownAddress.equals(announcement.recipient)) return null;
        long ageMs = wallClockMs - announcement.signedAtMs;
        if (ageMs > MAX_AGE_MS || ageMs < -MAX_AHEAD_MS) return null;
        Friend friend = friendsByKey.get(announcement.publicKey);
        if (friend == null || !isDue(friend.address, announcement.cursor, nowMs)) return null;
        Checks byPeer = checksByPeer.get(peer);
        if (byPeer == null) {
            byPeer = new Checks();
            checksByPeer.put(peer, byPeer);
        }
        // A flooding neighbour uses up its own share, not everybody's.
        if (byPeer.full(nowMs, CHECKS_PER_PEER)) return null;
        if (checksInAll.full(nowMs, CHECKS_IN_ALL)) return null;
        byPeer.add(nowMs);
        checksInAll.add(nowMs);
        return friend;
    }

    /**
     * The signature of {@code friend} is good: whether the page has to run
     * now (until {@link #wakeUntilMs}).
     */
    public boolean admit(Friend friend, String cursor, long nowMs) {
        if (!isDue(friend.address, cursor, nowMs)) return false;
        // Left over from a wake the page never answered.
        if (nowMs >= wakeUntilMs()) pending.clear();
        String key = eventKey(friend.address, cursor);
        Attempts tried = attempts.get(key);
        if (tried == null) {
            tried = new Attempts();
            attempts.put(key, tried);
        }
        tried.count += 1;
        tried.lastAtMs = nowMs;
        long untilMs = nowMs + WAKE_MS;
        long addedMs = untilMs - Math.max(nowMs, wakeUntilMs());
        if (spentMs(nowMs) + Math.max(0L, addedMs) > BUDGET_MS) return false;
        extendWake(nowMs, untilMs);
        Pending current = pending.get(friend.address);
        if (current == null) {
            current = new Pending();
            pending.put(friend.address, current);
        }
        // Only the friend's newest event counts: having it means having the rest.
        current.cursor = cursor;
        current.startedAtMs = nowMs;
        return true;
    }

    /** elapsedRealtime until which the page has to run, or 0. */
    public long wakeUntilMs() {
        return wakes.isEmpty() ? 0L : wakes.getLast()[1];
    }

    /** Not known, not being fetched right now, and not tried too often. */
    private boolean isDue(String address, String cursor, long nowMs) {
        Pending current = pending.get(address);
        boolean beingFetched = current != null && nowMs < wakeUntilMs();
        if (beingFetched && (cursor.isEmpty() || cursor.equals(current.cursor))) return false;
        Attempts tried = attempts.get(eventKey(address, cursor));
        if (cursor.isEmpty()) {
            return tried == null || nowMs - tried.lastAtMs >= UNNAMED_GAP_MS;
        }
        if (cursor.equals(newestKnown.get(address))) return false;
        if (settled.get(eventKey(address, cursor)) != null) return false;
        if (tried == null) return true;
        return tried.count < ATTEMPT_GAPS_MS.length
            && nowMs - tried.lastAtMs >= ATTEMPT_GAPS_MS[tried.count];
    }

    private void settle(String address, String cursor) {
        if (cursor.isEmpty()) return;
        newestKnown.put(address, cursor);
        settled.put(eventKey(address, cursor), Boolean.TRUE);
    }

    private static String eventKey(String address, String cursor) {
        return address + ' ' + cursor;
    }

    // ── Time spent awake ────────────────────────────────────────────────────

    private void extendWake(long nowMs, long untilMs) {
        long[] last = wakes.peekLast();
        if (last != null && last[1] >= nowMs) {
            last[1] = Math.max(last[1], untilMs);
        } else if (untilMs > nowMs) {
            wakes.addLast(new long[] {nowMs, untilMs});
        }
    }

    private void endWake(long untilMs) {
        long[] last = wakes.peekLast();
        if (last != null) last[1] = Math.min(last[1], untilMs);
    }

    /** Time awake in the past hour, the rest of a running wake included. */
    private long spentMs(long nowMs) {
        long since = nowMs - BUDGET_WINDOW_MS;
        while (!wakes.isEmpty() && wakes.getFirst()[1] <= since) wakes.removeFirst();
        long spent = 0L;
        for (long[] wake : wakes) spent += wake[1] - Math.max(wake[0], since);
        return spent;
    }
}
