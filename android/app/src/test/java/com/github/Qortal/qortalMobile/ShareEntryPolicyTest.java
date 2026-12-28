package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;

import android.content.Intent;

import org.junit.Test;

public class ShareEntryPolicyTest {
    private static final String PKG = "com.github.Qortal.qortalMobile";

    @Test
    public void aTappedZipGoesToDevMode() {
        assertEquals(
            ShareReceiverPlugin.TARGET_DEV_ZIP,
            ShareEntryPolicy.target(PKG + ".DevZipOpenActivity", Intent.ACTION_VIEW));
        assertFalse(ShareEntryPolicy.isChatTarget(ShareReceiverPlugin.TARGET_DEV_ZIP));
    }

    @Test
    public void eachEntryTakesOnlyItsOwnAction() {
        assertNull(ShareEntryPolicy.target(PKG + ".DevZipOpenActivity", Intent.ACTION_SEND));
        assertNull(ShareEntryPolicy.target(PKG + ".GroupsShareActivity", Intent.ACTION_VIEW));
        assertNull(ShareEntryPolicy.target(PKG + ".TorqShareActivity", Intent.ACTION_VIEW));
        assertNull(ShareEntryPolicy.target(PKG + ".TorqShareActivity", null));
    }

    @Test
    public void sharesGoWhereTheyWent() {
        assertEquals(
            ShareReceiverPlugin.TARGET_CHATS_GROUPS,
            ShareEntryPolicy.target(PKG + ".GroupsShareActivity", Intent.ACTION_SEND));
        assertEquals(
            ShareReceiverPlugin.TARGET_CHATS_DIRECTS,
            ShareEntryPolicy.target(PKG + ".DirectsShareActivity", Intent.ACTION_SEND_MULTIPLE));
        assertEquals(
            ShareReceiverPlugin.TARGET_CHATS_SELF,
            ShareEntryPolicy.target(PKG + ".SelfShareActivity", Intent.ACTION_SEND));
        assertEquals(
            ShareReceiverPlugin.TARGET_REV,
            ShareEntryPolicy.target(PKG + ".TorqRevShareActivity", Intent.ACTION_SEND));
        assertEquals(
            ShareReceiverPlugin.TARGET_COMPOSER,
            ShareEntryPolicy.target(PKG + ".TorqShareActivity", Intent.ACTION_SEND));
        assertEquals(
            ShareReceiverPlugin.TARGET_COMPOSER,
            ShareEntryPolicy.target(null, Intent.ACTION_SEND));
    }

    @Test
    public void aZipWithoutANameIsNamedAfterItsAddress() {
        assertEquals("my-app.zip", ShareEntryPolicy.zipName("my-app.zip"));
        assertEquals("my-app.ZIP", ShareEntryPolicy.zipName("primary:Download/my-app.ZIP"));
        assertEquals("app.zip", ShareEntryPolicy.zipName("1000042"));
        assertEquals("app.zip", ShareEntryPolicy.zipName(".zip"));
        assertEquals("app.zip", ShareEntryPolicy.zipName(null));
    }
}
