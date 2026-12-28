import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  END_CALL_FOR_LOGOUT_TIMEOUT_MS,
  endCallForLogout,
  registerCallEnderForLogout,
} from './endCallForLogout';

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('ending the 1:1 call before logout', () => {
  it('waits for the hang-up', async () => {
    let sent!: () => void;
    const off = registerCallEnderForLogout(
      () =>
        new Promise<void>((resolve) => {
          sent = resolve;
        })
    );
    let done = false;
    const ending = endCallForLogout().then(() => {
      done = true;
    });
    await Promise.resolve();
    expect(done).toBe(false);
    sent();
    await ending;
    expect(done).toBe(true);
    off();
  });

  it('logout goes on when the hang-up hangs or fails', async () => {
    vi.useFakeTimers();
    const offHanging = registerCallEnderForLogout(() => new Promise(() => {}));
    const ending = endCallForLogout();
    await vi.advanceTimersByTimeAsync(END_CALL_FOR_LOGOUT_TIMEOUT_MS);
    await expect(ending).resolves.toBeUndefined();
    offHanging();

    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const offFailing = registerCallEnderForLogout(async () => {
      throw new Error('no link');
    });
    await expect(endCallForLogout()).resolves.toBeUndefined();
    offFailing();
  });

  it('does nothing without a call provider', async () => {
    const end = vi.fn(async () => undefined);
    registerCallEnderForLogout(end)();
    await endCallForLogout();
    expect(end).not.toHaveBeenCalled();
  });
});
