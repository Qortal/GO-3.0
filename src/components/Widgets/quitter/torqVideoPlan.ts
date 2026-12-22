/**
 * How GO prepares a video for a Torq post: presets named for what they do in
 * Torq, whether the original may go up as it is, and what each choice would
 * weigh. Pure, so the composer, the editor and the tests share one answer.
 *
 * Presets (the phone's encoder makes H.264 + AAC MP4):
 *
 * | Preset              | Short side | fps  | Video kb/s target / cap | AAC   |
 * | ------------------- | ---------- | ---- | ----------------------- | ----- |
 * | Recommended (Torq)  | up to 720  | ≤ 30 | 2200 / 2800             | 128 k |
 * | Sharper             | up to 1080 | ≤ 30 | 4500 / 5000             | 128 k |
 * | Smaller, faster     | up to 480  | ≤ 30 | 1100 / 1400             | 96 k  |
 * | Smallest            | up to 360  | ≤ 24 | 600 / 800               | 64 k  |
 *
 * Rules, as Hub's video publisher has them: a source smaller than the box
 * keeps its size; the video bitrate never goes above the source's (× 1.5 for
 * HEVC, × 1.4 VP9, × 1.8 AV1, which say more per bit than H.264) nor above
 * what keeps the file under the original's size; a video whose estimate is
 * over the node's limit gets the next size down.
 */
import type { VideoProbeResult } from '../../../plugins/VideoCompress';

export type TorqVideoPreset =
  | 'recommended'
  | 'sharper'
  | 'smaller'
  | 'smallest'
  | 'keep';

type EncodePreset = Exclude<TorqVideoPreset, 'keep'>;

type PresetSpec = {
  shortSide: number;
  maxFps: number;
  targetVideoBps: number;
  capVideoBps: number;
  audioBps: number;
  keyFrameInterval: number;
};

export const TORQ_VIDEO_PRESETS: Record<EncodePreset, PresetSpec> = {
  sharper: {
    shortSide: 1080,
    maxFps: 30,
    targetVideoBps: 4_500_000,
    capVideoBps: 5_000_000,
    audioBps: 128_000,
    keyFrameInterval: 4,
  },
  recommended: {
    shortSide: 720,
    maxFps: 30,
    targetVideoBps: 2_200_000,
    capVideoBps: 2_800_000,
    audioBps: 128_000,
    keyFrameInterval: 4,
  },
  smaller: {
    shortSide: 480,
    maxFps: 30,
    targetVideoBps: 1_100_000,
    capVideoBps: 1_400_000,
    audioBps: 96_000,
    keyFrameInterval: 5,
  },
  smallest: {
    shortSide: 360,
    maxFps: 24,
    targetVideoBps: 600_000,
    capVideoBps: 800_000,
    audioBps: 64_000,
    keyFrameInterval: 5,
  },
};

/** Largest first: the order sizes step down in. */
const STEP_DOWN: EncodePreset[] = [
  'sharper',
  'recommended',
  'smaller',
  'smallest',
];

export const DEFAULT_TORQ_VIDEO_PRESET: TorqVideoPreset = 'recommended';

const MB = 1024 * 1024;
/** MP4 boxes and the like, on top of the streams. */
const CONTAINER_OVERHEAD = 1.015;
const CONTAINER_FIXED_BYTES = 256 * 1024;
/** Below this the picture falls apart (native clamps there too). */
const MIN_VIDEO_BPS = 200_000;
/** A playable original this small goes up as it is by default. */
const SMALL_PLAYABLE_BYTES = 5 * MB;
/** Past this, viewers wait for the whole download before it plays. */
export const TORQ_BIG_VIDEO_BYTES = 100 * MB;

/** How much more an efficient codec says per bit than H.264. */
const CODEC_EFFICIENCY: Record<string, number> = {
  hevc: 1.5,
  vp9: 1.4,
  av1: 1.8,
};

export type VideoCodec =
  | 'avc'
  | 'hevc'
  | 'vp8'
  | 'vp9'
  | 'av1'
  | 'mpeg4'
  | 'h263'
  | 'dolby-vision'
  | '';

export function videoCodecOf(mime?: string): VideoCodec {
  const value = String(mime || '').toLowerCase();
  if (!value) return '';
  if (value === 'video/avc' || value.includes('h264')) return 'avc';
  if (value === 'video/hevc' || value.includes('h265')) return 'hevc';
  if (value.includes('dolby-vision')) return 'dolby-vision';
  if (value.includes('vp9')) return 'vp9';
  if (value.includes('vp8')) return 'vp8';
  if (value.includes('av01') || value.includes('av1')) return 'av1';
  if (value === 'video/mp4v-es') return 'mpeg4';
  if (value === 'video/3gpp' || value.includes('h263')) return 'h263';
  return '';
}

export function audioCodecOf(mime?: string): string {
  const value = String(mime || '').toLowerCase();
  if (!value) return '';
  if (value === 'audio/mp4a-latm' || value.includes('aac')) return 'aac';
  if (value === 'audio/mpeg' || value.includes('mp3')) return 'mp3';
  if (value.includes('opus')) return 'opus';
  if (value.includes('vorbis')) return 'vorbis';
  if (value.includes('flac')) return 'flac';
  return value.replace(/^audio\//, '');
}

type ContainerFamily = 'mp4' | 'webm' | 'other';

function containerOf(
  probe: VideoProbeResult | null,
  mimeType?: string,
  fileName?: string
): ContainerFamily {
  const fromMime = (mime: string): ContainerFamily | null => {
    const value = mime.toLowerCase();
    if (!value || value === 'video/*') return null;
    if (/webm/.test(value)) return 'webm';
    if (/(mp4|quicktime|3gpp|m4v)/.test(value)) return 'mp4';
    return 'other';
  };
  const probed = fromMime(probe?.container || '');
  if (probed) return probed;
  const declared = fromMime(mimeType || '');
  if (declared) return declared;
  const ext = /\.([^.]+)$/.exec(fileName || '')?.[1]?.toLowerCase() || '';
  if (ext === 'webm') return 'webm';
  if (['mp4', 'm4v', 'mov', 'qt', '3gp'].includes(ext)) return 'mp4';
  return 'other';
}

/** Torq's own check (its video picker): what Hub and Torq play as it is. */
const PLAYABLE: Record<'mp4' | 'webm', { video: string[]; audio: string[] }> = {
  mp4: { video: ['avc', 'vp9', 'av1'], audio: ['aac', 'mp3', 'opus', 'flac'] },
  webm: { video: ['vp8', 'vp9', 'av1'], audio: ['vorbis', 'opus'] },
};

export type TorqPlayability = {
  playable: boolean;
  /**
   * Why not (absent when it plays): hevc, which Hub and Torq can't play;
   * container or codec for anything else; unknown without a probe.
   */
  reason?: 'hevc' | 'container' | 'codec' | 'unknown';
};

/**
 * Whether the original plays in Torq and Hub as it is. Without a probe only
 * the container is known, so a phone video is converted to be sure.
 */
export function torqPlayability(
  probe: VideoProbeResult | null,
  mimeType?: string,
  fileName?: string
): TorqPlayability {
  const container = containerOf(probe, mimeType, fileName);
  if (container === 'other') return { playable: false, reason: 'container' };
  if (!probe || !probe.videoMime) return { playable: false, reason: 'unknown' };
  const video = videoCodecOf(probe.videoMime);
  if (video === 'hevc' || video === 'dolby-vision') {
    return { playable: false, reason: 'hevc' };
  }
  const rules = PLAYABLE[container];
  if (!rules.video.includes(video)) return { playable: false, reason: 'codec' };
  const audio = audioCodecOf(probe.audioMime);
  if (audio && !rules.audio.includes(audio)) {
    return { playable: false, reason: 'codec' };
  }
  return { playable: true };
}

/** Phone originals run about 12 Mb/s: a length guess when none is known. */
export function inferDurationSec(fileSize: number, durationSec?: number) {
  if (durationSec && durationSec > 0.5) return durationSec;
  if (fileSize > 0) {
    return Math.max(8, Math.min(1800, (fileSize * 8) / 12_000_000));
  }
  return 60;
}

/** Bytes for `seconds` at these bitrates, MP4 overhead included. */
export function estimateVideoBytes(
  videoBps: number,
  audioBps: number,
  seconds: number
): number {
  return Math.round(
    ((videoBps + audioBps) * seconds * CONTAINER_OVERHEAD) / 8 +
      CONTAINER_FIXED_BYTES
  );
}

const shortSideOf = (probe: VideoProbeResult | null) =>
  probe && probe.width > 0 && probe.height > 0
    ? Math.min(probe.width, probe.height)
    : 0;

/** The table's numbers for the size a video actually comes out at. */
function specForSide(shortSide: number): PresetSpec {
  if (shortSide <= 360) return TORQ_VIDEO_PRESETS.smallest;
  if (shortSide <= 480) return TORQ_VIDEO_PRESETS.smaller;
  if (shortSide <= 720) return TORQ_VIDEO_PRESETS.recommended;
  return TORQ_VIDEO_PRESETS.sharper;
}

/** The video bits/s of the original, from the probe or the file size. */
function sourceVideoBps(
  probe: VideoProbeResult | null,
  size: number,
  seconds: number
): number {
  if (!probe) return 0;
  if (probe.videoBitRate > 0) return probe.videoBitRate;
  const audio = probe.audioBitRate > 0 ? probe.audioBitRate : 128_000;
  if (probe.bitRate > 0) return Math.max(0, probe.bitRate - audio);
  if (size > 0 && seconds > 0) {
    return Math.max(0, (size * 8) / seconds - audio);
  }
  return 0;
}

export type TorqVideoInput = {
  size: number;
  mimeType?: string;
  fileName?: string;
  probe: VideoProbeResult | null;
  /** What the node takes (MAX_SIZE_PUBLIC_NODE or MAX_SIZE_PUBLISH). */
  nodeLimitBytes: number;
};

export type TorqVideoPlan = {
  /** The preset used (a smaller one than asked when the limit says so). */
  preset: TorqVideoPreset;
  requested: TorqVideoPreset;
  /** A smaller size than asked, so the node takes the video. */
  steppedDown: boolean;
  /** Over the node's limit even at the smallest size. */
  overLimit: boolean;
  /** The native encoder runs. */
  transcode: boolean;
  /** The original does not play in Torq as it is. */
  mustConvert: boolean;
  /** Output short side, in pixels (the source's own when it is smaller). */
  shortSide: number;
  frameRate: number;
  keyFrameInterval: number;
  videoBitRate: number;
  audioBitRate: number;
  /** 0 = keep the input's channels. */
  audioChannels: number;
  estimatedBytes: number;
  durationSec: number;
  /** The length came from the file, not from a guess. */
  durationKnown: boolean;
};

function encodePlan(
  input: TorqVideoInput,
  preset: EncodePreset,
  seconds: number
): Omit<
  TorqVideoPlan,
  'requested' | 'steppedDown' | 'overLimit' | 'mustConvert' | 'durationKnown'
> {
  const spec = TORQ_VIDEO_PRESETS[preset];
  const sourceSide = shortSideOf(input.probe);
  const shortSide =
    sourceSide > 0 ? Math.min(sourceSide, spec.shortSide) : spec.shortSide;
  const tier = specForSide(shortSide);
  const sourceFps = input.probe?.frameRate || 0;
  const frameRate =
    sourceFps > 0 ? Math.min(spec.maxFps, Math.round(sourceFps)) : spec.maxFps;
  const hasAudio = input.probe ? Boolean(input.probe.audioMime) : true;
  const audioBitRate = spec.audioBps;
  const audioBps = hasAudio ? audioBitRate : 0;

  let videoBitRate = Math.min(spec.targetVideoBps, tier.targetVideoBps);
  const source = sourceVideoBps(input.probe, input.size, seconds);
  if (source > 0) {
    const factor = CODEC_EFFICIENCY[videoCodecOf(input.probe?.videoMime)] ?? 1;
    videoBitRate = Math.min(videoBitRate, source * factor);
  }
  if (input.size > 0 && seconds > 0) {
    const underOriginal =
      ((input.size - CONTAINER_FIXED_BYTES) * 8) /
        (seconds * CONTAINER_OVERHEAD) -
      audioBps;
    videoBitRate = Math.min(videoBitRate, underOriginal);
  }
  videoBitRate = Math.round(
    Math.max(MIN_VIDEO_BPS, Math.min(tier.capVideoBps, videoBitRate))
  );

  let estimatedBytes = estimateVideoBytes(videoBitRate, audioBps, seconds);
  if (input.size > 0) estimatedBytes = Math.min(estimatedBytes, input.size);
  return {
    preset,
    transcode: true,
    shortSide,
    frameRate,
    keyFrameInterval: spec.keyFrameInterval,
    videoBitRate,
    audioBitRate,
    audioChannels: 0,
    estimatedBytes,
    durationSec: seconds,
  };
}

/**
 * The plan for one preset. Keep as is only where the original plays and
 * fits; otherwise it falls back to Recommended.
 */
export function planTorqVideo(
  input: TorqVideoInput,
  requested: TorqVideoPreset = DEFAULT_TORQ_VIDEO_PRESET
): TorqVideoPlan {
  const durationKnown = Boolean(input.probe && input.probe.durationSec > 0.5);
  const seconds = inferDurationSec(input.size, input.probe?.durationSec);
  const playable = torqPlayability(input.probe, input.mimeType, input.fileName);
  const mustConvert = !playable.playable;

  if (
    requested === 'keep' &&
    playable.playable &&
    (input.size <= 0 || input.size <= input.nodeLimitBytes)
  ) {
    const sourceSide = shortSideOf(input.probe);
    return {
      preset: 'keep',
      requested,
      steppedDown: false,
      overLimit: false,
      transcode: false,
      mustConvert: false,
      shortSide: sourceSide,
      frameRate: Math.round(input.probe?.frameRate || 0),
      keyFrameInterval: 0,
      videoBitRate: 0,
      audioBitRate: 0,
      audioChannels: 0,
      estimatedBytes: Math.max(0, input.size),
      durationSec: seconds,
      durationKnown,
    };
  }

  let preset: EncodePreset =
    requested === 'keep' ? 'recommended' : (requested as EncodePreset);
  let plan = encodePlan(input, preset, seconds);
  let steppedDown = false;
  while (
    input.nodeLimitBytes > 0 &&
    plan.estimatedBytes > input.nodeLimitBytes &&
    STEP_DOWN.indexOf(preset) < STEP_DOWN.length - 1
  ) {
    preset = STEP_DOWN[STEP_DOWN.indexOf(preset) + 1];
    plan = encodePlan(input, preset, seconds);
    steppedDown = true;
  }
  return {
    ...plan,
    requested,
    steppedDown,
    overLimit:
      input.nodeLimitBytes > 0 && plan.estimatedBytes > input.nodeLimitBytes,
    mustConvert,
    durationKnown,
  };
}

export type TorqVideoOption = {
  preset: TorqVideoPreset;
  plan: TorqVideoPlan;
};

/**
 * The presets to offer for this video: Sharper only for a 1080p source the
 * encoder takes at 1080p; Keep as is only for an original that plays and
 * fits the node.
 */
export function listTorqVideoOptions(input: TorqVideoInput): TorqVideoOption[] {
  const presets: TorqVideoPreset[] = ['recommended'];
  if (shortSideOf(input.probe) >= 1080 && input.probe?.encoder1080p) {
    presets.push('sharper');
  }
  presets.push('smaller', 'smallest');
  const keep = planTorqVideo(input, 'keep');
  const options = presets.map((preset) => ({
    preset,
    plan: planTorqVideo(input, preset),
  }));
  if (keep.preset === 'keep') options.push({ preset: 'keep', plan: keep });
  return options;
}

/**
 * The preset a newly attached video starts with: a small H.264 original
 * that plays as it is stays as it is (re-encoding it would only lose
 * picture), everything else gets Recommended.
 */
export function defaultTorqVideoPreset(input: TorqVideoInput): TorqVideoPreset {
  const playable = torqPlayability(input.probe, input.mimeType, input.fileName);
  if (
    playable.playable &&
    videoCodecOf(input.probe?.videoMime) === 'avc' &&
    input.size > 0 &&
    input.size < SMALL_PLAYABLE_BYTES
  ) {
    return 'keep';
  }
  return DEFAULT_TORQ_VIDEO_PRESET;
}

/** Display names of the codecs ("1080p HEVC"). */
export function videoCodecLabel(mime?: string): string {
  const codec = videoCodecOf(mime);
  const names: Record<string, string> = {
    avc: 'H.264',
    hevc: 'HEVC',
    vp8: 'VP8',
    vp9: 'VP9',
    av1: 'AV1',
    mpeg4: 'MPEG-4',
    h263: 'H.263',
    'dolby-vision': 'Dolby Vision',
  };
  return names[codec] || '';
}

/** "2:13", or "1:02:03" past an hour. */
export function formatClock(totalSeconds: number): string {
  const s = Math.max(0, Math.round(totalSeconds));
  const hours = Math.floor(s / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  const pad = (n: number) => String(n).padStart(2, '0');
  return hours > 0
    ? `${hours}:${pad(minutes)}:${pad(seconds)}`
    : `${minutes}:${pad(seconds)}`;
}

const CAMERA_NAME =
  /^(?:VID|PXL|IMG|MVIMG|MOV|video|Screenrecorder|Screen_Recording|screen-recording)[_-]?(\d{4})(\d{2})(\d{2})/i;
/** Samsung's camera names have no prefix: 20261221_101530(1).mp4. */
const BARE_CAMERA_NAME = /^(\d{4})(\d{2})(\d{2})(?:[_\s-]\d{6}[\d_()\s-]*)?$/;

/**
 * A title from the file name: without its extension, `_` and `.` as spaces.
 * A camera's own name (VID_20261221_…, PXL_…, Samsung's 20261221_101530)
 * says nothing, so that one becomes the date it was filmed, for
 * `datedTitle` to word.
 */
export function videoTitleFromFileName(
  fileName: string
): { kind: 'name'; title: string } | { kind: 'date'; date: Date } | null {
  const base = String(fileName || '')
    .replace(/^.*[\\/]/, '')
    .replace(/\.[^.]+$/, '')
    .trim();
  if (!base) return null;
  const camera = CAMERA_NAME.exec(base) || BARE_CAMERA_NAME.exec(base);
  if (camera) {
    const [, y, m, d] = camera;
    const date = new Date(Number(y), Number(m) - 1, Number(d));
    if (
      date.getFullYear() === Number(y) &&
      date.getMonth() === Number(m) - 1 &&
      date.getDate() === Number(d)
    ) {
      return { kind: 'date', date };
    }
  }
  const title = base.replace(/[_.]+/g, ' ').replace(/\s+/g, ' ').trim();
  if (!title || /^\d+$/.test(title.replace(/\s/g, ''))) return null;
  return { kind: 'name', title };
}
