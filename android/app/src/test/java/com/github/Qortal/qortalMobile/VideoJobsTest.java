package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertSame;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class VideoJobsTest {
    @Test
    public void aSecondJobWaitsWhileTheFirstRuns() {
        VideoJobs<String> jobs = new VideoJobs<>();
        VideoJobs.Job<String> first = jobs.start("first", "a");
        assertNotNull(first);
        assertTrue(jobs.isBusy());
        assertNull(jobs.start("second", "b"));
        assertTrue(jobs.isCurrent(first));
    }

    @Test
    public void changingTheQualityStartsAgainWhileTheOldWorkerFinishes() {
        VideoJobs<String> jobs = new VideoJobs<>();
        VideoJobs.Job<String> old = jobs.start("recommended", "a");
        assertSame(old, jobs.cancelRunning());

        // The old worker has not left yet; the new job is taken all the same.
        VideoJobs.Job<String> next = jobs.start("smaller", "b");
        assertNotNull(next);
        assertEquals("smaller", next.call);
        assertEquals("b", next.id);

        // The old worker's late "canceled" answers its own call only, and
        // its progress and notification no longer count.
        assertTrue(old.settle());
        assertFalse(jobs.isCurrent(old));
        assertTrue(jobs.isCurrent(next));
        assertFalse(next.isCancelled());
        assertTrue(next.settle());
    }

    @Test
    public void aDelayedCancelNeverReachesTheNextJob() {
        VideoJobs<String> jobs = new VideoJobs<>();
        VideoJobs.Job<String> old = jobs.start("old", "a");
        VideoJobs.Job<String> target = jobs.cancelRunning();
        jobs.finish(old);
        VideoJobs.Job<String> next = jobs.start("new", "b");

        // What the 400 ms timer settles is the job it was set for.
        assertSame(old, target);
        assertTrue(target.settle());
        assertFalse(target.settle());
        assertTrue(next.settle());
    }

    @Test
    public void cancelWithNothingRunningCancelsNothing() {
        VideoJobs<String> jobs = new VideoJobs<>();
        assertNull(jobs.cancelRunning());

        // A finished job (Keep as is, or ready) is not cancelled again, so
        // no delayed "canceled" is waiting for the next job's call.
        VideoJobs.Job<String> done = jobs.start("done", "a");
        jobs.finish(done);
        assertNull(jobs.cancelRunning());
        assertFalse(done.isCancelled());
        assertFalse(jobs.isBusy());
    }

    @Test
    public void aCallIsAnsweredOnce() {
        VideoJobs<String> jobs = new VideoJobs<>();
        VideoJobs.Job<String> job = jobs.start("call", null);
        assertEquals("", job.id);
        assertTrue(job.settle());
        assertFalse(job.settle());
    }
}
