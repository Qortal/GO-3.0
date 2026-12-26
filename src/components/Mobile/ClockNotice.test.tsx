import { act, fireEvent, render, screen } from '@testing-library/react';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';

const clock = vi.hoisted(() => ({ read: vi.fn(), capacitor: true }));
vi.mock('../../utils/nodeClock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/nodeClock')>()),
  readNodeClock: clock.read,
}));
vi.mock('../../utils/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/platform')>()),
  isCapacitor: () => clock.capacitor,
}));

// The bell panel's heavy neighbours, not under test here.
vi.mock('../../qortal/get', () => ({ revokeAppNotificationRules: vi.fn() }));
vi.mock('../../qortal/qortal-requests', () => ({
  getAppsWithNotificationPermission: vi.fn(async () => []),
  getNotificationOsPushDisabledMap: vi.fn(async () => ({})),
  getNotificationPermissionKey: vi.fn(() => ''),
  setNotificationOsPushDisabled: vi.fn(),
  setPermission: vi.fn(),
}));
vi.mock('../Chat/MessageDisplay', () => ({ extractComponents: () => null }));

import { GeneralNotifications } from '../GeneralNotifications';
import { ClockNotice, formatClockDifference } from './ClockNotice';
import {
  CLOCK_READ_AGAIN_MS,
  resetClockNoticeStoreForTests,
  startClockNoticeStore,
} from './clockNoticeStore';

const HOUR = 3_600_000;
const LANGS = 'ar de en es et fi fr it ja pt ru zh'.split(' ');
const reading = (offsetMs: number) => ({
  offsetMs,
  uncertaintyMs: 100,
  readAt: 0,
});

let stop: (() => void) | null = null;
const settle = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 5));
  });
const start = async () => {
  stop = startClockNoticeStore(0);
  await settle();
};
const comeToFront = async () => {
  document.dispatchEvent(new Event('visibilitychange'));
  await settle();
};

beforeEach(() => {
  clock.capacitor = true;
  clock.read.mockReset().mockResolvedValue(reading(59 * 60_000));
});
afterEach(() => {
  stop?.();
  stop = null;
  vi.restoreAllMocks();
  resetClockNoticeStoreForTests();
});

describe('ClockNotice', () => {
  it('says how far the clock is ahead, or behind', async () => {
    render(<ClockNotice />);
    expect(screen.queryByRole('heading')).toBeNull();
    await start();
    expect(screen.getByRole('heading').textContent).toBe(
      "This phone's clock is 59 min ahead"
    );
    clock.read.mockResolvedValue(reading(-3 * HOUR));
    await comeToFront();
    expect(screen.getByRole('heading').textContent).toBe(
      "This phone's clock is 3 hr behind"
    );
  });

  it('goes as soon as GO comes back with the clock set right', async () => {
    render(<ClockNotice />);
    await start();
    clock.read.mockResolvedValue(reading(120));
    await comeToFront();
    await vi.waitFor(() => expect(screen.queryByRole('heading')).toBeNull());
  });

  it('stays while the node does not answer', async () => {
    render(<ClockNotice />);
    await start();
    clock.read.mockResolvedValue(null);
    await comeToFront();
    expect(screen.getByRole('heading')).toBeTruthy();
  });

  it('stays closed until the next start, unless it was right in between', async () => {
    render(<ClockNotice />);
    await start();
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    await vi.waitFor(() => expect(screen.queryByRole('heading')).toBeNull());
    const again = () =>
      vi
        .spyOn(performance, 'now')
        .mockReturnValue(performance.now() + CLOCK_READ_AGAIN_MS + 1);
    again();
    await comeToFront();
    expect(clock.read).toHaveBeenCalledTimes(2);
    expect(screen.queryByRole('heading')).toBeNull();
    clock.read.mockResolvedValue(reading(0));
    again();
    await comeToFront();
    clock.read.mockResolvedValue(reading(HOUR));
    again();
    await comeToFront();
    expect(screen.getByRole('heading')).toBeTruthy();
  });

  it('reads a right clock once, not on every return, and never in a browser', async () => {
    clock.read.mockResolvedValue(reading(0));
    await start();
    await comeToFront();
    await comeToFront();
    expect(clock.read).toHaveBeenCalledTimes(1);
    stop?.();
    resetClockNoticeStoreForTests();
    clock.capacitor = false;
    await start();
    expect(clock.read).toHaveBeenCalledTimes(1);
  });

  it('is a card in the bell panel, counted, and goes with Clear all', async () => {
    render(<GeneralNotifications />);
    await start();
    fireEvent.click(screen.getByRole('button', { name: /1 unread/ }));
    expect(screen.getByText("This phone's clock is 59 min ahead")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /clear all/i }));
    await vi.waitFor(() =>
      expect(
        screen.queryByText("This phone's clock is 59 min ahead")
      ).toBeNull()
    );
  });
});

describe('texts', () => {
  it('formats the difference in every language', () => {
    expect(formatClockDifference(31_000, 'en')).toBe('1 min');
    expect(formatClockDifference(-26 * HOUR, 'en')).toBe('26 hr');
    expect(formatClockDifference(72 * HOUR, 'en')).toBe('3 days');
    for (const lang of LANGS) {
      expect(formatClockDifference(59 * 60_000, lang)).toMatch(/59|٥٩/);
    }
  });

  it('has every key in every language', () => {
    const load = (lang: string) =>
      JSON.parse(
        readFileSync(
          resolve(process.cwd(), `src/i18n/locales/${lang}/core.json`),
          'utf8'
        )
      ).clock_notice as Record<string, string>;
    const english = load('en');
    for (const lang of LANGS) {
      const texts = load(lang);
      expect(Object.keys(texts).sort()).toEqual(Object.keys(english).sort());
      expect(texts.title_ahead).toContain('{{difference}}');
      expect(texts.title_behind).toContain('{{difference}}');
      expect(texts.title_ahead).not.toBe(texts.title_behind);
      if (lang !== 'en') expect(texts.body).not.toBe(english.body);
    }
  });
});
