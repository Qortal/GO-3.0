import { registerPlugin, type PluginListenerHandle } from '@capacitor/core';
import { isAndroidApp } from '../utils/androidApp';

/**
 * The progress notification's texts, in GO's language. `{percent}`, `{time}`
 * and `{size}` are filled in natively.
 */
export type VideoCompressLabels = {
  starting?: string;
  /** With `{percent}`. */
  progress?: string;
  /** With `{time}` ("2:13"). */
  timeLeft?: string;
  retrying?: string;
  ready?: string;
  /** With `{size}`. */
  readyText?: string;
  failed?: string;
  canceled?: string;
  /** The notification's Cancel button. */
  cancel?: string;
};

export type VideoCompressOptions = {
  /** Absolute filesystem path or content:// URI */
  path: string;
  /** Sent back on this job's progress events. */
  jobId?: string;
  /** Skip when source is smaller than this (default 0 — plan decides). */
  skipIfBelowBytes?: number;
  /**
   * When true, always MediaCodec-transcode to H.264 MP4 even if under the
   * size skip threshold (used for HEVC, MOV, WebM, MKV, 3GP sources).
   */
  forceTranscode?: boolean;
  /** Most pixels on the output's short side (360–1080; default 720). */
  shortSide?: number;
  /** Video bitrate in bits/s (clamped natively to the box's cap). */
  videoBitRate?: number;
  /** Cap output frame rate for faster encodes (default 30). */
  frameRate?: number;
  /** Keyframe interval in seconds (higher = faster encode). */
  keyFrameInterval?: number;
  /** AAC audio bitrate when re-encoding (default 96000). */
  audioBitRate?: number;
  /**
   * Audio channel count when re-encoding. 0/omit = keep input;
   * 1 = force mono (slightly less audio work).
   */
  audioChannels?: number;
  /** Title shown on the OS progress notification. */
  notificationTitle?: string;
  labels?: VideoCompressLabels;
};

/** What native `probe` reads from a video file. */
export type VideoProbeResult = {
  durationSec: number;
  /** As stored (before rotation). */
  width: number;
  height: number;
  rotation: number;
  /** Whole file, bits/s; 0 when unknown. */
  bitRate: number;
  /** Video track, bits/s; 0 when the file does not say. */
  videoBitRate: number;
  audioBitRate: number;
  frameRate: number;
  /** Container type, e.g. video/mp4, video/webm, video/x-matroska. */
  container: string;
  /** e.g. video/avc, video/hevc, video/x-vnd.on2.vp9, video/av01. */
  videoMime: string;
  /** e.g. audio/mp4a-latm, audio/opus, audio/mpeg; '' without sound. */
  audioMime: string;
  audioChannels: number;
  sampleRate: number;
  size: number;
  /** The phone's H.264 encoder takes this video at 1080p. */
  encoder1080p: boolean;
};

export type VideoCompressResult = {
  path: string;
  uri: string;
  size: number;
  skipped: boolean;
  compressed: boolean;
};

export type VideoCompressProgressEvent = {
  progress: number;
  state: 'starting' | 'compressing' | 'completed' | 'failed' | string;
  /** Output file the running attempt is writing (present while 0–99%). */
  path?: string;
  /** Seconds left at the rate so far; -1 (or absent) while unknown. */
  etaSec?: number;
  /** The `jobId` the compress call gave (absent for audio extracts). */
  jobId?: string;
};

export type VideoCompressStatResult = {
  path: string;
  size: number;
  exists: boolean;
};

export type VideoCompressServeResult = {
  url: string;
  path: string;
  size: number;
};

export type VideoCacheDownloadResult = {
  path: string;
  size: number;
};

export type VideoExtractAudioResult = {
  path: string;
  uri: string;
  size: number;
};

export interface VideoCompressPlugin {
  compress(options: VideoCompressOptions): Promise<VideoCompressResult>;
  /** Length, size, codecs and container of a video. */
  probe(options: { path: string }): Promise<VideoProbeResult>;
  cancel(): Promise<void>;
  /** Native file size. */
  stat(options: { path: string }): Promise<VideoCompressStatResult>;
  /**
   * Serve a local file on http://127.0.0.1 so WebView fetch() can read full
   * bytes (convertFileSrc truncates large videos on Android).
   */
  serveFile(options: { path: string }): Promise<VideoCompressServeResult>;
  /** Stop the server behind `url`; with no url, stop every server. */
  stopServe(options?: { url?: string }): Promise<void>;
  /** Download a remote URL into app cache (for extract/compress). */
  downloadUrlToCache(options: {
    url: string;
    filename?: string;
  }): Promise<VideoCacheDownloadResult>;
  /** Strip video track and write audio-only M4A into cache. */
  extractAudio(options: { path: string }): Promise<VideoExtractAudioResult>;
  addListener(
    eventName: 'progress',
    listenerFunc: (event: VideoCompressProgressEvent) => void
  ): Promise<PluginListenerHandle>;
}

const VideoCompressNative =
  registerPlugin<VideoCompressPlugin>('VideoCompress');

export const isNativeVideoCompressAvailable = () => isAndroidApp();

export const VideoCompress = {
  compress: async (
    options: VideoCompressOptions
  ): Promise<VideoCompressResult> => {
    if (!isNativeVideoCompressAvailable()) {
      throw new Error('Native video compression is only available on Android');
    }
    return VideoCompressNative.compress(options);
  },
  probe: async (options: { path: string }): Promise<VideoProbeResult> => {
    if (!isNativeVideoCompressAvailable()) {
      throw new Error('Native video probe is only available on Android');
    }
    return VideoCompressNative.probe(options);
  },
  cancel: async (): Promise<void> => {
    if (!isNativeVideoCompressAvailable()) return;
    await VideoCompressNative.cancel();
  },
  stat: async (options: { path: string }): Promise<VideoCompressStatResult> => {
    if (!isNativeVideoCompressAvailable()) {
      throw new Error('Native video compression is only available on Android');
    }
    return VideoCompressNative.stat(options);
  },
  serveFile: async (options: {
    path: string;
  }): Promise<VideoCompressServeResult> => {
    if (!isNativeVideoCompressAvailable()) {
      throw new Error('Native video compression is only available on Android');
    }
    return VideoCompressNative.serveFile(options);
  },
  stopServe: async (options?: { url?: string }): Promise<void> => {
    if (!isNativeVideoCompressAvailable()) return;
    await VideoCompressNative.stopServe(options || {});
  },
  downloadUrlToCache: async (options: {
    url: string;
    filename?: string;
  }): Promise<VideoCacheDownloadResult> => {
    if (!isNativeVideoCompressAvailable()) {
      throw new Error('Native download is only available on Android');
    }
    return VideoCompressNative.downloadUrlToCache(options);
  },
  extractAudio: async (options: {
    path: string;
  }): Promise<VideoExtractAudioResult> => {
    if (!isNativeVideoCompressAvailable()) {
      throw new Error('Native audio extract is only available on Android');
    }
    return VideoCompressNative.extractAudio(options);
  },
  addProgressListener: async (
    listener: (event: VideoCompressProgressEvent) => void
  ): Promise<PluginListenerHandle | null> => {
    if (!isNativeVideoCompressAvailable()) return null;
    return VideoCompressNative.addListener('progress', listener);
  },
};
