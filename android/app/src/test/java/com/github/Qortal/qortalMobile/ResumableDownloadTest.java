package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import com.github.Qortal.qortalMobile.ResumableDownload.Failure;
import com.github.Qortal.qortalMobile.ResumableDownload.Reason;

import org.junit.Test;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.Random;
import java.util.TreeMap;
import java.util.function.BooleanSupplier;

public class ResumableDownloadTest {
    private static final int SEAM = DownloadResumePolicy.SEAM_BYTES;
    private static final int MB = 1024 * 1024;
    private static final long CONNECT_TIMEOUT_MS = 30_000L;
    private static final long MINUTE = 60_000L;
    private static final long HOUR = 60 * MINUTE;

    private static byte[] bytes(int size, long seed) {
        byte[] out = new byte[size];
        new Random(seed).nextBytes(out);
        return out;
    }

    /** A node, a network, a phone's storage and a clock, all in the test's hands. */
    private static final class World
        implements ResumableDownload.Source, ResumableDownload.Target,
        ResumableDownload.Link, ResumableDownload.Listener {

        // The node.
        byte[] file;
        /** How much of the file is there; the node calls that its size. */
        long visible = Long.MAX_VALUE;
        boolean ranges = true;
        boolean tellsLength = true;
        /** Error the node answers with, or 0. */
        int error;
        /** A body never holds more than this. */
        long answerLimit = Long.MAX_VALUE;
        /** The connection breaks once this many bytes of all answers were read. */
        long breakAfter = Long.MAX_VALUE;
        Runnable onBreak = () -> {};
        /** Replaces the answer when set. */
        byte[] page;
        boolean reachable = true;
        /** Takes requests and says nothing, as Core may while it unpacks a file. */
        boolean silent;
        final List<String> asked = new ArrayList<>();
        /** Between two reads of an answer. */
        long msPerRead = 1;
        long served;
        boolean dropped;
        boolean shutDown;

        // The network and the clock.
        long now = 1_000_000L;
        boolean online = true;
        int nudges;
        boolean waitsEnded;
        final TreeMap<Long, Runnable> later = new TreeMap<>();

        // The phone.
        final ByteArrayOutputStream saved = new ByteArrayOutputStream();
        long full = Long.MAX_VALUE;
        final List<String> waits = new ArrayList<>();
        long lastProgress;
        long awakeUntil;
        /** How long the phone could have slept so far. */
        long asleepMs;
        /** The same, by the time of each answer the node gave. */
        final List<Long> asleepAtAnswers = new ArrayList<>();
        ResumableDownload download;

        World(byte[] file) {
            this.file = file;
        }

        // What the page knows of the file, and how long it waits.
        boolean nodeHasFile = true;
        long atLeastBytes = -1;
        long patienceMs = DownloadResumePolicy.GIVE_UP_AFTER_MS;

        long run() throws Failure {
            download = new ResumableDownload(
                this, this, this, this,
                new ResumableDownload.Terms(nodeHasFile, atLeastBytes, patienceMs)
            );
            return download.run();
        }

        void at(long afterMs, Runnable event) {
            later.put(now + afterMs, event);
        }

        void goOffline() {
            online = false;
        }

        void comeOnline() {
            online = true;
            nudges++;
            download.reconnect();
        }

        /** Until the clock says {@code until}, or an event brings about {@code end}. */
        private void passUntil(long until, BooleanSupplier end) {
            while (now < until && !end.getAsBoolean()) {
                Long next = later.isEmpty() ? null : later.firstKey();
                pass(next == null ? until : Math.min(until, next));
            }
        }

        private void pass(long until) {
            while (!later.isEmpty() && later.firstKey() <= until) {
                Map.Entry<Long, Runnable> event = later.pollFirstEntry();
                setClock(event.getKey());
                event.getValue().run();
            }
            setClock(until);
        }

        private void setClock(long next) {
            if (next <= now) return;
            asleepMs += Math.max(0, next - Math.max(now, awakeUntil));
            now = next;
        }

        @Override
        public ResumableDownload.Answer open(long from, long to, int readTimeoutMs) throws IOException {
            if (shutDown) throw new IOException("ended");
            asked.add(from + "-" + (to < 0 ? "" : to));
            pass(now + 10);
            if (!online) throw new ResumableDownload.OutOfReach(new IOException("no route"));
            if (!reachable) {
                dropped = false;
                passUntil(now + CONNECT_TIMEOUT_MS, () -> dropped);
                throw new ResumableDownload.OutOfReach(new IOException("connect timed out"));
            }
            if (silent) {
                dropped = false;
                passUntil(now + readTimeoutMs, () -> dropped);
                throw new IOException("read timed out");
            }
            asleepAtAnswers.add(asleepMs);
            byte[] page = this.page;
            byte[] content = page != null ? page : file;
            long size = page != null ? page.length : Math.min(visible, file.length);
            boolean part = ranges && page == null;
            int status = error != 0 ? error : part ? 206 : 200;
            long start = part ? from : 0;
            long end = part && to >= 0 ? Math.min(size, to + 1) : size;
            return new ResumableDownload.Answer() {
                private long at = start;
                private final long stop = start + Math.min(end - start, answerLimit);

                @Override
                public int status() {
                    return status;
                }

                @Override
                public String contentRange() {
                    return status == 206 ? "bytes " + start + "-" + (end - 1) + "/" + size : null;
                }

                @Override
                public long contentLength() {
                    return tellsLength ? end - start : -1;
                }

                @Override
                public int read(byte[] buffer, int offset, int length) throws IOException {
                    if (shutDown) throw new IOException("closed");
                    if (served >= breakAfter) {
                        breakAfter = Long.MAX_VALUE;
                        onBreak.run();
                        throw new IOException("connection reset");
                    }
                    if (at >= stop) return -1;
                    int count = (int) Math.min(Math.min(length, 7_000), stop - at);
                    count = (int) Math.min(count, breakAfter - served);
                    System.arraycopy(content, (int) at, buffer, offset, count);
                    at += count;
                    served += count;
                    pass(now + msPerRead);
                    return count;
                }

                @Override
                public void close() {}
            };
        }

        @Override
        public void drop() {
            dropped = true;
        }

        @Override
        public void shutDown() {
            shutDown = true;
        }

        @Override
        public void write(byte[] buffer, int offset, int length) throws IOException {
            if (saved.size() + length > full) throw new IOException("No space left on device");
            saved.write(buffer, offset, length);
        }

        @Override
        public void restart() {
            saved.reset();
        }

        @Override
        public long now() {
            return now;
        }

        @Override
        public boolean online() {
            return online;
        }

        @Override
        public int nudges() {
            return nudges;
        }

        @Override
        public void await(long ms, int seenNudges) {
            passUntil(now + ms, () -> nudges != seenNudges || waitsEnded);
        }

        @Override
        public void endWaits() {
            waitsEnded = true;
        }

        @Override
        public void onBusy(int upToMs) {
            awakeUntil = Math.max(awakeUntil, now + upToMs);
        }

        @Override
        public void onResting() {
            awakeUntil = now;
        }

        @Override
        public void onProgress(long written, long total) {
            assertEquals(saved.size(), written);
            lastProgress = written;
        }

        @Override
        public void onWaiting(boolean waiting, long written, long total) {
            waits.add((waiting ? "waiting at " : "on at ") + written);
        }
    }

    private static Failure failureOf(World world) {
        try {
            world.run();
        } catch (Failure failure) {
            return failure;
        }
        fail("The download did not fail");
        return null;
    }

    @Test
    public void savesAFileInOneGo() throws Exception {
        World world = new World(bytes(300_000, 1));
        assertEquals(300_000, world.run());
        assertArrayEquals(world.file, world.saved.toByteArray());
        assertEquals("0-", world.asked.get(0));
        // Then only its last bytes again, to see that the size stands.
        assertEquals(2, world.asked.size());
        assertEquals((300_000 - SEAM) + "-", world.asked.get(1));
        assertTrue(world.waits.isEmpty());
        assertEquals(300_000, world.lastProgress);
    }

    @Test
    public void goesOnFromTheByteItReached() throws Exception {
        World world = new World(bytes(3 * MB, 2));
        world.breakAfter = MB;
        assertEquals(3 * MB, world.run());
        assertArrayEquals(world.file, world.saved.toByteArray());
        assertEquals((MB - SEAM) + "-", world.asked.get(1));
        assertEquals("0-" + (SEAM - 1), world.asked.get(2));
        // Nothing but the seams and the start was fetched twice.
        assertEquals(3 * MB + 3 * SEAM, world.served);
        // One quick break that heals at once is not worth a word.
        assertTrue(world.waits.isEmpty());
    }

    @Test
    public void waitsForTheNetworkAndGoesOn() throws Exception {
        World world = new World(bytes(2 * MB, 3));
        world.breakAfter = MB;
        world.onBreak = () -> {
            world.goOffline();
            world.at(5 * HOUR, world::comeOnline);
        };
        assertEquals(2 * MB, world.run());
        assertArrayEquals(world.file, world.saved.toByteArray());
        assertEquals("waiting at " + MB, world.waits.get(0));
        assertEquals("on at " + MB, world.waits.get(1));
        assertEquals(2, world.waits.size());
        assertEquals(2 * MB + 3 * SEAM, world.served);
    }

    @Test
    public void goesOnAsSoonAsANetworkComesUp() throws Exception {
        World world = new World(bytes(MB, 4));
        world.breakAfter = 500_000;
        world.reachable = true;
        long[] cameBackAt = new long[1];
        world.onBreak = () -> {
            // On mobile data the home node is out of reach, for hours.
            world.reachable = false;
            world.at(3 * HOUR + 17, () -> {
                world.reachable = true;
                world.comeOnline();
                cameBackAt[0] = world.now;
            });
        };
        world.run();
        assertArrayEquals(world.file, world.saved.toByteArray());
        assertTrue(world.now - cameBackAt[0] < 10_000);
        assertEquals("waiting at 500000", world.waits.get(0));
    }

    @Test
    public void thePhoneSleepsThroughANightWithoutANetwork() throws Exception {
        World world = new World(bytes(MB, 40));
        world.breakAfter = 500_000;
        world.onBreak = () -> {
            world.goOffline();
            world.at(8 * HOUR, world::comeOnline);
        };
        world.run();
        assertArrayEquals(world.file, world.saved.toByteArray());
        assertTrue(world.asleepMs + " ms", world.asleepMs > 8 * HOUR - 5 * MINUTE);
    }

    /** The home node, on mobile data. Tries go on, but they do not wake the phone. */
    @Test
    public void thePhoneSleepsWhileOnlyTheNodeIsOutOfReach() throws Exception {
        World world = new World(bytes(MB, 41));
        world.breakAfter = 500_000;
        world.onBreak = () -> {
            world.reachable = false;
            world.at(8 * HOUR, () -> world.reachable = true);
        };
        world.run();
        assertArrayEquals(world.file, world.saved.toByteArray());
        assertTrue(world.asleepMs + " ms", world.asleepMs > 8 * HOUR - 15 * MINUTE);
        assertTrue(world.asked.size() > 150);
    }

    @Test
    public void thePhoneStaysAwakeThroughAShortBreak() throws Exception {
        World world = new World(bytes(MB, 42));
        world.breakAfter = 500_000;
        world.onBreak = () -> {
            // The node restarts.
            world.reachable = false;
            world.at(8 * MINUTE, () -> world.reachable = true);
        };
        world.run();
        assertArrayEquals(world.file, world.saved.toByteArray());
        assertEquals(0, world.asleepMs);
    }

    /** The time counts from the last byte, not from the last request. */
    @Test
    public void thePhoneStaysAwakeThroughABreakAfterALongStretch() throws Exception {
        World world = new World(bytes(MB, 44));
        world.msPerRead = 30_000;
        world.breakAfter = 700_000;
        world.onBreak = () -> {
            assertTrue(world.now > 40 * MINUTE);
            world.reachable = false;
            world.at(8 * MINUTE, () -> world.reachable = true);
        };
        world.run();
        assertArrayEquals(world.file, world.saved.toByteArray());
        assertEquals(0, world.asleepMs);
    }

    /** Also while the first bytes of the answer are only compared with the saved ones. */
    @Test
    public void aTryThatWorksKeepsTheRestedPhoneAwake() throws Exception {
        World world = new World(bytes(MB, 45));
        world.msPerRead = 5_000;
        world.breakAfter = 500_000;
        world.onBreak = () -> {
            world.reachable = false;
            world.at(3 * HOUR, () -> world.reachable = true);
        };
        world.run();
        assertArrayEquals(world.file, world.saved.toByteArray());
        assertTrue(world.asleepAtAnswers.get(1) > 2 * HOUR);
        assertEquals(world.asleepAtAnswers.get(1).longValue(), world.asleepMs);
    }

    /** A new network often needs a moment before it carries anything. */
    @Test
    public void aNewNetworkWakesThePhoneForMoreThanOneTry() throws Exception {
        World world = new World(bytes(MB, 43));
        world.breakAfter = 500_000;
        long[] slept = new long[1];
        world.onBreak = () -> {
            world.goOffline();
            world.reachable = false;
            world.at(3 * HOUR, () -> {
                world.comeOnline();
                slept[0] = world.asleepMs;
            });
            world.at(3 * HOUR + MINUTE, () -> world.reachable = true);
        };
        world.run();
        assertArrayEquals(world.file, world.saved.toByteArray());
        assertTrue(slept[0] > 2 * HOUR);
        assertEquals(slept[0], world.asleepMs);
    }

    @Test
    public void manyBreaksStillGiveTheSameFile() throws Exception {
        World world = new World(bytes(4 * MB, 5));
        Random random = new Random(6);
        world.breakAfter = 100;
        world.onBreak = () -> world.breakAfter = world.served + 1 + random.nextInt(400_000);
        world.run();
        assertArrayEquals(world.file, world.saved.toByteArray());
        assertTrue(world.asked.size() > 20);
    }

    @Test
    public void anotherVersionOfTheSameSizeStartsOver() throws Exception {
        World world = new World(bytes(MB, 7));
        byte[] newer = bytes(MB, 8);
        world.breakAfter = 600_000;
        world.onBreak = () -> world.file = newer;
        assertEquals(MB, world.run());
        assertArrayEquals(newer, world.saved.toByteArray());
    }

    // The new version is longer and the same around the byte reached; only
    // its start differs, as a video's header does.
    @Test
    public void aLongerVersionWithAnotherStartStartsOver() throws Exception {
        byte[] newer = bytes(MB + 5000, 9);
        byte[] older = new byte[MB];
        System.arraycopy(newer, 0, older, 0, MB);
        older[40] ^= 1;
        World world = new World(older);
        world.breakAfter = 600_000;
        world.onBreak = () -> world.file = newer;
        assertEquals(newer.length, world.run());
        assertArrayEquals(newer, world.saved.toByteArray());
    }

    // Core hands out a file it still unpacks as if it were complete.
    @Test
    public void aFileTheNodeStillUnpacksIsSavedInFull() throws Exception {
        World world = new World(bytes(6 * MB, 10));
        world.visible = MB;
        for (int i = 1; i <= 50; i++) {
            world.at(i * 200L, () -> world.visible += 110_000);
        }
        assertEquals(6 * MB, world.run());
        assertArrayEquals(world.file, world.saved.toByteArray());
        // It never began again: what was there stayed right.
        assertTrue(world.served < 9L * MB);
    }

    @Test
    public void aFileThatIsUnpackedAgainKeepsWhatIsSaved() throws Exception {
        World world = new World(bytes(3 * MB, 11));
        world.breakAfter = 2 * MB;
        world.onBreak = () -> {
            world.visible = 0;
            for (int i = 1; i <= 40; i++) {
                world.at(i * 1000L, () -> world.visible += 100_000);
            }
        };
        assertEquals(3 * MB, world.run());
        assertArrayEquals(world.file, world.saved.toByteArray());
        // Without the 2 MB it had, it would have come to more than 5.
        assertTrue(world.served + " bytes", world.served < 9L * MB / 2);
    }

    @Test
    public void aShorterVersionStartsOver() throws Exception {
        World world = new World(bytes(3 * MB, 12));
        byte[] newer = bytes(MB, 13);
        world.breakAfter = 2 * MB;
        world.onBreak = () -> world.file = newer;
        assertEquals(MB, world.run());
        assertArrayEquals(newer, world.saved.toByteArray());
    }

    @Test
    public void aNodeWithoutRangesStartsOver() throws Exception {
        World world = new World(bytes(MB, 14));
        world.ranges = false;
        world.breakAfter = 700_000;
        assertEquals(MB, world.run());
        assertArrayEquals(world.file, world.saved.toByteArray());
    }

    @Test
    public void aFileThatNeverStaysTheSameIsGivenUp() {
        World world = new World(bytes(MB, 15));
        world.breakAfter = 300_000;
        int[] version = { 100 };
        world.onBreak = () -> {
            world.file = bytes(MB, version[0]++);
            world.breakAfter = world.served + 400_000;
        };
        assertEquals(Reason.FILE_CHANGED, failureOf(world).reason);
    }

    @Test
    public void theLoginPageOfAWifiIsNotTheFile() throws Exception {
        World world = new World(bytes(MB, 16));
        world.breakAfter = 700_000;
        world.onBreak = () -> {
            world.page = "<html>Please log in</html>".getBytes();
            world.at(3 * MINUTE, () -> world.page = null);
        };
        assertEquals(MB, world.run());
        assertArrayEquals(world.file, world.saved.toByteArray());
        // What was saved before stayed.
        assertEquals(MB + 3 * SEAM, world.served);
        assertEquals("waiting at 700000", world.waits.get(0));
    }

    @Test
    public void anErrorOnTheFirstRequestIsFinal() {
        World world = new World(bytes(1000, 17));
        world.error = 404;
        Failure failure = failureOf(world);
        assertEquals(Reason.NODE_ERROR, failure.reason);
        assertEquals(404, failure.status);
        assertEquals("HTTP 404 from node", failure.getMessage());
        assertEquals(1, world.asked.size());
    }

    // Core answers 404 to whoever waits a minute for a file it is unpacking.
    @Test
    public void anErrorAfterABreakMayPass() throws Exception {
        World world = new World(bytes(MB, 18));
        world.breakAfter = 400_000;
        world.onBreak = () -> {
            world.error = 404;
            world.at(4 * MINUTE, () -> world.error = 0);
        };
        assertEquals(MB, world.run());
        assertArrayEquals(world.file, world.saved.toByteArray());
    }

    @Test
    public void anErrorThatStaysIsReported() {
        World world = new World(bytes(MB, 19));
        world.breakAfter = 400_000;
        world.onBreak = () -> world.error = 500;
        long from = world.now;
        Failure failure = failureOf(world);
        assertEquals(Reason.NODE_ERROR, failure.reason);
        assertEquals(500, failure.status);
        assertTrue(world.now - from >= DownloadResumePolicy.GIVE_UP_ON_NODE_MS);
        assertTrue(world.now - from < HOUR);
    }

    @Test
    public void theCallerCanHearOfAnErrorAtOnce() throws Exception {
        World world = new World(bytes(MB, 20));
        world.nodeHasFile = false;
        world.goOffline();
        world.at(10 * MINUTE, () -> {
            world.error = 404;
            world.comeOnline();
        });
        try {
            world.run();
            fail("The download did not fail");
        } catch (Failure failure) {
            assertEquals(Reason.NODE_ERROR, failure.reason);
        }
        assertTrue(world.now < 1_000_000L + 11 * MINUTE);
    }

    @Test
    public void givesUpADayAfterTheLastByte() {
        World world = new World(bytes(MB, 21));
        world.breakAfter = 400_000;
        world.onBreak = world::goOffline;
        long from = world.now;
        assertEquals(Reason.NO_CONNECTION, failureOf(world).reason);
        assertTrue(world.now - from >= 24 * HOUR);
        assertTrue(world.now - from < 25 * HOUR);
    }

    @Test
    public void givesUpOnANodeThatNeverAnswered() {
        World world = new World(bytes(MB, 22));
        world.reachable = false;
        long from = world.now;
        assertEquals(Reason.NO_CONNECTION, failureOf(world).reason);
        assertTrue(world.now - from >= 15 * MINUTE);
        assertTrue(world.now - from < 20 * MINUTE);
    }

    @Test
    public void waitsForTheFirstNetworkToo() throws Exception {
        World world = new World(bytes(MB, 23));
        world.goOffline();
        world.at(2 * HOUR, world::comeOnline);
        assertEquals(MB, world.run());
        assertEquals("waiting at 0", world.waits.get(0));
        assertArrayEquals(world.file, world.saved.toByteArray());
    }

    @Test
    public void aCancelEndsTheWait() {
        World world = new World(bytes(MB, 24));
        world.breakAfter = 400_000;
        world.onBreak = () -> {
            world.goOffline();
            world.at(20 * MINUTE + 3, () -> world.download.cancel());
        };
        long from = world.now;
        assertEquals(Reason.CANCELLED, failureOf(world).reason);
        assertTrue(world.now - from < 21 * MINUTE);
        assertTrue(world.shutDown);
    }

    @Test
    public void aCancelEndsTheTransfer() {
        World world = new World(bytes(4 * MB, 25));
        world.at(100, () -> world.download.cancel());
        assertEquals(Reason.CANCELLED, failureOf(world).reason);
        assertTrue(world.saved.size() < 4 * MB);
    }

    @Test
    public void fullStorageIsNotWaitedFor() {
        World world = new World(bytes(MB, 26));
        world.full = 500_000;
        long from = world.now;
        Failure failure = failureOf(world);
        assertEquals(Reason.STORAGE, failure.reason);
        assertEquals("No space left on device", failure.getMessage());
        assertTrue(world.now - from < 1000);
    }

    // From 2 GB on Core's Content-Length is wrong and its answer ends early.
    @Test
    public void anAnswerThatEndsEarlyIsContinued() throws Exception {
        World world = new World(bytes(3 * MB, 27));
        world.answerLimit = 700_000;
        assertEquals(3 * MB, world.run());
        assertArrayEquals(world.file, world.saved.toByteArray());
        assertTrue(world.waits.isEmpty());
    }

    @Test
    public void aFileOfUnknownSizeEndsWithItsAnswer() throws Exception {
        World world = new World(bytes(200_000, 28));
        world.ranges = false;
        world.tellsLength = false;
        assertEquals(200_000, world.run());
        assertArrayEquals(world.file, world.saved.toByteArray());
        assertEquals(1, world.asked.size());
    }

    @Test
    public void savesAnEmptyFile() throws Exception {
        World world = new World(new byte[0]);
        assertEquals(0, world.run());
        assertEquals(0, world.saved.size());
    }

    // The node has just made the file and written nothing into it yet.
    @Test
    public void anEmptyFileIsLookedAtTwice() throws Exception {
        World world = new World(bytes(200_000, 29));
        world.visible = 0;
        world.at(500, () -> world.visible = Long.MAX_VALUE);
        assertEquals(200_000, world.run());
        assertArrayEquals(world.file, world.saved.toByteArray());
    }

    /** As {@link #aFileTheNodeStillUnpacksIsSavedInFull}, with trouble on the way. */
    private static World unpacking(int size, int there, long seed) {
        World world = new World(bytes(size, seed));
        world.visible = there;
        return world;
    }

    private static void unpackTheRest(World world, long afterMs) {
        world.at(afterMs, () -> world.visible = Long.MAX_VALUE);
    }

    private static void assertSavedInFull(World world) throws Exception {
        long saved = world.run();
        assertEquals(world.file.length, saved);
        assertArrayEquals(world.file, world.saved.toByteArray());
    }

    /** The page never heard that the node has the file: what is there may be a part. */
    @Test
    public void aPartIsNotTakenForTheFileWhenItsSizeCannotBeChecked() throws Exception {
        World error = unpacking(3 * MB, MB, 30);
        error.nodeHasFile = false;
        error.at(200, () -> error.error = 404);
        error.at(MINUTE + 1, () -> error.error = 0);
        unpackTheRest(error, MINUTE);
        assertSavedInFull(error);

        World silent = unpacking(3 * MB, MB, 31);
        silent.nodeHasFile = false;
        silent.at(200, () -> silent.silent = true);
        silent.at(MINUTE + 1, () -> silent.silent = false);
        unpackTheRest(silent, MINUTE);
        assertSavedInFull(silent);

        World gone = unpacking(3 * MB, MB, 32);
        gone.nodeHasFile = false;
        gone.at(200, gone::goOffline);
        gone.at(MINUTE + 1, gone::comeOnline);
        unpackTheRest(gone, MINUTE);
        assertSavedInFull(gone);
    }

    /**
     * Core says READY as soon as there is something of the file, so also while
     * it unpacks it for a player. Its count of the pieces tells.
     */
    @Test
    public void aPartIsNotTakenForAFileOfMorePieces() throws Exception {
        World error = unpacking(3 * MB, MB, 33);
        error.atLeastBytes = 3 * MB - 100_000;
        error.at(200, () -> error.error = 404);
        error.at(MINUTE + 1, () -> error.error = 0);
        unpackTheRest(error, MINUTE);
        assertSavedInFull(error);

        World gone = unpacking(3 * MB, MB, 34);
        gone.atLeastBytes = 3 * MB - 100_000;
        gone.at(200, gone::goOffline);
        gone.at(MINUTE + 1, gone::comeOnline);
        unpackTheRest(gone, MINUTE);
        assertSavedInFull(gone);
    }

    /** However long the unpacking stands still, the pieces tell that more is to come. */
    @Test
    public void aFileThatIsKnownToBeCutIsNeverTakenForWhole() throws Exception {
        World slow = unpacking(3 * MB, MB, 37);
        slow.atLeastBytes = 3 * MB - 100_000;
        unpackTheRest(slow, 5 * MINUTE);
        assertSavedInFull(slow);

        World brokenOff = unpacking(3 * MB, MB, 38);
        brokenOff.atLeastBytes = 3 * MB - 100_000;
        long from = brokenOff.now;
        assertEquals(Reason.NODE_ERROR, failureOf(brokenOff).reason);
        assertTrue(brokenOff.now - from >= DownloadResumePolicy.GIVE_UP_ON_NODE_MS);
        assertTrue(brokenOff.now - from < HOUR);
    }

    /** Bytes that are only compared again are no progress. */
    @Test
    public void aFileThatAlwaysBreaksAtTheSameByteLetsThePhoneSleep() {
        World world = new World(bytes(MB, 39));
        world.breakAfter = 400_000;
        // Every new try is given the start and the end of what is saved, and no more.
        world.onBreak = () -> world.breakAfter = world.served + 2 * 64 * 1024;
        long from = world.now;
        assertEquals(Reason.NO_CONNECTION, failureOf(world).reason);
        assertTrue(world.now - from >= DownloadResumePolicy.GIVE_UP_AFTER_MS);
        assertEquals(400_000, world.saved.size());
        assertTrue(world.asleepMs > 12 * HOUR);
    }

    /** A slow disk lets the unpacking stand still for seconds. */
    @Test
    public void aNodeMayPauseWhileItUnpacksAFile() throws Exception {
        World unheard = unpacking(12 * MB, 3 * MB, 35);
        unheard.nodeHasFile = false;
        unpackTheRest(unheard, 10_000);
        assertSavedInFull(unheard);

        World counted = unpacking(12 * MB, 3 * MB, 36);
        counted.atLeastBytes = 11 * MB;
        unpackTheRest(counted, 10_000);
        assertSavedInFull(counted);

        World grew = unpacking(12 * MB, 3 * MB, 37);
        grew.at(300, () -> grew.visible = 6 * MB);
        unpackTheRest(grew, 10_000);
        assertSavedInFull(grew);
    }

    /** The pieces were counted for the version that is gone. */
    @Test
    public void aNewVersionMayStillBeUnpackedToo() throws Exception {
        World world = new World(bytes(3 * MB, 51));
        world.atLeastBytes = 3 * MB - 100_000;
        world.breakAfter = 2 * MB;
        world.onBreak = () -> {
            world.file = bytes(12 * MB, 52);
            world.visible = 4 * MB;
            unpackTheRest(world, 10_000);
        };
        assertSavedInFull(world);
    }

    /** What is there is fetched meanwhile. */
    @Test
    public void whatTheNodeUnpacksIsFetchedAsItComes() throws Exception {
        World world = unpacking(12 * MB, 3 * MB, 38);
        world.nodeHasFile = false;
        for (int i = 1; i <= 9; i++) world.at(i * 3_000L, () -> world.visible += MB);
        int[] saved = new int[1];
        world.at(26_500, () -> saved[0] = world.saved.size());
        assertSavedInFull(world);
        assertEquals(11 * MB, saved[0]);
    }

    /** All pieces are there: nobody waits at 100 % for a network to come back. */
    @Test
    public void aWholeFileIsNotHeldBackByALostConnection() throws Exception {
        World offline = new World(bytes(300_000, 39));
        offline.atLeastBytes = 0;
        offline.at(40, offline::goOffline);
        assertSavedInFull(offline);
        assertTrue(offline.waits.isEmpty());

        World away = new World(bytes(3 * MB, 46));
        away.atLeastBytes = 3 * MB - 100_000;
        // On mobile data now, the home node out of reach.
        away.at(450, () -> away.reachable = false);
        assertSavedInFull(away);
        assertTrue(away.waits.isEmpty());
    }

    /** An error is a sign that the node still works on the file, but not for good. */
    @Test
    public void aWholeFileIsNotLostToANodeThatOnlyGivesErrors() throws Exception {
        World passing = new World(bytes(3 * MB, 47));
        passing.atLeastBytes = 3 * MB - 100_000;
        passing.at(450, () -> passing.error = 503);
        passing.at(3 * MINUTE, () -> passing.error = 0);
        assertSavedInFull(passing);
        assertTrue(passing.now > 1_000_000L + 3 * MINUTE);

        World lasting = new World(bytes(3 * MB, 48));
        lasting.atLeastBytes = 3 * MB - 100_000;
        lasting.at(450, () -> lasting.error = 503);
        assertSavedInFull(lasting);
        assertTrue(lasting.now < 1_000_000L + HOUR);
    }

    /** The new version is as long, and the same around the byte reached. */
    @Test
    public void aVersionOfTheSameSizeWithAnotherStartStartsOver() throws Exception {
        byte[] newer = bytes(MB, 49);
        byte[] older = newer.clone();
        older[40] ^= 1;
        World world = new World(older);
        world.breakAfter = 600_000;
        world.onBreak = () -> world.file = newer;
        assertSavedInFull(world);
    }

    /** Nothing shows such a download, and nobody could cancel it. */
    @Test
    public void aDownloadNobodySeesIsGivenUpSoon() {
        World world = new World(bytes(MB, 50));
        world.patienceMs = 2 * MINUTE;
        world.breakAfter = 400_000;
        world.onBreak = world::goOffline;
        long from = world.now;
        assertEquals(Reason.NO_CONNECTION, failureOf(world).reason);
        assertTrue(world.now - from < 3 * MINUTE);
    }
}
