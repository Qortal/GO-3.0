import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoClockReading, GoClockState } from '../plugins/QortalBackground';

const native = vi.hoisted(() => ({
  getClock: vi.fn(),
  setClockReading: vi.fn(),
  onChanged: null as null | ((event: unknown) => void),
}));
vi.mock('../plugins/QortalBackground', () => ({
  QortalBackground: {
    getClock: native.getClock,
    setClockReading: native.setClockReading,
    addListener: async (name: string, listener: (event: unknown) => void) => {
      if (name === 'clockChanged') native.onChanged = listener;
      return { remove: async () => {} };
    },
  },
}));

const MIN = 60_000;
const HOUR = 60 * MIN;
const NOW = Date.UTC(2026, 11, 28, 12, 0, 0);
const NODE = 'https://node.example';
const source = readFileSync(
  resolve(__dirname, '../../public/go-clock.js'),
  'utf8'
);
const installScript = () => new Function('window', source)(window);

const never: GoClockState = {
  offsetMs: 0,
  measuredOffsetMs: null,
  confirmed: false,
  autoTime: false,
  rev: 1,
};
const hourAhead: GoClockState = {
  offsetMs: HOUR,
  measuredOffsetMs: HOUR,
  confirmed: true,
  autoTime: false,
  rev: 2,
};
const right: GoClockState = { ...never, measuredOffsetMs: 12, rev: 2 };
const reading = (offsetMs: number, confirmed = true): GoClockReading => ({
  offsetMs,
  uncertaintyMs: 40,
  confirmed,
});
const accept = (state: GoClockState) => async () => ({
  ...state,
  accepted: true,
});

const phoneDateNow = Object.getOwnPropertyDescriptor(Date, 'now')!;
let goClock: typeof import('./goClock');
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const isReady = async () => {
  let done = false;
  void goClock.clockReady().then(() => {
    done = true;
  });
  await settle();
  return done;
};
const comeToFront = async () => {
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
};

beforeEach(async () => {
  vi.useFakeTimers({
    toFake: ['Date', 'performance', 'setTimeout', 'clearTimeout'],
  });
  vi.setSystemTime(NOW);
  native.getClock.mockReset().mockResolvedValue(never);
  native.setClockReading.mockReset();
  native.onChanged = null;
  vi.resetModules();
  goClock = await import('./goClock');
});
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(Date, 'now', phoneDateNow);
  delete (window as { androidBridge?: unknown }).androidBridge;
  delete window.__goClock;
});

/** The Android app: the script ran, then main.tsx started the clock. */
const start = async (
  measure: () => Promise<GoClockReading | null> = async () => null
) => {
  (window as { androidBridge?: unknown }).androidBridge = {};
  installScript();
  void goClock.startGoClock(measure);
  await vi.dynamicImportSettled();
  await settle();
};

describe('go-clock.js', () => {
  it('leaves Date.now alone outside the Android app', () => {
    const before = Date.now;
    installScript();
    expect(Date.now).toBe(before);
    expect(window.__goClock).toBeUndefined();
  });

  it('corrects Date.now only, and keeps the phone clock readable', () => {
    (window as { androidBridge?: unknown }).androidBridge = {};
    installScript();
    expect(Date.now()).toBe(NOW);
    window.__goClock!.setOffset(HOUR);
    expect(Date.now()).toBe(NOW - HOUR);
    expect(goClock.rawNow()).toBe(NOW);
    expect(new Date().getTime()).toBe(NOW);
  });

  it('can still be replaced, as the browser’s own can', () => {
    (window as { androidBridge?: unknown }).androidBridge = {};
    installScript();
    expect(Object.getOwnPropertyDescriptor(Date, 'now')).toMatchObject({
      writable: true,
      configurable: true,
      enumerable: false,
    });
    Date.now = () => 7;
    expect(Date.now()).toBe(7);
  });
});

describe('goClock off GO', () => {
  it('patches nothing and holds nobody up', async () => {
    const before = Date.now;
    const measure = vi.fn();
    await goClock.startGoClock(measure);
    goClock.setGoClockNode(NODE);
    await settle(HOUR);
    expect(Date.now).toBe(before);
    expect(goClock.rawNow()).toBe(Date.now());
    expect(goClock.getClockState()).toBeNull();
    expect(await isReady()).toBe(true);
    expect(measure).not.toHaveBeenCalled();
    expect(native.getClock).not.toHaveBeenCalled();
  });
});

describe('clockReady', () => {
  it('comes at once when Android has a reading, which is in use by then', async () => {
    native.getClock.mockResolvedValue(hourAhead);
    await start();
    expect(await isReady()).toBe(true);
    expect(Date.now()).toBe(NOW - HOUR);
  });

  it('comes at once on a phone that sets its clock by itself', async () => {
    native.getClock.mockResolvedValue({ ...never, autoTime: true });
    await start(async () => null);
    expect(await isReady()).toBe(true);
  });

  it('comes with the first reading, once the node is known', async () => {
    const measure = vi.fn(async () => reading(HOUR));
    native.setClockReading.mockImplementation(accept(hourAhead));
    await start(measure);
    expect(measure).not.toHaveBeenCalled();
    expect(await isReady()).toBe(false);

    const steps: number[] = [];
    goClock.subscribeGoClock((stepMs) => steps.push(stepMs));
    goClock.setGoClockNode(NODE);
    await settle();
    expect(native.setClockReading).toHaveBeenCalledWith({
      offsetMs: HOUR,
      uncertaintyMs: 40,
      confirmed: true,
      rev: 1,
    });
    expect(await isReady()).toBe(true);
    expect(Date.now()).toBe(goClock.rawNow() - HOUR);
    expect(steps).toEqual([-HOUR]);
  });

  it('comes 6 s after the page started when no node answers', async () => {
    await start(async () => null);
    goClock.setGoClockNode(NODE);
    await settle(6_000 - performance.now() - 50);
    expect(await isReady()).toBe(false);
    await settle(50);
    expect(await isReady()).toBe(true);
    expect(Date.now()).toBe(goClock.rawNow());
  });

  it('comes at once when this Android app has no clock to ask', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    native.getClock.mockRejectedValue(new Error('not implemented'));
    await start();
    expect(await isReady()).toBe(true);
    expect(goClock.getClockState()).toBeNull();
  });
});

describe('measuring', () => {
  it('runs one at a time, and again for a node chosen meanwhile', async () => {
    const answers: Array<(value: GoClockReading) => void> = [];
    const measure = vi.fn(
      () => new Promise<GoClockReading>((resolve) => answers.push(resolve))
    );
    native.setClockReading.mockImplementation(accept(right));
    await start(measure);
    goClock.setGoClockNode(NODE);
    goClock.setGoClockNode(NODE);
    goClock.setGoClockNode('https://other.example');
    await comeToFront();
    expect(measure).toHaveBeenCalledTimes(1);
    answers[0](reading(12));
    await settle();
    expect(measure).toHaveBeenCalledTimes(2);
    answers[1](reading(12));
    await settle(HOUR);
    expect(measure).toHaveBeenCalledTimes(2);
  });

  it('measures again when the phone clock was set in between', async () => {
    const measure = vi
      .fn<() => Promise<GoClockReading>>()
      .mockResolvedValueOnce(reading(HOUR))
      .mockResolvedValueOnce(reading(2 * HOUR));
    native.setClockReading
      .mockResolvedValueOnce({ ...never, rev: 5, accepted: false })
      .mockResolvedValueOnce({
        ...hourAhead,
        offsetMs: 2 * HOUR,
        rev: 6,
        accepted: true,
      });
    await start(measure);
    goClock.setGoClockNode(NODE);
    await settle();
    expect(
      native.setClockReading.mock.calls.map(([o]) => [o.offsetMs, o.rev])
    ).toEqual([
      [HOUR, 1],
      [2 * HOUR, 5],
    ]);
    expect(Date.now()).toBe(goClock.rawNow() - 2 * HOUR);
  });

  it('tries again after growing pauses until there is a reading', async () => {
    const measure = vi.fn(async (): Promise<GoClockReading | null> => null);
    native.setClockReading.mockImplementation(accept(right));
    await start(measure);
    goClock.setGoClockNode(NODE);
    await settle();
    for (const [pause, calls] of [
      [15_000, 2],
      [MIN, 3],
      [5 * MIN, 4],
      [15 * MIN, 5],
      [15 * MIN, 6],
    ]) {
      await settle(pause - 1);
      expect(measure).toHaveBeenCalledTimes(calls - 1);
      await settle(1);
      expect(measure).toHaveBeenCalledTimes(calls);
    }
    measure.mockResolvedValue(reading(12));
    await settle(15 * MIN);
    expect(measure).toHaveBeenCalledTimes(7);
    await settle(HOUR);
    expect(measure).toHaveBeenCalledTimes(7);
  });

  it('keeps asking for a second node while an offset is not corrected', async () => {
    const measure = vi.fn(async () => reading(5 * HOUR, false));
    native.setClockReading.mockImplementation(
      accept({ ...never, measuredOffsetMs: 5 * HOUR, rev: 2 })
    );
    await start(measure);
    goClock.setGoClockNode(NODE);
    await settle(15_000);
    expect(measure).toHaveBeenCalledTimes(2);
    expect(Date.now()).toBe(goClock.rawNow());
  });

  it('looks again in front only after 12 hours', async () => {
    const measure = vi.fn(async () => reading(12));
    native.setClockReading.mockImplementation(accept(right));
    await start(measure);
    goClock.setGoClockNode(NODE);
    await settle(11 * HOUR);
    native.getClock.mockResolvedValue(right);
    await comeToFront();
    expect(measure).toHaveBeenCalledTimes(1);
    await settle(HOUR);
    await comeToFront();
    expect(measure).toHaveBeenCalledTimes(2);
  });
});

describe('the phone clock is set while GO runs', () => {
  it('follows Android’s new correction without measuring', async () => {
    const measure = vi.fn(async () => reading(HOUR));
    native.setClockReading.mockImplementation(accept(hourAhead));
    await start(measure);
    goClock.setGoClockNode(NODE);
    await settle();
    const steps: number[] = [];
    goClock.subscribeGoClock((stepMs) => steps.push(stepMs));

    // Set right by hand: GO's own time runs on.
    const before = Date.now();
    vi.setSystemTime(goClock.rawNow() - HOUR);
    native.onChanged!({
      ...hourAhead,
      offsetMs: 0,
      measuredOffsetMs: 4,
      rev: 3,
      stepMs: 3,
    });
    expect(Date.now()).toBe(before);
    expect(steps).toEqual([3]);

    // A late answer from before it changes nothing.
    native.onChanged!({ ...hourAhead, stepMs: 0 });
    expect(Date.now()).toBe(before);
    expect(steps).toEqual([3]);
    await settle();
    expect(measure).toHaveBeenCalledTimes(1);
  });

  it('measures when Android cannot tell the right time', async () => {
    const measure = vi.fn(async () => reading(HOUR));
    native.getClock.mockResolvedValue(right);
    native.setClockReading.mockImplementation(accept({ ...hourAhead, rev: 4 }));
    await start(measure);
    goClock.setGoClockNode(NODE);
    await settle();
    measure.mockClear();
    native.onChanged!({
      ...never,
      measuredOffsetMs: 9 * HOUR,
      rev: 5,
      stepMs: 9 * HOUR,
    });
    await settle();
    expect(measure).toHaveBeenCalledTimes(1);
  });
});

describe('calls', () => {
  it('hands over no reading before the call is over', async () => {
    native.setClockReading.mockImplementation(accept(hourAhead));
    await start(async () => reading(HOUR));
    const releaseRing = goClock.holdGoClock();
    const releaseCall = goClock.holdGoClock();
    goClock.setGoClockNode(NODE);
    await settle(MIN);
    releaseRing();
    releaseRing();
    await settle();
    expect(native.setClockReading).not.toHaveBeenCalled();
    releaseCall();
    await settle();
    expect(native.setClockReading).toHaveBeenCalledTimes(1);
    expect(Date.now()).toBe(goClock.rawNow() - HOUR);
  });

  it('keeps a step Android made meanwhile for after the call', async () => {
    native.getClock.mockResolvedValue(right);
    await start();
    const steps: number[] = [];
    goClock.subscribeGoClock((stepMs) => steps.push(stepMs));
    const release = goClock.holdGoClock();
    native.onChanged!({
      ...never,
      measuredOffsetMs: 9 * HOUR,
      rev: 3,
      stepMs: 9 * HOUR,
    });
    expect(steps).toEqual([0]);
    release();
    expect(steps).toEqual([0, 9 * HOUR]);
  });
});
