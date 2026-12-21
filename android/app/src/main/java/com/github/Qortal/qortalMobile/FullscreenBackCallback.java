package com.github.Qortal.qortalMobile;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.OnBackPressedDispatcher;
import androidx.lifecycle.LifecycleOwner;

/**
 * Back while a video is full screen: it closes the full screen.
 *
 * The callback is tied to the activity's lifecycle, as Capacitor's own Back
 * callback is. The dispatcher takes such callbacks out when the activity
 * stops and puts them back, in the order they were first added, when it
 * starts, and Back goes to the newest one. A callback added without a
 * lifecycle stays where it is, so after GO stopped and started again (screen
 * off and on, Home and back) Capacitor's callback was newer and took Back:
 * the video stayed full screen and Back went to GO's page instead.
 */
final class FullscreenBackCallback {

    private FullscreenBackCallback() {}

    /** Adds the callback; {@link OnBackPressedCallback#remove()} takes it out again. */
    static OnBackPressedCallback add(
        OnBackPressedDispatcher dispatcher,
        LifecycleOwner owner,
        Runnable exitFullscreen
    ) {
        OnBackPressedCallback callback = new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                exitFullscreen.run();
            }
        };
        dispatcher.addCallback(owner, callback);
        return callback;
    }
}
