package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;

import java.util.Arrays;
import java.util.Collections;
import java.util.List;

import org.junit.Test;

public class MediaPlayerPolicyTest {

    // ── Settings ────────────────────────────────────────────────────────────

    @Test
    public void defaultsKeepAudioAndVideoPlayingOffScreen() {
        MediaPlayerPolicy.Settings s = new MediaPlayerPolicy.Settings();
        assertTrue(s.backgroundAudio);
        assertTrue(s.backgroundVideo);
        assertFalse(s.pauseOnScreenLock);
        assertTrue(s.resumeOnReturn);
        assertTrue(s.lockScreen);
        assertTrue(s.logoOnCover);
        assertTrue(s.pauseOnNoisy);
        assertEquals(10, s.seekStepSec);
        assertEquals(30, s.closePausedAfterMin);
        assertFalse(MediaPlayerPolicy.shouldPauseOnLeave(s, false, false));
        assertFalse(MediaPlayerPolicy.shouldPauseOnLeave(s, true, false));
        assertFalse(MediaPlayerPolicy.shouldPauseOnLeave(s, true, true));
    }

    @Test
    public void audioAndVideoFollowTheirOwnSwitch() {
        MediaPlayerPolicy.Settings s = new MediaPlayerPolicy.Settings();
        s.backgroundVideo = false;
        assertTrue(MediaPlayerPolicy.shouldPauseOnLeave(s, true, false));
        assertFalse(MediaPlayerPolicy.shouldPauseOnLeave(s, false, false));
        s.backgroundVideo = true;
        s.backgroundAudio = false;
        assertFalse(MediaPlayerPolicy.shouldPauseOnLeave(s, true, false));
        assertTrue(MediaPlayerPolicy.shouldPauseOnLeave(s, false, false));
    }

    @Test
    public void screenLockPausesEverythingWhenAskedTo() {
        MediaPlayerPolicy.Settings s = new MediaPlayerPolicy.Settings();
        s.pauseOnScreenLock = true;
        assertTrue(MediaPlayerPolicy.shouldPauseOnLeave(s, false, true));
        assertTrue(MediaPlayerPolicy.shouldPauseOnLeave(s, true, true));
        // Home or another app with the screen on: the switches decide.
        assertFalse(MediaPlayerPolicy.shouldPauseOnLeave(s, false, false));
    }

    @Test
    public void numbersSnapToAllowedValues() {
        assertEquals(5, MediaPlayerPolicy.normalizeSeekStep(4));
        assertEquals(10, MediaPlayerPolicy.normalizeSeekStep(12));
        assertEquals(30, MediaPlayerPolicy.normalizeSeekStep(25));
        assertEquals(10, MediaPlayerPolicy.normalizeSeekStep(0));
        assertEquals(30, MediaPlayerPolicy.normalizeClosePaused(7));
        assertEquals(0, MediaPlayerPolicy.normalizeClosePaused(0));
        assertEquals(60, MediaPlayerPolicy.normalizeClosePaused(60));
        assertEquals(MediaPlayerPolicy.SLEEP_END_OF_TRACK, MediaPlayerPolicy.normalizeSleep(-1));
        assertEquals(45, MediaPlayerPolicy.normalizeSleep(45));
        assertEquals(MediaPlayerPolicy.SLEEP_OFF, MediaPlayerPolicy.normalizeSleep(17));
    }

    // ── Which player ────────────────────────────────────────────────────────

    private static MediaPlayerPolicy.PlayerView view(String key, boolean eligible, boolean playing,
                                                     long since, long updated) {
        return new MediaPlayerPolicy.PlayerView(key, eligible, playing, since, updated);
    }

    @Test
    public void theLastPlayerToStartWins() {
        List<MediaPlayerPolicy.PlayerView> players = Arrays.asList(
            view("a", true, true, 100, 500),
            view("b", true, true, 300, 400));
        assertEquals("b", MediaPlayerPolicy.pickCurrent(players, null));
        assertEquals("b", MediaPlayerPolicy.pickCurrent(players, "a"));
    }

    @Test
    public void aPausedCurrentPlayerStaysUntilAnotherPlays() {
        List<MediaPlayerPolicy.PlayerView> paused = Arrays.asList(
            view("a", true, false, 100, 900),
            view("b", true, false, 300, 950));
        assertEquals("a", MediaPlayerPolicy.pickCurrent(paused, "a"));
        List<MediaPlayerPolicy.PlayerView> other = Arrays.asList(
            view("a", true, false, 100, 900),
            view("b", true, true, 50, 950));
        assertEquals("b", MediaPlayerPolicy.pickCurrent(other, "a"));
    }

    @Test
    public void mutedOrShortMediaNeverShows() {
        List<MediaPlayerPolicy.PlayerView> players = Arrays.asList(
            view("muted", false, true, 900, 900));
        assertNull(MediaPlayerPolicy.pickCurrent(players, null));
        assertNull(MediaPlayerPolicy.pickCurrent(Collections.emptyList(), "x"));
        // The current one became ineligible: the other paused one takes over.
        List<MediaPlayerPolicy.PlayerView> fallback = Arrays.asList(
            view("a", false, true, 900, 900),
            view("b", true, false, 100, 200));
        assertEquals("b", MediaPlayerPolicy.pickCurrent(fallback, "a"));
    }

    // ── Buttons ─────────────────────────────────────────────────────────────

    @Test
    public void withoutAPlaylistBackAndForwardSitBesidePlay() {
        MediaPlayerPolicy.ButtonLayout l = MediaPlayerPolicy.buttonLayout(false, false, true);
        assertEquals(Arrays.asList(MediaPlayerPolicy.CUSTOM_BACK, MediaPlayerPolicy.CUSTOM_FORWARD,
            MediaPlayerPolicy.CUSTOM_SETTINGS), l.custom);
        assertFalse(l.reservePrev);
        assertFalse(l.reserveNext);
    }

    @Test
    public void aPlaylistKeepsPreviousAndNextAndTheGearComesLast() {
        MediaPlayerPolicy.ButtonLayout l = MediaPlayerPolicy.buttonLayout(true, true, true);
        assertEquals(Collections.singletonList(MediaPlayerPolicy.CUSTOM_SETTINGS), l.custom);
        MediaPlayerPolicy.ButtonLayout nextOnly = MediaPlayerPolicy.buttonLayout(false, true, true);
        assertEquals(Arrays.asList(MediaPlayerPolicy.CUSTOM_BACK, MediaPlayerPolicy.CUSTOM_SETTINGS),
            nextOnly.custom);
    }

    @Test
    public void aLiveStreamKeepsTheGearAwayFromPlay() {
        MediaPlayerPolicy.ButtonLayout l = MediaPlayerPolicy.buttonLayout(false, false, false);
        assertEquals(Collections.singletonList(MediaPlayerPolicy.CUSTOM_SETTINGS), l.custom);
        assertTrue(l.reservePrev);
        assertTrue(l.reserveNext);
    }

    // ── Seeking and timers ──────────────────────────────────────────────────

    @Test
    public void seeksStayInsideTheTrack() {
        assertEquals(0.0, MediaPlayerPolicy.seekTarget(4, -10, 100), 1e-9);
        assertEquals(99.75, MediaPlayerPolicy.seekTarget(95, 10, 100), 1e-9);
        assertEquals(40.0, MediaPlayerPolicy.seekTarget(30, 10, -1), 1e-9);
        assertEquals(40.0, MediaPlayerPolicy.seekTarget(30, 10, Double.POSITIVE_INFINITY), 1e-9);
    }

    @Test
    public void positionMovesOnWhilePlaying() {
        assertEquals(12.0, MediaPlayerPolicy.positionNow(10, 1000, 3000, true, 1, 100), 1e-9);
        assertEquals(14.0, MediaPlayerPolicy.positionNow(10, 1000, 3000, true, 2, 100), 1e-9);
        assertEquals(10.0, MediaPlayerPolicy.positionNow(10, 1000, 3000, false, 1, 100), 1e-9);
        assertEquals(100.0, MediaPlayerPolicy.positionNow(99, 0, 60_000, true, 1, 100), 1e-9);
        assertEquals(-1L, MediaPlayerPolicy.durationMs(Double.POSITIVE_INFINITY));
        assertEquals(-1L, MediaPlayerPolicy.durationMs(0));
        assertEquals(61_500L, MediaPlayerPolicy.durationMs(61.5));
    }

    @Test
    public void pausedPlayersCloseAfterTheChosenTime() {
        assertEquals(30 * 60_000L - 1_000L, MediaPlayerPolicy.msUntilClosePaused(10_000, 11_000, 30));
        assertEquals(0L, MediaPlayerPolicy.msUntilClosePaused(10_000, 10_000 + 31 * 60_000L, 30));
        assertEquals(-1L, MediaPlayerPolicy.msUntilClosePaused(10_000, 11_000, 0));
    }

    @Test
    public void endOfTrackTimerFollowsTheRate() {
        assertEquals(30_000L, MediaPlayerPolicy.msUntilTrackEnds(70, 100, true, 1));
        assertEquals(15_000L, MediaPlayerPolicy.msUntilTrackEnds(70, 100, true, 2));
        assertEquals(-1L, MediaPlayerPolicy.msUntilTrackEnds(70, 100, false, 1));
        assertEquals(-1L, MediaPlayerPolicy.msUntilTrackEnds(70, Double.POSITIVE_INFINITY, true, 1));
    }

    // ── Text and source ─────────────────────────────────────────────────────

    @Test
    public void textLosesControlAndDirectionCharacters() {
        assertEquals("Song A", MediaPlayerPolicy.cleanText("  Song\n\t A \u0000", 50));
        // A right-to-left override could make "gpj.exe" read differently.
        assertEquals("abc", MediaPlayerPolicy.cleanText("a‮b⁦c‏", 50));
        // Emoji joiners stay.
        assertEquals("👩‍💻", MediaPlayerPolicy.cleanText("👩‍💻", 50));
        assertEquals("", MediaPlayerPolicy.cleanText(null, 10));
        assertEquals("", MediaPlayerPolicy.cleanText("   ", 10));
    }

    @Test
    public void longTextIsCutWithAnEllipsis() {
        assertEquals("abcd…", MediaPlayerPolicy.cleanText("abcdefgh", 5));
        assertEquals("abcde", MediaPlayerPolicy.cleanText("abcde", 5));
        // Code points, not chars: an emoji is not split.
        String emoji = "🎵";
        assertEquals(emoji + emoji + "…", MediaPlayerPolicy.cleanText(emoji + emoji + emoji + emoji, 3));
        StringBuilder huge = new StringBuilder();
        for (int i = 0; i < 100_000; i++) huge.append('x');
        assertEquals(120, MediaPlayerPolicy.cleanText(huge.toString(), 120).codePointCount(0, 120));
    }

    @Test
    public void qAppAndWebsiteNamesComeFromTheFrameUrl() {
        MediaPlayerPolicy.Source app = MediaPlayerPolicy.sourceOf(
            "http://127.0.0.1:12391/render/APP/Q-Tube/video?id=1", "http://127.0.0.1:12391", false);
        assertEquals("Q-Tube", app.label);
        assertEquals("APP", app.service);
        MediaPlayerPolicy.Source site = MediaPlayerPolicy.sourceOf(
            "https://ext-node.qortal.link/render/WEBSITE/My%20Radio/", "https://ext-node.qortal.link", false);
        assertEquals("My Radio", site.label);
        assertEquals("WEBSITE", site.service);
        MediaPlayerPolicy.Source gateway = MediaPlayerPolicy.sourceOf(
            "https://qortal.link/APP/Ear-Bump", "https://qortal.link:443", false);
        assertEquals("Ear-Bump", gateway.label);
    }

    @Test
    public void pageTitlesThatAreJustTheAppNameAreSpotted() {
        assertTrue(MediaPlayerPolicy.sameName("Ear Bump", "Ear-Bump"));
        assertTrue(MediaPlayerPolicy.sameName("Q-Tube", "q tube"));
        assertFalse(MediaPlayerPolicy.sameName("Q-Tube | Big Buck Bunny", "Q-Tube"));
        assertFalse(MediaPlayerPolicy.sameName("", ""));
        assertFalse(MediaPlayerPolicy.sameName(null, "x"));
    }

    @Test
    public void aFrameCannotClaimAnotherOrigin() {
        MediaPlayerPolicy.Source s = MediaPlayerPolicy.sourceOf(
            "https://ext-node.qortal.link/render/APP/Q-Wallets", "https://evil.example", false);
        assertEquals("evil.example", s.label);
        assertEquals("", s.service);
    }

    @Test
    public void otherSitesShowTheirHostAndGoShowsNothing() {
        assertEquals("radio.example.org", MediaPlayerPolicy.sourceOf(
            "https://radio.example.org/live", "https://radio.example.org", false).label);
        assertEquals("", MediaPlayerPolicy.sourceOf(
            "http://localhost/index.html", "http://localhost", true).label);
        assertEquals("", MediaPlayerPolicy.sourceOf("javascript:alert(1)", "null", false).label);
    }

    @Test
    public void framesAreRateLimited() {
        MediaPlayerPolicy.RateWindow w = new MediaPlayerPolicy.RateWindow();
        int allowed = 0;
        for (int i = 0; i < 100; i++) if (w.allow(5_000)) allowed++;
        assertEquals(MediaPlayerPolicy.MAX_MESSAGES_PER_SECOND, allowed);
        assertTrue(w.allow(6_001));
    }

    @Test
    public void aNewPlayerInAnotherAppPausesTheOneThatPlayed() {
        assertTrue(MediaPlayerPolicy.pausedByNewStart(false, true, true));
        // Two players in one page: the page's own business (an album, a preview).
        assertFalse(MediaPlayerPolicy.pausedByNewStart(true, true, true));
        // Already paused: nothing to do.
        assertFalse(MediaPlayerPolicy.pausedByNewStart(false, true, false));
        // Not media GO shows (a short sound, a muted video): left alone.
        assertFalse(MediaPlayerPolicy.pausedByNewStart(false, false, true));
    }

    @Test
    public void coversAreCutToTheirMiddleSquare() {
        // A video's 16:9 picture: its middle, full height.
        assertArrayEquals(new int[] {112, 0, 288}, MediaPlayerPolicy.squareCrop(512, 288));
        // A tall poster: its middle, full width.
        assertArrayEquals(new int[] {0, 100, 300}, MediaPlayerPolicy.squareCrop(300, 500));
        // An album cover stays whole.
        assertArrayEquals(new int[] {0, 0, 400}, MediaPlayerPolicy.squareCrop(400, 400));
        // Odd sizes and nothing at all never fail.
        assertArrayEquals(new int[] {0, 1, 1}, MediaPlayerPolicy.squareCrop(1, 3));
        assertArrayEquals(new int[] {0, 0, 1}, MediaPlayerPolicy.squareCrop(0, 0));
    }

    @Test
    public void theLogoSitsBottomRight() {
        assertArrayEquals(new int[] {512 - 23 - 123, 512 - 23 - 123, 123},
            MediaPlayerPolicy.logoBadgeRect(512, 512));
        int[] wide = MediaPlayerPolicy.logoBadgeRect(512, 288);
        assertEquals(69, wide[2]);
        assertEquals(512 - 13 - 69, wide[0]);
        assertEquals(288 - 13 - 69, wide[1]);
    }

    // ── Title ───────────────────────────────────────────────────────────────

    private static MediaPlayerPolicy.Source source(String service, String label) {
        MediaPlayerPolicy.Source source = new MediaPlayerPolicy.Source();
        source.service = service;
        source.label = label;
        return source;
    }

    @Test
    public void whatPlaysIsTheTitleNotTheAppsName() {
        MediaPlayerPolicy.Source qmusic = source("APP", "Q-Music");
        assertEquals("Wanderers",
            MediaPlayerPolicy.titleText("Wanderers", "Q-Music 2.0.4", qmusic, false));
        // A Q-App that says nothing: "Audio" / "Video", never its page title.
        assertEquals("", MediaPlayerPolicy.titleText("", "Q-Music 2.0.4", qmusic, false));
        assertEquals("", MediaPlayerPolicy.titleText("", "Qortal Q-App", source("APP", "Torq"), false));
        assertEquals("", MediaPlayerPolicy.titleText(null, null, qmusic, false));
    }

    @Test
    public void aWebsitesPageTitleStillCounts() {
        assertEquals("Interview with Someone", MediaPlayerPolicy.titleText(
            "", "Interview with Someone", source("", "radio.example"), false));
        assertEquals("My music", MediaPlayerPolicy.titleText(
            "", "My music", source("WEBSITE", "Someone"), false));
        assertEquals("", MediaPlayerPolicy.titleText(
            "", "Radio Example", source("", "radio-example"), false));
        // GO's own page is called "Qortal GO" whatever plays.
        assertEquals("", MediaPlayerPolicy.titleText("", "Qortal GO", source("", ""), true));
        assertEquals("Voice", MediaPlayerPolicy.titleText("Voice", "Qortal GO", source("", ""), true));
    }

    // ── The gear ────────────────────────────────────────────────────────────

    @Test
    public void theGearPostsACardWhereItCannotCloseThePanel() {
        for (int sdk : new int[] {33, 34, 36}) {
            MediaPlayerPolicy.GearPlan onScreen = MediaPlayerPolicy.gearPlan(sdk, true, false, true);
            assertTrue(onScreen.openNow);
            assertTrue(onScreen.card);
            assertFalse(onScreen.hint);
            MediaPlayerPolicy.GearPlan offScreen = MediaPlayerPolicy.gearPlan(sdk, false, false, true);
            assertFalse(offScreen.openNow);
            assertTrue(offScreen.card);
            assertFalse(offScreen.hint);
        }
    }

    @Test
    public void thePlayerWaitsBrieflyForItsTitleWhileTheMediaLoads() {
        // Started, still loading and still looking: wait out the rest of 1.5 s.
        assertEquals(1500L, MediaPlayerPolicy.firstShowWait(false, true, "buffering", true, 0));
        assertEquals(1200L, MediaPlayerPolicy.firstShowWait(false, true, "buffering", true, 300));
        assertEquals(0L, MediaPlayerPolicy.firstShowWait(false, true, "buffering", true, 1600));
        // Sound plays: show it now, found or not.
        assertEquals(0L, MediaPlayerPolicy.firstShowWait(false, true, "playing", true, 0));
        // Everything found, or the player shows already: no wait.
        assertEquals(0L, MediaPlayerPolicy.firstShowWait(false, false, "buffering", true, 0));
        assertEquals(0L, MediaPlayerPolicy.firstShowWait(true, true, "buffering", true, 0));
        // A clock that went backwards waits no longer than the whole wait.
        assertEquals(1500L, MediaPlayerPolicy.firstShowWait(false, true, "buffering", true, -50));
    }

    @Test
    public void aPlayerNobodyStartedWaitsLongerForItsTitle() {
        assertEquals(5000L, MediaPlayerPolicy.firstShowWait(false, true, "paused", false, 0));
        assertEquals(1000L, MediaPlayerPolicy.firstShowWait(false, true, "paused", false, 4000));
        assertEquals(0L, MediaPlayerPolicy.firstShowWait(false, true, "paused", false, 6000));
        // Paused after it played: show it as it is.
        assertEquals(0L, MediaPlayerPolicy.firstShowWait(false, true, "paused", true, 0));
        assertEquals(0L, MediaPlayerPolicy.firstShowWait(false, false, "paused", false, 0));
    }

    @Test
    public void onlyVivoReadsTheCardOnce() {
        assertTrue(MediaPlayerPolicy.musicCardReadsOnce("vivo"));
        assertTrue(MediaPlayerPolicy.musicCardReadsOnce(" VIVO "));
        assertFalse(MediaPlayerPolicy.musicCardReadsOnce("samsung"));
        assertFalse(MediaPlayerPolicy.musicCardReadsOnce(null));
    }

    @Test
    public void vivosCardGetsANewNotificationOnceTheSoundIsOff() {
        long quiet = MediaPlayerPolicy.SOUND_CLOSED_AFTER_MS;
        // Shows an older title, sound off long enough: post anew.
        assertTrue(MediaPlayerPolicy.postCardAgain(true, true, false, quiet, true, false));
        // The first notification came while sound played: the card may be missing.
        assertTrue(MediaPlayerPolicy.postCardAgain(true, true, false, quiet, false, true));
        // Up to date: leave it.
        assertFalse(MediaPlayerPolicy.postCardAgain(true, true, false, quiet, false, false));
        // The audio output may still be open, or sound plays: vivo would drop the card.
        assertFalse(MediaPlayerPolicy.postCardAgain(true, true, false, quiet - 1, true, false));
        assertFalse(MediaPlayerPolicy.postCardAgain(true, true, true, quiet, true, false));
        // Not a vivo, or nothing shown.
        assertFalse(MediaPlayerPolicy.postCardAgain(false, true, false, quiet, true, true));
        assertFalse(MediaPlayerPolicy.postCardAgain(true, false, false, quiet, true, true));
    }

    @Test
    public void vivosCardTakesAnotherPlayerBeforeItsSound() {
        long window = MediaPlayerPolicy.CARD_START_WINDOW_MS;
        // Torq: a video's card, then music from another post starts; the
        // output is still off, so the card can take the music now.
        assertTrue(MediaPlayerPolicy.postCardAtStart(true, true, true, false, 0, false, false));
        assertTrue(MediaPlayerPolicy.postCardAtStart(true, true, true, false, window - 1, false, false));
        // The card may be missing (its post came with sound): resuming makes it.
        assertTrue(MediaPlayerPolicy.postCardAtStart(true, true, false, true, 50, false, false));
        // Same player resumed, card up to date: leave it.
        assertFalse(MediaPlayerPolicy.postCardAtStart(true, true, false, false, 50, false, false));
        // The sound already runs: a new post would only delete the card.
        assertFalse(MediaPlayerPolicy.postCardAtStart(true, true, true, false, 50, true, false));
        // A GO call's voice is GO's output too.
        assertFalse(MediaPlayerPolicy.postCardAtStart(true, true, true, false, 50, false, true));
        // Long after the start it is not a start any more (the pause rule takes over).
        assertFalse(MediaPlayerPolicy.postCardAtStart(true, true, true, false, window, false, false));
        assertFalse(MediaPlayerPolicy.postCardAtStart(true, true, true, false, -1, false, false));
        // Not a vivo, or nothing shown.
        assertFalse(MediaPlayerPolicy.postCardAtStart(false, true, true, true, 50, false, false));
        assertFalse(MediaPlayerPolicy.postCardAtStart(true, false, true, true, 50, false, false));
        // The race check comes well inside the window.
        assertTrue(MediaPlayerPolicy.CARD_RACE_CHECK_MS < window);
    }

    @Test
    public void aHeldStartWaitsUntilVivosCardHadItsTime() {
        long settle = MediaPlayerPolicy.CARD_SETTLE_MS;
        // Measured: 331 ms after the post always made the card; keep a margin.
        assertTrue(settle >= 400);
        // Just posted: wait out the rest.
        assertEquals(settle, MediaPlayerPolicy.heldStartWait(0, false));
        assertEquals(settle - 100, MediaPlayerPolicy.heldStartWait(100, false));
        assertEquals(1L, MediaPlayerPolicy.heldStartWait(settle - 1, true));
        // Posted long ago, or never, and nothing coming: play now.
        assertEquals(0L, MediaPlayerPolicy.heldStartWait(settle, false));
        assertEquals(0L, MediaPlayerPolicy.heldStartWait(-1, false));
        // The title or cover is still on its way: wait for that post.
        assertEquals(-1L, MediaPlayerPolicy.heldStartWait(-1, true));
        assertEquals(-1L, MediaPlayerPolicy.heldStartWait(settle + 5_000, true));
        // The page plays anyway after its own limit (1.2 s).
        assertTrue(settle < 1_200);
    }

    @Test
    public void aHeldStartIsPostedInTimeThoughTheTitleIsSlow() {
        long by = MediaPlayerPolicy.HELD_POST_BY_MS;
        // Posted, then vivo's card gets its time, all before the page's 1.2 s.
        assertTrue(by + MediaPlayerPolicy.CARD_SETTLE_MS < 1_200);
        long full = MediaPlayerPolicy.FIRST_SHOW_WAIT_MS;
        // Nothing held: the full wait for the title and cover, as before.
        assertEquals(full, MediaPlayerPolicy.firstShowWaitWhileHeld(full, -1));
        // Held: no later than HELD_POST_BY_MS after the hold began.
        assertEquals(by, MediaPlayerPolicy.firstShowWaitWhileHeld(full, 0));
        assertEquals(by - 600, MediaPlayerPolicy.firstShowWaitWhileHeld(full, 600));
        assertEquals(0L, MediaPlayerPolicy.firstShowWaitWhileHeld(full, by));
        assertEquals(0L, MediaPlayerPolicy.firstShowWaitWhileHeld(full, 5_000));
        // A shorter wait stays as it is; no wait stays none.
        assertEquals(300L, MediaPlayerPolicy.firstShowWaitWhileHeld(300, 100));
        assertEquals(0L, MediaPlayerPolicy.firstShowWaitWhileHeld(0, 100));
    }

    @Test
    public void vivoGetsTheWatcherWithItsHoldOnFromTheStart() {
        String script = "var HOLD_MAX_MS = 1200;\n  var CARD_HOLD_AT_START = false;\n  var cardHold = CARD_HOLD_AT_START;";
        String vivo = MediaPlayerPolicy.watchScriptFor(script, true);
        assertTrue(vivo.contains("var CARD_HOLD_AT_START = true;"));
        assertFalse(vivo.contains("var CARD_HOLD_AT_START = false;"));
        // Other phones get the script as it is.
        assertEquals(script, MediaPlayerPolicy.watchScriptFor(script, false));
        assertNull(MediaPlayerPolicy.watchScriptFor(null, true));
    }

    @Test
    public void aGoCallKeepsTheMusicItPausedPaused() {
        // GO's Play (keys, notification, lock screen, "Now playing").
        assertTrue(MediaPlayerPolicy.mayPlayFromControls(false));
        assertFalse(MediaPlayerPolicy.mayPlayFromControls(true));
        // A ring bringing GO's screen up is not the user coming back.
        assertTrue(MediaPlayerPolicy.resumeOnReturn(true, false));
        assertFalse(MediaPlayerPolicy.resumeOnReturn(true, true));
        assertFalse(MediaPlayerPolicy.resumeOnReturn(false, false));
    }

    @Test
    public void vivosCardCountsACallAsSound() {
        assertTrue(MediaPlayerPolicy.soundForCard(false, true));
        assertTrue(MediaPlayerPolicy.soundForCard(true, false));
        assertFalse(MediaPlayerPolicy.soundForCard(false, false));
        // So no new notification during a call, however long the music was off.
        assertFalse(MediaPlayerPolicy.postCardAgain(true, true,
            MediaPlayerPolicy.soundForCard(false, true), 60_000L, true, true));
    }

    @Test
    public void theNotificationWaitsForTheNextTrack() {
        // The shown player dropped out right after it played, loaded or ended.
        assertTrue(MediaPlayerPolicy.holdForNextTrack(true, true, "playing", false));
        assertTrue(MediaPlayerPolicy.holdForNextTrack(true, true, "buffering", false));
        assertTrue(MediaPlayerPolicy.holdForNextTrack(true, true, "ended", false));
        // Paused, not the one shown, not shown at all, or its frame went.
        assertFalse(MediaPlayerPolicy.holdForNextTrack(true, true, "paused", false));
        assertFalse(MediaPlayerPolicy.holdForNextTrack(false, true, "playing", false));
        assertFalse(MediaPlayerPolicy.holdForNextTrack(true, false, "playing", false));
        assertFalse(MediaPlayerPolicy.holdForNextTrack(true, true, "playing", true));
    }

    @Test
    public void theHoldEndsWhenSomethingPlaysOrItRunsOut() {
        long until = 10_000L + MediaPlayerPolicy.TRACK_GAP_HOLD_MS;
        assertTrue(MediaPlayerPolicy.keepThroughGap(10_000L, until, true, false, false));
        assertTrue(MediaPlayerPolicy.keepThroughGap(until - 1, until, true, false, false));
        assertFalse(MediaPlayerPolicy.keepThroughGap(until, until, true, false, false));
        // The next track plays, the user dismissed it, or nothing was shown.
        assertFalse(MediaPlayerPolicy.keepThroughGap(10_000L, until, true, false, true));
        assertFalse(MediaPlayerPolicy.keepThroughGap(10_000L, until, true, true, false));
        assertFalse(MediaPlayerPolicy.keepThroughGap(10_000L, until, false, false, false));
        assertFalse(MediaPlayerPolicy.keepThroughGap(10_000L, 0L, true, false, false));
    }

    @Test
    public void noCardWhenNothingCoversGo() {
        // A watch or a car sends the gear while GO has the focus: the
        // settings simply open.
        MediaPlayerPolicy.GearPlan plan = MediaPlayerPolicy.gearPlan(36, true, true, true);
        assertTrue(plan.openNow);
        assertFalse(plan.card);
        assertFalse(plan.hint);
        // Off screen the focus GO had before does not count.
        assertTrue(MediaPlayerPolicy.gearPlan(36, false, true, true).card);
    }

    @Test
    public void theGearFallsBackToTheHintWithoutNotifications() {
        MediaPlayerPolicy.GearPlan offScreen = MediaPlayerPolicy.gearPlan(36, false, false, false);
        assertFalse(offScreen.openNow);
        assertFalse(offScreen.card);
        assertTrue(offScreen.hint);
        MediaPlayerPolicy.GearPlan onScreen = MediaPlayerPolicy.gearPlan(36, true, false, false);
        assertTrue(onScreen.openNow);
        assertFalse(onScreen.card);
        assertFalse(onScreen.hint);
    }

    @Test
    public void olderAndroidKeepsItsOwnGearButton() {
        // Android 9: GO may open a screen at any time.
        assertTrue(MediaPlayerPolicy.gearPlan(28, false, false, true).openNow);
        assertFalse(MediaPlayerPolicy.gearPlan(28, false, false, true).card);
        // Android 10 to 12, from a watch or a car with GO off screen.
        assertFalse(MediaPlayerPolicy.gearPlan(31, false, false, true).openNow);
        assertFalse(MediaPlayerPolicy.gearPlan(31, false, false, true).card);
        assertTrue(MediaPlayerPolicy.gearPlan(31, false, false, true).hint);
    }

    @Test
    public void aPlayerThatLeavesAfterItEndedOrWithGoOffScreenIsHeldAsLoading() {
        // Auto-next: the video ended, then the app took it out.
        assertTrue(MediaPlayerPolicy.holdWhileLoading(true, true, true, false, true, false, false));
    }

    @Test
    public void aPlayingPlayerTakenOutWithGoOnScreenIsNotHeld() {
        // Leaving a video's page, closing a video dialog: no next video
        // comes, so no minute of "Loading…" (the short gap hold applies).
        assertFalse(MediaPlayerPolicy.holdWhileLoading(true, true, true, false, false, false, false));
    }

    @Test
    public void goOwnPageIsNeverHeldAsLoading() {
        // A voice or video message in a GO chat that goes with its chat.
        assertFalse(MediaPlayerPolicy.holdWhileLoading(true, true, true, false, true, true, false));
        assertFalse(MediaPlayerPolicy.holdWhileLoading(true, true, true, false, false, true, false));
    }

    @Test
    public void onlyThePlayingOneInTheNotificationIsHeld_once() {
        // Paused, not the one shown, not media, or already a stand-in: gone at once.
        assertFalse(MediaPlayerPolicy.holdWhileLoading(true, false, true, false, true, false, false));
        assertFalse(MediaPlayerPolicy.holdWhileLoading(true, true, false, false, true, false, false));
        assertFalse(MediaPlayerPolicy.holdWhileLoading(false, true, true, false, true, false, false));
        assertFalse(MediaPlayerPolicy.holdWhileLoading(true, true, true, true, true, false, false));
        assertEquals(60_000L, MediaPlayerPolicy.LOADING_HOLD_MS);
        // Outlasts the short wait for an app that starts each track anew.
        assertTrue(MediaPlayerPolicy.LOADING_HOLD_MS > MediaPlayerPolicy.TRACK_GAP_HOLD_MS);
    }

    @Test
    public void aLoadingStandInLeavesRoomForThePlayerThatTakesItsPlace() {
        int max = MediaPlayerPolicy.MAX_PLAYERS_PER_FRAME;
        // The page tracks as many players as GO takes. It swaps the playing
        // one, which GO keeps as "Loading…": the new one still gets in.
        assertTrue(MediaPlayerPolicy.roomForPlayer(max, 1));
        assertTrue(MediaPlayerPolicy.roomForPlayer(max - 1, 0));
        assertFalse(MediaPlayerPolicy.roomForPlayer(max, 0));
        assertFalse(MediaPlayerPolicy.roomForPlayer(max + 1, 1));
    }

    @Test
    public void aPlayerThatJustEndedOrPlaysIsMovingOn_aPausedOneIsNot() {
        long now = 500_000L;
        // Auto-next: the old video ends, then the app takes it out.
        assertTrue(MediaPlayerPolicy.movingOn("ended", now - 1_000L, now, false, 0L));
        assertTrue(MediaPlayerPolicy.movingOn("playing", 0L, now, false, 0L));
        assertTrue(MediaPlayerPolicy.movingOn("buffering", 0L, now, false, 0L));
        assertFalse(MediaPlayerPolicy.movingOn("paused", 0L, now, false, 0L));
        assertFalse(MediaPlayerPolicy.movingOn(null, 0L, now, false, 0L));
    }

    @Test
    public void anEndCountsAsMovingOnOnlyForAMomentAfterIt() {
        long ended = 100_000L;
        // The app takes the ended video out to play the next one. Its page
        // tells GO that a paused or ended video left within 20 s.
        assertTrue(MediaPlayerPolicy.justEnded("ended", ended, ended));
        assertTrue(MediaPlayerPolicy.justEnded("ended", ended, ended + 20_000L));
        assertTrue(MediaPlayerPolicy.justEnded("ended", ended, ended + MediaPlayerPolicy.ENDED_MOVE_ON_MS));
        // Watched to its end and left there: its page is left minutes later,
        // and no next video comes.
        assertFalse(MediaPlayerPolicy.justEnded("ended", ended, ended + MediaPlayerPolicy.ENDED_MOVE_ON_MS + 1));
        assertFalse(MediaPlayerPolicy.justEnded("ended", ended, ended + 5 * 60_000L));
        assertFalse(MediaPlayerPolicy.movingOn("ended", ended, ended + 5 * 60_000L, false, 0L));
        // Not ended, or no time for its end.
        assertFalse(MediaPlayerPolicy.justEnded("paused", ended, ended));
        assertFalse(MediaPlayerPolicy.justEnded("playing", ended, ended));
        assertFalse(MediaPlayerPolicy.justEnded("ended", 0L, ended));
        assertFalse(MediaPlayerPolicy.justEnded(null, ended, ended));
        // Longer than the page's 20 s check, shorter than the hold itself.
        assertTrue(MediaPlayerPolicy.ENDED_MOVE_ON_MS > 20_000L);
        assertTrue(MediaPlayerPolicy.ENDED_MOVE_ON_MS < MediaPlayerPolicy.LOADING_HOLD_MS);
    }

    @Test
    public void aVideoLeftLongAfterItEndedIsNotHeldAsLoading() {
        long now = 900_000L;
        long endedAt = now - 3 * 60_000L;
        boolean movingOn = MediaPlayerPolicy.movingOn("ended", endedAt, now, false, 0L);
        boolean justEnded = MediaPlayerPolicy.justEnded("ended", endedAt, now);
        // GO on screen: the Q-Tube video page is left minutes after the end.
        assertFalse(MediaPlayerPolicy.holdWhileLoading(true, movingOn, true, false, justEnded, false, false));
        // GO left the screen after the end: still no next video on its way.
        boolean leftAfter = MediaPlayerPolicy.movingOn("ended", endedAt, now, true, endedAt + 60_000L);
        assertFalse(MediaPlayerPolicy.holdWhileLoading(true, leftAfter, true, false, true, false, false));
        // Taken out a moment after the end: held.
        long justNow = now - 2_000L;
        assertTrue(MediaPlayerPolicy.holdWhileLoading(true, MediaPlayerPolicy.movingOn("ended", justNow, now, false, 0L),
                true, false, MediaPlayerPolicy.justEnded("ended", justNow, now), false, false));
    }

    @Test
    public void offScreenAnEndAfterGoLeftCountsHoweverLateItsPageSaysTheVideoLeft() {
        long left = 1_000_000L;
        long ended = left + 30_000L;
        // Screen off on battery: the page's 20 s check stops while the phone
        // sleeps, so it says the ended video left minutes later by GO's clock.
        long late = ended + 4 * 60_000L;
        assertFalse(MediaPlayerPolicy.justEnded("ended", ended, late));
        boolean movingOn = MediaPlayerPolicy.movingOn("ended", ended, late, true, left);
        assertTrue(movingOn);
        assertTrue(MediaPlayerPolicy.holdWhileLoading(true, movingOn, true, false, true, false, false));
        // Ended the moment GO left the screen.
        assertTrue(MediaPlayerPolicy.movingOn("ended", left, left + 5 * 60_000L, true, left));
        // Within the 25 s it counts as before.
        assertTrue(MediaPlayerPolicy.movingOn("ended", ended, ended + 10_000L, true, left));
    }

    @Test
    public void offScreenAnEndFromBeforeGoLeftIsNotHeldLate() {
        long ended = 1_000_000L;
        long left = ended + 60_000L;
        long now = left + 60_000L;
        // Watched to its end, then GO left the screen: no next video comes.
        boolean movingOn = MediaPlayerPolicy.movingOn("ended", ended, now, true, left);
        assertFalse(movingOn);
        assertFalse(MediaPlayerPolicy.holdWhileLoading(true, movingOn, true, false, true, false, false));
        assertFalse(MediaPlayerPolicy.movingOn("ended", left - 1, now, true, left));
        // On screen again, only a moment after the end counts.
        assertFalse(MediaPlayerPolicy.movingOn("ended", left + 10_000L, now, false, left));
        // Paused, or no time for its end.
        assertFalse(MediaPlayerPolicy.movingOn("paused", 0L, now, true, left));
        assertFalse(MediaPlayerPolicy.movingOn("ended", 0L, now, true, left));
    }

    @Test
    public void anEndAfterGoLeftHoldsNothingForGoOwnPageOrASwipedAwayPlayer() {
        long left = 1_000_000L;
        long ended = left + 30_000L;
        long late = ended + 4 * 60_000L;
        boolean movingOn = MediaPlayerPolicy.movingOn("ended", ended, late, true, left);
        // A voice or video message in a GO chat.
        assertFalse(MediaPlayerPolicy.holdWhileLoading(true, movingOn, true, false, true, true, false));
        // Its notification was swiped away after it ended.
        assertFalse(MediaPlayerPolicy.holdWhileLoading(true, movingOn, true, false, true, false, true));
    }

    @Test
    public void aPlayerSwipedAwayIsNotHeldAsLoading() {
        // Its notification was swiped away after it ended: no "Loading…"
        // stand-in, keep-alive or wake lock for a minute.
        assertFalse(MediaPlayerPolicy.holdWhileLoading(true, true, true, false, true, false, true));
    }

    @Test
    public void aPauseWhileLoadingCountsForTheNextPlayerOnlyForAWhile() {
        assertFalse(MediaPlayerPolicy.pauseNextStill(0L, 5_000L));
        assertTrue(MediaPlayerPolicy.pauseNextStill(10_000L, 9_000L));
        assertTrue(MediaPlayerPolicy.pauseNextStill(10_000L, 10_000L));
        assertFalse(MediaPlayerPolicy.pauseNextStill(10_000L, 10_001L));
    }

    @Test
    public void onVivoTheVideoAfterLoadingLeavesTheForegroundSoTheCardTakesIt() {
        // The stand-in kept the service in the foreground, where the player
        // is never posted anew: vivo's card kept the last video's title.
        assertTrue(MediaPlayerPolicy.leaveForegroundForNext(true, true));
        // Other phones, or no stand-in went: the service stays as it is.
        assertFalse(MediaPlayerPolicy.leaveForegroundForNext(false, true));
        assertFalse(MediaPlayerPolicy.leaveForegroundForNext(true, false));
        // Out of the foreground, the new title is posted anew as it starts,
        // before its sound...
        assertTrue(MediaPlayerPolicy.postCardAtStart(true, true, true, false, 0L, false, false));
        // ...and its held start waits for vivo's card instead of playing at once.
        assertEquals(MediaPlayerPolicy.CARD_SETTLE_MS, MediaPlayerPolicy.heldStartWait(0L, false));
        assertEquals(0L, MediaPlayerPolicy.heldStartWait(60_000L, false));
    }

    @Test
    public void leavingGoPausesALoadingStandInWhereItIs() {
        // Screen lock, or background audio or video off: GO marks the
        // stand-in paused itself, so it no longer shows as loading and the
        // notification can leave the foreground.
        assertTrue(MediaPlayerPolicy.pausedInPlace(true, true));
        // Headphones out, the sleep timer: it goes instead.
        assertFalse(MediaPlayerPolicy.pausedInPlace(true, false));
        // A real player is paused by its page.
        assertFalse(MediaPlayerPolicy.pausedInPlace(false, true));
        assertFalse(MediaPlayerPolicy.pausedInPlace(false, false));
    }

    @Test
    public void headphonesOutOrTheSleepTimerWhileLoadingPauseTheNextPlayer() {
        // A stand-in has no element left to pause: the next player starts paused.
        assertTrue(MediaPlayerPolicy.pauseNextInstead(true, false));
        // A real player gets the pause itself.
        assertFalse(MediaPlayerPolicy.pauseNextInstead(false, false));
        assertFalse(MediaPlayerPolicy.pauseNextInstead(false, true));
        // The screen lock marks it paused by leaving: the leave rules pause
        // the next one, and it plays again when GO is back.
        assertFalse(MediaPlayerPolicy.pauseNextInstead(true, true));
    }
}
