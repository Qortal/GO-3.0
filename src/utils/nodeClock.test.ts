import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const api = vi.hoisted(() => ({ base: 'https://ext-node.qortal.link' }));
vi.mock('./globalApi', () => ({ getBaseApiReact: () => api.base }));

import {
  getLastNodeClock,
  measurePhoneClock,
  readNodeClock,
  resetNodeClockForTests,
} from './nodeClock';

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 26, 22, 30, 0);
const text = (body: string, status = 200) => new Response(body, { status });
const fetchMock =
  vi.fn<(url: string, init?: RequestInit) => Promise<Response>>();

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

describe('with a correction in use', () => {
  const dateNow = Date.now;
  afterEach(() => {
    Date.now = dateNow;
    delete window.__goClock;
  });

  it('still measures the phone clock, so the correction does not undo itself', async () => {
    const phoneNow = Date.now.bind(Date);
    window.__goClock = { phoneNow, setOffset: () => {} };
    Date.now = () => phoneNow() - HOUR;
    fetchMock.mockImplementation(async () => text(String(NOW - HOUR)));
    expect(await readNodeClock()).toEqual({
      offsetMs: HOUR,
      uncertaintyMs: 0,
      readAt: NOW,
    });
  });
});

describe('measurePhoneClock', () => {
  const EXT = 'https://ext-node.qortal.link';
  const API = 'https://api.qortal.org';
  const APP = 'https://appnode.qortal.org';
  const OWN = 'http://192.168.1.20:12391';
  /** Each node's phone-minus-node offset; null = does not answer. */
  const nodes = (offsets: Record<string, number | null>) =>
    fetchMock.mockImplementation(async (url) => {
      const { origin, pathname } = new URL(url);
      const offset = offsets[origin];
      if (offset == null) throw new TypeError('Failed to fetch');
      return pathname === '/admin/info'
        ? text(JSON.stringify({ currentTimestamp: Date.now() - offset }))
        : text(String(Date.now() - offset));
    });
  const asked = () => fetchMock.mock.calls.map(([url]) => new URL(url).origin);

  beforeEach(() => {
    api.base = OWN;
  });

  it('asks no public node while the phone is right', async () => {
    nodes({ [OWN]: 2_900, [EXT]: 0 });
    expect(await measurePhoneClock()).toEqual({
      offsetMs: 2_900,
      uncertaintyMs: 0,
      confirmed: false,
    });
    expect(asked()).toEqual([OWN]);
  });

  it('is confirmed by a second node with the same time', async () => {
    nodes({ [OWN]: HOUR, [EXT]: HOUR + 4_000 });
    expect(await measurePhoneClock()).toMatchObject({
      offsetMs: HOUR,
      confirmed: true,
    });
    expect(asked()).toEqual([OWN, OWN, EXT]);
  });

  it('asks the next node when one does not answer, never the one in use', async () => {
    api.base = EXT;
    nodes({ [EXT]: HOUR, [API]: null, [APP]: HOUR });
    expect(await measurePhoneClock()).toMatchObject({ confirmed: true });
    expect(asked()).toEqual([EXT, EXT, API, APP]);
  });

  it('takes the phone for right when only the node in use says otherwise', async () => {
    nodes({ [OWN]: HOUR, [EXT]: 150 });
    expect(await measurePhoneClock()).toMatchObject({
      offsetMs: 150,
      confirmed: true,
    });
  });

  it('reports nothing when nodes and phone all differ', async () => {
    nodes({ [OWN]: HOUR, [EXT]: 2 * HOUR });
    expect(await measurePhoneClock()).toBeNull();
  });

  it('is unconfirmed when no other node answers', async () => {
    nodes({ [OWN]: HOUR });
    expect(await measurePhoneClock()).toMatchObject({
      offsetMs: HOUR,
      confirmed: false,
    });
    expect(asked()).toEqual([OWN, OWN, EXT, API, APP]);
  });

  it('gives a node that hangs 4 s', async () => {
    nodes({ [OWN]: HOUR, [API]: HOUR });
    const answer = fetchMock.getMockImplementation()!;
    fetchMock.mockImplementation((url, init) =>
      new URL(url).origin === EXT
        ? new Promise((_resolve, reject) => {
            init!.signal!.addEventListener('abort', () =>
              reject(new DOMException('aborted', 'AbortError'))
            );
          })
        : answer(url)
    );
    const measured = measurePhoneClock();
    await vi.advanceTimersByTimeAsync(3_999);
    expect(asked()).not.toContain(API);
    await vi.advanceTimersByTimeAsync(1);
    expect(asked()).toContain(API);
    expect(await measured).toMatchObject({ confirmed: true });
  });

  it('does not trust a node whose two readings differ', async () => {
    let own = HOUR;
    fetchMock.mockImplementation(async (url) => {
      if (new URL(url).origin !== OWN) throw new TypeError('Failed to fetch');
      own += 1_500;
      return text(JSON.stringify({ currentTimestamp: Date.now() - own }));
    });
    expect(await measurePhoneClock()).toBeNull();
  });

  it('gives null when the node does not answer', async () => {
    nodes({ [EXT]: HOUR });
    expect(await measurePhoneClock()).toBeNull();
    expect(asked()).not.toContain(EXT);
  });
});
