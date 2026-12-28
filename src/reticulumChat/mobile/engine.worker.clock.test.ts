import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

// Boots the real worker entry with a stand-in engine: only its clock is under
// test here.
const seen = vi.hoisted(() => ({
  steps: [] as string[],
  now: null as null | (() => number),
  messages: [] as unknown[],
}));
vi.mock('./shims/fs', () => ({
  initMobileFs: async () => {
    seen.steps.push(`fs ${Date.now()}`);
  },
}));
vi.mock('./shims/better-sqlite3', () => ({
  initMobileSqlite: async () => {
    seen.steps.push(`sqlite ${new Date().getTime()}`);
  },
}));
vi.mock('./engineHost', () => ({
  startEngine: () => {
    // As the chat manager does: it keeps the function, not the value.
    seen.now = Date.now;
  },
  handleMainMessage: (data: unknown) => seen.messages.push(data),
}));

const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 28, 12, 0, 0);
const PhoneDate = Date;
const send = (data: unknown) =>
  self.onmessage!({ data, ports: [] } as unknown as MessageEvent);

beforeAll(async () => {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(NOW);
  await import('./engine.worker');
  send({ t: 'boot', config: { apiBase: '' }, clockOffsetMs: HOUR });
  await vi.dynamicImportSettled();
});
afterAll(() => {
  // In this order: the fake timers take their Date back first.
  vi.useRealTimers();
  globalThis.Date = PhoneDate;
});

describe('the clock of the chat engine', () => {
  it('is right before the database opens', () => {
    expect(seen.steps).toEqual([`fs ${NOW - HOUR}`, `sqlite ${NOW - HOUR}`]);
  });

  it('corrects Date.now and the Date of now, and nothing else', () => {
    expect(seen.now!()).toBe(NOW - HOUR);
    expect(new Date().getTime()).toBe(NOW - HOUR);
    expect(new Date(5).getTime()).toBe(5);
    expect(new Date(2026, 0, 2).getMonth()).toBe(0);
    expect(new Date()).toBeInstanceOf(Date);
    expect(new Date(5) instanceof Date).toBe(true);
    expect(Date.UTC(1970, 0, 1)).toBe(0);
    expect(Date.parse('1970-01-01T00:00:01Z')).toBe(1_000);
  });

  it('follows a later correction at once, and ignores an older one', () => {
    send({ t: 'clock', offsetMs: 0, rev: 4 });
    expect(seen.now!()).toBe(NOW);
    expect(new Date().getTime()).toBe(NOW);
    send({ t: 'clock', offsetMs: HOUR, rev: 3 });
    expect(seen.now!()).toBe(NOW);
    expect(seen.messages).toEqual([]);
  });
});
