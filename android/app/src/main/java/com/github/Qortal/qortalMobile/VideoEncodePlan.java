package com.github.Qortal.qortalMobile;

/**
 * The numbers the video encoder uses for a Torq video, kept apart from the
 * Android code so they can be tested on their own. The page picks the
 * preset, size and bitrate (it knows the source from {@code probe}); these
 * clamps only keep what it asks for within what phone encoders handle.
 *
 * <pre>
 * preset        short side   video kb/s target / cap   AAC
 * Sharper       1080         4500 / 5000               128 k
 * Recommended    720         2200 / 2800               128 k
 * Smaller        480         1100 / 1400                96 k
 * Smallest       360          600 /  800                64 k
 * </pre>
 */
final class VideoEncodePlan {
    static final int MIN_SHORT_SIDE = 360;
    static final int MAX_SHORT_SIDE = 1080;
    static final int MIN_FRAME_RATE = 15;
    static final int MAX_FRAME_RATE = 30;
    static final float MIN_KEY_FRAME_INTERVAL = 2f;
    static final float MAX_KEY_FRAME_INTERVAL = 5f;
    static final int MIN_AUDIO_BIT_RATE = 64_000;
    static final int MAX_AUDIO_BIT_RATE = 128_000;
    /** Below this a picture falls apart at any size. */
    static final long MIN_VIDEO_BIT_RATE = 200_000L;
    /** The "safe" retry rung stays at 720 and under. */
    static final int SAFE_MAX_SHORT_SIDE = 720;

    private VideoEncodePlan() {}

    /**
     * The short side asked for, between 360 and 1080 and even. Not rounded
     * to 16: 360 stays 360 (CDD sizes 360/480/720/1080 all encode).
     */
    static int clampShortSide(int requested) {
        int side = Math.max(MIN_SHORT_SIDE, Math.min(MAX_SHORT_SIDE, requested));
        return side - (side % 2);
    }

    static int clampFrameRate(int fps) {
        return Math.max(MIN_FRAME_RATE, Math.min(MAX_FRAME_RATE, fps));
    }

    static float clampKeyFrameInterval(float seconds) {
        if (Float.isNaN(seconds)) return 3f;
        return Math.max(MIN_KEY_FRAME_INTERVAL, Math.min(MAX_KEY_FRAME_INTERVAL, seconds));
    }

    static int clampAudioBitRate(int bitRate) {
        return Math.max(MIN_AUDIO_BIT_RATE, Math.min(MAX_AUDIO_BIT_RATE, bitRate));
    }

    /** The preset's target video bitrate for a box of this short side. */
    static long targetVideoBitRate(int shortSide) {
        if (shortSide <= 360) return 600_000L;
        if (shortSide <= 480) return 1_100_000L;
        if (shortSide <= 720) return 2_200_000L;
        return 4_500_000L;
    }

    /** The most video bitrate a box of this short side gets. */
    static long capVideoBitRate(int shortSide) {
        if (shortSide <= 360) return 800_000L;
        if (shortSide <= 480) return 1_400_000L;
        if (shortSide <= 720) return 2_800_000L;
        return 5_000_000L;
    }

    /**
     * The video bitrate the page asked for, within the box's cap; without
     * one, the box's target.
     */
    static long clampVideoBitRate(long requested, int shortSide) {
        if (requested <= 0) return targetVideoBitRate(shortSide);
        return Math.max(MIN_VIDEO_BIT_RATE, Math.min(capVideoBitRate(shortSide), requested));
    }

    /** The "safe" rung: at most 720, rounded down to 16 for older encoders. */
    static int safeShortSide(int shortSide) {
        return align16(Math.min(shortSide, SAFE_MAX_SHORT_SIDE));
    }

    static long safeVideoBitRate(long bitRate, int safeShortSide) {
        return Math.min(bitRate, safeShortSide <= 480 ? 1_400_000L : 2_000_000L);
    }

    /** MediaCodec on some older SoCs wants sides divisible by 16. */
    static int align16(int value) {
        if (value <= 16) return 16;
        return (value / 16) * 16;
    }

    /**
     * The size the encoder writes for a {@code width} x {@code height}
     * source with at most {@code shortSide} on its short side: the
     * transcoder's AtMostResizer (aspect kept, both sides even), and the
     * source size when it is already small enough.
     */
    static int[] outputSize(int width, int height, int shortSide) {
        if (width <= 0 || height <= 0) return new int[] {0, 0};
        int minor = Math.min(width, height);
        if (minor <= shortSide) return new int[] {width, height};
        int major = Math.max(width, height);
        int outMinor = shortSide;
        int outMajor = (int) (shortSide / ((float) minor / (float) major));
        if (outMinor % 2 != 0) outMinor -= 1;
        if (outMajor % 2 != 0) outMajor -= 1;
        return width >= height
                ? new int[] {outMajor, outMinor}
                : new int[] {outMinor, outMajor};
    }

    /** "2:13", or "1:02:03" past an hour. */
    static String formatClock(long seconds) {
        long s = Math.max(0L, seconds);
        long hours = s / 3600L;
        long minutes = (s % 3600L) / 60L;
        long secs = s % 60L;
        if (hours > 0) {
            return hours + ":" + (minutes < 10 ? "0" : "") + minutes
                    + ":" + (secs < 10 ? "0" : "") + secs;
        }
        return minutes + ":" + (secs < 10 ? "0" : "") + secs;
    }

    /**
     * Seconds left at {@code percent} after {@code elapsedMs}, from the rate
     * so far; -1 while too early to tell (under 3 % or 3 s).
     */
    static long secondsLeft(long elapsedMs, int percent) {
        if (percent < 3 || percent >= 100 || elapsedMs < 3000L) return -1L;
        double total = elapsedMs * 100.0 / percent;
        return Math.max(0L, Math.round((total - elapsedMs) / 1000.0));
    }

    /** {@code template} with each {@code {key}} replaced. */
    static String fill(String template, String key, String value) {
        if (template == null) return "";
        return template.replace("{" + key + "}", value == null ? "" : value);
    }
}
