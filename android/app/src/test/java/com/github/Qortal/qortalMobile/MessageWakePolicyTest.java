package com.github.Qortal.qortalMobile;

import static com.github.Qortal.qortalMobile.MessageWakePolicy.RESULT_HELD;
import static com.github.Qortal.qortalMobile.MessageWakePolicy.RESULT_MISSING;
import static com.github.Qortal.qortalMobile.MessageWakePolicy.RESULT_WAITING;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

import org.junit.Before;
import org.junit.Test;

public class MessageWakePolicyTest {
    private static final long SECOND = 1_000L;
    private static final long MIN = 60 * SECOND;
    private static final long WALL = 1_766_000_000_000L;
    private static final String ME = "QMeMeMeMeMeMeMeMeMeMeMeMeMeMeMeMeM";
    private static final String KEY_A = "A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1A1";
    private static final String KEY_B = "B1B1B1B1B1B1B1B1B1B1B1B1B1B1B1B1B1B1B1B1B1B1";
    private static final String PEER = "00a1b2c3d4e5f60718293a4b5c6d7e8f";
    private static final MessageWakePolicy.Friend ANNA =
        new MessageWakePolicy.Friend("QAnna", "Anna", KEY_A);
    private static final MessageWakePolicy.Friend BEN =
        new MessageWakePolicy.Friend("QBen", "Ben", KEY_B);

    private final MessageWakePolicy policy = new MessageWakePolicy();
    private long now = 100 * MIN;

    @Before
    public void signedInWithTwoFriends() {
        context(Collections.emptyMap());
    }

    private void context(Map<String, String> newest) {
        policy.setContext(ME, true, Arrays.asList(ANNA, BEN), newest);
    }

    private static Map<String, Object> wire(String key, String cursor) {
        Map<String, Object> d = new HashMap<>();
        d.put("b", ME);
        d.put("sp", PEER);
        d.put("q", "0f1e2d3c4b5a6978");
        if (!cursor.isEmpty()) d.put("lc", cursor);
        d.put("p", key);
        d.put("n", WALL);
        d.put("z", KEY_A);
        return d;
    }

    private MessageWakePolicy.Friend candidate(Map<String, Object> d, String peer) {
        return policy.candidate(DmAnnouncement.parse(d), peer, true, now, WALL);
    }

    private MessageWakePolicy.Friend candidate(String key, String cursor) {
        return candidate(wire(key, cursor), PEER);
    }

    /** An announcement whose signature is good. */
    private boolean announce(MessageWakePolicy.Friend friend, String cursor) {
        // Not the subject of these tests: a neighbour of its own each time.
        MessageWakePolicy.Friend seen =
            candidate(wire(friend.publicKey, cursor), "peer-" + now + cursor);
        return seen != null && policy.admit(seen, cursor, now);
    }

    private long result(MessageWakePolicy.Friend friend, String cursor, String result) {
        return policy.onPageResult(friend.address, cursor, result, now);
    }

    private long awakeFor() {
        return Math.max(0L, policy.wakeUntilMs() - now);
    }

    @Test
    public void aFriendsNewMessageWakesThePageFor45Seconds() {
        assertEquals(0L, awakeFor());
        assertTrue(announce(ANNA, "cursor01"));
        assertEquals(45 * SECOND, awakeFor());
    }

    @Test
    public void onlyFriendsAndOnlyForThisAccount() {
        assertNotNull(candidate(KEY_A, "cursor01"));
        assertNull(candidate("C1C1C1C1C1C1C1C1C1C1C1C1C1C1C1C1C1C1", "cursor01"));
        Map<String, Object> forSomeoneElse = wire(KEY_A, "cursor01");
        forSomeoneElse.put("b", "QSomeoneSomeoneSomeoneSomeoneSome1");
        assertNull(candidate(forSomeoneElse, PEER));
    }

    /**
     * The woken page asks "what is new?", and each answer names the newest
     * event of a chat whoever wrote it, also one of our own.
     */
    @Test
    public void answersToOurOwnQuestionNeverCount() {
        Map<String, Object> answer = wire(KEY_A, "myOwnEvent");
        answer.put("r", "aabbccdd");
        assertNull(candidate(answer, PEER));
    }

    @Test
    public void nothingWhileThePageRunsAnywayOrAlertsAreOff() {
        DmAnnouncement one = DmAnnouncement.parse(wire(KEY_A, "cursor01"));
        assertNull(policy.candidate(one, PEER, false, now, WALL));
        policy.setContext(ME, false, Arrays.asList(ANNA, BEN), Collections.emptyMap());
        assertNull(policy.candidate(one, PEER, true, now, WALL));
        policy.clear();
        assertNull(policy.candidate(one, PEER, true, now, WALL));
    }

    @Test
    public void oldAndFutureAnnouncementsAreIgnored() {
        DmAnnouncement one = DmAnnouncement.parse(wire(KEY_A, "cursor01"));
        assertNull(policy.candidate(one, PEER, true, now, WALL + 121 * SECOND));
        assertNull(policy.candidate(one, PEER, true, now, WALL - 31 * SECOND));
        assertNotNull(policy.candidate(one, PEER, true, now, WALL + 119 * SECOND));
        assertNotNull(policy.candidate(one, PEER, true, now, WALL - 29 * SECOND));
    }

    @Test
    public void whatThePageKnowsDoesNotWakeIt() {
        context(Collections.singletonMap(ANNA.address, "cursor01"));
        assertFalse(announce(ANNA, "cursor01"));
        // The same name from another friend is another event.
        assertTrue(announce(BEN, "cursor01"));
    }

    @Test
    public void aNewReportNeverMakesAnOldAnnouncementNew() {
        context(Collections.singletonMap(ANNA.address, "cursor01"));
        context(Collections.singletonMap(ANNA.address, "cursor02"));
        context(Collections.emptyMap());
        assertFalse(announce(ANNA, "cursor01"));
        assertFalse(announce(ANNA, "cursor02"));
    }

    @Test
    public void anotherAccountStartsAfresh() {
        context(Collections.singletonMap(ANNA.address, "cursor01"));
        policy.setContext("QOther", true, Arrays.asList(ANNA), Collections.emptyMap());
        context(Collections.emptyMap());
        assertTrue(announce(ANNA, "cursor01"));
    }

    /** The 15-minute repeats of many quiet chats must stay known. */
    @Test
    public void fiveHundredFriendsStayKnown() {
        List<MessageWakePolicy.Friend> friends = new ArrayList<>();
        Map<String, String> newest = new HashMap<>();
        String digits = "123456789A";
        for (int i = 0; i < 500; i++) {
            String key = "K1K1K1K1K1K1K1K1K1K1K1K1K1K1K1K1K1K1K1K1K"
                + digits.charAt(i / 100) + digits.charAt(i / 10 % 10) + digits.charAt(i % 10);
            friends.add(new MessageWakePolicy.Friend("QFriend" + i, "", key));
            newest.put("QFriend" + i, "cursor" + (1000 + i));
        }
        policy.setContext(ME, true, friends, newest);
        for (int i = 0; i < 3000; i++) result(ANNA, "older" + (10_000 + i), RESULT_HELD);
        for (int i = 0; i < 500; i++) {
            assertFalse(announce(friends.get(i), "cursor" + (1000 + i)));
        }
        assertTrue(announce(friends.get(0), "cursor9999"));
    }

    @Test
    public void copiesOfOneAnnouncementWakeOnce() {
        assertTrue(announce(ANNA, "cursor01"));
        now += SECOND;
        assertNull(candidate(KEY_A, "cursor01"));
        // Unnamed ones neither: the page is looking at this chat already.
        assertNull(candidate(KEY_A, ""));
    }

    @Test
    public void heldEndsTheWakeEarly() {
        announce(ANNA, "cursor01");
        now += 4 * SECOND;
        assertEquals(4 * SECOND, result(ANNA, "cursor01", RESULT_HELD));
        assertEquals(MessageWakePolicy.RESULT_GRACE_MS, awakeFor());
        now += MIN;
        assertFalse(announce(ANNA, "cursor01"));
    }

    @Test
    public void aSecondFriendKeepsThePageAwake() {
        announce(ANNA, "cursor01");
        now += 10 * SECOND;
        announce(BEN, "cursor02");
        assertEquals(45 * SECOND, awakeFor());
        result(ANNA, "cursor01", RESULT_HELD);
        assertEquals(45 * SECOND, awakeFor());
        result(BEN, "cursor02", RESULT_HELD);
        assertEquals(MessageWakePolicy.RESULT_GRACE_MS, awakeFor());
    }

    /** A message fetched late is alerted up to a minute later (chat catch-up). */
    @Test
    public void aWaitingAlertKeepsThePageAwakeFor75SecondsAtMost() {
        announce(ANNA, "cursor01");
        now += 30 * SECOND;
        assertEquals(30 * SECOND, result(ANNA, "cursor01", RESULT_WAITING));
        assertEquals(45 * SECOND, awakeFor());
        now += 20 * SECOND;
        result(ANNA, "cursor01", RESULT_WAITING);
        assertEquals(25 * SECOND, awakeFor());
        result(ANNA, "cursor01", RESULT_HELD);
        assertEquals(MessageWakePolicy.RESULT_GRACE_MS, awakeFor());
    }

    @Test
    public void anotherMessageDuringTheWakeExtendsIt() {
        announce(ANNA, "cursor01");
        now += 20 * SECOND;
        assertTrue(announce(ANNA, "cursor02"));
        assertEquals(45 * SECOND, awakeFor());
        // The answer for the message before does not end it.
        assertEquals(-1L, result(ANNA, "cursor01", RESULT_HELD));
        assertEquals(45 * SECOND, awakeFor());
    }

    @Test
    public void aMessageThatCannotBeFetchedIsTriedThreeTimes() {
        assertTrue(announce(ANNA, "cursor01"));
        result(ANNA, "cursor01", RESULT_MISSING);
        now += MIN;
        assertFalse(announce(ANNA, "cursor01"));
        now += MIN;
        assertTrue(announce(ANNA, "cursor01"));
        result(ANNA, "cursor01", RESULT_MISSING);
        now += 9 * MIN;
        assertFalse(announce(ANNA, "cursor01"));
        now += MIN;
        assertTrue(announce(ANNA, "cursor01"));
        now += 60 * MIN;
        assertFalse(announce(ANNA, "cursor01"));
        policy.onScreen();
        assertTrue(announce(ANNA, "cursor01"));
    }

    @Test
    public void anUnansweredWakeDoesNotHoldUpALaterOne() {
        announce(ANNA, "cursor01");
        now += 5 * MIN;
        assertEquals(0L, awakeFor());
        announce(BEN, "cursor02");
        result(BEN, "cursor02", RESULT_HELD);
        assertEquals(MessageWakePolicy.RESULT_GRACE_MS, awakeFor());
    }

    @Test
    public void unnamedAnnouncementsWakeOncePerHalfHourAndFriend() {
        assertTrue(announce(ANNA, ""));
        result(ANNA, "", RESULT_MISSING);
        now += 29 * MIN;
        assertFalse(announce(ANNA, ""));
        assertTrue(announce(BEN, ""));
        now += MIN;
        assertTrue(announce(ANNA, ""));
    }

    @Test
    public void allWakesTogetherStayUnderTwelveMinutesAnHour() {
        int wakes = 0;
        for (int i = 0; i < 40; i++) {
            if (announce(ANNA, "cursor" + (100 + i))) wakes += 1;
            now += MIN;
        }
        assertEquals(16, wakes);
        // The first ones are an hour ago by now.
        now += 25 * MIN;
        assertTrue(announce(ANNA, "cursor999"));
    }

    @Test
    public void anEndlessStreamOfMessagesStaysUnderTheBudgetToo() {
        long awake = 0L;
        for (int i = 0; i < 360; i++) {
            announce(ANNA, "cursor" + (1000 + i));
            awake += Math.min(10 * SECOND, awakeFor());
            now += 10 * SECOND;
        }
        assertTrue("awake for " + awake, awake <= 12 * MIN);
        assertTrue("awake for " + awake, awake > 11 * MIN);
    }

    @Test
    public void aShortWakeCostsOnlyWhatItTook() {
        for (int i = 0; i < 50; i++) {
            assertTrue("wake " + i, announce(ANNA, "cursor" + (100 + i)));
            now += 5 * SECOND;
            result(ANNA, "cursor" + (100 + i), RESULT_HELD);
            now += 55 * SECOND;
        }
    }

    /**
     * Keys are public, so anybody can name a friend's key. Announcements with
     * a wrong signature leave no trace, and their number is limited per
     * neighbour, so they cannot use up what a genuine one needs.
     */
    @Test
    public void forgedAnnouncementsDoNotBlockAGenuineOne() {
        int checked = 0;
        for (int i = 0; i < 200; i++) {
            if (candidate(wire(KEY_A, "forged" + (100 + i)), "flooder") != null) checked += 1;
        }
        assertEquals(10, checked);
        // Forged with the name of the event Anna announces next.
        candidate(wire(KEY_A, "cursor01"), "another");
        assertEquals(0L, awakeFor());
        assertTrue(announce(ANNA, "cursor01"));
    }

    @Test
    public void signatureChecksAreLimitedInAll() {
        int checked = 0;
        for (int i = 0; i < 200; i++) {
            if (candidate(wire(KEY_A, "forged" + (100 + i)), "peer" + i) != null) checked += 1;
        }
        assertEquals(60, checked);
        now += MIN;
        assertTrue(announce(ANNA, "cursor01"));
    }

    @Test
    public void onScreenAndSignedOutEndTheWake() {
        announce(ANNA, "cursor01");
        policy.onScreen();
        assertEquals(0L, awakeFor());
        announce(ANNA, "cursor02");
        policy.clear();
        assertEquals(0L, awakeFor());
        assertNull(candidate(KEY_A, "cursor03"));
    }
}
