import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../background/background', () => ({
  createEndpoint: vi.fn(
    async (endpoint: string) => `http://node.test${endpoint}`
  ),
  getBaseApi: vi.fn(async () => 'http://node.test'),
}));

import { publishData } from '../publish';
import {
  publishTimeLimitMs,
  QDN_PUBLISH_CHUNK_BYTES,
  type PublishProgress,
} from '../publishProgress';

const HOUR = 60 * 60 * 1000;

// GO's publish window follows each resource through publishData's
// onProgress, whatever the Q-App is told (receiveChunks) and with or without
// a tab.
describe('publishData progress', () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init?: { method?: string }) =>
        init?.method === 'POST'
          ? new Response('txbytes', { status: 200 })
          : new Response(JSON.stringify({ name: 'Alice' }), { status: 200 })
      )
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reports data sent in one piece', async () => {
    const seen: PublishProgress[] = [];
    await publishData({
      data: 'aGVsbG8=',
      identifier: 'post-1',
      registeredName: 'Alice',
      service: 'DOCUMENT',
      uploadType: 'base64',
      withFee: false,
      onProgress: (progress: PublishProgress) => seen.push(progress),
    });
    expect(seen).toEqual([
      { stage: 'uploading', sentChunks: 0, totalChunks: 1 },
      { stage: 'processing' },
      { stage: 'published' },
    ]);
  });

  it('reports each part of a file, then processing', async () => {
    const seen: PublishProgress[] = [];
    const file = new File(
      [new Uint8Array(QDN_PUBLISH_CHUNK_BYTES * 2 + 10)],
      'holiday.mp4'
    );
    await publishData({
      data: file,
      identifier: 'video-1',
      registeredName: 'Alice',
      service: 'VIDEO',
      uploadType: 'file',
      withFee: false,
      onProgress: (progress: PublishProgress) => seen.push(progress),
    });
    expect(seen).toEqual([
      { stage: 'uploading', sentChunks: 0, totalChunks: 3 },
      { stage: 'uploading', sentChunks: 1, totalChunks: 3 },
      { stage: 'uploading', sentChunks: 2, totalChunks: 3 },
      { stage: 'uploading', sentChunks: 3, totalChunks: 3 },
      { stage: 'processing' },
      { stage: 'processing' },
      { stage: 'published' },
    ]);
  });

  it('keeps every request under the 1 MiB a proxied node takes', async () => {
    const parts: { size: number; name: string; index: string }[] = [];
    vi.mocked(fetch).mockImplementation(async (url, init) => {
      if (String(url).endsWith('/chunk')) {
        const form = init?.body as FormData;
        const part = form.get('chunk') as File;
        parts.push({
          size: part.size,
          name: part.name,
          index: String(form.get('index')),
        });
      }
      return init?.method === 'POST'
        ? new Response('txbytes')
        : new Response(JSON.stringify({ name: 'Alice' }));
    });
    const size = 3 * 1024 * 1024 + 5;
    await publishData({
      data: new File([new Uint8Array(size)], 'my private holiday.mp4'),
      identifier: 'video-1',
      registeredName: 'Alice',
      service: 'VIDEO',
      uploadType: 'file',
      withFee: false,
    });
    expect(parts.map((part) => part.index)).toEqual(['0', '1', '2', '3']);
    // Room is left for the form around the part.
    expect(Math.max(...parts.map((part) => part.size)) + 4096).toBeLessThan(
      1024 * 1024
    );
    expect(parts.reduce((sum, part) => sum + part.size, 0)).toBe(size);
    // The file's own name stays out of the request.
    expect(new Set(parts.map((part) => part.name))).toEqual(new Set(['chunk']));
  });

  it('gives a publish an hour, and a big one time for a slow uplink', () => {
    expect(publishTimeLimitMs(0)).toBe(HOUR);
    expect(publishTimeLimitMs(50 * 1024 * 1024)).toBe(HOUR);
    // 400 MB at 32 KB a second.
    expect(publishTimeLimitMs(400 * 1024 * 1024)).toBe(12_800_000);
  });

  it('never lets a broken listener break the publish', async () => {
    await expect(
      publishData({
        data: 'aGVsbG8=',
        identifier: 'post-1',
        registeredName: 'Alice',
        service: 'DOCUMENT',
        uploadType: 'base64',
        withFee: false,
        onProgress: () => {
          throw new Error('window gone');
        },
      })
    ).resolves.toBeUndefined();
  });
});
