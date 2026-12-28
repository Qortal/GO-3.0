package com.github.Qortal.qortalMobile;

import android.content.Intent;

/**
 * Which way something from another app came in: the entry of the share sheet
 * or of the "Open with" list that was tapped, after the activity-alias it
 * belongs to. Free of Android calls (the actions are constants), so the JVM
 * tests can check it.
 */
final class ShareEntryPolicy {
    private ShareEntryPolicy() {}

    /** ShareReceiverPlugin's target, or null for an action the entry does not take. */
    static String target(String alias, String action) {
        String name = alias == null ? "" : alias;
        if (name.endsWith(".DevZipOpenActivity")) {
            // A zip tapped somewhere is opened, never shared.
            return Intent.ACTION_VIEW.equals(action) ? ShareReceiverPlugin.TARGET_DEV_ZIP : null;
        }
        if (!Intent.ACTION_SEND.equals(action) && !Intent.ACTION_SEND_MULTIPLE.equals(action)) {
            return null;
        }
        if (name.endsWith(".GroupsShareActivity")) return ShareReceiverPlugin.TARGET_CHATS_GROUPS;
        if (name.endsWith(".DirectsShareActivity")) return ShareReceiverPlugin.TARGET_CHATS_DIRECTS;
        if (name.endsWith(".SelfShareActivity")) return ShareReceiverPlugin.TARGET_CHATS_SELF;
        if (name.endsWith(".TorqRevShareActivity")) return ShareReceiverPlugin.TARGET_REV;
        return ShareReceiverPlugin.TARGET_COMPOSER;
    }

    /** Shares into a group or a DM, as opposed to the composer, a Rev or Dev Mode. */
    static boolean isChatTarget(String target) {
        return !ShareReceiverPlugin.TARGET_COMPOSER.equals(target)
            && !ShareReceiverPlugin.TARGET_REV.equals(target)
            && !ShareReceiverPlugin.TARGET_DEV_ZIP.equals(target);
    }

    /**
     * The name of a zip whose app gives none: the end of its address when
     * that is a file name, else "app.zip".
     */
    static String zipName(String lastPathSegment) {
        String name = lastPathSegment == null ? "" : lastPathSegment;
        name = name.substring(Math.max(name.lastIndexOf('/'), name.lastIndexOf(':')) + 1).trim();
        return name.length() > 4 && name.toLowerCase(java.util.Locale.ROOT).endsWith(".zip")
            ? name
            : "app.zip";
    }
}
