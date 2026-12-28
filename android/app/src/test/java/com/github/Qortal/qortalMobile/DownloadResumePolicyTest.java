package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import com.github.Qortal.qortalMobile.DownloadResumePolicy.Kind;
import com.github.Qortal.qortalMobile.DownloadResumePolicy.Reply;
import com.github.Qortal.qortalMobile.DownloadResumePolicy.Step;

import org.junit.Test;

public class DownloadResumePolicyTest {
    private static final long HOUR = 60L * 60_000L;
    private static final long DAY = DownloadResumePolicy.GIVE_UP_AFTER_MS;

    private static Reply part(long start, long total) {
        return DownloadResumePolicy.read(206, "bytes " + start + "-" + (total - 1) + "/" + total, -1);
    }

    private static Reply whole(long length) {
        return DownloadResumePolicy.read(200, null, length);
    }

    private static Step next(Reply reply, long asked, long written, long known) {
        return DownloadResumePolicy.next(reply, asked, written, known, true, false);
    }

    private static Step afterABreak(Reply reply, long asked, long written, long known) {
        return DownloadResumePolicy.next(reply, asked, written, known, true, true);
    }

    @Test
    public void readsTheContentRange() {
        Reply reply = DownloadResumePolicy.read(206, "bytes 500-1999/2000", 1500);
        assertEquals(Kind.PART, reply.kind);
        assertEquals(500, reply.start);
        assertEquals(2000, reply.total);
        assertEquals(2000, part(500, 2000).total);
        assertEquals(-1, DownloadResumePolicy.rangeTotal("bytes 0-9/*"));
        assertEquals(12, DownloadResumePolicy.rangeTotal("BYTES  */12 "));
        // How Core answers a start past the end, and for an empty file.
        assertEquals(100, DownloadResumePolicy.rangeStart("bytes 100-49/50"));
        assertEquals(0, DownloadResumePolicy.rangeStart("bytes 0--1/0"));
        assertEquals(0, DownloadResumePolicy.rangeTotal("bytes 0--1/0"));
    }

    @Test
    public void aSizeOver2GbComesFromTheContentRangeNotTheContentLength() {
        long size = 5_000_000_000L;
        assertEquals(size, DownloadResumePolicy.read(206, "bytes 0-4999999999/" + size, 705_032_704).total);
    }

    @Test
    public void a206ThatDoesNotSayWhichBytesIsAnError() {
        for (String header : new String[] { null, "", "bytes", "bytes */50", "items 0-9/50", "bytes a-b/c" }) {
            assertEquals(header, Kind.ERROR, DownloadResumePolicy.read(206, header, 50).kind);
        }
        assertEquals(Kind.ERROR, DownloadResumePolicy.read(206, "bytes 99999999999999999999-1/2", 1).kind);
    }

    @Test
    public void readsTheOtherAnswers() {
        assertEquals(Kind.WHOLE, whole(70).kind);
        assertEquals(70, whole(70).total);
        assertEquals(-1, whole(-1).total);
        assertEquals(Kind.OUT_OF_RANGE, DownloadResumePolicy.read(416, "bytes */70", 0).kind);
        for (int status : new int[] { 302, 401, 404, 429, 500, 503 }) {
            assertEquals(Kind.ERROR, DownloadResumePolicy.read(status, "bytes 0-9/10", 10).kind);
        }
    }

    @Test
    public void goesOnOnlyWhereItAskedTo() {
        assertEquals(Step.GO_ON, next(part(400, 1000), 400, 500, 1000));
        assertEquals(Step.START_OVER, next(part(0, 1000), 400, 500, 1000));
        assertEquals(Step.START_OVER, next(part(500, 1000), 400, 500, 1000));
    }

    @Test
    public void aFileOfAnotherSizeIsCheckedFromItsStart() {
        assertEquals(Step.CHECK_START, next(part(400, 1200), 400, 500, 1000));
        assertEquals(Step.CHECK_START, next(part(400, 700), 400, 500, 1000));
        // All that is saved is compared anyway.
        assertEquals(Step.GO_ON, next(part(0, 1200), 0, 100, 1000));
        assertEquals(Step.SHORTER, next(part(400, 499), 400, 500, 1000));
        assertEquals(Step.SHORTER, next(part(400, 30), 400, 500, 1000));
        assertEquals(Step.GO_ON, next(part(400, 500), 400, 500, 500));
    }

    /** A new version can be as long as the old one. */
    @Test
    public void afterABreakTheFileIsCheckedFromItsStart() {
        assertEquals(Step.CHECK_START, afterABreak(part(400, 1000), 400, 500, 1000));
        Reply noSize = DownloadResumePolicy.read(206, "bytes 400-999/*", 600);
        assertEquals(Step.CHECK_START, afterABreak(noSize, 400, 500, 1000));
        assertEquals(Step.SHORTER, afterABreak(part(400, 450), 400, 500, 1000));
        // All that is saved is compared anyway.
        assertEquals(Step.GO_ON, afterABreak(part(0, 1000), 0, 100, 1000));
    }

    @Test
    public void aNodeWithoutRangesSendsItAllAgain() {
        assertEquals(Step.GO_ON, DownloadResumePolicy.next(whole(1000), 0, 0, -1, false, false));
        assertEquals(Step.GO_ON, DownloadResumePolicy.next(whole(-1), 0, 0, -1, false, false));
        assertEquals(Step.START_OVER_HERE, DownloadResumePolicy.next(whole(1000), 400, 500, 1000, false, false));
        assertEquals(Step.START_OVER_HERE, DownloadResumePolicy.next(whole(1200), 400, 500, 1000, false, false));
        assertEquals(Step.COMPLETE, DownloadResumePolicy.next(whole(1000), 900, 1000, 1000, false, false));
        assertEquals(Step.COMPLETE, DownloadResumePolicy.next(whole(-1), 900, 1000, 1000, false, false));
        assertEquals(Step.START_OVER_HERE, DownloadResumePolicy.next(whole(1200), 900, 1000, 1000, false, false));
    }

    // The login page of a Wi-Fi comes as a 200 too, for any http address.
    @Test
    public void anotherPageIsNotTheFileOfANodeThatGivesParts() {
        assertEquals(Step.NODE_ERROR, next(whole(2048), 400, 500, 1000));
        assertEquals(Step.NODE_ERROR, next(whole(-1), 400, 500, 1000));
        assertEquals(Step.NODE_ERROR, next(whole(2048), 0, 60, 1000));
        assertEquals(Step.NODE_ERROR, next(whole(2048), 0, 0, -1));
        assertEquals(Step.NODE_ERROR, next(whole(-1), 900, 1000, 1000));
        assertEquals(Step.START_OVER_HERE, next(whole(1000), 400, 500, 1000));
    }

    @Test
    public void nothingAtThePlaceAskedFor() {
        Reply gone = DownloadResumePolicy.read(416, "bytes */100", 0);
        assertEquals(Step.START_OVER, next(gone, 400, 500, 1000));
        assertEquals(Step.COMPLETE, next(DownloadResumePolicy.read(416, "bytes */0", 0), 0, 0, -1));
        assertEquals(Step.NODE_ERROR, next(DownloadResumePolicy.read(416, null, 0), 0, 0, -1));
    }

    @Test
    public void aVeryLongRestIsAskedForInParts() {
        long gb = 1L << 30;
        assertEquals(-1, DownloadResumePolicy.lastByteToAsk(0, -1));
        assertEquals(-1, DownloadResumePolicy.lastByteToAsk(500, 1000));
        assertEquals(-1, DownloadResumePolicy.lastByteToAsk(gb, 2 * gb));
        assertEquals(gb - 1, DownloadResumePolicy.lastByteToAsk(0, 5 * gb));
        assertEquals(4 * gb - 2, DownloadResumePolicy.lastByteToAsk(3 * gb - 1, 5 * gb));
    }

    @Test
    public void aSizeMustStandLongerForABigFileOrAfterABreak() {
        assertEquals(DownloadResumePolicy.SMALL_SETTLE_MS, DownloadResumePolicy.settleMs(200_000, false, false));
        assertEquals(DownloadResumePolicy.SETTLE_MS, DownloadResumePolicy.settleMs(200_000, false, true));
        assertEquals(DownloadResumePolicy.SETTLE_MS, DownloadResumePolicy.settleMs(0, false, false));
        assertEquals(DownloadResumePolicy.SETTLE_MS, DownloadResumePolicy.settleMs(1L << 30, false, false));
    }

    @Test
    public void aSizeInDoubtMustStandLongest() {
        assertEquals(15_000, DownloadResumePolicy.settleMs(200_000, true, false));
        assertEquals(15_000, DownloadResumePolicy.settleMs(1L << 30, true, true));
    }

    @Test
    public void asksLessAndLessOften() {
        assertEquals(500, DownloadResumePolicy.retryDelayMs(1, true));
        assertEquals(1000, DownloadResumePolicy.retryDelayMs(2, true));
        assertEquals(64_000, DownloadResumePolicy.retryDelayMs(8, true));
        assertEquals(DownloadResumePolicy.MAX_RETRY_MS, DownloadResumePolicy.retryDelayMs(9, true));
        assertEquals(DownloadResumePolicy.MAX_RETRY_MS, DownloadResumePolicy.retryDelayMs(1_000_000, true));
        assertEquals(DownloadResumePolicy.OFFLINE_RETRY_MS, DownloadResumePolicy.retryDelayMs(1, false));
        assertEquals(DownloadResumePolicy.OFFLINE_RETRY_MS, DownloadResumePolicy.retryDelayMs(500, false));
    }

    @Test
    public void waitsADayOnceTheNodeHasAnswered() {
        assertFalse(DownloadResumePolicy.givesUpWaiting(true, 23 * HOUR, 23 * HOUR, DAY));
        assertTrue(DownloadResumePolicy.givesUpWaiting(true, 24 * HOUR, 0, DAY));
        assertTrue(DownloadResumePolicy.givesUpWaiting(false, 24 * HOUR, 0, DAY));
    }

    @Test
    public void aNodeThatNeverAnsweredGetsAQuarterOfAnHourWithANetwork() {
        assertFalse(DownloadResumePolicy.givesUpWaiting(false, 10 * HOUR, 0, DAY));
        assertFalse(DownloadResumePolicy.givesUpWaiting(false, 10 * HOUR, 14 * 60_000L, DAY));
        assertTrue(DownloadResumePolicy.givesUpWaiting(false, 10 * HOUR, 15 * 60_000L, DAY));
        assertFalse(DownloadResumePolicy.givesUpWaiting(false, 14 * 60_000L, 10 * HOUR, DAY));
        assertTrue(DownloadResumePolicy.givesUpWaiting(false, 15 * 60_000L, 10 * HOUR, DAY));
    }

    @Test
    public void aSaveNobodySeesWaitsLessLong() {
        long unseen = DownloadResumePolicy.GIVE_UP_UNSEEN_MS;
        assertFalse(DownloadResumePolicy.givesUpWaiting(true, 60_000L, 0, unseen));
        assertTrue(DownloadResumePolicy.givesUpWaiting(true, 2 * 60_000L, 0, unseen));
    }
}
