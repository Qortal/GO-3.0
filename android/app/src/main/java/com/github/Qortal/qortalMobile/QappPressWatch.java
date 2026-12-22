package com.github.Qortal.qortalMobile;

/**
 * Whether a long press a Q-App frame reports (QappPressPlugin) comes with a
 * real one: a finger held still on GO's WebView long enough, or a mouse's
 * right button. It sees every touch GO's WebView gets ({@link GoWebView}),
 * before the page does, so a page can't make one up: without it, GO's menu
 * doesn't open, whatever a frame posts. Each press opens one menu at most.
 *
 * <p>Main thread only. No Android types, so the JVM unit tests can check it.
 */
final class QappPressWatch {

    /** Chromium's long press takes 400-500 ms; a shorter hold is a tap. */
    static final long MIN_HOLD_MS = 300L;
    /** A report still counts this long after the finger left. */
    static final long AFTER_UP_MS = 1_500L;
    /** A press held longer than this opens nothing any more. */
    static final long MAX_PRESS_MS = 15_000L;

    /** Where the press was, in the WebView's own pixels. */
    static final class Press {
        final float x;
        final float y;

        Press(float x, float y) {
            this.x = x;
            this.y = y;
        }
    }

    private final float slop;
    private long downAt = -1L;
    private float downX;
    private float downY;
    private long upAt = -1L;
    private boolean moved;
    private boolean multi;
    private boolean taken;
    private long buttonAt = -1L;
    private float buttonX;
    private float buttonY;
    private boolean buttonTaken;

    /** @param slopPx how far a finger may wander and still hold still */
    QappPressWatch(float slopPx) {
        this.slop = Math.max(1f, slopPx);
    }

    /** A finger went down: a new press. */
    void down(long time, float x, float y) {
        downAt = time;
        downX = x;
        downY = y;
        upAt = -1L;
        moved = false;
        multi = false;
        taken = false;
    }

    void move(float x, float y) {
        if (downAt < 0 || upAt >= 0) return;
        float dx = x - downX;
        float dy = y - downY;
        if (dx * dx + dy * dy > slop * slop) moved = true;
    }

    /** A second finger: a pinch, no long press. */
    void pointerDown() {
        if (downAt >= 0 && upAt < 0) multi = true;
    }

    /** The finger left, or the touch was cancelled. */
    void up(long time) {
        if (downAt >= 0 && upAt < 0) upAt = time;
    }

    /** A mouse's right button went down. */
    void secondaryButton(long time, float x, float y) {
        buttonAt = time;
        buttonX = x;
        buttonY = y;
        buttonTaken = false;
    }

    /** The press a report at {@code time} belongs to, once; else null. */
    Press take(long time) {
        if (buttonAt >= 0 && !buttonTaken && time >= buttonAt && time - buttonAt <= AFTER_UP_MS) {
            buttonTaken = true;
            return new Press(buttonX, buttonY);
        }
        if (downAt < 0 || taken || moved || multi) return null;
        long held = (upAt >= 0 ? upAt : time) - downAt;
        if (held < MIN_HOLD_MS || time - downAt > MAX_PRESS_MS) return null;
        if (upAt >= 0 && time - upAt > AFTER_UP_MS) return null;
        taken = true;
        return new Press(downX, downY);
    }
}
