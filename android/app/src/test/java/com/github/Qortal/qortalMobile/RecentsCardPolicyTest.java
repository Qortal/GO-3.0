package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class RecentsCardPolicyTest {
    private static final String PKG = "com.github.Qortal.qortalMobile";

    @Test
    public void anAppsWindowIsNotGo() {
        assertTrue(RecentsCardPolicy.isAppWindow(PKG + ".AppWindowActivity"));
    }

    @Test
    public void gosOwnCardIsGo() {
        assertFalse(RecentsCardPolicy.isAppWindow(PKG + ".MainActivity"));
        assertFalse(RecentsCardPolicy.isAppWindow(PKG + ".ShareTrampolineActivity"));
    }

    @Test
    public void aCardNobodyKnowsCountsAsGo() {
        assertFalse(RecentsCardPolicy.isAppWindow(null));
        assertFalse(RecentsCardPolicy.isAppWindow(""));
        assertFalse(RecentsCardPolicy.isAppWindow("AppWindowActivity"));
        assertFalse(RecentsCardPolicy.isAppWindow("org.example.AppWindowActivity"));
    }
}
