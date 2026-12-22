package com.github.Qortal.qortalMobile;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.List;
import java.util.Locale;

/**
 * Pure rules behind GO's background player ({@link GoMediaHub}): settings,
 * when leaving GO pauses what plays, which player the notification shows,
 * which buttons it gets, text clean-up, where a frame's media comes from.
 * No Android types, so the JVM tests can check them. Times are
 * SystemClock.elapsedRealtime() values unless said otherwise.
 */
public final class MediaPlayerPolicy {
    private MediaPlayerPolicy() {}

    // ── Settings ────────────────────────────────────────────────────────────

    /** Back / forward steps the notification offers (Material has icons for these). */
    public static final int[] SEEK_STEPS_SEC = {5, 10, 30};
    public static final int DEFAULT_SEEK_STEP_SEC = 10;
    /** A paused player leaves the notification after this many minutes (0 = never). */
    public static final int[] CLOSE_PAUSED_OPTIONS_MIN = {5, 15, 30, 60, 0};
    public static final int DEFAULT_CLOSE_PAUSED_MIN = 30;
    /** Sleep timer choices in minutes; {@link #SLEEP_END_OF_TRACK} stops at the end of the track. */
    public static final int[] SLEEP_OPTIONS_MIN = {15, 30, 45, 60, 90};
    public static final int SLEEP_OFF = 0;
    public static final int SLEEP_END_OF_TRACK = -1;

    /** Everything the user can set for the background player. */
    public static final class Settings {
        /** Audio keeps playing when GO leaves the screen. */
        public boolean backgroundAudio = true;
        /** Video keeps playing (its sound) when GO leaves the screen. */
        public boolean backgroundVideo = true;
        /** Pause whatever plays when the screen turns off, even with the two above on. */
        public boolean pauseOnScreenLock = false;
        /** Play again what leaving GO paused, once GO is back on screen. */
        public boolean resumeOnReturn = true;
        /** The lock screen player shows what plays (off: only "Audio" / "Video" and its buttons). */
        public boolean lockScreen = true;
        /** The small Qortal logo on the cover. */
        public boolean logoOnCover = true;
        /** Pause when headphones or a Bluetooth speaker disconnect. */
        public boolean pauseOnNoisy = true;
        public int seekStepSec = DEFAULT_SEEK_STEP_SEC;
        public int closePausedAfterMin = DEFAULT_CLOSE_PAUSED_MIN;

        public Settings copy() {
            Settings s = new Settings();
            s.backgroundAudio = backgroundAudio;
            s.backgroundVideo = backgroundVideo;
            s.pauseOnScreenLock = pauseOnScreenLock;
            s.resumeOnReturn = resumeOnReturn;
            s.lockScreen = lockScreen;
            s.logoOnCover = logoOnCover;
            s.pauseOnNoisy = pauseOnNoisy;
            s.seekStepSec = seekStepSec;
            s.closePausedAfterMin = closePausedAfterMin;
            return s;
        }

        /** Out-of-range numbers fall back to the nearest allowed value. */
        public Settings normalized() {
            Settings s = copy();
            s.seekStepSec = normalizeSeekStep(seekStepSec);
            s.closePausedAfterMin = normalizeClosePaused(closePausedAfterMin);
            return s;
        }
    }

    public static int normalizeSeekStep(int sec) {
        int best = DEFAULT_SEEK_STEP_SEC;
        if (sec <= 0) return best;
        int bestDiff = Integer.MAX_VALUE;
        for (int step : SEEK_STEPS_SEC) {
            int diff = Math.abs(step - sec);
            if (diff < bestDiff) {
                bestDiff = diff;
                best = step;
            }
        }
        return best;
    }

    public static int normalizeClosePaused(int min) {
        for (int option : CLOSE_PAUSED_OPTIONS_MIN) {
            if (option == min) return min;
        }
        return DEFAULT_CLOSE_PAUSED_MIN;
    }

    /** {@link #SLEEP_OFF}, {@link #SLEEP_END_OF_TRACK} or one of {@link #SLEEP_OPTIONS_MIN}. */
    public static int normalizeSleep(int min) {
        if (min == SLEEP_OFF || min == SLEEP_END_OF_TRACK) return min;
        for (int option : SLEEP_OPTIONS_MIN) {
            if (option == min) return min;
        }
        return SLEEP_OFF;
    }

    // ── Leaving GO ──────────────────────────────────────────────────────────

    /**
     * GO left the screen while this plays: pause it? The screen turning off
     * pauses everything when the user asked for that; otherwise audio and
     * video each follow their own switch.
     */
    public static boolean shouldPauseOnLeave(Settings s, boolean video, boolean screenOff) {
        if (s == null) return false;
        if (screenOff && s.pauseOnScreenLock) return true;
        return video ? !s.backgroundVideo : !s.backgroundAudio;
    }

    // ── Which player the notification shows ─────────────────────────────────

    /** What {@link #pickCurrent} needs to know of one player. */
    public static final class PlayerView {
        public String key;
        /** Audible and long enough to count as media (the frame decides, see go_media_watch.js). */
        public boolean eligible;
        public boolean playing;
        /** elapsedRealtime when it last started playing, 0 = never. */
        public long playingSinceMs;
        /** elapsedRealtime of its last report. */
        public long updatedAtMs;

        public PlayerView(String key, boolean eligible, boolean playing, long playingSinceMs, long updatedAtMs) {
            this.key = key;
            this.eligible = eligible;
            this.playing = playing;
            this.playingSinceMs = playingSinceMs;
            this.updatedAtMs = updatedAtMs;
        }
    }

    /**
     * The player the notification shows: whatever started playing last. A
     * paused current player stays (so its Play button works) until another
     * one plays. Null when no player counts as media.
     */
    public static String pickCurrent(List<PlayerView> players, String currentKey) {
        if (players == null || players.isEmpty()) return null;
        PlayerView current = null;
        PlayerView newestPlaying = null;
        PlayerView newestUpdated = null;
        for (PlayerView p : players) {
            if (p == null || !p.eligible) continue;
            if (p.key != null && p.key.equals(currentKey)) current = p;
            if (p.playing && (newestPlaying == null || p.playingSinceMs > newestPlaying.playingSinceMs)) {
                newestPlaying = p;
            }
            if (newestUpdated == null || p.updatedAtMs > newestUpdated.updatedAtMs) {
                newestUpdated = p;
            }
        }
        if (current != null) {
            if (newestPlaying == null || newestPlaying == current) return current.key;
            if (!current.playing) return newestPlaying.key;
            return newestPlaying.playingSinceMs > current.playingSinceMs ? newestPlaying.key : current.key;
        }
        if (newestPlaying != null) return newestPlaying.key;
        return newestUpdated != null ? newestUpdated.key : null;
    }

    // ── Between two tracks ──────────────────────────────────────────────────

    /**
     * How long the notification stays as "Loading…" after a playing player
     * leaves its page. Q-Apps (Q-Tube) take the old video out while the next
     * one downloads from QDN, which can take 40 s on a slow phone.
     */
    public static final long LOADING_HOLD_MS = 60_000L;

    /**
     * A player left the page: keep it shown as loading (true) when it was the
     * one in the notification, was playing or had just ended, and the app is
     * most likely moving on to its next one: the video had just ended
     * (autoplay, see {@link #justEnded}), or GO is off screen, so no page or
     * video window was left by a tap. The notification, the lock screen
     * player and the keep-alive then stay until the next one plays, which
     * from QDN can take far longer than {@link #holdForNextTrack}'s few
     * seconds.
     *
     * <p>With GO on screen, a player taken out while it plays is mostly a
     * page or video window that was left or closed, and no next one comes:
     * it gets those few seconds, as before. Never for GO's own page (a voice
     * or video message in a chat), nor for a paused player, nor for one whose
     * notification was swiped away, nor twice for a player that is already
     * held.
     */
    public static boolean holdWhileLoading(boolean eligible, boolean movingOn,
                                           boolean isCurrent, boolean alreadyHeld,
                                           boolean endedOrOffScreen, boolean goPage,
                                           boolean dismissed) {
        return eligible && movingOn && isCurrent && !alreadyHeld && endedOrOffScreen && !goPage
                && !dismissed;
    }

    /**
     * How long after a player ended its leaving the page still counts as its
     * app moving on to the next one. The page tells GO about a paused or
     * ended player taken out only through a check every 20 s, so this is a
     * little longer.
     */
    public static final long ENDED_MOVE_ON_MS = 25_000L;

    /**
     * Ended at most {@link #ENDED_MOVE_ON_MS} ago. A video that ended longer
     * ago was watched to its end and left there (GO goes on showing it, as a
     * paused one): when its page is left later, no next video comes.
     */
    public static boolean justEnded(String state, long endedAtMs, long nowMs) {
        return "ended".equals(state) && endedAtMs > 0 && nowMs >= endedAtMs
                && nowMs - endedAtMs <= ENDED_MOVE_ON_MS;
    }

    /**
     * Ended after GO left the screen, and GO is still off it. With the screen
     * off on battery the page's 20 s check is a timer that stops while the
     * phone sleeps, so word that the ended video left can come long after
     * {@link #ENDED_MOVE_ON_MS} by GO's clock, which counts the sleep. Off
     * screen only the app itself takes its video out, so an end since GO
     * left still means a next video is on its way. One that ended before GO
     * left was watched to its end and left there.
     */
    public static boolean endedOffScreen(String state, long endedAtMs, boolean offScreen,
                                         long offScreenSinceMs) {
        return offScreen && "ended".equals(state) && endedAtMs > 0 && offScreenSinceMs > 0
                && endedAtMs >= offScreenSinceMs;
    }

    /**
     * Playing, waiting for data, just ended, or ended since GO left the
     * screen ({@link #endedOffScreen}): not stopped by a pause.
     * {@code offScreenSinceMs} is when GO last left the screen.
     */
    public static boolean movingOn(String state, long endedAtMs, long nowMs,
                                   boolean offScreen, long offScreenSinceMs) {
        return "playing".equals(state) || "buffering".equals(state) || justEnded(state, endedAtMs, nowMs)
                || endedOffScreen(state, endedAtMs, offScreen, offScreenSinceMs);
    }

    /** A pause pressed while loading holds this long for the next player. */
    public static boolean pauseNextStill(long pauseUntilMs, long nowMs) {
        return pauseUntilMs > 0 && nowMs <= pauseUntilMs;
    }

    /**
     * GO pauses all that plays (headphones out, the sleep timer): a
     * "Loading…" stand-in has no element left in its page to pause, so it
     * goes and the next player of its page starts paused (true), as when
     * Pause is pressed on it. Not for the screen lock: see
     * {@link #pausedInPlace}.
     */
    public static boolean pauseNextInstead(boolean loading, boolean byLeave) {
        return loading && !byLeave;
    }

    /**
     * GO pauses what plays as it leaves the screen (the screen lock, or
     * background audio or video off): a "Loading…" stand-in has no element
     * left to pause, so GO marks it paused itself (true) and keeps it, still
     * marked paused by leaving. The notification then no longer shows it
     * loading and can leave the foreground; the leave rules pause the next
     * player of its page, and it plays again when GO is back.
     */
    public static boolean pausedInPlace(boolean loading, boolean byLeave) {
        return loading && byLeave;
    }

    /**
     * The next player took the place of a "Loading…" stand-in. On vivo
     * (true) GO's media service leaves the foreground first: the stand-in
     * kept it there, and while it is there the player is never posted anew,
     * so vivo's card kept the last video's title and cover, and a held start
     * played at once. Out of the foreground the start is posted anew before
     * its sound, as after a pause, and a held start waits
     * {@link #CARD_SETTLE_MS} for the card.
     */
    public static boolean leaveForegroundForNext(boolean readsOnce, boolean standInGone) {
        return readsOnce && standInGone;
    }

    // ── Buttons ─────────────────────────────────────────────────────────────

    public static final String CUSTOM_BACK = "go.media.back";
    public static final String CUSTOM_FORWARD = "go.media.forward";
    public static final String CUSTOM_SETTINGS = "go.media.settings";

    /** The notification's custom buttons, in the order the system places them. */
    public static final class ButtonLayout {
        /** Custom actions, in order: a missing previous / next slot takes the first ones. */
        public final List<String> custom = new ArrayList<>();
        /** Keep the previous / next slot empty instead of moving a custom button into it. */
        public boolean reservePrev;
        public boolean reserveNext;
    }

    /**
     * Android 13+ puts Previous, Play/Pause and Next in the middle and fills a
     * missing Previous or Next with the first custom buttons. Without a
     * playlist, seekable media gets Back and Forward there; the settings gear
     * always comes last. Media that cannot seek (a live stream) keeps the
     * empty slots so the gear does not land beside Play.
     */
    public static ButtonLayout buttonLayout(boolean hasPrev, boolean hasNext, boolean seekable) {
        ButtonLayout layout = new ButtonLayout();
        if (!hasPrev) {
            if (seekable) layout.custom.add(CUSTOM_BACK);
            else layout.reservePrev = true;
        }
        if (!hasNext) {
            if (seekable) layout.custom.add(CUSTOM_FORWARD);
            else layout.reserveNext = true;
        }
        layout.custom.add(CUSTOM_SETTINGS);
        return layout;
    }

    // ── The gear ────────────────────────────────────────────────────────────

    /** Android 10: from here on an app off screen may not open a screen on its own. */
    private static final int SDK_NO_BACKGROUND_START = 29;
    /** Android 13: the system draws the player from the media session. */
    private static final int SDK_SESSION_BUTTONS = 33;

    /** What a tap on the player's settings gear does. */
    public static final class GearPlan {
        /** Open the settings right away (behind the notification panel when it is open). */
        public boolean openNow;
        /** Post the "Player settings" card: a tap on it closes the panel and opens the settings. */
        public boolean card;
        /** No card possible: a tap on the player opens the settings, and its second line says so. */
        public boolean hint;

        @Override
        public String toString() {
            return (openNow ? "open " : "") + (card ? "card " : "") + (hint ? "hint" : "");
        }
    }

    /**
     * Android 13+ sends the gear as a media session action: it carries no
     * PendingIntent, so GO may neither close the notification panel nor (off
     * screen) open a screen. A notification of its own can do both, with the
     * user's tap. Android 12 and older never ask: there the gear is a
     * notification button that opens the settings itself, and only a remote
     * (a watch, a car) sends it this way. GO's window still has the focus
     * when no panel covers it (a remote again): the settings show at once.
     */
    public static GearPlan gearPlan(int sdk, boolean onScreen, boolean focused, boolean canPostCard) {
        GearPlan plan = new GearPlan();
        plan.openNow = onScreen || sdk < SDK_NO_BACKGROUND_START;
        plan.card = sdk >= SDK_SESSION_BUTTONS && canPostCard && !(onScreen && focused);
        plan.hint = !plan.openNow && !plan.card;
        return plan;
    }

    // ── When the player first shows, and vivo's music card ─────────────────

    /** Longest wait for a title and cover before the player first shows. */
    public static final long FIRST_SHOW_WAIT_MS = 1_500L;
    /** The same for a player the page loaded but nobody started yet. */
    public static final long UNPLAYED_SHOW_WAIT_MS = 5_000L;
    /**
     * Chromium keeps a paused page's audio output open about 10 s (seen on
     * the vivo: pause at :10.9, output stopped at :20.8); this is past that.
     */
    public static final long SOUND_CLOSED_AFTER_MS = 15_000L;

    /**
     * How long to keep the player hidden yet, in ms; 0 shows it now. Only
     * while the page is still finding its title and cover and no sound
     * plays: the media still loads after a start ({@code sinceMs} from the
     * start), or nobody started it yet ({@code sinceMs} from when the page
     * loaded it). Once sound plays, wait no more.
     */
    public static long firstShowWait(boolean shown, boolean finding, String state,
                                     boolean everPlayed, long sinceMs) {
        if (shown || !finding) return 0L;
        if (sinceMs < 0) sinceMs = 0;
        if ("buffering".equals(state)) return Math.max(0L, FIRST_SHOW_WAIT_MS - sinceMs);
        if ("paused".equals(state) && !everPlayed) {
            return Math.max(0L, UNPLAYED_SHOW_WAIT_MS - sinceMs);
        }
        return 0L;
    }

    /**
     * vivo phones show players in their own music card (com.vivo.musicwidgetmix).
     * For apps it does not know it reads the title and artist once, when the
     * player's notification first appears and only if the app plays no sound
     * then, and takes a new cover only along with a new title or artist.
     */
    public static boolean musicCardReadsOnce(String manufacturer) {
        return manufacturer != null && "vivo".equalsIgnoreCase(manufacturer.trim());
    }

    /**
     * True when GO should post its player notification anew so vivo's card
     * reads it again: it shows something else than GO has now ({@code stale}),
     * or it may show nothing (the first post came while sound played), and
     * GO's sound has been off long enough for its audio output to close.
     */
    public static boolean postCardAgain(boolean readsOnce, boolean shown, boolean soundOn,
                                        long silentForMs, boolean stale, boolean postedWithSound) {
        if (!readsOnce || !shown || soundOn) return false;
        if (!stale && !postedWithSound) return false;
        return silentForMs >= SOUND_CLOSED_AFTER_MS;
    }

    /**
     * After a player starts, how long its sound may still be on the way
     * (seen on the vivo: 0.1-1.5 s from the start to GO's audio output).
     */
    public static final long CARD_START_WINDOW_MS = 3_000L;
    /** How soon after such a post GO looks whether the sound beat vivo's card to it. */
    public static final long CARD_RACE_CHECK_MS = 200L;

    /**
     * True when GO should post its player notification anew right now, as a
     * player starts: vivo's card shows another player or track ({@code stale})
     * or may show nothing, the player started less than
     * {@link #CARD_START_WINDOW_MS} ago, GO's audio output does not run yet
     * (once it does, the card takes nothing until the sound has been off a
     * while) and no GO call rings or runs (its voice is GO's output too).
     * GO does not wait for the title or cover then: a better one that comes
     * while the output is still off is posted again.
     */
    public static boolean postCardAtStart(boolean readsOnce, boolean shown, boolean stale,
                                          boolean postedWithSound, long sinceStartMs,
                                          boolean outputOn, boolean callUp) {
        if (!readsOnce || !shown || outputOn || callUp) return false;
        if (!stale && !postedWithSound) return false;
        return sinceStartMs >= 0 && sinceStartMs < CARD_START_WINDOW_MS;
    }

    /**
     * How long vivo's card needs after GO posts its player, with GO's sound
     * still off, to make the card. Timed on the vivo (V2511, 2026-11-27):
     * sound 127-253 ms after the post made a card 1 time in 7, 264-295 ms 3
     * in 5, 331 ms or more 9 in 9.
     */
    public static final long CARD_SETTLE_MS = 450L;

    /**
     * vivo: a page holds a start back until GO has posted the player (the
     * page's own limit is 1.2 s). Returns how long it should still wait, in
     * ms: until {@link #CARD_SETTLE_MS} after the last post, or -1 to wait
     * for a post that is coming (the title or cover is still on its way),
     * else 0 (no post needed, or it could not help).
     */
    public static long heldStartWait(long sinceCardPostMs, boolean postComing) {
        if (sinceCardPostMs >= 0 && sinceCardPostMs < CARD_SETTLE_MS) {
            return CARD_SETTLE_MS - sinceCardPostMs;
        }
        return postComing ? -1L : 0L;
    }

    /**
     * How soon after a page began holding a start GO posts the player at the
     * latest, with what it has, though the title or cover may still be on
     * its way: the page plays after 1.2 s anyway (its HOLD_MAX_MS), and
     * vivo's card needs {@link #CARD_SETTLE_MS} of silence after the post.
     * Waiting the full {@link #FIRST_SHOW_WAIT_MS} for a slow node let the
     * sound come first, and then vivo showed no player at all.
     */
    public static final long HELD_POST_BY_MS = 650L;

    /**
     * {@link #firstShowWait}, shortened while a page holds a start that has
     * waited {@code heldForMs} (-1: no start is held).
     */
    public static long firstShowWaitWhileHeld(long wait, long heldForMs) {
        if (wait <= 0 || heldForMs < 0) return wait;
        return Math.min(wait, Math.max(0L, HELD_POST_BY_MS - heldForMs));
    }

    /** go_media_watch.js's own switch for holding starts from the first moment. */
    public static final String CARD_HOLD_SWITCH_OFF = "var CARD_HOLD_AT_START = false;";
    public static final String CARD_HOLD_SWITCH_ON = "var CARD_HOLD_AT_START = true;";

    /**
     * The watcher script GO injects: on vivo with its start hold switched on,
     * so a frame's first start (often an autoplay video) is held too, before
     * GO has heard from the frame and told it so.
     */
    public static String watchScriptFor(String script, boolean readsOnce) {
        if (script == null || !readsOnce) return script;
        return script.replace(CARD_HOLD_SWITCH_OFF, CARD_HOLD_SWITCH_ON);
    }

    // ── One player at a time ────────────────────────────────────────────────

    /**
     * A player GO shows started: one still playing in another frame (another
     * Q-App, a website, GO's own page) pauses, so the new one takes its
     * place, as when another music app starts. Android can't do it: every
     * frame is the same app to it. Two players inside one page are that
     * page's to handle (an album, a preview), and what GO doesn't show (short
     * sounds, muted videos) neither stops anything nor is stopped.
     */
    public static boolean pausedByNewStart(boolean sameFrame, boolean otherShown,
                                           boolean otherPlaying) {
        return !sameFrame && otherShown && otherPlaying;
    }

    // ── A GO call, and the gap between two tracks ───────────────────────────

    /**
     * GO's own Play (headset and car keys, the notification, the lock
     * screen, "Now playing") starts the player, except while a GO call rings
     * or runs: the music the call paused stays paused. Pause always works.
     */
    public static boolean mayPlayFromControls(boolean callUp) {
        return !callUp;
    }

    /**
     * Back on GO's screen, what leaving it paused plays again (with the
     * setting on), but not when a ring or call brought GO's screen up.
     */
    public static boolean resumeOnReturn(boolean setting, boolean callUp) {
        return setting && !callUp;
    }

    /**
     * The sound vivo's music card sees: the page's media, or a GO call (its
     * voice plays through GO too). The card is never posted anew during a
     * call, and GO's quiet time starts when the call ends.
     */
    public static boolean soundForCard(boolean pageSound, boolean callUp) {
        return pageSound || callUp;
    }

    /**
     * How long GO keeps showing a player whose media dropped out between two
     * tracks (an app that makes a new element for the next track: GO knows it
     * only once its length is known).
     */
    public static final long TRACK_GAP_HOLD_MS = 4_000L;

    /**
     * The player GO shows stopped being media, or left the page, right after
     * it played or ended: the next track is likely on its way, so GO holds
     * its notification ({@link #TRACK_GAP_HOLD_MS}) instead of taking it down
     * (vivo's card goes with it, and a new one isn't made while sound plays).
     * Not when its frame or GO's page went, or it was paused.
     */
    public static boolean holdForNextTrack(boolean wasCurrent, boolean wasEligible, String wasState,
                                           boolean frameGone) {
        if (!wasCurrent || !wasEligible || frameGone) return false;
        return "playing".equals(wasState) || "buffering".equals(wasState) || "ended".equals(wasState);
    }

    /**
     * During that hold, GO leaves its notification as it is while nothing
     * plays: no teardown, and no switch to another, paused player. A playing
     * player, a dismiss or the end of the hold ends it.
     */
    public static boolean keepThroughGap(long nowMs, long holdUntilMs, boolean shown, boolean dismissed,
                                         boolean somethingPlays) {
        if (!shown || dismissed || somethingPlays) return false;
        return nowMs < holdUntilMs;
    }

    // ── Seeking and position ────────────────────────────────────────────────

    /** Where a seek lands, in seconds: never below 0 or past the end (when known). */
    public static double seekTarget(double positionSec, double deltaSec, double durationSec) {
        double target = positionSec + deltaSec;
        if (Double.isNaN(target)) target = 0;
        if (target < 0) target = 0;
        if (durationSec > 0 && !Double.isInfinite(durationSec) && target > durationSec) {
            target = Math.max(0, durationSec - 0.25);
        }
        return target;
    }

    /** Position now, from the last report (seconds) moved on by the rate while playing. */
    public static double positionNow(double reportedSec, long reportedAtMs, long nowMs,
                                     boolean playing, double rate, double durationSec) {
        double pos = Double.isNaN(reportedSec) || reportedSec < 0 ? 0 : reportedSec;
        if (playing && rate > 0 && nowMs > reportedAtMs) {
            pos += (nowMs - reportedAtMs) / 1000.0 * rate;
        }
        if (durationSec > 0 && !Double.isInfinite(durationSec) && pos > durationSec) pos = durationSec;
        return pos;
    }

    /** Duration for the system's seek bar in ms, or -1 when unknown or live. */
    public static long durationMs(double durationSec) {
        if (Double.isNaN(durationSec) || Double.isInfinite(durationSec) || durationSec <= 0) return -1L;
        return Math.round(durationSec * 1000.0);
    }

    // ── Timers ──────────────────────────────────────────────────────────────

    /** A paused player leaves the notification once paused this long ({@code closeAfterMin} 0 = never). */
    public static long msUntilClosePaused(long pausedSinceMs, long nowMs, int closeAfterMin) {
        if (closeAfterMin <= 0 || pausedSinceMs <= 0) return -1L;
        long due = pausedSinceMs + closeAfterMin * 60_000L;
        return Math.max(0L, due - nowMs);
    }

    /**
     * End-of-track sleep timer: ms until the current track ends, or -1 when
     * that cannot be known (paused, live, no duration).
     */
    public static long msUntilTrackEnds(double positionSec, double durationSec, boolean playing, double rate) {
        if (!playing || durationSec <= 0 || Double.isInfinite(durationSec) || Double.isNaN(durationSec)) return -1L;
        double r = rate > 0 ? rate : 1.0;
        double remaining = (durationSec - Math.max(0, positionSec)) / r;
        if (remaining < 0) remaining = 0;
        return Math.round(remaining * 1000.0);
    }

    // ── Text ────────────────────────────────────────────────────────────────

    public static final int MAX_TITLE_CHARS = 120;
    public static final int MAX_ARTIST_CHARS = 80;
    public static final int MAX_APP_CHARS = 48;

    /**
     * Text a frame sent for the notification: no control or direction-override
     * characters (they could make the lines read differently from what they
     * are), whitespace collapsed, cut to {@code max} code points with "…".
     * Null or blank gives "".
     */
    public static String cleanText(String raw, int max) {
        if (raw == null || max <= 0) return "";
        // Only look at a bounded prefix: a frame could send a huge string.
        String input = raw.length() > max * 8 + 64 ? raw.substring(0, max * 8 + 64) : raw;
        StringBuilder clean = new StringBuilder(Math.min(input.length(), max * 2 + 8));
        boolean space = false;
        int i = 0;
        while (i < input.length()) {
            int cp = input.codePointAt(i);
            i += Character.charCount(cp);
            if (Character.isWhitespace(cp) || Character.isSpaceChar(cp)) {
                space = clean.length() > 0;
                continue;
            }
            if (isHiddenCodePoint(cp)) continue;
            if (space) {
                clean.append(' ');
                space = false;
            }
            clean.appendCodePoint(cp);
        }
        String text = clean.toString();
        if (text.codePointCount(0, text.length()) <= max) return text;
        // max - 1 code points, then the ellipsis.
        int end = text.offsetByCodePoints(0, max - 1);
        return text.substring(0, end).trim() + "…";
    }

    /**
     * Control characters, lone surrogates and invisible format characters
     * (direction overrides and isolates, marks, BOM). Zero-width joiner and
     * non-joiner stay: emoji sequences and Persian or Indic text need them.
     * Characters unknown to an older Android stay too (new emoji).
     */
    private static boolean isHiddenCodePoint(int cp) {
        if (cp == 0x200C || cp == 0x200D) return false;
        int type = Character.getType(cp);
        return type == Character.CONTROL || type == Character.FORMAT || type == Character.SURROGATE;
    }

    /** Same name, ignoring case, spaces and punctuation ("Ear Bump" = "Ear-Bump"). */
    public static boolean sameName(String a, String b) {
        if (a == null || b == null) return false;
        String x = a.replaceAll("[^\\p{L}\\p{N}]+", "").toLowerCase(Locale.ROOT);
        String y = b.replaceAll("[^\\p{L}\\p{N}]+", "").toLowerCase(Locale.ROOT);
        return !x.isEmpty() && x.equals(y);
    }

    /**
     * The player's title: what the frame says plays, else the title of the
     * page it plays in, else "" ("Audio" / "Video"). A Q-App's page title is
     * the app's name ("Q-Music 2.0.4") and the second line says that already;
     * GO's own page has no title to show.
     */
    public static String titleText(String title, String pageTitle, Source source, boolean goPage) {
        if (title != null && !title.isEmpty()) return title;
        if (goPage || pageTitle == null || pageTitle.isEmpty() || source == null) return "";
        if ("APP".equals(source.service) || sameName(pageTitle, source.label)) return "";
        return pageTitle;
    }

    // ── Where the media comes from ──────────────────────────────────────────

    /** The app or site a frame belongs to, for the notification's small line. */
    public static final class Source {
        /** The Q-App or website name, or the site's host; "" for GO's own page. */
        public String label = "";
        /** APP, WEBSITE, or "" (GO's page, another site). */
        public String service = "";
        /** QDN name when the frame renders one (APP / WEBSITE), else "". */
        public String name = "";
    }

    /**
     * Reads the Q-App or website from a frame's URL. {@code reportedHref} comes
     * from the frame and is only used when its origin is the one the WebView
     * says sent the message ({@code trustedOrigin}); otherwise the trusted
     * origin's host is all that is shown. GO's own page gives an empty label.
     */
    public static Source sourceOf(String reportedHref, String trustedOrigin, boolean goPage) {
        Source source = new Source();
        if (goPage) return source;
        String origin = normalizeOrigin(trustedOrigin);
        URI uri = parse(reportedHref);
        if (uri != null && origin != null && origin.equals(originOf(uri))) {
            String[] named = qdnName(uri.getRawPath());
            if (named != null) {
                source.service = named[0];
                source.name = named[1];
                source.label = cleanText(named[1], MAX_APP_CHARS);
                return source;
            }
        }
        String host = hostOf(origin);
        source.label = host != null ? cleanText(host, MAX_APP_CHARS) : "";
        return source;
    }

    /** {service, name} for /render/APP/name, /render/WEBSITE/name, /APP/name, /WEBSITE/name. */
    static String[] qdnName(String rawPath) {
        if (rawPath == null) return null;
        String[] parts = rawPath.split("/");
        List<String> segments = new ArrayList<>();
        for (String part : parts) {
            if (!part.isEmpty()) segments.add(part);
        }
        int at = 0;
        if (!segments.isEmpty() && "render".equalsIgnoreCase(segments.get(0))) at = 1;
        if (segments.size() < at + 2) return null;
        String service = segments.get(at).toUpperCase(Locale.ROOT);
        if (!"APP".equals(service) && !"WEBSITE".equals(service)) return null;
        String name = decode(segments.get(at + 1));
        if (name == null || name.trim().isEmpty()) return null;
        return new String[] {service, name.trim()};
    }

    private static String decode(String raw) {
        try {
            return URLDecoder.decode(raw.replace("+", "%2B"), StandardCharsets.UTF_8.name());
        } catch (Exception e) {
            return null;
        }
    }

    private static URI parse(String href) {
        if (href == null || href.isEmpty() || href.length() > 4096) return null;
        try {
            URI uri = new URI(href);
            String scheme = uri.getScheme();
            if (scheme == null) return null;
            scheme = scheme.toLowerCase(Locale.ROOT);
            if (!"http".equals(scheme) && !"https".equals(scheme)) return null;
            return uri;
        } catch (Exception e) {
            return null;
        }
    }

    private static String originOf(URI uri) {
        if (uri == null || uri.getHost() == null) return null;
        String scheme = uri.getScheme().toLowerCase(Locale.ROOT);
        int port = uri.getPort();
        if (port == defaultPort(scheme)) port = -1;
        return scheme + "://" + uri.getHost().toLowerCase(Locale.ROOT) + (port > 0 ? ":" + port : "");
    }

    static String normalizeOrigin(String origin) {
        URI uri = parse(origin);
        return uri != null ? originOf(uri) : null;
    }

    private static String hostOf(String origin) {
        URI uri = parse(origin);
        return uri != null ? uri.getHost() : null;
    }

    private static int defaultPort(String scheme) {
        return "https".equals(scheme) ? 443 : 80;
    }

    // ── Limits on what a frame may send ─────────────────────────────────────

    /** Longest state message (a few hundred characters normally). */
    public static final int MAX_STATE_MESSAGE_CHARS = 8_000;
    /** Longest artwork message: a 512 px JPEG as a data: URL is about 60 KB. */
    public static final int MAX_ART_MESSAGE_CHARS = 1_200_000;
    /** The watcher's own MAX_PLAYERS (go_media_watch.js). */
    public static final int MAX_PLAYERS_PER_FRAME = 16;

    /**
     * GO takes one more player from a frame while it has fewer than
     * {@link #MAX_PLAYERS_PER_FRAME} there. "Loading…" stand-ins don't
     * count: their element already left the page, which keeps as many as GO
     * does, so counting one would refuse the very player that takes its
     * place, and "Loading…" would stay until its time is up.
     */
    public static boolean roomForPlayer(int tracked, int standIns) {
        return tracked - standIns < MAX_PLAYERS_PER_FRAME;
    }
    public static final int MAX_FRAMES = 32;
    /** Messages a frame may send per second; more are dropped. */
    public static final int MAX_MESSAGES_PER_SECOND = 30;

    /** Counts a frame's messages in one-second windows. */
    public static final class RateWindow {
        private long windowStartMs = -1L;
        private int count;

        /** True when one more message fits in this second. */
        public boolean allow(long nowMs) {
            if (windowStartMs < 0 || nowMs - windowStartMs >= 1000L || nowMs < windowStartMs) {
                windowStartMs = nowMs;
                count = 0;
            }
            if (count >= MAX_MESSAGES_PER_SECOND) return false;
            count++;
            return true;
        }
    }

    // ── Cover ───────────────────────────────────────────────────────────────

    /** {left, top, size} of the Qortal logo in a w × h cover: bottom right, about a quarter wide. */
    /**
     * The middle square of a picture, as {left, top, size}. The player shows
     * covers square: a video's 16:9 picture is cut to its middle, as an
     * album cover, instead of shrunk whole into the square.
     */
    public static int[] squareCrop(int width, int height) {
        int w = Math.max(1, width);
        int h = Math.max(1, height);
        int size = Math.min(w, h);
        return new int[] {(w - size) / 2, (h - size) / 2, size};
    }

    public static int[] logoBadgeRect(int width, int height) {
        int min = Math.max(1, Math.min(width, height));
        int size = Math.max(12, Math.round(min * 0.24f));
        int margin = Math.max(2, Math.round(min * 0.045f));
        return new int[] {width - margin - size, height - margin - size, size};
    }
}
