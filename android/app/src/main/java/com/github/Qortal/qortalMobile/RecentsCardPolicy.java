package com.github.Qortal.qortalMobile;

import android.content.ComponentName;
import android.content.Intent;

/**
 * Whose card was swiped out of Android's list of open apps: GO's own, or that
 * of an app in a window of its own. Android tells GO's services about both.
 */
final class RecentsCardPolicy {
    /** The window an app opens in. */
    static final String APP_WINDOW = "com.github.Qortal.qortalMobile.AppWindowActivity";

    private RecentsCardPolicy() {}

    /** {@code rootIntent}: what Android hands Service.onTaskRemoved. */
    static boolean isAppsCard(Intent rootIntent) {
        ComponentName root = rootIntent == null ? null : rootIntent.getComponent();
        return isAppWindow(root == null ? null : root.getClassName());
    }

    /**
     * Any card not known to be an app's counts as GO's, also when Android
     * doesn't say: without GO's page nobody could end a call, or the
     * connection, that went on. Free of Android calls, so the JVM tests can
     * check it.
     */
    static boolean isAppWindow(String rootClass) {
        return APP_WINDOW.equals(rootClass);
    }
}
