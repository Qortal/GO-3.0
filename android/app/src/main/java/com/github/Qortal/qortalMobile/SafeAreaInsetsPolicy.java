package com.github.Qortal.qortalMobile;

import android.app.Activity;
import android.content.res.Configuration;
import android.os.Build;
import androidx.core.graphics.Insets;
import androidx.core.view.WindowInsetsCompat;
import java.util.Locale;

/**
 * Turns the window insets into what GO's WebView gets: layout margins (physical
 * px) and the --safe-area-inset-* CSS variables (CSS px).
 *
 * <ul>
 *   <li>Bottom margin: the keyboard. Edge-to-edge windows ignore
 *       adjustResize, so the WebView is shrunk by the IME overlap instead.
 *       With button navigation (3-button or 2-button) also the nav bar: its
 *       buttons take every touch, so a page under them could not be tapped
 *       at the bottom of a list. Gesture navigation keeps the page under its
 *       handle, as before; taps there still reach the page.</li>
 *   <li>Side margins, landscape only: the navigation bar (3-button phones put
 *       it at a side) and a side camera cutout. The page then simply ends
 *       before them, so no part of the phone shell has to pad for a side it
 *       was never laid out for. Portrait, waterfall screens included, keeps
 *       margins 0 and passes the cutout to CSS as before.</li>
 *   <li>CSS variables: top is the status bar or cutout, and only the cutout
 *       while the page keeps the status bar hidden (immersive mode, outside
 *       multi-window: see statusBarOverlays); bottom is the nav
 *       bar unless the keyboard or a button nav bar is below the WebView (it
 *       already ends above them); sides are 0 whenever margins cover them.</li>
 * </ul>
 *
 * MainActivity and SafeAreaPlugin both go through here (fromInsets(Activity,
 * ...)), so the writers of the CSS variables can never disagree. The math
 * takes plain ints so the JVM tests can cover it.
 */
final class SafeAreaInsetsPolicy {
    /** Kill switch: false gives the old behaviour (no side margins). */
    static final boolean SIDE_MARGINS = true;
    /** Kill switch: false keeps the WebView under a button nav bar, as before. */
    static final boolean NAV_BUTTON_MARGIN = true;

    /**
     * The last answer read with the keyboard down. Under gesture navigation
     * the keyboard brings buttons of its own (hide keyboard, switch keyboard),
     * which must not read as button navigation and move the page's resting
     * size, so while the keyboard is up the answer is kept.
     */
    private static volatile boolean navButtonsSeen = false;

    private SafeAreaInsetsPolicy() {}

    static final class Result {
        /** Physical px. */
        final int marginLeft;
        final int marginRight;
        final int marginBottom;
        /**
         * Physical px: the part of marginBottom that is a nav bar with
         * buttons, there with or without the keyboard. 0 with gestures.
         */
        final int navMarginBottom;
        /** CSS px. */
        final int cssTop;
        final int cssBottom;
        final int cssLeft;
        final int cssRight;

        Result(
            int marginLeft,
            int marginRight,
            int marginBottom,
            int navMarginBottom,
            int cssTop,
            int cssBottom,
            int cssLeft,
            int cssRight
        ) {
            this.marginLeft = marginLeft;
            this.marginRight = marginRight;
            this.marginBottom = marginBottom;
            this.navMarginBottom = navMarginBottom;
            this.cssTop = cssTop;
            this.cssBottom = cssBottom;
            this.cssLeft = cssLeft;
            this.cssRight = cssRight;
        }
    }

    /** Gesture navigation (no buttons at the bottom): the old maths. */
    static Result compute(
        int statusTop,
        int cutoutTop,
        int cutoutLeft,
        int cutoutRight,
        int navLeft,
        int navRight,
        int navBottom,
        int imeBottom,
        boolean landscape,
        float density
    ) {
        return compute(
            SIDE_MARGINS, false, statusTop, cutoutTop, cutoutLeft, cutoutRight,
            navLeft, navRight, navBottom, imeBottom, landscape, density
        );
    }

    static Result compute(
        boolean sideMargins,
        int statusTop,
        int cutoutTop,
        int cutoutLeft,
        int cutoutRight,
        int navLeft,
        int navRight,
        int navBottom,
        int imeBottom,
        boolean landscape,
        float density
    ) {
        return compute(
            sideMargins, false, statusTop, cutoutTop, cutoutLeft, cutoutRight,
            navLeft, navRight, navBottom, imeBottom, landscape, density
        );
    }

    /** navButtons: the bottom nav bar holds buttons (see navButtonsAtBottom). */
    static Result compute(
        boolean sideMargins,
        boolean navButtons,
        int statusTop,
        int cutoutTop,
        int cutoutLeft,
        int cutoutRight,
        int navLeft,
        int navRight,
        int navBottom,
        int imeBottom,
        boolean landscape,
        float density
    ) {
        return compute(
            sideMargins, navButtons, false, statusTop, cutoutTop, cutoutLeft, cutoutRight,
            navLeft, navRight, navBottom, imeBottom, landscape, density
        );
    }

    /**
     * statusBarOverlays: the page has the status bar hidden (see
     * statusBarOverlays(boolean, boolean)), so the top inset is the cutout
     * only. A status bar Android shows anyway (for a moment on return, or by a
     * swipe from the top) then lies over the page instead of pushing it down.
     */
    static Result compute(
        boolean sideMargins,
        boolean navButtons,
        boolean statusBarOverlays,
        int statusTop,
        int cutoutTop,
        int cutoutLeft,
        int cutoutRight,
        int navLeft,
        int navRight,
        int navBottom,
        int imeBottom,
        boolean landscape,
        float density
    ) {
        float d = density > 0 ? density : 1f;
        int top = statusBarOverlays ? Math.max(0, cutoutTop) : Math.max(statusTop, cutoutTop);
        boolean sides = sideMargins && landscape;
        int mL = sides ? Math.max(0, Math.max(cutoutLeft, navLeft)) : 0;
        int mR = sides ? Math.max(0, Math.max(cutoutRight, navRight)) : 0;
        int ime = Math.max(0, imeBottom);
        int navMargin = navButtons ? Math.max(0, navBottom) : 0;
        return new Result(
            mL,
            mR,
            // The keyboard's inset runs to the screen bottom, nav bar included.
            Math.max(ime, navMargin),
            navMargin,
            Math.round(top / d),
            ime > 0 || navMargin > 0 ? 0 : Math.round(navBottom / d),
            sides ? 0 : Math.round(cutoutLeft / d),
            sides ? 0 : Math.round(cutoutRight / d)
        );
    }

    /**
     * Whether the nav bar at the bottom holds buttons (3-button or 2-button
     * navigation; Android 9 and older always do) rather than a gesture
     * handle. Buttons are tappable elements, and button navigation has no
     * back-swipe zones at the sides. A tablet taskbar under gesture
     * navigation is tappable too but keeps those zones, so it stays as it was.
     */
    static boolean hasNavButtonsAtBottom(
        int navBottom,
        int tappableBottom,
        int gestureLeft,
        int gestureRight
    ) {
        return navBottom > 0 && tappableBottom > 0 && gestureLeft <= 0 && gestureRight <= 0;
    }

    /** hasNavButtonsAtBottom, read only while the keyboard is down (navButtonsSeen). */
    static boolean navButtonsAtBottom(
        boolean imeUp,
        int navBottom,
        int tappableBottom,
        int gestureLeft,
        int gestureRight
    ) {
        if (imeUp) return navButtonsSeen;
        boolean buttons = hasNavButtonsAtBottom(navBottom, tappableBottom, gestureLeft, gestureRight);
        navButtonsSeen = buttons;
        return buttons;
    }

    /** Tests only. */
    static void resetNavButtonsSeenForTests() {
        navButtonsSeen = false;
    }

    /**
     * Whether the top inset leaves the status bar out: while the page keeps
     * it hidden (immersive mode on Apps). Android 9-14 show the bar again
     * while GO is away, and on return it is there until ImmersivePlugin hides
     * it again; counting it would move the page down and back up (two full
     * re-layouts on every return). In multi-window the window may not be
     * able to hide it at all, so it still counts there.
     */
    static boolean statusBarOverlays(boolean pageHidesStatusBar, boolean inMultiWindow) {
        return pageHidesStatusBar && !inMultiWindow;
    }

    /**
     * Below Android 11 (R) the keyboard brings a hidden status bar back, and
     * it stays when the keyboard goes: Android drops the window's full-screen
     * flag. So the bar counts at the top while the keyboard is up (it would
     * cover what is typed in the top bar), and MainActivity has it hidden
     * again once the keyboard is gone.
     */
    static boolean keyboardShowsStatusBar(int sdkInt) {
        return sdkInt < Build.VERSION_CODES.R;
    }

    static boolean keyboardUp(WindowInsetsCompat insets) {
        return insets.getInsets(WindowInsetsCompat.Type.ime()).bottom > 0;
    }

    /**
     * Every writer of the CSS variables and window metrics comes here
     * (MainActivity's insets listener and nudge, SafeAreaPlugin.getInsets), so
     * they all apply the same status-bar rule and never disagree.
     */
    static Result fromInsets(Activity activity, WindowInsetsCompat insets) {
        Configuration config = activity.getResources().getConfiguration();
        boolean hidden = ImmersivePlugin.isStatusBarHidden()
            && !(keyboardShowsStatusBar(Build.VERSION.SDK_INT) && keyboardUp(insets));
        return fromInsets(
            insets,
            config.orientation == Configuration.ORIENTATION_LANDSCAPE,
            activity.getResources().getDisplayMetrics().density,
            // Multi-window only matters while the page hides the bar.
            statusBarOverlays(hidden, hidden && inMultiWindow(activity))
        );
    }

    /**
     * Whether the activity is in multi-window mode, without a call to the
     * system server where Android would make one. Below Android 11
     * Activity.isInMultiWindowMode() is a blocking binder call (it waits on
     * the system server's global lock), and on Apps every writer asks it:
     * several times on each return, right when that lock is busiest. So
     * MainActivity keeps the answer there (set in onCreate and
     * onMultiWindowModeChanged). From Android 11 the activity keeps it
     * itself, so it is read directly.
     */
    static boolean inMultiWindow(Activity activity) {
        if (multiWindowModeIsBinderCall(Build.VERSION.SDK_INT)
                && activity instanceof MainActivity) {
            return ((MainActivity) activity).isInMultiWindowCached();
        }
        return activity.isInMultiWindowMode();
    }

    /** Below Android 11 (R), Activity.isInMultiWindowMode() asks the system server. */
    static boolean multiWindowModeIsBinderCall(int sdkInt) {
        return sdkInt < Build.VERSION_CODES.R;
    }

    static Result fromInsets(
        WindowInsetsCompat insets,
        boolean landscape,
        float density,
        boolean statusBarOverlays
    ) {
        Insets status = insets.getInsets(WindowInsetsCompat.Type.statusBars());
        Insets cutout = insets.getInsets(WindowInsetsCompat.Type.displayCutout());
        Insets nav = insets.getInsets(WindowInsetsCompat.Type.navigationBars());
        Insets ime = insets.getInsets(WindowInsetsCompat.Type.ime());
        Insets tappable = insets.getInsets(WindowInsetsCompat.Type.tappableElement());
        Insets gestures = insets.getInsets(WindowInsetsCompat.Type.systemGestures());
        boolean navButtons = NAV_BUTTON_MARGIN && navButtonsAtBottom(
            ime.bottom > 0, nav.bottom, tappable.bottom, gestures.left, gestures.right
        );
        return compute(
            SIDE_MARGINS, navButtons, statusBarOverlays, status.top, cutout.top, cutout.left,
            cutout.right, nav.left, nav.right, nav.bottom, ime.bottom, landscape, density
        );
    }

    /**
     * Whether the CSS variables a writer would set are the ones it set last,
     * so the evaluateJavascript can be skipped. Null (nothing written yet in
     * this document) never matches.
     */
    static boolean sameCssInsets(Result a, Result b) {
        return a != null && b != null
            && a.cssTop == b.cssTop && a.cssBottom == b.cssBottom
            && a.cssLeft == b.cssLeft && a.cssRight == b.cssRight;
    }

    /** The script that writes the --safe-area-inset-* variables (CSS px). */
    static String insetsScript(Result r) {
        // Redraw and focus callbacks can land before the WebView has a
        // document, so bail out rather than throwing on a null documentElement.
        return String.format(
            Locale.ROOT,
            "(function(){var r=document.documentElement;if(!r)return;"
                + "r.style.setProperty('--safe-area-inset-top','%dpx');"
                + "r.style.setProperty('--safe-area-inset-bottom','%dpx');"
                + "r.style.setProperty('--safe-area-inset-left','%dpx');"
                + "r.style.setProperty('--safe-area-inset-right','%dpx');})();",
            r.cssTop, r.cssBottom, r.cssLeft, r.cssRight
        );
    }

    /**
     * SYSTEM_UI_FLAG_LAYOUT_STABLE | LAYOUT_HIDE_NAVIGATION | LAYOUT_FULLSCREEN:
     * what WindowCompat.setDecorFitsSystemWindows(window, false) sets on the
     * decor below Android 11 (androidx core 1.12).
     */
    static final int EDGE_TO_EDGE_FLAGS = 0x700;

    /**
     * Whether GO's window has dropped out of edge-to-edge and needs
     * setDecorFitsSystemWindows(false) again. Below Android 11 the decor's
     * flags tell; something that clears them (the splash screen plugin's pause
     * teardown did, with splashFullScreen/splashImmersive on) would otherwise
     * leave the WebView below the status bar for the rest of the session.
     * Android 11+ has no getter, and setting it again there costs an extra
     * insets pass on every resume, so it is never re-applied there.
     */
    static boolean needsEdgeToEdgeReassert(int sdkInt, int decorSystemUiFlags) {
        return sdkInt < Build.VERSION_CODES.R
            && (decorSystemUiFlags & EDGE_TO_EDGE_FLAGS) != EDGE_TO_EDGE_FLAGS;
    }

    /**
     * Window metrics for the page's layout store (src/layout/goLayout.ts),
     * all CSS px: the WebView width after side margins, the window content
     * height above a button nav bar (the keyboard never changes it), the
     * keyboard's overlap of that height, the side margins and
     * Configuration.smallestScreenWidthDp.
     */
    static final class Metrics {
        final int width;
        final int height;
        final int ime;
        final int insetLeft;
        final int insetRight;
        final int smallestWidthDp;

        Metrics(int width, int height, int ime, int insetLeft, int insetRight, int smallestWidthDp) {
            this.width = width;
            this.height = height;
            this.ime = ime;
            this.insetLeft = insetLeft;
            this.insetRight = insetRight;
            this.smallestWidthDp = smallestWidthDp;
        }

        /** A JS object literal; only ints, so nothing needs escaping. */
        String toJson() {
            return String.format(
                Locale.ROOT,
                "{\"width\":%d,\"height\":%d,\"ime\":%d,\"insetLeft\":%d,\"insetRight\":%d,\"smallestWidthDp\":%d}",
                width, height, ime, insetLeft, insetRight, smallestWidthDp
            );
        }

        @Override
        public boolean equals(Object o) {
            if (!(o instanceof Metrics)) return false;
            Metrics m = (Metrics) o;
            return width == m.width && height == m.height && ime == m.ime
                && insetLeft == m.insetLeft && insetRight == m.insetRight
                && smallestWidthDp == m.smallestWidthDp;
        }

        @Override
        public int hashCode() {
            return toJson().hashCode();
        }
    }

    /** Null while the parent has no size yet (before the first layout). */
    static Metrics metrics(int parentWidthPx, int parentHeightPx, Result r, float density, int smallestWidthDp) {
        if (parentWidthPx <= 0 || parentHeightPx <= 0 || r == null) return null;
        float d = density > 0 ? density : 1f;
        int width = Math.max(0, parentWidthPx - r.marginLeft - r.marginRight);
        int height = Math.max(0, parentHeightPx - r.navMarginBottom);
        if (width <= 0 || height <= 0) return null;
        return new Metrics(
            Math.round(width / d),
            Math.round(height / d),
            Math.round(Math.max(0, r.marginBottom - r.navMarginBottom) / d),
            Math.round(r.marginLeft / d),
            Math.round(r.marginRight / d),
            Math.max(0, smallestWidthDp)
        );
    }

    /** The script that hands metrics to the page (contract in goLayout.ts). */
    static String metricsScript(Metrics m) {
        return "(function(){var m=" + m.toJson() + ";window.__goWindowMetrics=m;"
            + "window.dispatchEvent(new CustomEvent('go:window-metrics',{detail:m}));})();";
    }
}
