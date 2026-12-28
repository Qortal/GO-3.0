package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** A file being saved, in KeepAlivePolicy. */
public class KeepAlivePolicyDownloadTest {
    private static final long HOUR = 60L * 60_000L;

    /** GO off screen for ten minutes, on battery, mode off: nothing keeps the page. */
    private static KeepAlivePolicy.Inputs offScreen() {
        KeepAlivePolicy.Inputs in = new KeepAlivePolicy.Inputs();
        in.mode = KeepAlivePolicy.MODE_OFF;
        in.activityStopped = true;
        in.stoppedAtMs = 1_000L;
        in.nowMs = in.stoppedAtMs + 600_000L;
        in.sessionActive = true;
        in.pageAttached = true;
        in.sdkInt = 35;
        return in;
    }

    @Test
    public void aSaveKeepsThePageInEveryMode() {
        for (String mode : new String[] {
            KeepAlivePolicy.MODE_OFF, KeepAlivePolicy.MODE_CHARGING, KeepAlivePolicy.MODE_ALWAYS,
        }) {
            KeepAlivePolicy.Inputs in = offScreen();
            in.mode = mode;
            in.downloadHold = true;
            assertTrue(mode, KeepAlivePolicy.shouldKeepVisible(in));
            // Also after GO paused its connection, and signed out.
            in.suspended = true;
            in.sessionActive = false;
            assertTrue(mode, KeepAlivePolicy.shouldKeepVisible(in));
        }
        assertFalse(KeepAlivePolicy.shouldKeepVisible(offScreen()));
    }

    @Test
    public void aSaveThatWaitsForANetworkLetsThePageSleep() {
        KeepAlivePolicy.Inputs in = offScreen();
        in.downloadsPending = true;
        assertFalse(KeepAlivePolicy.shouldKeepVisible(in));
        assertFalse(KeepAlivePolicy.shouldHoldWakeLock(in));
    }

    @Test
    public void withoutAPageThereIsNothingToKeep() {
        KeepAlivePolicy.Inputs in = offScreen();
        in.downloadHold = true;
        in.pageAttached = false;
        assertFalse(KeepAlivePolicy.shouldKeepVisible(in));
    }

    @Test
    public void theBatteryPauseWaitsForAnUnfinishedDownload() {
        KeepAlivePolicy.Inputs in = offScreen();
        in.nowMs = in.stoppedAtMs + 7 * HOUR;
        assertTrue(KeepAlivePolicy.shouldPauseOnBattery(in));
        in.downloadsPending = true;
        assertFalse(KeepAlivePolicy.shouldPauseOnBattery(in));
    }
}
