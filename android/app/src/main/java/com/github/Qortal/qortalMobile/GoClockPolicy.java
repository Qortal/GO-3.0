package com.github.Qortal.qortalMobile;

/**
 * When GO corrects the phone's clock, and what a change of that clock or a
 * new reading does to the correction. {@link GoClock} applies it.
 *
 * Times are "anchors": a clock minus the time since boot. That stays the same
 * while the phone runs or sleeps, and moves only when the clock is set. No
 * Android classes, so the JVM unit tests run this code directly.
 */
public final class GoClockPolicy {
    private GoClockPolicy() {}

    /**
     * A smaller difference is left alone, so a phone with a right clock works
     * exactly as without all this. Peers accept a call from up to 10 s ahead.
     */
    public static final long MIN_CORRECTION_MS = 3_000L;
    /**
     * What one node alone may correct. A node that lies could otherwise date
     * what GO signs as far ahead as it likes.
     */
    public static final long MAX_UNCONFIRMED_MS = 3L * 60L * 60_000L;
    /** The phone's clock was set once it moved by more than this. */
    public static final long CLOCK_SET_MS = 250L;
    /** Two readings this close together tell the same time. */
    public static final long AGREE_MS = 5_000L;

    /**
     * With automatic time on, the phone is more likely right than one node:
     * then, and for a large difference, a second node has to agree.
     */
    public static boolean corrects(long offsetMs, boolean confirmed, boolean autoTime) {
        if (isRight(offsetMs)) return false;
        return confirmed || (!autoTime && Math.abs(offsetMs) <= MAX_UNCONFIRMED_MS);
    }

    private static boolean isRight(long offsetMs) {
        return Math.abs(offsetMs) < MIN_CORRECTION_MS;
    }

    /** The phone's clock and the true time side by side. Immutable. */
    public static final class State {
        public final long phoneAnchorMs;
        /** Null when no node was asked since the phone started. */
        public final Long trueAnchorMs;
        /** A second node gave the same time. */
        public final boolean confirmed;
        /** GO's time follows trueAnchorMs, not the phone's clock. */
        public final boolean corrected;
        /** Goes up when the phone's clock was set and with each reading. */
        public final long rev;

        private State(
            long phoneAnchorMs, Long trueAnchorMs, boolean confirmed, boolean autoTime, long rev
        ) {
            this.phoneAnchorMs = phoneAnchorMs;
            this.trueAnchorMs = trueAnchorMs;
            // A phone that sets itself and shows the same time needs no
            // reading any more: Android keeps its clock right, while the time
            // since boot slowly drifts away from it.
            this.confirmed = trueAnchorMs != null && confirmed
                && !(autoTime && isRight(phoneAnchorMs - trueAnchorMs));
            this.corrected = trueAnchorMs != null
                && corrects(phoneAnchorMs - trueAnchorMs, this.confirmed, autoTime);
            this.rev = rev;
        }

        /** {@code trueAnchorMs}: from a reading earlier in this boot, or null. */
        public static State start(
            long phoneAnchorMs, Long trueAnchorMs, boolean confirmed, boolean autoTime
        ) {
            return new State(phoneAnchorMs, trueAnchorMs, confirmed, autoTime, 1L);
        }

        /**
         * The phone's clock was looked at again; the same object unless it was
         * set, or automatic time was switched and changes the decision.
         *
         * A clock set by hand was right until then: the node and the phone had
         * agreed on the time, as good as two nodes.
         */
        public State withPhoneAnchor(long nextPhoneAnchorMs, boolean autoTime) {
            boolean sameDecision = trueAnchorMs == null
                || corrects(phoneAnchorMs - trueAnchorMs, confirmed, autoTime) == corrected;
            if (sameDecision && Math.abs(nextPhoneAnchorMs - phoneAnchorMs) <= CLOCK_SET_MS) {
                return this;
            }
            boolean agreed = !autoTime && trueAnchorMs != null
                && isRight(phoneAnchorMs - trueAnchorMs);
            return new State(
                nextPhoneAnchorMs, trueAnchorMs, confirmed || agreed, autoTime, rev + 1);
        }

        /**
         * A node was asked: the phone is {@code offsetMs} ahead of it, give or
         * take {@code uncertaintyMs}. What two nodes confirmed since the phone
         * started stands until two nodes say otherwise, or one node and the
         * phone's own clock agree.
         */
        public State withReading(
            long offsetMs, long uncertaintyMs, boolean readingConfirmed, boolean autoTime
        ) {
            long anchorMs = phoneAnchorMs - offsetMs;
            boolean nextConfirmed = readingConfirmed;
            if (trueAnchorMs != null) {
                long distance = Math.abs(anchorMs - trueAnchorMs);
                boolean contradicts = confirmed && !readingConfirmed
                    && distance > AGREE_MS && !isRight(offsetMs);
                // No better than the one in use: GO's time need not move for it.
                if (contradicts || distance <= uncertaintyMs) anchorMs = trueAnchorMs;
                if (contradicts || distance <= AGREE_MS) nextConfirmed |= confirmed;
            }
            return new State(phoneAnchorMs, anchorMs, nextConfirmed, autoTime, rev + 1);
        }

        /** Phone minus true time, or null when never measured. */
        public Long measuredOffsetMs() {
            return trueAnchorMs == null ? null : phoneAnchorMs - trueAnchorMs;
        }

        /** What to subtract from the phone's clock; 0 = no correction in use. */
        public long offsetMs() {
            return corrected ? phoneAnchorMs - trueAnchorMs : 0L;
        }

        /** What GO's time stands on. */
        public long goAnchorMs() {
            return phoneAnchorMs - offsetMs();
        }
    }
}
