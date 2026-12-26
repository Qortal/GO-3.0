package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import android.content.Intent;

import org.junit.Test;

public class LaunchIntentPolicyTest {
    @Test
    public void aFreshStartKeepsItsLink() {
        assertFalse(LaunchIntentPolicy.isReplay(false, 0));
        assertFalse(LaunchIntentPolicy.isReplay(
            false,
            Intent.FLAG_ACTIVITY_NEW_TASK
                | Intent.FLAG_ACTIVITY_SINGLE_TOP
                | Intent.FLAG_ACTIVITY_CLEAR_TOP
                | Intent.FLAG_GRANT_READ_URI_PERMISSION
        ));
    }

    @Test
    public void aRestoredGoDoesNotUseTheOldLinkAgain() {
        assertTrue(LaunchIntentPolicy.isReplay(true, 0));
        assertTrue(LaunchIntentPolicy.isReplay(true, Intent.FLAG_ACTIVITY_NEW_TASK));
    }

    @Test
    public void recentsDoesNotUseTheOldLinkAgain() {
        assertTrue(LaunchIntentPolicy.isReplay(
            false,
            Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY
        ));
    }
}
