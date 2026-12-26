package com.github.Qortal.qortalMobile;

import android.content.Intent;

/**
 * Whether the intent GO starts with is new. Free of Android calls (the flag
 * is a constant), so the JVM tests can check it.
 */
final class LaunchIntentPolicy {
    private LaunchIntentPolicy() {}

    /**
     * Android starts a closed GO again with the intent that first opened it,
     * from Recents, from the icon (saved state) or after the page's process
     * died: a payment link, share or alert tap from before. A new tap comes
     * on its own, through onNewIntent.
     */
    static boolean isReplay(boolean hasSavedState, int intentFlags) {
        return hasSavedState
            || (intentFlags & Intent.FLAG_ACTIVITY_LAUNCHED_FROM_HISTORY) != 0;
    }
}
