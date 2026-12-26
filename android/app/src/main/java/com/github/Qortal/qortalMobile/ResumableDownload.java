package com.github.Qortal.qortalMobile;

import java.io.IOException;

/**
 * One file on its way from a node to the phone, through breaks of the
 * connection: it waits for a network, asks for the rest and goes on from the
 * byte it reached. The rules are {@link DownloadResumePolicy}. No Android
 * types: the network, the file and the clock come from outside, so the JVM
 * unit tests can break them at will.
 *
 * <p>{@link #run} belongs to one worker thread; {@link #cancel} and
 * {@link #reconnect} may come from any other.
 */
final class ResumableDownload {

    interface Source {
        /**
         * Asks for the bytes {@code from} to {@code to}, both included; a
         * negative {@code to} means up to the end.
         *
         * @throws NodeError for an answer that cannot be the file
         */
        Answer open(long from, long to, int readTimeoutMs) throws IOException;

        /** Breaks off what is open or being opened; the next request is made as usual. */
        void drop();

        /** As {@link #drop}, and refuses every later request. */
        void shutDown();
    }

    interface Answer {
        int status();

        /** The Content-Range header, or null. */
        String contentRange();

        /** Length of the body, or -1 when the answer does not say. */
        long contentLength();

        /** As InputStream.read: -1 at the end of the body. */
        int read(byte[] buffer, int offset, int length) throws IOException;

        void close();
    }

    interface Target {
        void write(byte[] buffer, int offset, int length) throws IOException;

        /** Empties the file, to write it from its first byte again. */
        void restart() throws IOException;
    }

    interface Link {
        /** A clock that also counts the time the phone sleeps. */
        long now();

        boolean online();

        /** How often there was a reason so far to try at once: a network came up, or GO was opened. */
        int nudges();

        /**
         * Waits for {@code ms}, or less: until there is another reason than the
         * {@code seenNudges}, or {@link #endWaits}.
         */
        void await(long ms, int seenNudges) throws InterruptedException;

        /** Ends the wait that is on, and every later one at once. */
        void endWaits();
    }

    interface Listener {
        /** Bytes are asked for, coming in or soon asked for again: the phone must not sleep. */
        void onBusy(int upToMs);

        /** A long wait: the phone may sleep, whatever {@link #onBusy} said before. */
        void onResting();

        /** {@code total} is 0 when the node did not say how big the file is. */
        void onProgress(long written, long total);

        /** The connection is gone and the save waits for it, or it goes on again. */
        void onWaiting(boolean waiting, long written, long total);
    }

    enum Reason { CANCELLED, NO_CONNECTION, NODE_ERROR, FILE_CHANGED, STORAGE, REFUSED }

    /** The save ended without its file. */
    static final class Failure extends Exception {
        private static final long serialVersionUID = 1L;
        final Reason reason;
        /** HTTP status for {@link Reason#NODE_ERROR}, else 0. */
        final int status;

        Failure(Reason reason, int status, Throwable cause) {
            super(cause == null ? reason.name() : cause.getMessage(), cause);
            this.reason = reason;
            this.status = status;
        }
    }

    /** There was an answer, but not one with the file. */
    static final class NodeError extends IOException {
        private static final long serialVersionUID = 1L;
        final int status;

        NodeError(int status, String message) {
            super(message);
            this.status = status;
        }

        NodeError(int status) {
            this(status, "HTTP " + status + " from node");
        }
    }

    /** The node was not reached: there is no way to it, or something else answered. */
    static final class OutOfReach extends IOException {
        private static final long serialVersionUID = 1L;

        OutOfReach(IOException cause) {
            super(cause.getMessage(), cause);
        }
    }

    /** GO itself does not take this file, or not from this address: asking again changes nothing. */
    static final class Refused extends IOException {
        private static final long serialVersionUID = 1L;
        /** Tells the page why. */
        final String code;

        Refused(String code, String message) {
            super(message);
            this.code = code;
        }
    }

    /** What is known of the file beforehand, and how long the download may wait for it. */
    static final class Terms {
        /**
         * The node said that it has the whole file. Else an error it gives
         * before any byte is told at once: the caller knows what to do then.
         */
        final boolean nodeHasFile;
        /** The least the file can have, by the node's count of its pieces; -1 when not known. */
        final long atLeastBytes;
        /** Given up after this long without a byte. */
        final long patienceMs;

        Terms(boolean nodeHasFile, long atLeastBytes, long patienceMs) {
            this.nodeHasFile = nodeHasFile;
            this.atLeastBytes = atLeastBytes;
            this.patienceMs = patienceMs;
        }
    }

    private static final int BUFFER_BYTES = 64 * 1024;
    /** While bytes come in, the phone is kept awake for this long after each. */
    private static final int BUSY_AFTER_BYTES_MS = 90_000;

    private final Source source;
    private final Target target;
    private final Link link;
    private final Listener listener;
    private final Terms terms;
    private volatile boolean cancelled;

    private final byte[] buffer = new byte[BUFFER_BYTES];
    /** The first bytes of the file, to recognise it by. */
    private final byte[] head = new byte[DownloadResumePolicy.SEAM_BYTES];
    /** The last bytes saved, to compare at the seam. */
    private final byte[] tail = new byte[DownloadResumePolicy.SEAM_BYTES];
    private long written;
    /** Size of the file by the last answer, or -1. */
    private long total = -1;
    private long totalSince;
    /** The node has given this file's bytes before, and has done so in parts. */
    private boolean answered;
    private boolean givesParts;
    /** Something went wrong or changed on the way: the node is given more time. */
    private boolean troubled;
    /** The connection broke, and the saved bytes were not compared since. */
    private boolean broke;
    /** The file got longer on the way: the node was still unpacking it. */
    private boolean grew;
    private int startOvers;
    private long lastByteAt;
    /** Since when nothing happened: no byte or other good answer, and no nudge. */
    private long quietSince;
    /** The phone may sleep; tries are made while it is awake anyway. */
    private boolean resting;
    private long onlineSince = -1;
    private long errorsSince = -1;
    private long shorterTotal = -1;
    /** When the file was first seen shorter, and when with that size. */
    private long shorterFrom = -1;
    private long shorterSince;
    private boolean waiting;

    ResumableDownload(Source source, Target target, Link link, Listener listener, Terms terms) {
        this.source = source;
        this.target = target;
        this.link = link;
        this.listener = listener;
        this.terms = terms;
    }

    /**
     * Before {@link #run}: the target holds {@code saved} bytes of the file from
     * an earlier download. They are compared with the node's before more is added.
     *
     * @param first the first {@link DownloadResumePolicy#SEAM_BYTES} of them, or all
     * @param last the same from their end
     */
    void goOnFrom(long saved, byte[] first, byte[] last) {
        written = saved;
        System.arraycopy(first, 0, head, 0, first.length);
        System.arraycopy(last, 0, tail, 0, last.length);
        broke = true;
    }

    /** Ends the save; {@link #run} then throws {@link Reason#CANCELLED}. */
    void cancel() {
        cancelled = true;
        source.shutDown();
        link.endWaits();
    }

    boolean isCancelled() {
        return cancelled;
    }

    /** The network was replaced or lost: a request on the old one is of no use. */
    void reconnect() {
        source.drop();
    }

    /**
     * Downloads the file into the target and returns its size. Does not
     * return before the file is complete or lost for good.
     */
    long run() throws Failure {
        lastByteAt = link.now();
        quietSince = lastByteAt;
        int failures = 0;
        try {
            while (true) {
                failIfCancelled();
                noteOnline();
                int nudges = link.nudges();
                IOException error;
                try {
                    if (attempt()) return written;
                    failures = 0;
                    continue;
                } catch (Refused refused) {
                    throw new Failure(Reason.REFUSED, 0, refused);
                } catch (IOException broken) {
                    error = broken;
                }
                failIfCancelled();
                failures++;
                Failure hopeless = hopeless(error);
                if (allPiecesSaved() && (hopeless != null || error instanceof OutOfReach)) {
                    return written;
                }
                if (hopeless != null) throw hopeless;
                troubled = true;
                broke = true;
                boolean online = noteOnline();
                if (!online || failures > 1) setWaiting(true);
                long delay = DownloadResumePolicy.retryDelayMs(failures, online);
                resting = DownloadResumePolicy.rests(online, link.now() - quietSince);
                if (resting) listener.onResting();
                else listener.onBusy((int) delay + BUSY_AFTER_BYTES_MS);
                link.await(delay, nudges);
                if (link.nudges() != nudges) {
                    failures = 0;
                    quietSince = link.now();
                    stir();
                }
            }
        } catch (InterruptedException interrupted) {
            Thread.currentThread().interrupt();
            throw new Failure(Reason.CANCELLED, 0, interrupted);
        }
    }

    /**
     * One request, from the byte reached up to the end of the answer. Returns
     * true when the file is complete, false when there is more to ask.
     */
    private boolean attempt() throws IOException, InterruptedException, Failure {
        final long reached = written;
        final int seam = (int) Math.min(reached, tail.length);
        final long asked = reached - seam;
        int timeoutMs = answered
            ? DownloadResumePolicy.RESUMED_ANSWER_TIMEOUT_MS
            : DownloadResumePolicy.FIRST_ANSWER_TIMEOUT_MS;
        Answer answer = open(asked, DownloadResumePolicy.lastByteToAsk(asked, total), timeoutMs);
        try {
            DownloadResumePolicy.Reply reply = replyOf(answer);
            DownloadResumePolicy.Step step =
                DownloadResumePolicy.next(reply, asked, reached, total, givesParts, broke);
            if (step != DownloadResumePolicy.Step.NODE_ERROR) stir();
            if (step != DownloadResumePolicy.Step.SHORTER) shorterFrom = -1;
            switch (step) {
                case NODE_ERROR:
                    throw new NodeError(reply.status);
                case COMPLETE:
                    return true;
                case SHORTER:
                    answer.close();
                    waitForLongerFile(reply.total);
                    return false;
                case START_OVER:
                    startOver();
                    return false;
                case START_OVER_HERE:
                    startOver();
                    break;
                case CHECK_START:
                case GO_ON:
                default:
                    boolean sameFile =
                        (step != DownloadResumePolicy.Step.CHECK_START || startsTheSame())
                        && matches(answer, tail, seam);
                    if (!sameFile) {
                        startOver();
                        return false;
                    }
                    broke = false;
                    break;
            }
            accept(reply);
            copy(answer);
        } finally {
            answer.close();
        }

        if (total < 0) return true; // Its end is all the node tells of the size.
        if (written < total) {
            troubled = true;
            if (written == reached) throw new IOException("The answer ended early");
            return false;
        }
        long settle = DownloadResumePolicy.settleMs(total, sizeInDoubt(), troubled)
            - (link.now() - totalSince);
        // Complete once an answer had nothing to add to a size that stands.
        if (reached == total && settle <= 0) {
            if (!isCut()) return true;
            waitForTheRest();
            return false;
        }
        // A file that still grows is fetched as it comes.
        if (settle > 0) pause(Math.min(settle, DownloadResumePolicy.SETTLE_MS));
        return false;
    }

    /** Whether the size the node gives may be that of a part, see {@link DownloadResumePolicy}. */
    private boolean sizeInDoubt() {
        // After a new start it is another version: the pieces were not counted for that one.
        if (grew || startOvers > 0) return true;
        return terms.atLeastBytes >= 0 ? total < terms.atLeastBytes : !terms.nodeHasFile;
    }

    /**
     * Whether the file is certainly longer than the node says: its pieces come
     * to more. It is still being unpacked, however long that stands still, or
     * the unpacking was broken off.
     */
    private boolean isCut() {
        return startOvers == 0 && total < terms.atLeastBytes;
    }

    private void waitForTheRest() throws InterruptedException, Failure {
        if (link.now() - lastByteAt >= DownloadResumePolicy.GIVE_UP_ON_NODE_MS) {
            throw new Failure(
                Reason.NODE_ERROR, 0, new IOException("The node has only a part of the file")
            );
        }
        pause(DownloadResumePolicy.DOUBTED_SETTLE_MS);
    }

    /**
     * Nothing is missing, by the node's own count. It is asked once more all
     * the same, but nobody waits for that when it is out of reach.
     */
    private boolean allPiecesSaved() {
        return written == total
            && terms.nodeHasFile
            && terms.atLeastBytes >= 0
            && !sizeInDoubt();
    }

    private Answer open(long from, long to, int timeoutMs) throws IOException, Failure {
        if (!resting) listener.onBusy(timeoutMs + BUSY_AFTER_BYTES_MS);
        Answer answer = source.open(from, to, timeoutMs);
        if (cancelled) {
            answer.close();
            failIfCancelled();
        }
        return answer;
    }

    private static DownloadResumePolicy.Reply replyOf(Answer answer) {
        return DownloadResumePolicy.read(
            answer.status(),
            answer.contentRange(),
            answer.contentLength()
        );
    }

    /** Whether the file at the node still begins with the bytes saved first. */
    private boolean startsTheSame() throws IOException, Failure {
        int length = (int) Math.min(written, head.length);
        Answer answer = open(0, length - 1, DownloadResumePolicy.RESUMED_ANSWER_TIMEOUT_MS);
        try {
            DownloadResumePolicy.Reply reply = replyOf(answer);
            // Asked only of a node that gives parts.
            if (reply.kind != DownloadResumePolicy.Kind.PART) throw new NodeError(reply.status);
            return reply.start == 0 && matches(answer, head, length);
        } finally {
            answer.close();
        }
    }

    /** Reads into {@link #buffer}; as long as bytes come, the phone stays awake. */
    private int read(Answer answer, long atMost) throws IOException {
        int read = answer.read(buffer, 0, (int) Math.min(buffer.length, atMost));
        if (read > 0) stir();
        return read;
    }

    /** Whether the answer's next {@code length} bytes are the expected ones. */
    private boolean matches(Answer answer, byte[] expected, int length) throws IOException {
        int compared = 0;
        while (compared < length) {
            int read = read(answer, length - compared);
            if (read < 0) throw new IOException("The answer ended early");
            for (int i = 0; i < read; i++) {
                if (buffer[i] != expected[compared + i]) return false;
            }
            compared += read;
        }
        return true;
    }

    /** The answer belongs to this file. */
    private void accept(DownloadResumePolicy.Reply reply) {
        answered = true;
        if (reply.kind == DownloadResumePolicy.Kind.PART) givesParts = true;
        errorsSince = -1;
        if (reply.total >= 0 && reply.total != total) {
            if (total >= 0) {
                troubled = true;
                grew |= reply.total > total;
            }
            total = reply.total;
            totalSince = link.now();
        }
        setWaiting(false);
    }

    private void copy(Answer answer) throws IOException, Failure {
        // Never past the size the node gave, whatever else it sends.
        long left = total >= 0 ? total - written : Long.MAX_VALUE;
        while (left > 0) {
            int read = read(answer, left);
            if (read < 0) return;
            failIfCancelled();
            if (read == 0) continue;
            save(read);
            left -= read;
        }
    }

    private void save(int length) throws Failure {
        try {
            target.write(buffer, 0, length);
        } catch (IOException full) {
            throw new Failure(Reason.STORAGE, 0, full);
        }
        if (written < head.length) {
            int room = (int) Math.min(length, head.length - written);
            System.arraycopy(buffer, 0, head, (int) written, room);
        }
        int kept = (int) Math.min(written, tail.length);
        if (length >= tail.length) {
            System.arraycopy(buffer, length - tail.length, tail, 0, tail.length);
        } else {
            int stays = Math.min(kept, tail.length - length);
            System.arraycopy(tail, kept - stays, tail, 0, stays);
            System.arraycopy(buffer, 0, tail, stays, length);
        }
        written += length;
        lastByteAt = link.now();
        quietSince = lastByteAt;
        listener.onProgress(written, Math.max(0, total));
    }

    private void startOver() throws Failure {
        if (++startOvers > DownloadResumePolicy.MAX_START_OVERS) {
            throw new Failure(Reason.FILE_CHANGED, 0, null);
        }
        troubled = true;
        try {
            target.restart();
        } catch (IOException e) {
            throw new Failure(Reason.STORAGE, 0, e);
        }
        broke = false;
        written = 0;
        total = -1;
    }

    /**
     * The node's file is shorter than what is saved: it unpacks it once more
     * (then it grows back), or has another one now (then its size stands).
     */
    private void waitForLongerFile(long size) throws InterruptedException, Failure {
        troubled = true;
        long now = link.now();
        if (shorterFrom < 0) shorterFrom = now;
        if (shorterFrom == now || size != shorterTotal) {
            shorterTotal = size;
            shorterSince = now;
        }
        if (now - shorterSince >= DownloadResumePolicy.DOUBTED_SETTLE_MS
            || now - shorterFrom >= DownloadResumePolicy.GIVE_UP_ON_NODE_MS) {
            shorterFrom = -1;
            startOver();
            return;
        }
        pause(DownloadResumePolicy.SETTLE_MS);
    }

    /** Why it makes no sense to ask again after {@code error}, or null. */
    private Failure hopeless(IOException error) {
        long now = link.now();
        if (error instanceof NodeError) {
            int status = ((NodeError) error).status;
            boolean mayPass = answered || (troubled && terms.nodeHasFile);
            if (errorsSince < 0) errorsSince = now;
            if (!mayPass || now - errorsSince >= DownloadResumePolicy.GIVE_UP_ON_NODE_MS) {
                return new Failure(Reason.NODE_ERROR, status, error);
            }
        } else {
            errorsSince = -1;
        }
        long onlineMs = onlineSince < 0 ? 0 : now - onlineSince;
        return DownloadResumePolicy.givesUpWaiting(
            answered, now - lastByteAt, onlineMs, terms.patienceMs
        ) ? new Failure(Reason.NO_CONNECTION, 0, error) : null;
    }

    /** Bytes come in, if only to compare them: the phone stays awake for them. */
    private void stir() {
        resting = false;
        listener.onBusy(BUSY_AFTER_BYTES_MS);
    }

    private boolean noteOnline() {
        boolean online = link.online();
        if (!online) onlineSince = -1;
        else if (onlineSince < 0) onlineSince = link.now();
        return online;
    }

    private void setWaiting(boolean next) {
        if (waiting == next) return;
        waiting = next;
        listener.onWaiting(next, written, Math.max(0, total));
    }

    /** A pause that only a cancel cuts short. */
    private void pause(long ms) throws InterruptedException, Failure {
        long until = link.now() + ms;
        for (long left = ms; left > 0; left = until - link.now()) {
            failIfCancelled();
            link.await(left, link.nudges());
        }
        failIfCancelled();
    }

    private void failIfCancelled() throws Failure {
        if (cancelled) throw new Failure(Reason.CANCELLED, 0, null);
    }
}
