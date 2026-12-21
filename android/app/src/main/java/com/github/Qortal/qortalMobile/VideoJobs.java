package com.github.Qortal.qortalMobile;

import java.util.concurrent.Future;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * The jobs of VideoCompressPlugin: which one owns the progress events and
 * the notification, and that each one answers only its own call, once.
 *
 * Jobs run one after another on one worker thread. A cancelled job's worker
 * can still be on its way out when the next job is accepted (changing the
 * quality cancels and starts again at once); its late "canceled" must reach
 * neither the next job's call nor the next job's progress. Pure Java, for
 * JUnit.
 *
 * @param <C> the plugin call a job answers
 */
final class VideoJobs<C> {

    static final class Job<C> {
        final C call;
        /** The page's id for this job, sent back with its progress. */
        final String id;
        private final AtomicBoolean cancelled = new AtomicBoolean(false);
        private final AtomicBoolean settled = new AtomicBoolean(false);
        private volatile boolean finished;
        /** The running transcode, for Cancel. */
        volatile Future<?> transcoder;
        /** The file the running attempt writes, null when none. */
        volatile String outputPath;
        /** When the running attempt started, for the time left. */
        volatile long attemptStartedAt;
        /** The last percent sent, so small steps are not. */
        final AtomicInteger lastProgress = new AtomicInteger(-1);

        Job(C call, String id) {
            this.call = call;
            this.id = id == null ? "" : id;
        }

        boolean isCancelled() {
            return cancelled.get();
        }

        boolean isFinished() {
            return finished;
        }

        /** True the first time only: whoever gets it answers the call. */
        boolean settle() {
            return settled.compareAndSet(false, true);
        }
    }

    private Job<C> current;

    /** A job runs that was not cancelled: a new one must not start. */
    synchronized boolean isBusy() {
        return current != null && !current.finished && !current.cancelled.get();
    }

    /**
     * A new job, from now on the one whose progress counts; null while
     * another one runs that was not cancelled. A cancelled one may still be
     * finishing: the new job waits behind it on the worker thread.
     */
    synchronized Job<C> start(C call, String id) {
        if (isBusy()) return null;
        current = new Job<>(call, id);
        return current;
    }

    /** Whether this job's progress and notification still count. */
    synchronized boolean isCurrent(Job<C> job) {
        return job != null && job == current;
    }

    /** Cancels the job that runs; null when none does. */
    synchronized Job<C> cancelRunning() {
        Job<C> job = current;
        if (job == null || job.finished) return null;
        job.cancelled.set(true);
        return job;
    }

    /** The job's worker has left. */
    synchronized void finish(Job<C> job) {
        if (job != null) job.finished = true;
    }
}
