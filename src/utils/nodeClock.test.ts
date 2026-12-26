import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ base: 'https://ext-node.qortal.link' }));
vi.mock('./globalApi', () => ({ getBaseApiReact: () => api.base }));

import {
  getLastNodeClock,
  isClockWrong,
  readNodeClock,
  resetNodeClockForTests,
} from './nodeClock';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 26, 22, 30, 0);
const text = (body: string, status = 200) => new Response(body, { status });
const fetchMock = vi.fn<(url: string) => Promise<Response>>();

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['Date', 'performance', 'setTimeout'] });
  vi.setSystemTime(NOW);
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  fetchMock.mockReset();
  resetNodeClockForTests();
  api.base = 'https://ext-node.qortal.link';
});

describe('readNodeClock', () => {
  it('measures a phone that is an hour ahead, from the middle of the trip', async () => {
    fetchMock.mockImplementation(async () => {
      vi.advanceTimersByTime(400);
      return text(String(NOW + 200 - HOUR));
    });
    const reading = await readNodeClock();
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'https://ext-node.qortal.link/utils/timestamp',
    ]);
    expect(reading).toEqual({
      offsetMs: HOUR,
      uncertaintyMs: 200,
      readAt: NOW + 400,
    });
    expect(isClockWrong(reading)).toBe(true);
    expect(getLastNodeClock()).toBe(reading);
  });

  it("asks a private node for the network's time first", async () => {
    api.base = 'http://192.168.1.20:12391/';
    fetchMock.mockResolvedValue(
      text(JSON.stringify({ currentTimestamp: NOW + HOUR }))
    );
    expect((await readNodeClock())?.offsetMs).toBe(-HOUR);
    expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
      'http://192.168.1.20:12391/admin/info',
    ]);
  });

  it.each([
    ['refused', () => text('no', 403)],
    ['not synced yet', () => text(JSON.stringify({ currentTimestamp: null }))],
    ['not JSON', () => text('<html>')],
  ])("falls back to the node's own clock: %s", async (_name, info) => {
    api.base = 'http://localhost:12391';
    fetchMock.mockImplementation(async (url) =>
      url.endsWith('/admin/info') ? info() : text(`${NOW}\n`)
    );
    expect((await readNodeClock())?.offsetMs).toBe(0);
  });

  it.each(['', '0', '12345', '<html></html>'])(
    'does not take %j for a time',
    async (body) => {
      fetchMock.mockImplementation(async () => text(body));
      expect(await readNodeClock()).toBeNull();
      expect(getLastNodeClock()).toBeNull();
    }
  );

  it('says nothing when the phone slept, or was set, during the read', async () => {
    fetchMock.mockImplementation(async () => {
      vi.setSystemTime(NOW + HOUR); // the clock jumps, no time goes by
      return text(String(NOW + HOUR));
    });
    expect(await readNodeClock()).toBeNull();
  });

  it('gives null when the node does not answer, and keeps the last reading', async () => {
    fetchMock.mockResolvedValueOnce(text(String(NOW - HOUR)));
    const reading = await readNodeClock();
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    expect(await readNodeClock()).toBeNull();
    expect(getLastNodeClock()).toBe(reading);
  });
});

describe('isClockWrong', () => {
  const reading = (offsetMs: number, uncertaintyMs = 100) => ({
    offsetMs,
    uncertaintyMs,
    readAt: NOW,
  });
  it('starts where calls and presence are refused, and allows for the trip', () => {
    expect(isClockWrong(null)).toBe(false);
    expect(isClockWrong(reading(29_000))).toBe(false);
    expect(isClockWrong(reading(31_000))).toBe(true);
    expect(isClockWrong(reading(-31_000))).toBe(true);
    expect(isClockWrong(reading(31_000, 2_500))).toBe(false);
  });
});
