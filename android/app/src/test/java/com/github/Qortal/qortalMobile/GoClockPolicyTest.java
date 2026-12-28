package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class GoClockPolicyTest {
    private static final long HOUR = 3_600_000L;
    /** What the true time minus the time since boot is in these checks. */
    private static final long TRUE_ANCHOR = 1_790_000_000_000L;
    private static final boolean AUTO = true;
    private static final boolean BY_HAND = false;

    /** A phone this far ahead, not measured yet. */
    private static GoClockPolicy.State phone(long aheadMs, boolean autoTime) {
        return GoClockPolicy.State.start(TRUE_ANCHOR + aheadMs, null, false, autoTime);
    }

    /** The same phone after one node, or two, were asked. */
    private static GoClockPolicy.State measured(long aheadMs, boolean confirmed, boolean autoTime) {
        return phone(aheadMs, autoTime).withReading(aheadMs, 50L, confirmed, autoTime);
    }

    private static void assertCorrected(GoClockPolicy.State state, long offsetMs) {
        assertTrue(state.corrected);
        assertEquals(offsetMs, state.offsetMs());
        assertEquals(TRUE_ANCHOR, state.goAnchorMs());
    }

    private static void assertPhoneClockUsed(GoClockPolicy.State state) {
        assertFalse(state.corrected);
        assertEquals(0L, state.offsetMs());
        assertEquals(state.phoneAnchorMs, state.goAnchorMs());
    }

    @Test
    public void leavesAPhoneWithARightClockAlone() {
        for (boolean autoTime : new boolean[] {AUTO, BY_HAND}) {
            for (boolean confirmed : new boolean[] {true, false}) {
                assertPhoneClockUsed(measured(0L, confirmed, autoTime));
                assertPhoneClockUsed(measured(2_999L, confirmed, autoTime));
                assertPhoneClockUsed(measured(-2_999L, confirmed, autoTime));
            }
        }
    }

    @Test
    public void oneNodeCorrectsUpToThreeHoursOfAClockSetByHand() {
        assertCorrected(measured(3_000L, false, BY_HAND), 3_000L);
        assertCorrected(measured(HOUR, false, BY_HAND), HOUR);
        assertCorrected(measured(-3 * HOUR, false, BY_HAND), -3 * HOUR);
        assertPhoneClockUsed(measured(3 * HOUR + 1, false, BY_HAND));
        assertPhoneClockUsed(measured(HOUR, false, AUTO));
    }

    @Test
    public void twoNodesCorrectAnyDifference() {
        assertCorrected(measured(-14 * HOUR, true, BY_HAND), -14 * HOUR);
        assertCorrected(measured(HOUR, true, AUTO), HOUR);
    }

    @Test
    public void saysWhatWasMeasuredAlsoWhenNotCorrected() {
        GoClockPolicy.State start = phone(HOUR, AUTO);
        assertNull(start.measuredOffsetMs());
        assertPhoneClockUsed(start);
        GoClockPolicy.State state = measured(HOUR, false, AUTO);
        assertEquals(Long.valueOf(HOUR), state.measuredOffsetMs());
        assertFalse(state.confirmed);
        assertEquals(start.rev + 1, state.rev);
    }

    @Test
    public void goTimeRunsOnWhenThePhoneClockIsSet() {
        GoClockPolicy.State right = measured(0L, false, BY_HAND);
        GoClockPolicy.State ahead = right.withPhoneAnchor(TRUE_ANCHOR + HOUR, BY_HAND);
        assertCorrected(ahead, HOUR);
        assertEquals(right.goAnchorMs(), ahead.goAnchorMs());
        assertEquals(right.rev + 1, ahead.rev);

        // An Accept tapped just before is still fresh.
        long tapped = right.goAnchorMs() + 500_000L;
        assertTrue(CallSessionPolicy.pendingActionFresh(tapped, ahead.goAnchorMs() + 501_000L));

        GoClockPolicy.State rightAgain = ahead.withPhoneAnchor(TRUE_ANCHOR, AUTO);
        assertPhoneClockUsed(rightAgain);
        assertEquals(TRUE_ANCHOR, rightAgain.goAnchorMs());
    }

    @Test
    public void aClockThatWasRightIsCorrectedAtOnceHoweverFarItIsSet() {
        GoClockPolicy.State state =
            measured(0L, false, AUTO).withPhoneAnchor(TRUE_ANCHOR - 14 * HOUR, BY_HAND);
        assertCorrected(state, -14 * HOUR);
        // Android set it by itself: that is no mistake of a person.
        assertPhoneClockUsed(
            measured(0L, false, AUTO).withPhoneAnchor(TRUE_ANCHOR - 14 * HOUR, AUTO));
        // Not right before either: one node alone does not settle 14 hours.
        assertPhoneClockUsed(
            measured(HOUR, false, BY_HAND).withPhoneAnchor(TRUE_ANCHOR - 14 * HOUR, BY_HAND));
    }

    @Test
    public void followsAPhoneClockNothingIsKnownAbout() {
        GoClockPolicy.State state = phone(0L, BY_HAND).withPhoneAnchor(TRUE_ANCHOR + HOUR, BY_HAND);
        assertPhoneClockUsed(state);
        assertNull(state.measuredOffsetMs());
        assertEquals(TRUE_ANCHOR + HOUR, state.goAnchorMs());
    }

    @Test
    public void smallMovesAreNotAClockThatWasSet() {
        GoClockPolicy.State state = measured(0L, false, AUTO);
        assertSame(state, state.withPhoneAnchor(TRUE_ANCHOR + 250L, AUTO));
        assertSame(state, state.withPhoneAnchor(TRUE_ANCHOR - 250L, BY_HAND));
        assertEquals(state.rev + 1, state.withPhoneAnchor(TRUE_ANCHOR + 251L, AUTO).rev);
    }

    @Test
    public void takesUpAReadingFromBeforeGoWasClosed() {
        // The phone's clock was set meanwhile; the time since boot was not.
        GoClockPolicy.State state =
            GoClockPolicy.State.start(TRUE_ANCHOR - 5 * HOUR, TRUE_ANCHOR, true, BY_HAND);
        assertCorrected(state, -5 * HOUR);
        assertTrue(state.confirmed);
    }

    @Test
    public void whatTwoNodesConfirmedOutlastsOneNode() {
        GoClockPolicy.State state = measured(5 * HOUR, true, BY_HAND);
        // The second node could not be asked this time.
        GoClockPolicy.State same = state.withReading(5 * HOUR + 1_000L, 50L, false, BY_HAND);
        assertTrue(same.confirmed);
        assertEquals(5 * HOUR + 1_000L, same.offsetMs());
        // Another node says something else on its own.
        GoClockPolicy.State other = state.withReading(HOUR, 50L, false, BY_HAND);
        assertTrue(other.confirmed);
        assertCorrected(other, 5 * HOUR);
        assertEquals(state.rev + 1, other.rev);
        // Two nodes say otherwise.
        assertPhoneClockUsed(state.withReading(0L, 50L, true, BY_HAND));
    }

    @Test
    public void aPhoneThatIsRightAgainIsLeftAlone() {
        // Automatic time was switched on. In the days after, the time since
        // boot drifts away from the clock Android keeps right.
        GoClockPolicy.State state = measured(HOUR, true, BY_HAND).withPhoneAnchor(TRUE_ANCHOR, AUTO);
        assertPhoneClockUsed(state);
        assertPhoneClockUsed(state.withPhoneAnchor(TRUE_ANCHOR + 7_000L, AUTO));

        // Set right by hand: the node in use saying so is enough.
        GoClockPolicy.State byHand = measured(HOUR, true, BY_HAND)
            .withPhoneAnchor(TRUE_ANCHOR, BY_HAND)
            .withPhoneAnchor(TRUE_ANCHOR + 7_000L, BY_HAND);
        assertCorrected(byHand, 7_000L);
        GoClockPolicy.State asked = byHand.withReading(20L, 50L, false, BY_HAND);
        assertPhoneClockUsed(asked);
        assertEquals(Long.valueOf(20L), asked.measuredOffsetMs());
    }

    @Test
    public void switchingAutomaticTimeDecidesAnew() {
        GoClockPolicy.State state = measured(HOUR, false, BY_HAND);
        GoClockPolicy.State on = state.withPhoneAnchor(TRUE_ANCHOR + HOUR, AUTO);
        assertPhoneClockUsed(on);
        assertEquals(state.rev + 1, on.rev);
        assertCorrected(on.withPhoneAnchor(TRUE_ANCHOR + HOUR, BY_HAND), HOUR);
    }

    @Test
    public void aReadingNoBetterThanTheOneInUseDoesNotMoveGoTime() {
        GoClockPolicy.State state = measured(HOUR, false, BY_HAND);
        assertCorrected(state.withReading(HOUR + 300L, 400L, false, BY_HAND), HOUR);
        assertEquals(
            HOUR + 300L, state.withReading(HOUR + 300L, 100L, false, BY_HAND).offsetMs());
    }
}
