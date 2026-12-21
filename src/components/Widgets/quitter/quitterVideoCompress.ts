import { Capacitor } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';
import {
  isNativeVideoCompressAvailable,
  VideoCompress,
  type VideoCompressLabels,
  type VideoCompressResult,
  type VideoProbeResult,
} from '../../../plugins/VideoCompress';
import { scrubVideoFileMetadata } from '../../../utils/stripVideoMetadata';
import { isAndroidApp } from '../../../utils/androidApp';
import {
  MAX_SIZE_PUBLIC_NODE,
  MAX_SIZE_PUBLISH,
} from '../../../constants/constants';
import type { TorqVideoPlan } from './torqVideoPlan';

const MB = 1024 * 1024;

export class VideoPrepareCancelledError extends Error {
  constructor(message = 'Compression canceled') {
    super(message);
    this.name = 'VideoPrepareCancelledError';
  }
}

/**
 * Why a video could not be prepared, for the composer to say in GO's
 * language (`message` keeps the detail for the log).
 */
export type VideoPrepareErrorCode =
  | 'missing'
  | 'read_failed'
  | 'invalid_output';

export class VideoPrepareError extends Error {
  code: VideoPrepareErrorCode;
  constructor(code: VideoPrepareErrorCode, detail: string) {
    super(detail);
    this.name = 'VideoPrepareError';
    this.code = code;
  }
}

/** What the composer shows while a video is prepared (it words it). */
export type VideoPrepareProgress =
  | {
      stage: 'compressing';
      percent: number;
      /** Seconds left, null while too early to tell. */
      etaSec: number | null;
    }
  | {
      stage: 'ready';
      /** Bytes that will be published. */
      bytes: number;
      /** The original's size (0 when the picker did not say). */
      originalBytes: number;
      compressed: boolean;
    }
  | {
      stage: 'original';
      /**
       * The original is posted: `needs_android` (no encoder here),
       * `needs_picker` (no file path to encode from), `not_smaller` (the
       * compressed one was not smaller).
       */
      reason: 'needs_android' | 'needs_picker' | 'not_smaller';
    }
  | { stage: 'failed' | 'canceled' };

export type VideoPrepareJob = {
  promise: Promise<PrepareVideoResult>;
  /**
   * Stop native compression + progress listeners. Native is told only while
   * this job's own compression runs there, so a finished job (or one kept
   * as it is) never cancels the next one.
   */
  cancel: () => void;
  /**
   * Native compression only: follow the file the encoder is writing, so the
   * finished part can upload before the encode ends. Fires again with a new
   * path when native retries with safer settings. Returns an unsubscribe.
   */
  subscribeOutput: (listener: (path: string) => void) => () => void;
  /** Latest encoder output path, or null before/after native compression. */
  getOutputPath: () => string | null;
};

/**
 * What native `probe` reads from the video (codecs, size, length), or null
 * where there is no native encoder or the file can't be read.
 */
export async function probeVideo(
  nativePath?: string
): Promise<VideoProbeResult | null> {
  if (!nativePath || !isNativeVideoCompressAvailable()) return null;
  try {
    const result = await VideoCompress.probe({ path: nativePath });
    return result && Number(result.width) > 0 ? result : null;
  } catch {
    return null;
  }
}

/**
 * The most a video may weigh on the node GO publishes through: 500 MB on a
 * public node, 2 GB on a node of one's own.
 */
export async function torqVideoNodeLimit(): Promise<number> {
  try {
    const { isRunningGateway } =
      await import('../../../qortal/qortal-requests');
    return (await isRunningGateway()) ? MAX_SIZE_PUBLIC_NODE : MAX_SIZE_PUBLISH;
  } catch {
    return MAX_SIZE_PUBLIC_NODE;
  }
}

/**
 * Android WebView's `new File([blob])` often reports size 0 (or lies) even when
 * bytes are present. Always build a Blob with File-like fields on native —
 * publishData uses .size / .slice / .name.
 */
function createPublishFile(
  buffer: ArrayBuffer,
  name: string,
  mimeType: string
): File {
  const type = mimeType || 'video/mp4';
  const byteLength = buffer.byteLength;
  if (byteLength < 1024) {
    throw new VideoPrepareError(
      'invalid_output',
      `Video file is invalid (too small: ${byteLength} bytes)`
    );
  }

  // Prefer real File on desktop/web only.
  if (!Capacitor.isNativePlatform()) {
    try {
      const file = new File([buffer], name, { type, lastModified: Date.now() });
      if (file.size === byteLength) return file;
    } catch {
      // fall through
    }
  }

  const blob = new Blob([buffer], { type });
  if (blob.size !== byteLength) {
    throw new VideoPrepareError(
      'read_failed',
      `Video read failed (blob ${blob.size}, buffer ${byteLength})`
    );
  }
  Object.defineProperties(blob, {
    name: { value: name, configurable: true },
    lastModified: { value: Date.now(), configurable: true },
    webkitRelativePath: { value: '', configurable: true },
  });
  return blob as File;
}

/**
 * Read a native file into a JS File via loopback HTTP (full bytes).
 * Do NOT use Capacitor.convertFileSrc — Android WebView truncates large videos.
 */
async function fileFromNativeUri(
  pathOrUri: string,
  name: string,
  mimeType = 'video/mp4',
  expectedSize?: number
): Promise<File> {
  if (!isNativeVideoCompressAvailable()) {
    throw new VideoPrepareError(
      'read_failed',
      'Native video read is only available on Android'
    );
  }

  const path = pathOrUri.replace(/^file:\/\//, '');
  let servedUrl = '';
  try {
    const served = await VideoCompress.serveFile({ path });
    servedUrl = served.url;
    const diskSize = Number(served.size) || 0;
    if (diskSize < 1024) {
      throw new VideoPrepareError(
        'invalid_output',
        `Video file is invalid (too small: ${diskSize} bytes)`
      );
    }
    if (
      typeof expectedSize === 'number' &&
      expectedSize > 32 * 1024 &&
      Math.abs(diskSize - expectedSize) > Math.max(4096, expectedSize * 0.05)
    ) {
      throw new VideoPrepareError(
        'read_failed',
        `Video size mismatch (disk ${diskSize}, expected ~${expectedSize})`
      );
    }

    let buffer: ArrayBuffer | null = null;
    let lastError: unknown = null;

    // 1) WebView fetch → arrayBuffer (most direct)
    try {
      const response = await fetch(served.url, { cache: 'no-store' });
      if (!response.ok) {
        throw new Error(`local HTTP ${response.status}`);
      }
      buffer = await response.arrayBuffer();
    } catch (err) {
      lastError = err;
    }

    // 2) CapacitorHttp bypasses WebView networking quirks
    if (!buffer || buffer.byteLength < 1024) {
      try {
        const { CapacitorHttp } = await import('@capacitor/core');
        const res = await CapacitorHttp.get({
          url: served.url,
          responseType: 'arraybuffer',
        });
        const data = res.data;
        if (data instanceof ArrayBuffer) {
          buffer = data;
        } else if (typeof data === 'string' && data.length > 0) {
          // Some runtimes return base64 for binary
          const binary = atob(data);
          const bytes = new Uint8Array(binary.length);
          for (let i = 0; i < binary.length; i += 1) {
            bytes[i] = binary.charCodeAt(i);
          }
          buffer = bytes.buffer;
        }
      } catch (err) {
        lastError = err;
      }
    }

    if (!buffer || buffer.byteLength < 1024) {
      throw new VideoPrepareError(
        'read_failed',
        `Video read failed (disk ${diskSize} bytes)` +
          (lastError
            ? `: ${String((lastError as any)?.message || lastError)}`
            : '')
      );
    }

    if (
      diskSize > 32 * 1024 &&
      Math.abs(buffer.byteLength - diskSize) > Math.max(4096, diskSize * 0.02)
    ) {
      throw new VideoPrepareError(
        'read_failed',
        `Video read failed (got ${buffer.byteLength} bytes, disk ${diskSize})`
      );
    }

    return createPublishFile(buffer, name, mimeType || 'video/mp4');
  } finally {
    // Stop only our server: a live upload may be reading another file.
    if (servedUrl) {
      await VideoCompress.stopServe({ url: servedUrl }).catch(() => undefined);
    }
  }
}

export type PrepareVideoResult = {
  file: File;
  plan: TorqVideoPlan;
  compressed: boolean;
  skipped: boolean;
};

type PrepareVideoOptions = {
  file?: File | null;
  size: number;
  name: string;
  mimeType?: string;
  nativePath?: string;
  /** From planTorqVideo (preset, size and bitrate for this video). */
  plan: TorqVideoPlan;
  notificationTitle?: string;
  /** The notification's texts in GO's language. */
  labels?: VideoCompressLabels;
  onProgress?: (progress: VideoPrepareProgress) => void;
};

/**
 * Start compression in the background (OS notification + progress events).
 * Returns a job whose promise resolves with the publish-ready File.
 */
export function startBackgroundVideoPrepare(
  options: PrepareVideoOptions
): VideoPrepareJob {
  let progressHandle: PluginListenerHandle | null = null;
  let cancelled = false;
  /** Native compress was called for this job and has not answered yet. */
  let nativeRunning = false;
  // Native sends it back with this job's progress: a cancelled job's late
  // "canceled" must not land on the next job's card.
  const jobId = `torq-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 10)}`;
  let settleCancel: ((error: Error) => void) | null = null;
  let outputPath: string | null = null;
  const outputListeners = new Set<(path: string) => void>();
  const setOutputPath = (next: string | null) => {
    if (next === outputPath) return;
    outputPath = next;
    if (!next) return;
    outputListeners.forEach((listener) => {
      try {
        listener(next);
      } catch {
        // a broken listener must not stop compression
      }
    });
  };

  const throwIfCancelled = () => {
    if (cancelled) throw new VideoPrepareCancelledError();
  };

  const promise = (async (): Promise<PrepareVideoResult> => {
    const plan = options.plan;
    const wantCompress = plan.transcode;
    const fallbackName =
      options.name.replace(/\.\w+$/, '') + '.mp4' || 'video.mp4';
    const ready = (file: File, compressed: boolean) =>
      options.onProgress?.({
        stage: 'ready',
        bytes: file.size,
        originalBytes: options.size,
        compressed,
      });

    const ensureFile = async (): Promise<File> => {
      if (options.file) return options.file;
      if (!options.nativePath) {
        throw new VideoPrepareError('missing', 'Video file is missing');
      }
      return fileFromNativeUri(
        options.nativePath,
        options.name || fallbackName,
        options.mimeType || 'video/mp4'
      );
    };
    // The original is published as it is (not transcoded), so drop the
    // recording location, device and time from its metadata first. The
    // native transcoder never writes them into compressed output.
    const originalFile = async (): Promise<File> =>
      (await scrubVideoFileMetadata(await ensureFile())) as File;

    if (!wantCompress) {
      throwIfCancelled();
      const file = await originalFile();
      ready(file, false);
      return { file, plan, compressed: false, skipped: true };
    }

    if (!isNativeVideoCompressAvailable() || !options.nativePath) {
      throwIfCancelled();
      options.onProgress?.({
        stage: 'original',
        reason: isNativeVideoCompressAvailable()
          ? 'needs_picker'
          : 'needs_android',
      });
      return {
        file: await originalFile(),
        plan,
        compressed: false,
        skipped: false,
      };
    }

    throwIfCancelled();
    options.onProgress?.({ stage: 'compressing', percent: 0, etaSec: null });
    progressHandle = await VideoCompress.addProgressListener((event) => {
      if (cancelled) return;
      if (event.jobId && event.jobId !== jobId) return;
      if (typeof event.path === 'string' && event.path) {
        setOutputPath(event.path);
      }
      if (event.progress < 0) {
        options.onProgress?.({
          stage: event.state === 'canceled' ? 'canceled' : 'failed',
        });
        return;
      }
      if (event.progress >= 100) return;
      const eta = Number(event.etaSec);
      options.onProgress?.({
        stage: 'compressing',
        percent: event.progress,
        etaSec: Number.isFinite(eta) && eta >= 0 ? eta : null,
      });
    });

    if (cancelled) {
      // Cancelled while the listener was being added: never start native.
      await progressHandle?.remove();
      progressHandle = null;
      throw new VideoPrepareCancelledError();
    }

    let result: VideoCompressResult;
    try {
      nativeRunning = true;
      const compressPromise = VideoCompress.compress({
        jobId,
        path: options.nativePath,
        // Never skip by a fixed MB gate — the plan already decided.
        skipIfBelowBytes: 0,
        forceTranscode: plan.mustConvert,
        shortSide: plan.shortSide,
        videoBitRate: plan.videoBitRate,
        frameRate: plan.frameRate,
        keyFrameInterval: plan.keyFrameInterval,
        audioBitRate: plan.audioBitRate,
        audioChannels: plan.audioChannels,
        notificationTitle: options.notificationTitle,
        labels: options.labels,
      });
      void compressPromise.then(
        () => {
          nativeRunning = false;
        },
        () => {
          nativeRunning = false;
        }
      );
      result = await Promise.race([
        compressPromise,
        new Promise<never>((_, reject) => {
          settleCancel = reject;
          if (cancelled) {
            reject(new VideoPrepareCancelledError());
          }
        }),
      ]);
    } catch (err: any) {
      if (
        cancelled ||
        err?.name === 'VideoPrepareCancelledError' ||
        /cancel/i.test(String(err?.message || err))
      ) {
        throw new VideoPrepareCancelledError(
          err?.message || 'Compression canceled'
        );
      }
      throw err;
    } finally {
      settleCancel = null;
      outputPath = null;
      await progressHandle?.remove();
      progressHandle = null;
    }

    throwIfCancelled();

    if (result.skipped || !result.compressed) {
      const file = await originalFile();
      ready(file, false);
      return { file, plan, compressed: false, skipped: true };
    }

    // Prefer absolute filesystem path — content:// fetch in WebView is unreliable.
    const readPath = result.path || result.uri;
    if (!readPath) {
      throw new VideoPrepareError(
        'invalid_output',
        'Compressed video path missing'
      );
    }
    const compressedFile = await fileFromNativeUri(
      readPath,
      fallbackName,
      'video/mp4',
      result.size
    );

    throwIfCancelled();

    // Prefer native-reported size — WebView File.size can lie (often 0).
    const effectiveSize = Math.max(
      compressedFile.size || 0,
      Number(result.size) || 0
    );
    if (effectiveSize < 32 * 1024) {
      throw new VideoPrepareError(
        'invalid_output',
        `Compressed video is invalid (${effectiveSize} bytes)`
      );
    }

    // options.size is 0 when the picker/share sheet did not report a size;
    // without this guard every such video fell back to the uncompressed
    // original. An original Torq can't play is never posted instead.
    if (
      !plan.mustConvert &&
      options.size > 0 &&
      effectiveSize >= options.size * 0.95
    ) {
      options.onProgress?.({ stage: 'original', reason: 'not_smaller' });
      return {
        file: await originalFile(),
        plan,
        compressed: false,
        skipped: false,
      };
    }

    options.onProgress?.({
      stage: 'ready',
      bytes: effectiveSize,
      originalBytes: options.size,
      compressed: true,
    });
    return {
      file: compressedFile,
      plan,
      compressed: true,
      skipped: false,
    };
  })();

  const cancel = () => {
    if (cancelled) return;
    cancelled = true;
    outputPath = null;
    outputListeners.clear();
    void progressHandle?.remove();
    progressHandle = null;
    settleCancel?.(new VideoPrepareCancelledError());
    settleCancel = null;
    if (nativeRunning) {
      nativeRunning = false;
      void VideoCompress.cancel().catch(() => undefined);
    }
  };

  // Listeners only matter while encoding.
  void promise.then(
    () => outputListeners.clear(),
    () => outputListeners.clear()
  );

  return {
    promise,
    cancel,
    subscribeOutput: (listener) => {
      outputListeners.add(listener);
      return () => {
        outputListeners.delete(listener);
      };
    },
    getOutputPath: () => outputPath,
  };
}

export function formatBytes(bytes: number): string {
  if (bytes < MB) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / MB).toFixed(bytes >= 100 * MB ? 0 : 1)} MB`;
}

export function canUseNativeVideoCompress(): boolean {
  return isNativeVideoCompressAvailable();
}

export function isCapacitorAndroid(): boolean {
  return isAndroidApp();
}

export async function pickVideoFile(): Promise<{
  file: File | null;
  nativePath: string;
  size: number;
  name: string;
  mimeType: string;
} | null> {
  if (!isCapacitorAndroid()) return null;
  const { FilePicker } = await import('@capawesome/capacitor-file-picker');
  const result = await FilePicker.pickVideos({ limit: 1, readData: false });
  const picked = result?.files?.[0];
  if (!picked?.path) return null;

  const name = picked.name || `video-${Date.now()}.mp4`;
  const mimeType = picked.mimeType || 'video/*';
  const size = typeof picked.size === 'number' ? picked.size : 0;

  // Keep the original out of JS memory — compress/publish read via native path.
  // Eagerly loading 50MB+ through WebView was the source of "read failed" errors.
  return {
    file: null,
    nativePath: picked.path,
    size,
    name,
    mimeType,
  };
}
