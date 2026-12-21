package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertEquals;

import android.content.pm.ActivityInfo;

import org.junit.Test;

public class FullscreenOrientationPolicyTest {

    @Test
    public void portraitVideoStaysUpright() {
        assertEquals(
            ActivityInfo.SCREEN_ORIENTATION_SENSOR_PORTRAIT,
            FullscreenOrientationPolicy.orientationFor("portrait"));
    }

    @Test
    public void everythingElseTurnsSideways() {
        int landscape = ActivityInfo.SCREEN_ORIENTATION_SENSOR_LANDSCAPE;
        assertEquals(landscape, FullscreenOrientationPolicy.orientationFor("landscape"));
        assertEquals(landscape, FullscreenOrientationPolicy.orientationFor(""));
        assertEquals(landscape, FullscreenOrientationPolicy.orientationFor(null));
        assertEquals(landscape, FullscreenOrientationPolicy.orientationFor("PORTRAIT"));
    }

    @Test
    public void onlyKnownShapesAreKept() {
        assertEquals("portrait", FullscreenOrientationPolicy.cleanShape("portrait"));
        assertEquals("landscape", FullscreenOrientationPolicy.cleanShape("landscape"));
        assertEquals("", FullscreenOrientationPolicy.cleanShape("any"));
        assertEquals("", FullscreenOrientationPolicy.cleanShape(null));
    }

    @Test
    public void anOldHintNoLongerCounts() {
        long t = 100_000;
        assertEquals("portrait", FullscreenOrientationPolicy.freshShape("portrait", t, t));
        assertEquals("portrait", FullscreenOrientationPolicy.freshShape(
            "portrait", t, t + FullscreenOrientationPolicy.HINT_MAX_AGE_MS));
        assertEquals("", FullscreenOrientationPolicy.freshShape(
            "portrait", t, t + FullscreenOrientationPolicy.HINT_MAX_AGE_MS + 1));
        // A clock that went back (or a hint from the future) is not trusted.
        assertEquals("", FullscreenOrientationPolicy.freshShape("portrait", t, t - 1));
        assertEquals("", FullscreenOrientationPolicy.freshShape("sideways", t, t));
    }
}
