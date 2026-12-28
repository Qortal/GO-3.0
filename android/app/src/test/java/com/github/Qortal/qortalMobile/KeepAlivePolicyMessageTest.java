package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

/** A friend's message in KeepAlivePolicy (see KeepAlivePolicyTest for everything else). */
public class KeepAlivePolicyMessageTest {
    private static final long MIN = 60_000L;

    private static KeepAlivePolicy.Inputs onBattery(String mode) {
        KeepAlivePolicy.Inputs in = new KeepAlivePolicy.Inputs();
        in.mode = mode;
        in.activityStopped = true;
        in.stoppedAtMs = 100 * MIN;
        in.nowMs = in.stoppedAtMs + 10 * MIN;
        in.sessionActive = true;
        in.pageAttached = true;
        in.sdkInt = 28;
        return in;
    }

    @Test
    public void theFrozenPageRunsWhileAMessageIsFetched() {
        KeepAlivePolicy.Inputs in = onBattery("charging");
        assertFalse(KeepAlivePolicy.shouldKeepVisible(in));
        assertFalse(KeepAlivePolicy.shouldHoldWakeLock(in));
        in.messageWake = true;
        assertTrue(KeepAlivePolicy.shouldKeepVisible(in));
        assertTrue(KeepAlivePolicy.shouldHoldWakeLock(in));
    }

    /** "always" keeps the page visible on battery, but the CPU may sleep. */
    @Test
    public void inModeAlwaysTheCpuIsHeldToo() {
        KeepAlivePolicy.Inputs in = onBattery("always");
        assertTrue(KeepAlivePolicy.shouldKeepVisible(in));
        assertFalse(KeepAlivePolicy.shouldHoldWakeLock(in));
        in.messageWake = true;
        assertTrue(KeepAlivePolicy.shouldHoldWakeLock(in));
    }

    @Test
    public void modeOffPauseAndSignOutWin() {
        KeepAlivePolicy.Inputs off = onBattery("off");
        off.messageWake = true;
        assertFalse(KeepAlivePolicy.shouldKeepVisible(off));
        assertFalse(KeepAlivePolicy.shouldHoldWakeLock(off));
        KeepAlivePolicy.Inputs paused = onBattery("charging");
        paused.messageWake = true;
        paused.suspended = true;
        assertFalse(KeepAlivePolicy.shouldKeepVisible(paused));
        KeepAlivePolicy.Inputs signedOut = onBattery("charging");
        signedOut.messageWake = true;
        signedOut.sessionActive = false;
        assertFalse(KeepAlivePolicy.shouldKeepVisible(signedOut));
    }

    @Test
    public void aWakeIsNeededOffScreenOnBattery() {
        assertTrue(KeepAlivePolicy.messageNeedsWake(onBattery("charging")));
        assertTrue(KeepAlivePolicy.messageNeedsWake(onBattery("always")));
        assertFalse(KeepAlivePolicy.messageNeedsWake(onBattery("off")));
        assertFalse(KeepAlivePolicy.messageNeedsWake(null));
    }

    @Test
    public void noWakeWhenThePageRunsAnywayOrMayNot() {
        KeepAlivePolicy.Inputs onScreen = onBattery("charging");
        onScreen.activityStopped = false;
        assertFalse(KeepAlivePolicy.messageNeedsWake(onScreen));
        KeepAlivePolicy.Inputs charging = onBattery("charging");
        charging.charging = true;
        assertFalse(KeepAlivePolicy.messageNeedsWake(charging));
        KeepAlivePolicy.Inputs inCall = onBattery("charging");
        inCall.callActive = true;
        assertFalse(KeepAlivePolicy.messageNeedsWake(inCall));
        KeepAlivePolicy.Inputs paused = onBattery("charging");
        paused.suspended = true;
        assertFalse(KeepAlivePolicy.messageNeedsWake(paused));
        KeepAlivePolicy.Inputs signedOut = onBattery("charging");
        signedOut.sessionActive = false;
        assertFalse(KeepAlivePolicy.messageNeedsWake(signedOut));
        KeepAlivePolicy.Inputs noPage = onBattery("charging");
        noPage.pageAttached = false;
        assertFalse(KeepAlivePolicy.messageNeedsWake(noPage));
    }
}
