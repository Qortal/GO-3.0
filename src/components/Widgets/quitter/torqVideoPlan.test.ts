import { describe, expect, it } from 'vitest';
import type { VideoProbeResult } from '../../../plugins/VideoCompress';
import {
  defaultTorqVideoPreset,
  estimateVideoBytes,
  formatClock,
  listTorqVideoOptions,
  planTorqVideo,
  torqPlayability,
  videoTitleFromFileName,
} from './torqVideoPlan';

const MB = 1024 * 1024;
const PUBLIC_NODE = 500 * MB;
const OWN_NODE = 2000 * MB;

const probe = (over: Partial<VideoProbeResult> = {}): VideoProbeResult => ({
  durationSec: 60,
  width: 1920,
  height: 1080,
  rotation: 0,
  bitRate: 12_000_000,
  videoBitRate: 11_800_000,
  audioBitRate: 192_000,
  frameRate: 30,
  container: 'video/mp4',
  videoMime: 'video/avc',
  audioMime: 'audio/mp4a-latm',
  audioChannels: 2,
  sampleRate: 48_000,
  size: 90 * MB,
  encoder1080p: true,
  ...over,
});

const input = (p: VideoProbeResult | null, size = p?.size ?? 0) => ({
  size,
  mimeType: 'video/mp4',
  fileName: 'clip.mp4',
  probe: p,
  nodeLimitBytes: PUBLIC_NODE,
});

describe('Torq video plan', () => {
  it('converts a small HEVC MP4 instead of posting it as it is', () => {
    const hevc = probe({ videoMime: 'video/hevc', size: 4 * MB });
    const source = input(hevc);
    expect(torqPlayability(hevc)).toEqual({ playable: false, reason: 'hevc' });
    expect(defaultTorqVideoPreset(source)).toBe('recommended');
    const plan = planTorqVideo(source, 'keep');
    expect(plan.preset).toBe('recommended');
    expect(plan.transcode).toBe(true);
    expect(plan.mustConvert).toBe(true);
    expect(listTorqVideoOptions(source).map((o) => o.preset)).not.toContain(
      'keep'
    );
  });

  it('offers Keep as is only for a video Torq plays (H.264 + AAC)', () => {
    const h264 = input(probe());
    expect(listTorqVideoOptions(h264).map((o) => o.preset)).toContain('keep');
    const keep = planTorqVideo(h264, 'keep');
    expect(keep.transcode).toBe(false);
    expect(keep.estimatedBytes).toBe(90 * MB);

    // Sound Torq's MP4 check refuses (AC-3) and a Matroska file both convert.
    const ac3 = input(probe({ audioMime: 'audio/ac3' }));
    expect(listTorqVideoOptions(ac3).map((o) => o.preset)).not.toContain(
      'keep'
    );
    const mkv = input(probe({ container: 'video/x-matroska' }));
    expect(planTorqVideo(mkv, 'keep').transcode).toBe(true);
    // Without a probe nothing is known: convert to be sure.
    expect(planTorqVideo(input(null, 30 * MB), 'keep').transcode).toBe(true);
  });

  it('starts a small H.264 video as it is and everything else as Recommended', () => {
    expect(defaultTorqVideoPreset(input(probe({ size: 3 * MB })))).toBe('keep');
    expect(defaultTorqVideoPreset(input(probe({ size: 40 * MB })))).toBe(
      'recommended'
    );
    // VP9 plays, but the small-file shortcut is only for H.264.
    expect(
      defaultTorqVideoPreset(
        input(probe({ videoMime: 'video/x-vnd.on2.vp9', size: 3 * MB }))
      )
    ).toBe('recommended');
  });

  it('keeps a 480p source at 480p under Recommended', () => {
    const small = probe({
      width: 854,
      height: 480,
      videoBitRate: 3_000_000,
      size: 30 * MB,
    });
    const plan = planTorqVideo(input(small), 'recommended');
    expect(plan.shortSide).toBe(480);
    // The 480p tier's numbers, not 720p's.
    expect(plan.videoBitRate).toBeLessThanOrEqual(1_400_000);
  });

  it('follows the preset table for a 1080p source', () => {
    const source = input(probe());
    const recommended = planTorqVideo(source, 'recommended');
    expect(recommended.shortSide).toBe(720);
    expect(recommended.videoBitRate).toBe(2_200_000);
    expect(recommended.audioBitRate).toBe(128_000);
    const smallest = planTorqVideo(source, 'smallest');
    expect(smallest.shortSide).toBe(360);
    expect(smallest.frameRate).toBe(24);
    expect(smallest.videoBitRate).toBe(600_000);
    expect(smallest.audioBitRate).toBe(64_000);
    expect(planTorqVideo(source, 'sharper').shortSide).toBe(1080);
  });

  it('offers Sharper only for 1080p sources the encoder takes', () => {
    const presets = (p: VideoProbeResult) =>
      listTorqVideoOptions(input(p)).map((o) => o.preset);
    expect(presets(probe())).toContain('sharper');
    expect(presets(probe({ encoder1080p: false }))).not.toContain('sharper');
    expect(presets(probe({ width: 1280, height: 720 }))).not.toContain(
      'sharper'
    );
  });

  it('never goes above the source bitrate (more for efficient codecs)', () => {
    const lowAvc = probe({ videoBitRate: 1_000_000, size: 20 * MB });
    expect(planTorqVideo(input(lowAvc), 'recommended').videoBitRate).toBe(
      1_000_000
    );
    const lowHevc = probe({
      videoMime: 'video/hevc',
      videoBitRate: 1_000_000,
      size: 20 * MB,
    });
    expect(planTorqVideo(input(lowHevc), 'recommended').videoBitRate).toBe(
      1_500_000
    );
  });

  it('never estimates more than the original', () => {
    // A tiny, low-bitrate file: the plan must not grow it.
    const tiny = probe({
      bitRate: 300_000,
      videoBitRate: 0,
      audioBitRate: 0,
      size: 2 * MB,
    });
    for (const option of listTorqVideoOptions(input(tiny))) {
      expect(option.plan.estimatedBytes).toBeLessThanOrEqual(2 * MB);
    }
  });

  it('estimates size from bitrate and length', () => {
    // (2.2 M + 128 k) × 60 s × 1.015 / 8 + 256 KiB ≈ 17.99 MB
    expect(estimateVideoBytes(2_200_000, 128_000, 60)).toBe(
      Math.round((2_328_000 * 60 * 1.015) / 8 + 256 * 1024)
    );
  });

  it('steps a long video down to a size the node takes', () => {
    // 40 minutes of 1080p: Recommended is about 700 MB, over a public node.
    const long = probe({ durationSec: 2400, size: 3600 * MB });
    const plan = planTorqVideo(
      { ...input(long), nodeLimitBytes: PUBLIC_NODE },
      'recommended'
    );
    expect(plan.steppedDown).toBe(true);
    expect(plan.preset).toBe('smaller');
    expect(plan.estimatedBytes).toBeLessThanOrEqual(PUBLIC_NODE);
    expect(plan.overLimit).toBe(false);
    // The own node's 2 GB limit takes it at the size asked for.
    const own = planTorqVideo(
      { ...input(long), nodeLimitBytes: OWN_NODE },
      'recommended'
    );
    expect(own.steppedDown).toBe(false);
    expect(own.preset).toBe('recommended');
  });

  it('says so when even the smallest size is over the limit', () => {
    const huge = probe({ durationSec: 4 * 3600, size: 9000 * MB });
    const plan = planTorqVideo(input(huge), 'recommended');
    expect(plan.preset).toBe('smallest');
    expect(plan.overLimit).toBe(true);
  });

  it('formats the time left', () => {
    expect(formatClock(133)).toBe('2:13');
    expect(formatClock(5)).toBe('0:05');
    expect(formatClock(3723)).toBe('1:02:03');
  });

  it('never asks native to pass audio through', () => {
    const plan = planTorqVideo(input(probe()), 'recommended');
    expect(plan).not.toHaveProperty('passThroughAudio');
  });
});

describe('Torq video titles from file names', () => {
  it('turns a camera name into its date', () => {
    const title = videoTitleFromFileName('VID_20261221_101530.mp4');
    expect(title?.kind).toBe('date');
    if (title?.kind === 'date') {
      expect(title.date.getFullYear()).toBe(2026);
      expect(title.date.getMonth()).toBe(11);
      expect(title.date.getDate()).toBe(21);
    }
    expect(videoTitleFromFileName('PXL_20260704_183012345.mp4')?.kind).toBe(
      'date'
    );
  });

  it("reads the date in a Samsung camera's name, which has no prefix", () => {
    const title = videoTitleFromFileName('20261214_183012.mp4');
    expect(title?.kind).toBe('date');
    if (title?.kind === 'date') {
      expect(title.date.getFullYear()).toBe(2026);
      expect(title.date.getMonth()).toBe(11);
      expect(title.date.getDate()).toBe(14);
    }
    expect(videoTitleFromFileName('20261214_183012(1).mp4')?.kind).toBe('date');
    // Not a date: no title from it, and a name that only starts with one
    // keeps its words.
    expect(videoTitleFromFileName('20261399_183012.mp4')).toBeNull();
    expect(videoTitleFromFileName('20261214 beach day.mp4')).toEqual({
      kind: 'name',
      title: '20261214 beach day',
    });
  });

  it('keeps a real name, with _ and . as spaces', () => {
    expect(videoTitleFromFileName('our_trip.to.the_lake.mov')).toEqual({
      kind: 'name',
      title: 'our trip to the lake',
    });
  });

  it('gives nothing for an empty or all-number name', () => {
    expect(videoTitleFromFileName('')).toBeNull();
    expect(videoTitleFromFileName('1234567.mp4')).toBeNull();
  });
});
