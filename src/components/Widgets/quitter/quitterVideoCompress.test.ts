import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import type { VideoProbeResult } from '../../../plugins/VideoCompress';
import { startBackgroundVideoPrepare } from './quitterVideoCompress';
import { planTorqVideo } from './torqVideoPlan';

const MB = 1024 * 1024;

/** What native probe says about an H.264 + AAC phone clip. */
const h264Probe = (size: number): VideoProbeResult => ({
  durationSec: 4,
  width: 1280,
  height: 720,
  rotation: 0,
  bitRate: 4_000_000,
  videoBitRate: 3_800_000,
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

const clipBytes = () =>
  new Uint8Array(
    readFileSync(
      resolve(
        __dirname,
        '../../../utils/__fixtures__/media-metadata/android-xyz-mdta.mp4'
      )
    )
  );

const readText = (blob: Blob) =>
  new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () =>
      done(Buffer.from(reader.result as ArrayBuffer).toString('latin1'));
    reader.onerror = () => fail(reader.error);
    reader.readAsArrayBuffer(blob);
  });

const geotaggedClip = () =>
  new File([clipBytes()], 'holiday.mp4', { type: 'video/mp4' });

describe('Torq video originals', () => {
  it('publishes an uncompressed MP4 without its recording location', async () => {
    const file = geotaggedClip();
    expect(await readText(file)).toContain('51.5021');
    const plan = planTorqVideo(
      {
        size: file.size,
        mimeType: 'video/mp4',
        fileName: file.name,
        probe: h264Probe(file.size),
        nodeLimitBytes: 500 * MB,
      },
      'keep'
    );
    expect(plan.transcode).toBe(false);
    const result = await startBackgroundVideoPrepare({
      file,
      size: file.size,
      name: file.name,
      mimeType: 'video/mp4',
      plan,
    }).promise;

    expect(result.compressed).toBe(false);
    expect(result.file.size).toBe(file.size);
    expect(result.file.name).toBe('holiday.mp4');
    const body = await readText(result.file);
    expect(body).not.toContain('51.5021');
    expect(body).not.toContain('PrivateModel');
  });

  it('scrubs the original when native compression is unavailable', async () => {
    const file = geotaggedClip();
    // Pretend it is big enough that compression was wanted.
    const size = 80 * MB;
    const plan = planTorqVideo(
      {
        size,
        mimeType: 'video/mp4',
        fileName: file.name,
        probe: h264Probe(size),
        nodeLimitBytes: 500 * MB,
      },
      'recommended'
    );
    expect(plan.transcode).toBe(true);
    const stages: string[] = [];
    const result = await startBackgroundVideoPrepare({
      file,
      size,
      name: file.name,
      mimeType: 'video/mp4',
      plan,
      onProgress: (progress) => stages.push(progress.stage),
    }).promise;

    expect(result.compressed).toBe(false);
    expect(stages).toEqual(['original']);
    expect(await readText(result.file)).not.toContain('51.5021');
  });
});
