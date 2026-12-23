import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../background/background.ts', () => ({
  createEndpoint: vi.fn(
    async (endpoint: string) => `https://node.example${endpoint}`
  ),
  getApiKeyFromStorage: vi.fn(async () => null),
}));
vi.mock('./platform', () => ({ isCapacitor: () => false }));

import { waitForQdnResource, type QdnWaitResult } from './qdnResourceFetch';

const MINUTE = 60_000;
const MOVIE = { service: 'VIDEO', name: 'Publisher', identifier: 'movie' };

/** Answers a status request; throws while the node is out of reach. */
let node: (url: string, signal: AbortSignal) => Promise<object> | object;
const asked: string[] = [];

const wait = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const chunks = (localChunkCount: number) => ({
  status: 'DOWNLOADING',
  percentLoaded: localChunkCount / 10,
  localChunkCount,
  totalChunkCount: 1000,
});
/** An answer that never comes: only the request's own signal ends it. */
const hanging = (signal: AbortSignal) =>
  new Promise<object>((_resolve, reject) => {
    signal.addEventListener('abort', () => reject(new Error('aborted')));
  });
const follow = (signal?: AbortSignal, onProgress = vi.fn()) => {
  const result: Partial<QdnWaitResult> = {};
  void waitForQdnResource(MOVIE, onProgress, signal).then((waited) => {
    Object.assign(result, waited);
  });
  return { result, onProgress };
};

describe('waiting for the node to gather a file', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    asked.length = 0;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        // The request that only sets the node to work has no signal.
        if (!init?.signal) return new Response('');
        asked.push(url);
        return new Response(JSON.stringify(await node(url, init.signal)));
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('ends once the node has the whole file', async () => {
    node = () => chunks(400);
    const { result, onProgress } = follow();
    await wait(2000);
    expect(onProgress).toHaveBeenLastCalledWith({
      status: 'DOWNLOADING',
      percent: 40,
      localChunkCount: 400,
      totalChunkCount: 1000,
    });
    node = () => ({ status: 'READY' });
    await wait(1500);
    expect(result.end).toBe('ready');
  });

  // Core cuts a file into chunks of 512 KiB; one more holds its metadata.
  it.each([
    [0, -1],
    [1, 0],
    [2, 0],
    // 1,192,060,352 bytes in fact.
    [2236, 1_159_546_798],
  ])(
    'tells from the %i chunks how big the file is at least',
    async (totalChunkCount, atLeastBytes) => {
      node = () => ({ status: 'READY', totalChunkCount });
      const { result, onProgress } = follow();
      await wait();
      expect(result).toEqual({ end: 'ready', atLeastBytes });
      // Nothing was gathered: no word of it.
      expect(onProgress).not.toHaveBeenCalled();
    }
  );

  it('still knows that when the node is lost on the way', async () => {
    node = () => chunks(400);
    const { result } = follow();
    await wait(2000);
    node = () => {
      throw new TypeError('Failed to fetch');
    };
    await wait(5 * 1500);
    expect(result).toEqual({ end: 'unreachable', atLeastBytes: 518_007_029 });
  });

  it('goes on for as long as more comes in', async () => {
    let count = 0;
    node = () => chunks(count);
    const { result } = follow();
    // A chunk after ten minutes, and another ten minutes later.
    for (let i = 0; i < 2; i++) {
      await wait(10 * MINUTE);
      count++;
    }
    await wait(14 * MINUTE);
    expect(result.end).toBeUndefined();
    await wait(2 * MINUTE);
    expect(result.end).toBe('stalled');
  });

  it('says when the node is out of reach', async () => {
    node = () => {
      throw new TypeError('Failed to fetch');
    };
    const { result, onProgress } = follow();
    await wait(5 * 1500);
    expect(result.end).toBe('unreachable');
    expect(onProgress).not.toHaveBeenCalled();
  });

  it('counts only errors in a row', async () => {
    let calls = 0;
    node = () => {
      if (++calls % 5 === 0) return chunks(1);
      throw new TypeError('Failed to fetch');
    };
    const { result } = follow();
    await wait(MINUTE);
    expect(calls).toBeGreaterThan(20);
    expect(result.end).toBeUndefined();
  });

  it('does not wait forever for an answer into a dead connection', async () => {
    node = (_url, signal) => hanging(signal);
    const { result } = follow();
    await wait(29_000);
    expect(asked).toHaveLength(1);
    await wait(3000);
    expect(asked).toHaveLength(2);
    await wait(5 * 32_000);
    expect(result.end).toBe('unreachable');
  });

  it('lets the node take its time to put the file together', async () => {
    node = (url, signal) => {
      if (!url.endsWith('?build=true')) return { status: 'DOWNLOADED' };
      const built = new Promise<object>((resolve) => {
        setTimeout(() => resolve({ status: 'READY' }), 90_000);
      });
      return Promise.race([built, hanging(signal)]);
    };
    const { result } = follow();
    await wait(89_000);
    expect(result.end).toBeUndefined();
    await wait(2000);
    expect(result.end).toBe('ready');
    expect(asked).toHaveLength(2);
  });

  it.each([
    ['between two requests', () => chunks(1), 700],
    [
      'during a request',
      (_url: string, signal: AbortSignal) => hanging(signal),
      700,
    ],
  ])('ends at once when it is cancelled %s', async (_when, answer, ms) => {
    node = answer;
    const cancel = new AbortController();
    const { result } = follow(cancel.signal);
    await wait(ms);
    cancel.abort();
    await wait();
    expect(result.end).toBe('cancelled');
    const requests = asked.length;
    await wait(MINUTE);
    expect(asked).toHaveLength(requests);
    expect(vi.getTimerCount()).toBe(0);
  });
});
