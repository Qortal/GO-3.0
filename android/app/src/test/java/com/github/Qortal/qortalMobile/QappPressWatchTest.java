package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;

import org.junit.Test;

public class QappPressWatchTest {

    private final QappPressWatch watch = new QappPressWatch(20f);

    @Test
    public void noPressNoMenu() {
        assertNull(watch.take(1_000L));
    }

    @Test
    public void aFingerHeldStillIsAPress() {
        watch.down(1_000L, 100f, 200f);
        watch.move(105f, 203f);
        QappPressWatch.Press press = watch.take(1_500L);
        assertNotNull(press);
        assertEquals(100f, press.x, 0f);
        assertEquals(200f, press.y, 0f);
    }

    @Test
    public void onePressOpensOneMenu() {
        watch.down(1_000L, 1f, 1f);
        assertNotNull(watch.take(1_500L));
        assertNull(watch.take(1_510L));
    }

    @Test
    public void aTapIsNoPress() {
        watch.down(1_000L, 1f, 1f);
        watch.up(1_100L);
        assertNull(watch.take(1_150L));
    }

    @Test
    public void aReportBeforeTheHoldIsNoPress() {
        watch.down(1_000L, 1f, 1f);
        assertNull(watch.take(1_100L));
    }

    @Test
    public void aScrollOrAPinchIsNoPress() {
        watch.down(1_000L, 1f, 1f);
        watch.move(60f, 1f);
        assertNull(watch.take(1_600L));
        watch.down(2_000L, 1f, 1f);
        watch.pointerDown();
        assertNull(watch.take(2_600L));
    }

    @Test
    public void aReportSoonAfterTheFingerLeftStillCounts() {
        watch.down(1_000L, 1f, 1f);
        watch.up(1_600L);
        assertNotNull(watch.take(2_000L));
    }

    @Test
    public void aReportLongAfterThePressIsNoPress() {
        watch.down(1_000L, 1f, 1f);
        watch.up(1_600L);
        assertNull(watch.take(1_600L + QappPressWatch.AFTER_UP_MS + 1));
        watch.down(5_000L, 1f, 1f);
        assertNull(watch.take(5_000L + QappPressWatch.MAX_PRESS_MS + 1));
    }

    @Test
    public void aMouseRightClickIsAPress() {
        watch.secondaryButton(1_000L, 7f, 8f);
        QappPressWatch.Press press = watch.take(1_020L);
        assertNotNull(press);
        assertEquals(7f, press.x, 0f);
        assertNull(watch.take(1_030L));
    }
}
