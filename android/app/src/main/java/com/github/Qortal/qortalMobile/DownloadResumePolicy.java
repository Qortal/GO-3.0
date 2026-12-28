package com.github.Qortal.qortalMobile;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * What {@link ResumableDownload} does with a node's answer, and how long it
 * goes on asking. No Android types, so the JVM unit tests can check it.
 *
 * <p>How Qortal Core (6.2) answers, which these rules are made for:
 * <ul>
 *   <li>A request with a Range gets 206 and a Content-Range with the file's
 *   size. Core never answers 416: a start past the end is a 206 with an empty
 *   body ({@code bytes 100-49/50}).</li>
 *   <li>Its Content-Length is an int, so it is wrong or missing from 2 GB on.
 *   Only Content-Range tells the size of a big file.</li>
 *   <li>While Core unpacks a file, a second request can get the part that is
 *   there so far, with the size of that part as the file's size. So a size is
 *   only believed once it has been the same for a moment, and a file that
 *   grew is the same file as long as its bytes are.</li>
 *   <li>Its status already says READY then: there is something of the file.
 *   How many pieces the file has tells more, see {@link #DOUBTED_SETTLE_MS}.</li>
 *   <li>Or that second request waits for a minute and gets 404, although the
 *   file is fine. So after a break an error is asked about again.</li>
 * </ul>
 *
 * <p>On a new network the answer need not come from the node at all: a Wi-Fi
 * with a login page answers any http address with that page and a 200. So a
 * node that has answered with parts before is not believed a 200 of another
 * size.
 */
final class DownloadResumePolicy {
    private DownloadResumePolicy() {}

    /**
     * A request that goes on asks for this many saved bytes again and compares
     * them: the node can have another version of the file by then.
     */
    static final int SEAM_BYTES = 64 * 1024;
    /** A file that keeps changing under the download is given up after this many new starts. */
    static final int MAX_START_OVERS = 3;
    /** A longer rest is asked for in parts, so that its Content-Length is right. */
    static final long MAX_ANSWER_BYTES = 1L << 30;

    /** The node may first have to unpack the file, which takes a minute for 1 GB. */
    static final int FIRST_ANSWER_TIMEOUT_MS = 120_000;
    static final int RESUMED_ANSWER_TIMEOUT_MS = 60_000;

    /** A size is only believed once it has been the same for this long. */
    static final long SETTLE_MS = 2_000L;
    /** Enough for a small file that came in one go, so that nobody waits for it. */
    static final long SMALL_SETTLE_MS = 500L;
    static final long SMALL_BYTES = 8L * 1024 * 1024;
    /**
     * For a size there is reason to doubt: the node never said that it has the
     * whole file, or its pieces come to more, or the file grew before. A slow
     * disk can let the unpacking stand still for seconds. Also for a file that
     * is shorter now than what is saved: it is another one once its size
     * stands, before that it may be unpacked again.
     */
    static final long DOUBTED_SETTLE_MS = 15_000L;

    static final long FIRST_RETRY_MS = 500L;
    static final long MAX_RETRY_MS = 120_000L;
    /** Without a network only its return matters; this covers one nobody announces (a hotspot). */
    static final long OFFLINE_RETRY_MS = 30_000L;

    /**
     * How long the phone is kept awake for more tries when nothing happens: no
     * byte, no other network, GO not opened. Later ones are made when it is
     * awake anyway; what would make them succeed wakes the save itself.
     */
    static final long AWAKE_ONLINE_MS = 10 * 60_000L;
    static final long AWAKE_OFFLINE_MS = 2 * 60_000L;

    /** How long after the last byte a save still waits for a connection. */
    static final long GIVE_UP_AFTER_MS = 24L * 60 * 60_000L;
    /** The same for a save nothing shows, so that nobody could end it. */
    static final long GIVE_UP_UNSEEN_MS = 2L * 60_000L;
    /** The same for a node that never answered, or that answers with errors only. */
    static final long GIVE_UP_ON_NODE_MS = 15L * 60_000L;

    private static final Pattern CONTENT_RANGE = Pattern.compile(
        "\\s*bytes\\s+(?:(\\d+)-(?:-?\\d+)|\\*)\\s*/\\s*(\\d+|\\*)\\s*",
        Pattern.CASE_INSENSITIVE
    );

    enum Kind {
        /** The bytes from {@link Reply#start} on. */
        PART,
        /** The whole file, whatever was asked for. */
        WHOLE,
        /** Nothing at the place asked for. */
        OUT_OF_RANGE,
        /** An error, or an answer that does not say which bytes it holds. */
        ERROR
    }

    /** An answer as its status line and headers describe it. */
    static final class Reply {
        final Kind kind;
        final int status;
        /** Where in the file the body starts. */
        final long start;
        /** Size of the whole file, or -1 when the answer does not say. */
        final long total;

        Reply(Kind kind, int status, long start, long total) {
            this.kind = kind;
            this.status = status;
            this.start = start;
            this.total = total;
        }
    }

    static Reply read(int status, String contentRange, long contentLength) {
        if (status == 206) {
            long start = rangeStart(contentRange);
            if (start < 0) return new Reply(Kind.ERROR, status, 0, -1);
            return new Reply(Kind.PART, status, start, rangeTotal(contentRange));
        }
        if (status == 416) {
            return new Reply(Kind.OUT_OF_RANGE, status, 0, rangeTotal(contentRange));
        }
        if (status >= 200 && status < 300) {
            return new Reply(Kind.WHOLE, status, 0, contentLength >= 0 ? contentLength : -1);
        }
        return new Reply(Kind.ERROR, status, 0, -1);
    }

    /** First byte of a Content-Range, or -1 when it names none. */
    static long rangeStart(String contentRange) {
        return number(contentRange, 1);
    }

    /** Size of the whole file in a Content-Range, or -1 when it is not given. */
    static long rangeTotal(String contentRange) {
        return number(contentRange, 2);
    }

    private static long number(String contentRange, int group) {
        if (contentRange == null) return -1;
        Matcher matcher = CONTENT_RANGE.matcher(contentRange);
        if (!matcher.matches()) return -1;
        String text = matcher.group(group);
        if (text == null || "*".equals(text)) return -1;
        try {
            return Long.parseLong(text);
        } catch (NumberFormatException tooLong) {
            return -1;
        }
    }

    enum Step {
        /** Compare the bytes asked for again, then add what follows them. */
        GO_ON,
        /** It may be another version by now: compare the start of the file too, then as GO_ON. */
        CHECK_START,
        /** Shorter than what is saved: see whether it grows back. */
        SHORTER,
        /** Empty the saved file and write this very answer into it. */
        START_OVER_HERE,
        /** Empty the saved file and ask from the first byte. */
        START_OVER,
        /** Every byte is saved. */
        COMPLETE,
        NODE_ERROR
    }

    /**
     * What to do with {@code reply} to a request for the bytes from
     * {@code asked} on, with {@code written} bytes saved of a file that was
     * {@code knownTotal} bytes long so far (-1: not known).
     *
     * @param givesParts the node has answered with {@link Kind#PART} before
     * @param broke the connection broke since the saved bytes were compared
     */
    static Step next(
        Reply reply,
        long asked,
        long written,
        long knownTotal,
        boolean givesParts,
        boolean broke
    ) {
        switch (reply.kind) {
            case PART:
                if (reply.start != asked) return Step.START_OVER;
                if (reply.total >= 0 && reply.total < written) return Step.SHORTER;
                boolean otherSize =
                    reply.total >= 0 && knownTotal >= 0 && reply.total != knownTotal;
                return asked > 0 && (broke || otherSize) ? Step.CHECK_START : Step.GO_ON;
            case WHOLE:
                if (givesParts && (knownTotal < 0 || reply.total != knownTotal)) {
                    return Step.NODE_ERROR;
                }
                if (asked == 0) {
                    return reply.total >= 0 && reply.total < written ? Step.SHORTER : Step.GO_ON;
                }
                // A node without ranges: all of it again, unless nothing is missing.
                return written == knownTotal && (reply.total < 0 || reply.total == knownTotal)
                    ? Step.COMPLETE
                    : Step.START_OVER_HERE;
            case OUT_OF_RANGE:
                if (written > 0) return Step.START_OVER;
                return reply.total == 0 ? Step.COMPLETE : Step.NODE_ERROR;
            case ERROR:
            default:
                return Step.NODE_ERROR;
        }
    }

    /**
     * Last byte to ask for with a request from {@code asked} on, or -1 for all
     * of the rest. Never past the end: Core would announce bytes it lacks.
     */
    static long lastByteToAsk(long asked, long knownTotal) {
        return knownTotal - asked > MAX_ANSWER_BYTES ? asked + MAX_ANSWER_BYTES - 1 : -1;
    }

    /**
     * How long a size must have stood before the file counts as complete.
     *
     * @param doubted see {@link #DOUBTED_SETTLE_MS}
     * @param troubled the connection broke, or an answer ended early
     */
    static long settleMs(long total, boolean doubted, boolean troubled) {
        if (doubted) return DOUBTED_SETTLE_MS;
        return troubled || total == 0 || total > SMALL_BYTES ? SETTLE_MS : SMALL_SETTLE_MS;
    }

    /** Pause before the next try, after {@code failures} of them in a row (from 1). */
    static long retryDelayMs(int failures, boolean online) {
        if (!online) return OFFLINE_RETRY_MS;
        int doublings = Math.min(Math.max(0, failures - 1), 20);
        return Math.min(FIRST_RETRY_MS << doublings, MAX_RETRY_MS);
    }

    /** Whether the phone may sleep between tries, {@code quietMs} after anything happened. */
    static boolean rests(boolean online, long quietMs) {
        return quietMs >= (online ? AWAKE_ONLINE_MS : AWAKE_OFFLINE_MS);
    }

    /**
     * Whether a save stops waiting for a connection.
     *
     * @param answered the node has given bytes of this file before
     * @param sinceByteMs time since the last byte, or since the save began
     * @param onlineMs how long the phone has had a network now; 0 without one
     * @param patienceMs how long it may take until the next byte
     */
    static boolean givesUpWaiting(
        boolean answered,
        long sinceByteMs,
        long onlineMs,
        long patienceMs
    ) {
        if (sinceByteMs >= patienceMs) return true;
        return !answered && Math.min(sinceByteMs, onlineMs) >= GIVE_UP_ON_NODE_MS;
    }
}
