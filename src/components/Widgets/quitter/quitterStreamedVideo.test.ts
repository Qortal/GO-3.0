import { afterEach, describe, expect, it, vi } from 'vitest';

const node = vi.hoisted(() => ({ base: 'http://node.test' }));
vi.mock('../../../background/background', () => ({
  createEndpoint: vi.fn(async (endpoint: string) => `${node.base}${endpoint}`),
  getBaseApi: vi.fn(async () => node.base),
}));
vi.mock('../../../plugins/VideoCompress', () => ({
  VideoCompress: {
    stat: vi.fn(async () => ({ exists: true, size: 3 * 1024 * 1024 })),
    serveFile: vi.fn(async () => ({ url: 'http://phone.test/a0.mp4' })),
    stopServe: vi.fn(async () => undefined),
  },
}));
vi.mock('./quitterVideoCompress', () => ({ isCapacitorAndroid: () => true }));

import { createEndpoint } from '../../../background/background';
import { startLiveVideoUpload } from './quitterStreamedVideo';

const MIB = 1024 * 1024;

describe('startLiveVideoUpload', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    node.base = 'http://node.test';
  });

  it('sends the finished part of a 3 MB video in requests under 1 MiB', async () => {
    const parts: { url: string; size: number; name: string; index: string }[] =
      [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method !== 'POST') {
          const range = (init?.headers as { Range: string }).Range;
          const [, start, end] = /^bytes=(\d+)-(\d+)$/.exec(range)!;
          return new Response(new Uint8Array(Number(end) + 1 - Number(start)), {
            status: 206,
          });
        }
        const form = init.body as FormData;
        const part = form.get('chunk') as File;
        parts.push({
          url,
          size: part.size,
          name: part.name,
          index: String(form.get('index')),
        });
        return new Response('ok');
      })
    );

    const live = startLiveVideoUpload({
      job: {
        subscribeOutput: () => () => undefined,
        getOutputPath: () => '/out/a0.mp4',
      } as unknown as Parameters<typeof startLiveVideoUpload>[0]['job'],
      userName: 'Alice Bob',
      videoIdentifier: 'qtube_vid_x',
    })!;
    await vi.waitFor(() => expect(parts).toHaveLength(1), 4000);
    await live.upload.stopLive();

    expect(parts[0]).toMatchObject({
      url: 'http://node.test/arbitrary/VIDEO/Alice%20Bob/qtube_vid_x/chunk',
      name: 'chunk',
      index: '1',
    });
    expect(parts[0].size + 4096).toBeLessThan(MIB);
  });

  it('sends no part to a node chosen just before it goes', async () => {
    const posted = vi.fn();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        if (init?.method === 'POST') posted(url);
        return new Response(new Uint8Array(960 * 1024), { status: 206 });
      })
    );
    vi.mocked(createEndpoint).mockClear();
    vi.mocked(createEndpoint).mockImplementationOnce(async (endpoint) => {
      node.base = 'http://other.test';
      return `${node.base}${endpoint}`;
    });

    const live = startLiveVideoUpload({
      job: {
        subscribeOutput: () => () => undefined,
        getOutputPath: () => '/out/a0.mp4',
      } as unknown as Parameters<typeof startLiveVideoUpload>[0]['job'],
      userName: 'Alice',
      videoIdentifier: 'qtube_vid_y',
    })!;
    await vi.waitFor(() => expect(createEndpoint).toHaveBeenCalled(), 4000);
    await live.upload.stopLive();

    expect(posted).not.toHaveBeenCalled();
    expect(live.upload.liveSentBytes()).toBe(0);
  });
});
