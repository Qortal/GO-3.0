package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertEquals;

import androidx.activity.OnBackPressedCallback;
import androidx.activity.OnBackPressedDispatcher;
import androidx.lifecycle.Lifecycle;
import androidx.lifecycle.LifecycleOwner;
import androidx.lifecycle.LifecycleRegistry;

import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

import org.junit.Before;
import org.junit.Test;

public class FullscreenBackCallbackTest {

    /** Stands in for GO's activity (no main-thread check). */
    private static final class Activity implements LifecycleOwner {
        final LifecycleRegistry lifecycle = LifecycleRegistry.createUnsafe(this);

        @Override
        public Lifecycle getLifecycle() {
            return lifecycle;
        }

        /** Screen off and on, or Home or Recents and back to GO. */
        void stopAndStart() {
            lifecycle.handleLifecycleEvent(Lifecycle.Event.ON_PAUSE);
            lifecycle.handleLifecycleEvent(Lifecycle.Event.ON_STOP);
            lifecycle.handleLifecycleEvent(Lifecycle.Event.ON_START);
            lifecycle.handleLifecycleEvent(Lifecycle.Event.ON_RESUME);
        }
    }

    private final List<String> calls = new ArrayList<>();
    private Activity activity;
    private OnBackPressedDispatcher dispatcher;
    private OnBackPressedCallback exitOnBack;

    @Before
    public void setUp() {
        activity = new Activity();
        activity.lifecycle.setCurrentState(Lifecycle.State.RESUMED);
        dispatcher = new OnBackPressedDispatcher(() -> calls.add("system"));
        // Capacitor's App plugin adds its Back callback this way when GO
        // starts; it hands Back to GO's page.
        dispatcher.addCallback(activity, new OnBackPressedCallback(true) {
            @Override
            public void handleOnBackPressed() {
                calls.add("page");
            }
        });
    }

    /** Full screen starts; closing it takes the callback out, as GO does. */
    private void showFullscreen() {
        exitOnBack = FullscreenBackCallback.add(dispatcher, activity, () -> {
            calls.add("exit");
            exitOnBack.remove();
        });
    }

    @Test
    public void backClosesTheFullScreenFirst() {
        showFullscreen();
        dispatcher.onBackPressed();
        dispatcher.onBackPressed();
        assertEquals(Arrays.asList("exit", "page"), calls);
    }

    @Test
    public void backStillClosesTheFullScreenAfterGoStopsAndStarts() {
        showFullscreen();
        activity.stopAndStart();
        dispatcher.onBackPressed();
        assertEquals(Arrays.asList("exit"), calls);
        activity.stopAndStart();
        dispatcher.onBackPressed();
        assertEquals(Arrays.asList("exit", "page"), calls);
    }

    @Test
    public void backStillClosesTheFullScreenAfterSeveralStops() {
        showFullscreen();
        activity.stopAndStart();
        activity.stopAndStart();
        activity.stopAndStart();
        dispatcher.onBackPressed();
        assertEquals(Arrays.asList("exit"), calls);
    }

    @Test
    public void aClosedFullScreenDoesNotComeBackOnStart() {
        showFullscreen();
        exitOnBack.remove();
        activity.stopAndStart();
        dispatcher.onBackPressed();
        assertEquals(Arrays.asList("page"), calls);
    }
}
