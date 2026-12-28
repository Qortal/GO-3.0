package com.github.Qortal.qortalMobile;

import java.io.File;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InterruptedIOException;
import java.io.RandomAccessFile;
import java.util.HashSet;
import java.util.Set;

/**
 * A build of GO being downloaded ({@link AppUpdatePlugin}), named after its
 * QDN identifier. What is saved of it stays when the download ends early, and
 * the next one goes on from there; the finished file stays until another build
 * is downloaded or this one runs. No Android types.
 */
final class UpdateFile implements DownloadTarget {
    private static final String FILE = ".apk";
    private static final String PART = ".part";
    /** For a download that was cancelled to let go of its file. */
    private static final long LET_GO_WITHIN_MS = 30_000L;

    /** Throws {@link ResumableDownload.Refused} for a file GO does not install. */
    interface Check {
        void check(File apk) throws ResumableDownload.Refused;
    }

    /** The parts being written to. Guarded by itself. */
    private static final Set<File> writing = new HashSet<>();

    private final File file;
    private final File part;
    private final Check check;
    private final FileOutputStream out;
    private boolean published;

    /** @param folder is made when it is not there */
    UpdateFile(File folder, String build, Check check) throws IOException {
        this.file = finished(folder, build);
        this.part = part(folder, build);
        this.check = check;
        if (!folder.isDirectory() && !folder.mkdirs() && !folder.isDirectory()) {
            throw new IOException("Could not create the update folder");
        }
        startWriting(part);
        try {
            this.out = new FileOutputStream(part, true);
        } catch (IOException e) {
            stopWriting(part);
            throw e;
        }
    }

    /** The complete file of {@code build}; it exists only once every byte is in. */
    static File finished(File folder, String build) {
        return new File(folder, AppUpdatePolicy.safeFileName(build) + FILE);
    }

    private static File part(File folder, String build) {
        return new File(folder, AppUpdatePolicy.safeFileName(build) + PART);
    }

    /** Empties the folder, except for what is there of {@code build}; "" keeps nothing. */
    static void removeOthers(File folder, String build) {
        File[] files = folder.listFiles();
        if (files == null) return;
        boolean keepsOne = build != null && !build.isEmpty();
        for (File other : files) {
            if (keepsOne && other.equals(finished(folder, build))) continue;
            if (keepsOne && other.equals(part(folder, build))) continue;
            synchronized (writing) {
                if (writing.contains(other)) continue;
            }
            //noinspection ResultOfMethodCallIgnored
            other.delete();
        }
    }

    /** Two downloads writing to one part would spoil it. */
    private static void startWriting(File part) throws IOException {
        long until = System.nanoTime() + LET_GO_WITHIN_MS * 1_000_000L;
        synchronized (writing) {
            while (writing.contains(part)) {
                long leftMs = (until - System.nanoTime()) / 1_000_000L;
                if (leftMs <= 0) throw new IOException("Another download still writes the update");
                try {
                    writing.wait(leftMs);
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    throw new InterruptedIOException();
                }
            }
            writing.add(part);
        }
    }

    private static void stopWriting(File part) {
        synchronized (writing) {
            writing.remove(part);
            writing.notifyAll();
        }
    }

    @Override
    public String unfinished() {
        return null;
    }

    @Override
    public void handOver(ResumableDownload download) throws IOException {
        long saved = part.length();
        if (saved == 0) return;
        byte[] first = new byte[(int) Math.min(saved, DownloadResumePolicy.SEAM_BYTES)];
        byte[] last = new byte[first.length];
        try (RandomAccessFile in = new RandomAccessFile(part, "r")) {
            in.readFully(first);
            in.seek(saved - last.length);
            in.readFully(last);
        }
        download.goOnFrom(saved, first, last);
    }

    @Override
    public void write(byte[] buffer, int offset, int length) throws IOException {
        out.write(buffer, offset, length);
    }

    @Override
    public void restart() throws IOException {
        out.getChannel().truncate(0);
    }

    /** A file that is refused is deleted: the next download starts anew. */
    @Override
    public String publish() throws IOException {
        out.close();
        if (!part.renameTo(file)) throw new IOException("Could not name the update");
        published = true;
        try {
            check.check(file);
        } catch (ResumableDownload.Refused refused) {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
            throw refused;
        }
        return file.getAbsolutePath();
    }

    @Override
    public void discard() {
        try {
            out.close();
        } catch (IOException ignored) {
            /* what was written is there */
        }
        // Nothing to go on from.
        //noinspection ResultOfMethodCallIgnored
        if (!published && part.length() == 0) part.delete();
        stopWriting(part);
    }
}
