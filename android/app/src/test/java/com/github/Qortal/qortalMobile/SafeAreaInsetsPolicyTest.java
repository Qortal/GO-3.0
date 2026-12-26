package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotEquals;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import org.junit.Test;

public class SafeAreaInsetsPolicyTest {
    /** A 2.75x phone (1080x2400 @ 440 dpi). */
    private static final float D = 2.75f;

    private static SafeAreaInsetsPolicy.Result portrait(int cutoutLeft, int cutoutRight, int ime) {
        // statusTop 66, cutoutTop 80 (punch hole taller than the bar), gesture nav 66.
        return SafeAreaInsetsPolicy.compute(66, 80, cutoutLeft, cutoutRight, 0, 0, 66, ime, false, D);
    }

    @Test
    public void portraitHasNoMarginsAndPassesTheCutoutThrough() {
        SafeAreaInsetsPolicy.Result r = portrait(0, 0, 0);
        assertEquals(0, r.marginLeft);
        assertEquals(0, r.marginRight);
        assertEquals(0, r.marginBottom);
        assertEquals(29, r.cssTop); // max(66, 80) / 2.75
        assertEquals(24, r.cssBottom);
        assertEquals(0, r.cssLeft);
        assertEquals(0, r.cssRight);
    }

    @Test
    public void portraitWaterfallSidesStayInCss() {
        SafeAreaInsetsPolicy.Result r = portrait(55, 55, 0);
        assertEquals(0, r.marginLeft);
        assertEquals(0, r.marginRight);
        assertEquals(20, r.cssLeft);
        assertEquals(20, r.cssRight);
    }

    @Test
    public void portraitNavSidesNeverBecomeMargins() {
        // Even a (rare) side nav bar in portrait keeps today's behaviour.
        SafeAreaInsetsPolicy.Result r =
            SafeAreaInsetsPolicy.compute(66, 0, 0, 0, 132, 0, 0, 0, false, D);
        assertEquals(0, r.marginLeft);
        assertEquals(0, r.cssLeft);
    }

    @Test
    public void landscapeNavOnTheRightBecomesARightMargin() {
        // Rotation 1: 3-button nav on the right, punch hole on the left.
        SafeAreaInsetsPolicy.Result r =
            SafeAreaInsetsPolicy.compute(66, 0, 80, 0, 0, 132, 0, 0, true, D);
        assertEquals(80, r.marginLeft);
        assertEquals(132, r.marginRight);
        assertEquals(0, r.marginBottom);
        assertEquals(24, r.cssTop);
        assertEquals(0, r.cssBottom);
        // The margins cover the sides, so CSS must not pad them again.
        assertEquals(0, r.cssLeft);
        assertEquals(0, r.cssRight);
    }

    @Test
    public void landscapeNavOnTheLeftBecomesALeftMargin() {
        // Rotation 3: nav on the left, punch hole on the right.
        SafeAreaInsetsPolicy.Result r =
            SafeAreaInsetsPolicy.compute(66, 0, 0, 80, 132, 0, 0, 0, true, D);
        assertEquals(132, r.marginLeft);
        assertEquals(80, r.marginRight);
        assertEquals(0, r.cssLeft);
        assertEquals(0, r.cssRight);
    }

    @Test
    public void landscapeSideCutoutWiderThanNavWins() {
        SafeAreaInsetsPolicy.Result r =
            SafeAreaInsetsPolicy.compute(66, 0, 0, 150, 0, 120, 0, 0, true, D);
        assertEquals(150, r.marginRight);
        assertEquals(0, r.marginLeft);
    }

    @Test
    public void landscapeGestureNavKeepsTheBottomInset() {
        // Tablet in landscape: nav at the bottom, no side bars.
        SafeAreaInsetsPolicy.Result r =
            SafeAreaInsetsPolicy.compute(48, 0, 0, 0, 0, 0, 48, 0, true, 2f);
        assertEquals(0, r.marginLeft);
        assertEquals(0, r.marginRight);
        assertEquals(24, r.cssBottom);
    }

    @Test
    public void imeOpenShrinksTheWebViewAndDropsTheBottomInset() {
        SafeAreaInsetsPolicy.Result r = portrait(0, 0, 880);
        assertEquals(880, r.marginBottom);
        assertEquals(0, r.cssBottom);
        assertEquals(29, r.cssTop);
    }

    @Test
    public void imeOpenInLandscapeKeepsTheSideMargins() {
        SafeAreaInsetsPolicy.Result r =
            SafeAreaInsetsPolicy.compute(66, 0, 0, 0, 0, 132, 0, 600, true, D);
        assertEquals(600, r.marginBottom);
        assertEquals(132, r.marginRight);
        assertEquals(0, r.cssBottom);
    }

    @Test
    public void negativeImeIsClamped() {
        assertEquals(0, portrait(0, 0, -5).marginBottom);
    }

    @Test
    public void killSwitchOffGivesTheOldBehaviour() {
        SafeAreaInsetsPolicy.Result r =
            SafeAreaInsetsPolicy.compute(false, 66, 0, 80, 0, 0, 132, 0, 0, true, D);
        assertEquals(0, r.marginLeft);
        assertEquals(0, r.marginRight);
        assertEquals(29, r.cssLeft); // cutout passthrough, as before
        assertEquals(0, r.cssRight);
    }

    @Test
    public void killSwitchIsOn() {
        assertTrue(SafeAreaInsetsPolicy.SIDE_MARGINS);
    }

    // ---- Button navigation (3-button / 2-button): the WebView ends above it.

    /** Portrait 3-button phone: nav bar 48 dp = 132 px. */
    private static SafeAreaInsetsPolicy.Result buttons(int ime) {
        return SafeAreaInsetsPolicy.compute(true, true, 66, 80, 0, 0, 0, 0, 132, ime, false, D);
    }

    @Test
    public void buttonNavEndsTheWebViewAboveTheBar() {
        SafeAreaInsetsPolicy.Result r = buttons(0);
        assertEquals(132, r.marginBottom);
        assertEquals(132, r.navMarginBottom);
        // Nothing of the page is under the buttons, so CSS pads nothing.
        assertEquals(0, r.cssBottom);
        assertEquals(29, r.cssTop);
        assertEquals(0, r.marginLeft);
        assertEquals(0, r.marginRight);
    }

    @Test
    public void buttonNavWithTheKeyboardShrinksByTheKeyboard() {
        // The IME inset runs to the screen bottom, nav bar included.
        SafeAreaInsetsPolicy.Result r = buttons(880);
        assertEquals(880, r.marginBottom);
        assertEquals(132, r.navMarginBottom);
        assertEquals(0, r.cssBottom);
    }

    @Test
    public void gestureNavIsExactlyAsBefore() {
        // The old overloads and navButtons=false are the same maths.
        for (int ime : new int[] {0, 880}) {
            SafeAreaInsetsPolicy.Result before = portrait(0, 0, ime);
            SafeAreaInsetsPolicy.Result now =
                SafeAreaInsetsPolicy.compute(true, false, 66, 80, 0, 0, 0, 0, 66, ime, false, D);
            assertEquals(before.marginBottom, now.marginBottom);
            assertEquals(0, now.navMarginBottom);
            assertEquals(before.cssBottom, now.cssBottom);
            assertEquals(before.cssTop, now.cssTop);
            SafeAreaInsetsPolicy.Metrics mb = SafeAreaInsetsPolicy.metrics(1080, 2400, before, D, 392);
            SafeAreaInsetsPolicy.Metrics mn = SafeAreaInsetsPolicy.metrics(1080, 2400, now, D, 392);
            assertEquals(mb, mn);
        }
        assertEquals(24, portrait(0, 0, 0).cssBottom);
    }

    @Test
    public void buttonNavMetricsAreTheWebViewAboveTheBar() {
        // Resting: the page's window is the part above the buttons, no keyboard.
        SafeAreaInsetsPolicy.Metrics rest =
            SafeAreaInsetsPolicy.metrics(1080, 2400, buttons(0), D, 392);
        assertEquals(393, rest.width);
        assertEquals(825, rest.height); // (2400 - 132) / 2.75 = 824.7
        assertEquals(0, rest.ime);
        // Keyboard up: same height; the keyboard covers 880 - 132 of it.
        SafeAreaInsetsPolicy.Metrics typing =
            SafeAreaInsetsPolicy.metrics(1080, 2400, buttons(880), D, 392);
        assertEquals(825, typing.height);
        assertEquals(272, typing.ime); // 748 / 2.75
    }

    @Test
    public void tabletLandscapeButtonsAtTheBottomBecomeABottomMargin() {
        SafeAreaInsetsPolicy.Result r =
            SafeAreaInsetsPolicy.compute(true, true, 48, 0, 0, 0, 0, 0, 96, 0, true, 2f);
        assertEquals(96, r.marginBottom);
        assertEquals(0, r.marginLeft);
        assertEquals(0, r.marginRight);
        assertEquals(0, r.cssBottom);
    }

    @Test
    public void onlyButtonsAtTheBottomCount() {
        // 3-button, portrait: tappable bar, no back-swipe zones.
        assertTrue(SafeAreaInsetsPolicy.hasNavButtonsAtBottom(132, 132, 0, 0));
        // Gesture navigation: nothing tappable at the bottom, back zones at the sides.
        assertFalse(SafeAreaInsetsPolicy.hasNavButtonsAtBottom(66, 0, 66, 66));
        // Gesture modes without side zones (some OEMs): still not tappable.
        assertFalse(SafeAreaInsetsPolicy.hasNavButtonsAtBottom(40, 0, 0, 0));
        // Tablet taskbar kept on screen under gesture navigation: as before.
        assertFalse(SafeAreaInsetsPolicy.hasNavButtonsAtBottom(120, 120, 64, 64));
        // Landscape phone, 3 buttons at a side: the side margins handle it.
        assertFalse(SafeAreaInsetsPolicy.hasNavButtonsAtBottom(0, 0, 0, 0));
        // Bars hidden (full-screen video): nothing to avoid.
        assertFalse(SafeAreaInsetsPolicy.hasNavButtonsAtBottom(0, 132, 0, 0));
    }

    @Test
    public void theKeyboardsOwnButtonsNeverReadAsButtonNavigation() {
        SafeAreaInsetsPolicy.resetNavButtonsSeenForTests();
        // Gesture navigation, keyboard down: no buttons.
        assertFalse(SafeAreaInsetsPolicy.navButtonsAtBottom(false, 66, 0, 66, 66));
        // Keyboard up brings a hide-keyboard button: the answer is kept.
        assertFalse(SafeAreaInsetsPolicy.navButtonsAtBottom(true, 66, 132, 0, 0));
        // 3-button navigation is kept while the keyboard is up, too.
        assertTrue(SafeAreaInsetsPolicy.navButtonsAtBottom(false, 132, 132, 0, 0));
        assertTrue(SafeAreaInsetsPolicy.navButtonsAtBottom(true, 132, 0, 66, 66));
        // Switched to gestures in Settings: read again once the keyboard is down.
        assertFalse(SafeAreaInsetsPolicy.navButtonsAtBottom(false, 66, 0, 66, 66));
        SafeAreaInsetsPolicy.resetNavButtonsSeenForTests();
    }

    @Test
    public void navButtonKillSwitchIsOn() {
        assertTrue(SafeAreaInsetsPolicy.NAV_BUTTON_MARGIN);
    }

    @Test
    public void badDensityFallsBackToOne() {
        SafeAreaInsetsPolicy.Result r =
            SafeAreaInsetsPolicy.compute(24, 0, 0, 0, 0, 0, 16, 0, false, 0f);
        assertEquals(24, r.cssTop);
        assertEquals(16, r.cssBottom);
    }

    @Test
    public void metricsAreCssPxAfterSideMargins() {
        // 2400x1080 landscape phone, nav 132 px on the right.
        SafeAreaInsetsPolicy.Result r =
            SafeAreaInsetsPolicy.compute(66, 0, 0, 0, 0, 132, 0, 0, true, D);
        SafeAreaInsetsPolicy.Metrics m = SafeAreaInsetsPolicy.metrics(2400, 1080, r, D, 392);
        assertEquals(825, m.width); // (2400 - 132) / 2.75 = 824.7
        assertEquals(393, m.height);
        assertEquals(0, m.ime);
        assertEquals(0, m.insetLeft);
        assertEquals(48, m.insetRight);
        assertEquals(392, m.smallestWidthDp);
    }

    @Test
    public void metricsHeightIgnoresTheKeyboard() {
        SafeAreaInsetsPolicy.Result r = portrait(0, 0, 880);
        SafeAreaInsetsPolicy.Metrics m = SafeAreaInsetsPolicy.metrics(1080, 2400, r, D, 392);
        assertEquals(393, m.width);
        assertEquals(873, m.height);
        assertEquals(320, m.ime);
    }

    @Test
    public void metricsNeedALaidOutParent() {
        SafeAreaInsetsPolicy.Result r = portrait(0, 0, 0);
        assertNull(SafeAreaInsetsPolicy.metrics(0, 2400, r, D, 392));
        assertNull(SafeAreaInsetsPolicy.metrics(1080, 0, r, D, 392));
        assertNull(SafeAreaInsetsPolicy.metrics(1080, 2400, null, D, 392));
    }

    @Test
    public void metricsEqualityDrivesTheRepeatSkip() {
        SafeAreaInsetsPolicy.Result r = portrait(0, 0, 0);
        SafeAreaInsetsPolicy.Metrics a = SafeAreaInsetsPolicy.metrics(1080, 2400, r, D, 392);
        SafeAreaInsetsPolicy.Metrics b = SafeAreaInsetsPolicy.metrics(1080, 2400, r, D, 392);
        SafeAreaInsetsPolicy.Metrics c = SafeAreaInsetsPolicy.metrics(1080, 2400, portrait(0, 0, 880), D, 392);
        assertEquals(a, b);
        assertEquals(a.hashCode(), b.hashCode());
        assertNotEquals(a, c);
    }

    @Test
    public void scriptFollowsTheGoLayoutContract() {
        SafeAreaInsetsPolicy.Metrics m = new SafeAreaInsetsPolicy.Metrics(825, 393, 0, 0, 48, 392);
        assertEquals(
            "{\"width\":825,\"height\":393,\"ime\":0,\"insetLeft\":0,\"insetRight\":48,\"smallestWidthDp\":392}",
            m.toJson()
        );
        String js = SafeAreaInsetsPolicy.metricsScript(m);
        assertTrue(js.contains("window.__goWindowMetrics=m"));
        assertTrue(js.contains("new CustomEvent('go:window-metrics',{detail:m})"));
    }

    // ---- Status bar the page hides (immersive mode on Apps).

    /** Galaxy S8+ (2.625x): status bar 63 px, no cutout, no nav bar. */
    private static SafeAreaInsetsPolicy.Result s8(boolean overlays, int statusTop) {
        return SafeAreaInsetsPolicy.compute(
            true, false, overlays, statusTop, 0, 0, 0, 0, 0, 0, 0, false, 2.625f
        );
    }

    @Test
    public void aStatusBarThePageHidesIsLeftOutOfTheTopInset() {
        // Android shows the bar again while GO is away; until ImmersivePlugin
        // hides it on return, it lies over the page instead of moving it.
        assertEquals(0, s8(true, 63).cssTop);
        assertEquals(0, s8(true, 0).cssTop);
        assertTrue(SafeAreaInsetsPolicy.sameCssInsets(s8(true, 63), s8(true, 0)));
        // Shown by the page (Home): the bar counts as before.
        assertEquals(24, s8(false, 63).cssTop);
    }

    @Test
    public void theCutoutStillCountsWhileThePageHidesTheStatusBar() {
        SafeAreaInsetsPolicy.Result r =
            SafeAreaInsetsPolicy.compute(true, false, true, 66, 80, 0, 0, 0, 0, 66, 0, false, D);
        assertEquals(29, r.cssTop); // 80 / 2.75
        // A punch hole lower than the bar: only the hole counts.
        SafeAreaInsetsPolicy.Result low =
            SafeAreaInsetsPolicy.compute(true, false, true, 80, 55, 0, 0, 0, 0, 66, 0, false, D);
        assertEquals(20, low.cssTop);
    }

    @Test
    public void aHiddenStatusBarChangesNothingButTheTop() {
        for (int ime : new int[] {0, 880}) {
            SafeAreaInsetsPolicy.Result counted =
                SafeAreaInsetsPolicy.compute(true, true, false, 66, 0, 0, 0, 0, 0, 132, ime, false, D);
            SafeAreaInsetsPolicy.Result overlaid =
                SafeAreaInsetsPolicy.compute(true, true, true, 66, 0, 0, 0, 0, 0, 132, ime, false, D);
            assertEquals(24, counted.cssTop);
            assertEquals(0, overlaid.cssTop);
            assertEquals(counted.marginBottom, overlaid.marginBottom);
            assertEquals(counted.navMarginBottom, overlaid.navMarginBottom);
            assertEquals(counted.cssBottom, overlaid.cssBottom);
            assertEquals(
                SafeAreaInsetsPolicy.metrics(1080, 2400, counted, D, 392),
                SafeAreaInsetsPolicy.metrics(1080, 2400, overlaid, D, 392)
            );
        }
    }

    @Test
    public void multiWindowKeepsCountingTheStatusBar() {
        assertTrue(SafeAreaInsetsPolicy.statusBarOverlays(true, false));
        assertFalse(SafeAreaInsetsPolicy.statusBarOverlays(true, true));
        assertFalse(SafeAreaInsetsPolicy.statusBarOverlays(false, false));
        assertFalse(SafeAreaInsetsPolicy.statusBarOverlays(false, true));
        // Split screen with immersive mode on: the old maths.
        assertEquals(24, s8(SafeAreaInsetsPolicy.statusBarOverlays(true, true), 63).cssTop);
    }

    @Test
    public void theKeyboardBringsAHiddenStatusBarBackOnlyBelowAndroid11() {
        for (int sdk : new int[] {26, 27, 28, 29}) {
            assertTrue(SafeAreaInsetsPolicy.keyboardShowsStatusBar(sdk));
        }
        for (int sdk : new int[] {30, 33, 34, 35, 36}) {
            assertFalse(SafeAreaInsetsPolicy.keyboardShowsStatusBar(sdk));
        }
    }

    @Test
    public void multiWindowIsKeptByGoOnlyWhereAskingAndroidIsABinderCall() {
        // Android 8-10 (the S8+ is 9): MainActivity's own copy.
        for (int sdk : new int[] {26, 27, 28, 29}) {
            assertTrue(SafeAreaInsetsPolicy.multiWindowModeIsBinderCall(sdk));
        }
        // Android 11+: the activity keeps it itself and is asked directly.
        for (int sdk : new int[] {30, 33, 34, 35, 36}) {
            assertFalse(SafeAreaInsetsPolicy.multiWindowModeIsBinderCall(sdk));
        }
    }

    @Test
    public void theOldOverloadsCountTheStatusBar() {
        SafeAreaInsetsPolicy.Result old =
            SafeAreaInsetsPolicy.compute(true, true, 66, 0, 0, 0, 0, 0, 132, 0, false, D);
        SafeAreaInsetsPolicy.Result now =
            SafeAreaInsetsPolicy.compute(true, true, false, 66, 0, 0, 0, 0, 0, 132, 0, false, D);
        assertEquals(24, old.cssTop);
        assertTrue(SafeAreaInsetsPolicy.sameCssInsets(old, now));
        assertEquals(old.marginBottom, now.marginBottom);
    }

    // ---- Edge-to-edge guard (MainActivity.keepEdgeToEdge).

    @Test
    @SuppressWarnings("deprecation")
    public void edgeToEdgeFlagsAreWhatAndroidxSets() {
        assertEquals(
            android.view.View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                | android.view.View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | android.view.View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN,
            SafeAreaInsetsPolicy.EDGE_TO_EDGE_FLAGS
        );
    }

    @Test
    public void edgeToEdgeIsPutBackOnlyWhenItWasLost() {
        // S8+ after a pause with the splash flags on: FULLSCREEN | LIGHT_NAV |
        // IMMERSIVE_STICKY, the three layout flags gone.
        assertTrue(SafeAreaInsetsPolicy.needsEdgeToEdgeReassert(28, 0x1014));
        // A fresh start (or after the fix): nothing to do.
        assertFalse(SafeAreaInsetsPolicy.needsEdgeToEdgeReassert(28, 0x1714));
        assertFalse(SafeAreaInsetsPolicy.needsEdgeToEdgeReassert(26, 0x0700));
        // Any one of the three missing counts.
        assertTrue(SafeAreaInsetsPolicy.needsEdgeToEdgeReassert(29, 0x1614));
        assertTrue(SafeAreaInsetsPolicy.needsEdgeToEdgeReassert(29, 0x0500));
        assertTrue(SafeAreaInsetsPolicy.needsEdgeToEdgeReassert(26, 0));
    }

    @Test
    public void edgeToEdgeIsNeverReassertedFromAndroid11() {
        // No getter there; setting it again on every resume costs an insets pass.
        for (int sdk : new int[] {30, 33, 34, 35, 36}) {
            assertFalse(SafeAreaInsetsPolicy.needsEdgeToEdgeReassert(sdk, 0));
            assertFalse(SafeAreaInsetsPolicy.needsEdgeToEdgeReassert(sdk, 0x1014));
        }
    }

    // ---- The write cache for the CSS variables.

    @Test
    public void sameCssInsetsComparesOnlyTheVariables() {
        SafeAreaInsetsPolicy.Result a = portrait(0, 0, 0);
        assertTrue(SafeAreaInsetsPolicy.sameCssInsets(a, portrait(0, 0, 0)));
        // Keyboard heights differ (margins), the variables do not.
        assertTrue(SafeAreaInsetsPolicy.sameCssInsets(portrait(0, 0, 880), portrait(0, 0, 600)));
        // Each variable on its own counts.
        assertFalse(SafeAreaInsetsPolicy.sameCssInsets(a, portrait(0, 0, 880))); // bottom
        assertFalse(SafeAreaInsetsPolicy.sameCssInsets(a, portrait(55, 0, 0))); // left
        assertFalse(SafeAreaInsetsPolicy.sameCssInsets(a, portrait(0, 55, 0))); // right
        assertFalse(SafeAreaInsetsPolicy.sameCssInsets(s8(false, 63), s8(true, 63))); // top
    }

    @Test
    public void nothingWrittenYetNeverMatches() {
        SafeAreaInsetsPolicy.Result a = portrait(0, 0, 0);
        assertFalse(SafeAreaInsetsPolicy.sameCssInsets(a, null));
        assertFalse(SafeAreaInsetsPolicy.sameCssInsets(null, a));
        assertFalse(SafeAreaInsetsPolicy.sameCssInsets(null, null));
    }

    @Test
    public void insetsScriptWritesAllFourVariables() {
        String js = SafeAreaInsetsPolicy.insetsScript(portrait(55, 0, 0));
        assertTrue(js.contains("if(!r)return;"));
        assertTrue(js.contains("r.style.setProperty('--safe-area-inset-top','29px');"));
        assertTrue(js.contains("r.style.setProperty('--safe-area-inset-bottom','24px');"));
        assertTrue(js.contains("r.style.setProperty('--safe-area-inset-left','20px');"));
        assertTrue(js.contains("r.style.setProperty('--safe-area-inset-right','0px');"));
    }

    @Test
    public void barBackgroundParsesOnlyRrggbb() {
        assertEquals(Integer.valueOf(0xffddd6ca), ImmersivePlugin.parseRgb("#DDD6CA"));
        assertEquals(Integer.valueOf(0xff0e0f14), ImmersivePlugin.parseRgb("#0e0f14"));
        assertNull(ImmersivePlugin.parseRgb(null));
        assertNull(ImmersivePlugin.parseRgb("#fff"));
        assertNull(ImmersivePlugin.parseRgb("0e0f14a"));
        assertNull(ImmersivePlugin.parseRgb("#zzzzzz"));
    }

    @Test
    public void darkBarIconsOnlyOverSeeThroughBars() {
        // Android 15+: edge to edge is enforced, whatever colour the theme names.
        assertTrue(ImmersivePlugin.barSeeThrough(35, 0xff000000));
        assertTrue(ImmersivePlugin.barSeeThrough(36, 0xff757575));
        // Android 8-14: the theme's opaque bars (black nav, black or grey status).
        assertFalse(ImmersivePlugin.barSeeThrough(26, 0xff000000));
        assertFalse(ImmersivePlugin.barSeeThrough(34, 0xff757575));
        // A bar something made transparent shows the page.
        assertTrue(ImmersivePlugin.barSeeThrough(30, 0x00000000));
    }
}
