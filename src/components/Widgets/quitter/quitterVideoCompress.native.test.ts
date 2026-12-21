import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { VideoProbeResult } from '../../../plugins/VideoCompress';

// The phone's encoder: compress answers when the test says, progress comes
// through the listener, cancel is recorded.
const native = vi.hoisted(() => ({
  listener: null as null | ((event: Record<string, unknown>) => void),
  listenerReady: null as null | (() => void),
  holdListener: false,
  compress: vi.fn(),
  cancel: vi.fn(async () => undefined),
}));
vi.mock('../../../plugins/VideoCompress', () => ({
  isNativeVideoCompressAvailable: () => true,
  VideoCompress: {
    compress: native.compress,
    cancel: native.cancel,
    addProgressListener: vi.fn(
      (listener: (event: Record<string, unknown>) => void) => {
        native.listener = listener;
        const handle = { remove: vi.fn(async () => undefined) };
        if (!native.holdListener) return Promise.resolve(handle);
        return new Promise((resolve) => {
          native.listenerReady = () => resolve(handle);
        });
      }
    ),
    serveFile: vi.fn(),
    stopServe: vi.fn(async () => undefined),
  },
}));

import {
  startBackgroundVideoPrepare,
  type VideoPrepareProgress,
} from './quitterVideoCompress';
import { planTorqVideo } from './torqVideoPlan';

const MB = 1024 * 1024;

const probe = (size: number): VideoProbeResult => ({
  durationSec: 60,
  width: 1920,
  height: 1080,
  rotation: 0,
  bitRate: 5_500_000,
  videoBitRate: 5_300_000,
  audioBitRate: 128_000,
  frameRate: 30,
  container: 'video/mp4',
  videoMime: 'video/avc',
  audioMime: 'audio/mp4a-latm',
  audioChannels: 2,
  sampleRate: 48_000,
  size,
  encoder1080p: true,
});

const planFor = (size: number, preset: 'recommended' | 'keep') =>
  planTorqVideo(
    {
      size,
      mimeType: 'video/mp4',
      fileName: 'clip.mp4',
      probe: probe(size),
      nodeLimitBytes: 500 * MB,
    },
    preset
  );

const start = (
  preset: 'recommended' | 'keep',
  onProgress?: (progress: VideoPrepareProgress) => void
) =>
  startBackgroundVideoPrepare({
    file:
      preset === 'keep'
        ? new File([new Uint8Array(4096)], 'clip.mp4', { type: 'video/mp4' })
        : null,
    size: 40 * MB,
    name: 'clip.mp4',
    mimeType: 'video/mp4',
    nativePath: '/storage/DCIM/clip.mp4',
    plan: planFor(40 * MB, preset),
    onProgress,
  });

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  native.listener = null;
  native.listenerReady = null;
  native.holdListener = false;
  native.compress.mockReset();
  native.compress.mockImplementation(() => new Promise(() => undefined));
  native.cancel.mockClear();
});

describe('Torq video compression and native cancel', () => {
  it('never cancels native for a video kept as it is', async () => {
    const job = start('keep');
    await job.promise.catch(() => undefined);
    job.cancel();
    expect(native.compress).not.toHaveBeenCalled();
    expect(native.cancel).not.toHaveBeenCalled();
  });

  it('leaves native alone once its compression has answered', async () => {
    native.compress.mockRejectedValue(new Error('Compression failed'));
    const job = start('recommended');
    await expect(job.promise).rejects.toThrow('Compression failed');
    job.cancel();
    expect(native.cancel).not.toHaveBeenCalled();
  });

  it('cancels native while its own compression runs', async () => {
    const job = start('recommended');
    await flush();
    expect(native.compress).toHaveBeenCalledTimes(1);
    job.cancel();
    await expect(job.promise).rejects.toMatchObject({
      name: 'VideoPrepareCancelledError',
    });
    expect(native.cancel).toHaveBeenCalledTimes(1);
  });

  it('does not start native when cancelled before it got there', async () => {
    native.holdListener = true;
    const job = start('recommended');
    await flush();
    job.cancel();
    native.listenerReady?.();
    await expect(job.promise).rejects.toMatchObject({
      name: 'VideoPrepareCancelledError',
    });
    expect(native.compress).not.toHaveBeenCalled();
  });

  it("ignores another job's progress", async () => {
    const stages: VideoPrepareProgress[] = [];
    start('recommended', (progress) => stages.push(progress));
    await flush();
    const { jobId } = native.compress.mock.calls[0][0];
    expect(jobId).toEqual(expect.any(String));

    native.listener?.({ progress: -1, state: 'canceled', jobId: 'older' });
    native.listener?.({
      progress: 30,
      state: 'compressing',
      etaSec: 20,
      jobId,
    });

    expect(stages.map((progress) => progress.stage)).toEqual([
      'compressing',
      'compressing',
    ]);
    expect(stages[1]).toMatchObject({ percent: 30, etaSec: 20 });
  });
});
