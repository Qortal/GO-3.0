import { act, cleanup, renderHook } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const controller = vi.hoisted(() => ({
  announceOfferedUpdate: vi.fn(),
  checkForAppUpdate: vi.fn(async () => null),
  openAppUpdateWindow: vi.fn(),
  restoreAppUpdate: vi.fn(async () => undefined),
  resumeInstall: vi.fn(async () => undefined),
}));
const background = vi.hoisted(() => ({
  addListener: vi.fn(),
  clearPendingAlertNotification: vi.fn(async () => ({ success: true })),
  getPendingAlertNotification: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true },
}));
vi.mock('../plugins/QortalBackground', () => ({
  QortalBackground: background,
}));
vi.mock('./appUpdateController', () => controller);
vi.mock('./appUpdateNotice', () => ({ UPDATE_ALERT_TYPE: 'update' }));

import { appUpdateCheckAtom, type AppUpdateCheck } from './appUpdateAtoms';
import { useAppUpdateWatcher } from './useAppUpdateWatcher';

const store = getDefaultStore();
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** What the next looks at QDN find. */
let found: Partial<AppUpdateCheck>;
/** Someone taps an alert of GO's. */
let tap: (type: string) => void;

const pass = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const looks = () => controller.checkForAppUpdate.mock.calls.length;

/** A minute at a time, how long after `now` each of the next looks comes. */
async function minutesUntilNextLooks(count: number): Promise<number[]> {
  const waits: number[] = [];
  let waited = 0;
  let seen = looks();
  while (waits.length < count && waited < 24 * 60) {
    await pass(MINUTE);
    waited += 1;
    if (looks() === seen) continue;
    seen = looks();
    waits.push(waited);
    waited = 0;
  }
  return waits;
}

const comeBack = () =>
  act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });

describe('GO update watcher', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    store.set(appUpdateCheckAtom, { checkedAt: 0, status: 'idle' });
    found = { status: 'up-to-date' };
    Object.values(controller).forEach((fn) => fn.mockClear());
    controller.checkForAppUpdate.mockImplementation(async () => {
      store.set(appUpdateCheckAtom, {
        checkedAt: Date.now(),
        status: 'up-to-date',
        ...found,
      });
      return null;
    });
    background.clearPendingAlertNotification.mockClear();
    background.addListener.mockImplementation(async (_event, listener) => {
      tap = (type) => listener({ fromAddress: 'go-update', type });
      return { remove: vi.fn() };
    });
    background.getPendingAlertNotification.mockResolvedValue({});
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.restoreAllMocks();
  });

  it('looks shortly after the start and then every six hours', async () => {
    renderHook(() => useAppUpdateWatcher(true));
    expect(controller.restoreAppUpdate).toHaveBeenCalledTimes(1);
    await pass(24_000);
    expect(looks()).toBe(0);
    await pass(1_000);
    expect(looks()).toBe(1);
    await pass(6 * HOUR - MINUTE);
    expect(looks()).toBe(1);
    await pass(MINUTE);
    expect(looks()).toBe(2);
  });

  it.each<[string, Partial<AppUpdateCheck>]>([
    ['the node did not answer', { status: 'unreachable' }],
    ['the newest share could not be read', { status: 'unreadable' }],
    [
      'a newer version is only known by name',
      { incomplete: true, status: 'available' },
    ],
  ])('looks again soon, then hourly, when %s', async (_why, result) => {
    found = result;
    renderHook(() => useAppUpdateWatcher(true));
    await pass(25_000);
    expect(looks()).toBe(1);
    expect(await minutesUntilNextLooks(6)).toEqual([1, 5, 15, 30, 60, 60]);

    // Found out at last: back to every six hours.
    found = { status: 'up-to-date' };
    await pass(HOUR);
    const seen = looks();
    await pass(5 * HOUR);
    expect(looks()).toBe(seen);
  });

  it('counts a look from the Updates screen', async () => {
    renderHook(() => useAppUpdateWatcher(true));
    await pass(25_000);
    act(() => {
      store.set(appUpdateCheckAtom, (check) => ({
        ...check,
        status: 'checking',
      }));
      store.set(appUpdateCheckAtom, {
        checkedAt: Date.now(),
        status: 'unreachable',
      });
    });
    await pass(MINUTE);
    expect(looks()).toBe(2);
  });

  it('looks again when the network is back, if the last look failed', async () => {
    renderHook(() => useAppUpdateWatcher(true));
    await pass(25_000);
    await act(async () => void window.dispatchEvent(new Event('online')));
    expect(looks()).toBe(1);

    found = { status: 'unreachable' };
    await pass(6 * HOUR);
    expect(looks()).toBe(2);
    found = { status: 'up-to-date' };
    await act(async () => void window.dispatchEvent(new Event('online')));
    expect(looks()).toBe(3);
  });

  it('looks again when GO is back, if it is time to', async () => {
    renderHook(() => useAppUpdateWatcher(true));
    await pass(25_000);
    const now = Date.now();
    const clock = vi.spyOn(Date, 'now');

    // A good look lasts six hours. The timer slept as long as the phone did.
    clock.mockReturnValue(now + 5 * HOUR);
    await comeBack();
    expect(looks()).toBe(1);
    found = { status: 'unreachable' };
    clock.mockReturnValue(now + 7 * HOUR);
    await comeBack();
    expect(looks()).toBe(2);

    // One that failed a minute.
    clock.mockReturnValue(now + 7 * HOUR + 30_000);
    await comeBack();
    expect(looks()).toBe(2);
    clock.mockReturnValue(now + 7 * HOUR + 2 * MINUTE);
    await comeBack();
    expect(looks()).toBe(3);
  });

  it('goes on with an install when GO is back', async () => {
    renderHook(() => useAppUpdateWatcher(true));
    const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(true);
    await comeBack();
    expect(controller.resumeInstall).not.toHaveBeenCalled();
    hidden.mockReturnValue(false);
    await comeBack();
    expect(controller.resumeInstall).toHaveBeenCalledTimes(1);
  });

  it('opens the Updates screen for a tap on the notification', async () => {
    renderHook(() => useAppUpdateWatcher(true));
    await pass(0);
    tap('direct');
    expect(controller.openAppUpdateWindow).not.toHaveBeenCalled();
    tap('update');
    expect(controller.openAppUpdateWindow).toHaveBeenCalledTimes(1);
  });

  it('waits for the unlock after a tap that started GO', async () => {
    background.getPendingAlertNotification.mockResolvedValue({
      fromAddress: 'go-update',
      type: 'update',
    });
    const { rerender } = renderHook(
      ({ unlocked }) => useAppUpdateWatcher(unlocked),
      { initialProps: { unlocked: false } }
    );
    await pass(0);
    expect(background.clearPendingAlertNotification).toHaveBeenCalledTimes(1);
    expect(controller.openAppUpdateWindow).not.toHaveBeenCalled();
    rerender({ unlocked: true });
    expect(controller.openAppUpdateWindow).toHaveBeenCalledTimes(1);
    // Once, not after every unlock.
    rerender({ unlocked: false });
    rerender({ unlocked: true });
    expect(controller.openAppUpdateWindow).toHaveBeenCalledTimes(1);
  });

  it("leaves another alert's tap to whoever it is for", async () => {
    background.getPendingAlertNotification.mockResolvedValue({
      fromAddress: 'QaPerson',
      type: 'direct',
    });
    renderHook(() => useAppUpdateWatcher(true));
    await pass(0);
    expect(background.clearPendingAlertNotification).not.toHaveBeenCalled();
    expect(controller.openAppUpdateWindow).not.toHaveBeenCalled();
  });

  it('tells of a waiting update once someone has signed in', () => {
    const { rerender } = renderHook(
      ({ unlocked }) => useAppUpdateWatcher(unlocked),
      { initialProps: { unlocked: false } }
    );
    expect(controller.announceOfferedUpdate).not.toHaveBeenCalled();
    rerender({ unlocked: true });
    expect(controller.announceOfferedUpdate).toHaveBeenCalledTimes(1);
  });
});
