package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import org.junit.Before;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

import java.io.File;
import java.io.IOException;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import java.util.Random;

/** What stays of an update between two downloads, and that the next one goes on from it. */
public class UpdateFileTest {
    private static final int MB = 1024 * 1024;
    private static final int SEAM = DownloadResumePolicy.SEAM_BYTES;
    private static final String BUILD = "GO 3.0 v0.0.22";
    private static final UpdateFile.Check ACCEPTS = apk -> {};
    private static final ResumableDownload.Terms TERMS =
        new ResumableDownload.Terms(true, -1, DownloadResumePolicy.GIVE_UP_AFTER_MS);

    @Rule
    public final TemporaryFolder temporary = new TemporaryFolder();

    private File folder;

    @Before
    public void setUp() {
        folder = new File(temporary.getRoot(), "updates");
    }

    /** A node that serves ranges of a file, always in reach, and counts what it sends. */
    private static final class Node
        implements ResumableDownload.Source, ResumableDownload.Link, ResumableDownload.Listener {
        final byte[] file;
        final List<Long> askedFrom = new ArrayList<>();
        long served;
        /** Cancels {@code download} once this much is served. */
        long cancelAfter = Long.MAX_VALUE;
        /** Answers with an error, as one that still gathers the file does. */
        boolean gathering;
        ResumableDownload download;
        private long now = 1;

        Node(byte[] file) {
            this.file = file;
        }

        @Override
        public ResumableDownload.Answer open(long from, long to, int readTimeoutMs) {
            askedFrom.add(from);
            int end = to < 0 ? file.length : (int) Math.min(file.length, to + 1);
            return new ResumableDownload.Answer() {
                private int at = (int) from;

                @Override
                public int status() {
                    return gathering ? 404 : 206;
                }

                @Override
                public String contentRange() {
                    return gathering ? null : "bytes " + from + "-" + (end - 1) + "/" + file.length;
                }

                @Override
                public long contentLength() {
                    return end - from;
                }

                @Override
                public int read(byte[] buffer, int offset, int length) {
                    if (at >= end) return -1;
                    int count = Math.min(Math.min(length, 7_000), end - at);
                    System.arraycopy(file, at, buffer, offset, count);
                    at += count;
                    served += count;
                    if (served >= cancelAfter) download.cancel();
                    return count;
                }

                @Override
                public void close() {}
            };
        }

        @Override
        public void drop() {}

        @Override
        public void shutDown() {}

        @Override
        public long now() {
            return now;
        }

        @Override
        public boolean online() {
            return true;
        }

        @Override
        public int nudges() {
            return 0;
        }

        @Override
        public void await(long ms, int seenNudges) {
            now += ms;
        }

        @Override
        public void endWaits() {}

        @Override
        public void onBusy(int upToMs) {}

        @Override
        public void onResting() {}

        @Override
        public void onProgress(long written, long total) {}

        @Override
        public void onWaiting(boolean waiting, long written, long total) {}
    }

    private static byte[] bytes(int size, int seed) {
        byte[] out = new byte[size];
        new Random(seed).nextBytes(out);
        return out;
    }

    /** As DocumentDownloads runs one: what is there goes to the download, and at the end it lets go. */
    private String download(Node node, UpdateFile.Check check) throws Exception {
        return download(node, check, TERMS);
    }

    private String download(Node node, UpdateFile.Check check, ResumableDownload.Terms terms)
        throws Exception {
        UpdateFile target = new UpdateFile(folder, BUILD, check);
        try {
            node.download = new ResumableDownload(node, target, node, node, terms);
            target.handOver(node.download);
            node.download.run();
            return target.publish();
        } finally {
            target.discard();
        }
    }

    private void cancelledDownload(byte[] apk, long after) throws Exception {
        Node node = new Node(apk);
        node.cancelAfter = after;
        try {
            download(node, ACCEPTS);
            fail("The download did not end");
        } catch (ResumableDownload.Failure ended) {
            assertEquals(ResumableDownload.Reason.CANCELLED, ended.reason);
        }
    }

    private File part() {
        return new File(folder, "GO_3.0_v0.0.22.part");
    }

    @Test
    public void theFinishedFileHasEveryByteAndNoPartIsLeft() throws Exception {
        byte[] apk = bytes(2 * MB, 1);
        String path = download(new Node(apk), ACCEPTS);
        File file = UpdateFile.finished(folder, BUILD);
        assertEquals(file.getAbsolutePath(), path);
        assertArrayEquals(apk, Files.readAllBytes(file.toPath()));
        assertEquals(1, folder.listFiles().length);
    }

    @Test
    public void theNextDownloadGoesOnWhereThisOneStopped() throws Exception {
        byte[] apk = bytes(3 * MB, 2);
        cancelledDownload(apk, 2 * MB);
        assertFalse(UpdateFile.finished(folder, BUILD).exists());
        long saved = part().length();
        assertTrue(saved + " bytes", saved > MB);

        Node next = new Node(apk);
        String path = download(next, ACCEPTS);
        assertArrayEquals(apk, Files.readAllBytes(new File(path).toPath()));
        // Besides the rest, only the start and the seams: to see that it is the same file.
        assertTrue(next.served + " bytes", next.served <= apk.length - saved + 3L * SEAM + 7_000);
    }

    @Test
    public void aDownloadThatOnlyLackedItsNameIsNotFetchedAgain() throws Exception {
        byte[] apk = bytes(MB, 3);
        assertTrue(folder.mkdirs());
        Files.write(part().toPath(), apk);
        Node node = new Node(apk);
        String path = download(node, ACCEPTS);
        assertArrayEquals(apk, Files.readAllBytes(new File(path).toPath()));
        assertTrue(node.served + " bytes", node.served <= 3L * SEAM + 7_000);
    }

    /** The page watches the node gather it, and starts the download again. */
    @Test
    public void aPartStaysWhileTheNodeGathersTheFileAgain() throws Exception {
        byte[] apk = bytes(MB, 8);
        assertTrue(folder.mkdirs());
        Files.write(part().toPath(), Arrays.copyOf(apk, 700_000));
        Node node = new Node(apk);
        node.gathering = true;
        try {
            download(node, ACCEPTS, new ResumableDownload.Terms(
                false, -1, DownloadResumePolicy.GIVE_UP_AFTER_MS
            ));
            fail("There was nothing to download");
        } catch (ResumableDownload.Failure ended) {
            assertEquals(ResumableDownload.Reason.NODE_ERROR, ended.reason);
        }
        assertEquals("Asked more than once", 1, node.askedFrom.size());
        assertEquals(700_000, part().length());
    }

    @Test
    public void goesOnFromAPartSmallerThanTheSeam() throws Exception {
        byte[] apk = bytes(MB, 4);
        assertTrue(folder.mkdirs());
        Files.write(part().toPath(), Arrays.copyOf(apk, 1_000));
        String path = download(new Node(apk), ACCEPTS);
        assertArrayEquals(apk, Files.readAllBytes(new File(path).toPath()));
    }

    @Test
    public void aPartOfOtherContentIsNotMixedIn() throws Exception {
        byte[] apk = bytes(MB, 5);
        assertTrue(folder.mkdirs());
        Files.write(part().toPath(), bytes(700_000, 6));
        String path = download(new Node(apk), ACCEPTS);
        assertArrayEquals(apk, Files.readAllBytes(new File(path).toPath()));
    }

    @Test
    public void aRefusedBuildIsDeleted() throws Exception {
        try {
            download(new Node(bytes(MB, 7)), apk -> {
                throw new ResumableDownload.Refused("UPDATE_WRONG_SIGNER", "Signed by someone else");
            });
            fail("The build was taken");
        } catch (ResumableDownload.Refused refused) {
            assertEquals("UPDATE_WRONG_SIGNER", refused.code);
        }
        assertEquals(0, folder.listFiles().length);
    }

    @Test
    public void nothingIsLeftOfADownloadThatNeverBegan() throws Exception {
        UpdateFile target = new UpdateFile(folder, BUILD, ACCEPTS);
        // What a killed process leaves stays too, so there is nothing to clear up later.
        assertNull(target.unfinished());
        target.discard();
        assertEquals(0, folder.listFiles().length);
    }

    @Test
    public void onlyTheFilesOfOneBuildStay() throws Exception {
        assertTrue(folder.mkdirs());
        File finished = UpdateFile.finished(folder, BUILD);
        File other = UpdateFile.finished(folder, "GO 3.0 v0.0.21");
        File otherPart = new File(folder, "GO_3.0_v0.0.21.part");
        // From before the files were named after the build.
        File old = new File(folder, "GO_3.0_v0.0.20.apk");
        for (File file : Arrays.asList(finished, part(), other, otherPart, old)) {
            Files.write(file.toPath(), new byte[] {1});
        }
        UpdateFile.removeOthers(folder, BUILD);
        assertTrue(finished.exists());
        assertTrue(part().exists());
        assertFalse(other.exists());
        assertFalse(otherPart.exists());
        assertFalse(old.exists());
        UpdateFile.removeOthers(folder, "");
        assertEquals(0, folder.listFiles().length);
        UpdateFile.removeOthers(new File(folder, "missing"), "");
    }

    @Test
    public void aFileBeingWrittenIsNotRemoved() throws Exception {
        UpdateFile target = new UpdateFile(folder, BUILD, ACCEPTS);
        UpdateFile.removeOthers(folder, "GO 3.0 v0.0.23");
        assertTrue(part().exists());
        target.discard();
    }

    @Test(timeout = 20_000)
    public void aSecondDownloadWaitsUntilTheFirstLetGo() throws Exception {
        UpdateFile first = new UpdateFile(folder, BUILD, ACCEPTS);
        List<Throwable> trouble = new ArrayList<>();
        Thread second = new Thread(() -> {
            try {
                new UpdateFile(folder, BUILD, ACCEPTS).discard();
            } catch (IOException | RuntimeException e) {
                trouble.add(e);
            }
        });
        second.start();
        second.join(300);
        assertTrue("The second one did not wait", second.isAlive());
        first.write(new byte[] {1, 2, 3}, 0, 3);
        first.discard();
        second.join();
        assertTrue(trouble.toString(), trouble.isEmpty());
        assertEquals(3, part().length());
    }
}
