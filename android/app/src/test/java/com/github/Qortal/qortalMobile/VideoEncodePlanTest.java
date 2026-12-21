package com.github.Qortal.qortalMobile;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;

import org.junit.Test;

public class VideoEncodePlanTest {
    @Test
    public void shortSideStaysWhatThePresetAsksFor() {
        // 360 used to become 352 (rounded to 16); 1080 used to be refused.
        assertEquals(360, VideoEncodePlan.clampShortSide(360));
        assertEquals(480, VideoEncodePlan.clampShortSide(480));
        assertEquals(720, VideoEncodePlan.clampShortSide(720));
        assertEquals(1080, VideoEncodePlan.clampShortSide(1080));
    }

    @Test
    public void shortSideIsClampedAndEven() {
        assertEquals(360, VideoEncodePlan.clampShortSide(144));
        assertEquals(1080, VideoEncodePlan.clampShortSide(2160));
        assertEquals(540, VideoEncodePlan.clampShortSide(541));
    }

    @Test
    public void presetBitratesFollowTheTable() {
        assertEquals(600_000L, VideoEncodePlan.targetVideoBitRate(360));
        assertEquals(800_000L, VideoEncodePlan.capVideoBitRate(360));
        assertEquals(1_100_000L, VideoEncodePlan.targetVideoBitRate(480));
        assertEquals(1_400_000L, VideoEncodePlan.capVideoBitRate(480));
        assertEquals(2_200_000L, VideoEncodePlan.targetVideoBitRate(720));
        assertEquals(2_800_000L, VideoEncodePlan.capVideoBitRate(720));
        assertEquals(4_500_000L, VideoEncodePlan.targetVideoBitRate(1080));
        assertEquals(5_000_000L, VideoEncodePlan.capVideoBitRate(1080));
    }

    @Test
    public void bitrateFromThePageIsKeptWithinTheBox() {
        // What the page asks for is used as it is when it fits the box...
        assertEquals(1_250_000L, VideoEncodePlan.clampVideoBitRate(1_250_000L, 720));
        // ...never above the box's cap, never below the floor.
        assertEquals(800_000L, VideoEncodePlan.clampVideoBitRate(3_000_000L, 360));
        assertEquals(5_000_000L, VideoEncodePlan.clampVideoBitRate(9_000_000L, 1080));
        assertEquals(200_000L, VideoEncodePlan.clampVideoBitRate(50_000L, 720));
        // Nothing asked: the box's target.
        assertEquals(2_200_000L, VideoEncodePlan.clampVideoBitRate(0L, 720));
    }

    @Test
    public void audioFrameRateAndKeyFramesAreClamped() {
        assertEquals(64_000, VideoEncodePlan.clampAudioBitRate(32_000));
        assertEquals(96_000, VideoEncodePlan.clampAudioBitRate(96_000));
        assertEquals(128_000, VideoEncodePlan.clampAudioBitRate(320_000));
        assertEquals(15, VideoEncodePlan.clampFrameRate(5));
        assertEquals(24, VideoEncodePlan.clampFrameRate(24));
        assertEquals(30, VideoEncodePlan.clampFrameRate(60));
        assertEquals(2f, VideoEncodePlan.clampKeyFrameInterval(1f), 0.001f);
        assertEquals(5f, VideoEncodePlan.clampKeyFrameInterval(9f), 0.001f);
    }

    @Test
    public void onlyTheSafeRungRoundsTo16() {
        assertEquals(352, VideoEncodePlan.safeShortSide(360));
        assertEquals(720, VideoEncodePlan.safeShortSide(1080));
        assertEquals(1_400_000L, VideoEncodePlan.safeVideoBitRate(2_000_000L, 352));
        assertEquals(2_000_000L, VideoEncodePlan.safeVideoBitRate(2_800_000L, 720));
    }

    @Test
    public void outputSizeMatchesTheResizer() {
        // Landscape and portrait 1080p down to 720.
        assertArrayEquals(new int[] {1280, 720}, VideoEncodePlan.outputSize(1920, 1080, 720));
        assertArrayEquals(new int[] {720, 1280}, VideoEncodePlan.outputSize(1080, 1920, 720));
        // A source already within the box keeps its size.
        assertArrayEquals(new int[] {854, 480}, VideoEncodePlan.outputSize(854, 480, 720));
        // 1080 is allowed.
        assertArrayEquals(new int[] {1920, 1080}, VideoEncodePlan.outputSize(3840, 2160, 1080));
        assertArrayEquals(new int[] {640, 360}, VideoEncodePlan.outputSize(1920, 1080, 360));
    }

    @Test
    public void timeLeftComesFromTheRateSoFar() {
        assertEquals(-1L, VideoEncodePlan.secondsLeft(10_000L, 2));
        assertEquals(-1L, VideoEncodePlan.secondsLeft(1_000L, 50));
        assertEquals(30L, VideoEncodePlan.secondsLeft(30_000L, 50));
        assertEquals(90L, VideoEncodePlan.secondsLeft(30_000L, 25));
        assertEquals("2:13", VideoEncodePlan.formatClock(133));
        assertEquals("0:05", VideoEncodePlan.formatClock(5));
        assertEquals("1:02:03", VideoEncodePlan.formatClock(3723));
        assertEquals("noch 2:13", VideoEncodePlan.fill("noch {time}", "time", "2:13"));
    }
}
