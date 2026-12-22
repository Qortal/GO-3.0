package com.github.Qortal.qortalMobile;

import android.content.pm.ActivityInfo;

/**
 * Which way a phone turns for a full-screen video (QortalWebChromeClient).
 *
 * The page's watcher (go_media_watch.js) says what shape the video going full
 * screen has: "portrait" (taller than wide, e.g. filmed on a phone) or
 * "landscape". A portrait video stays upright; anything else, or no word from
 * the page, turns the phone sideways as before. Either way the sensor picks
 * which of the two sides, so the picture is never upside down.
 */
final class FullscreenOrientationPolicy {

    static final String PORTRAIT = "portrait";
    static final String LANDSCAPE = "landscape";

    /** A shape the page sent this long before full screen still counts. */
    static final long HINT_MAX_AGE_MS = 2000;

    private FullscreenOrientationPolicy() {}

    /** The page's word, or "" when it is not one GO knows. */
    static String cleanShape(String raw) {
        if (PORTRAIT.equals(raw)) return PORTRAIT;
        if (LANDSCAPE.equals(raw)) return LANDSCAPE;
        return "";
    }

    /**
     * The shape to use when full screen starts at {@code nowMs}: the page's
     * word if it came in the last {@link #HINT_MAX_AGE_MS}, else "".
     */
    static String freshShape(String shape, long hintAtMs, long nowMs) {
        String clean = cleanShape(shape);
        if (clean.isEmpty()) return "";
        long age = nowMs - hintAtMs;
        return age >= 0 && age <= HINT_MAX_AGE_MS ? clean : "";
    }

    static int orientationFor(String shape) {
        return PORTRAIT.equals(shape)
            ? ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT
            : ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
    }
}
