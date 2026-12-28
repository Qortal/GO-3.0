import { act, renderHook } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSendQortOverlay } from './useSendQortOverlay';
import { useAppLock } from './useAppLock';
import { appLockedAtom, isIdleAtom } from '../atoms/presence';
import {
  PENDING_DEEP_LINK_TTL_MS,
  clearAppLockLatch,
  clearAppSessionUnlocked,
  markAppSessionUnlocked,
} from '../lib/appLock';
import {
  clearPendingJoinGroupRequest,
  clearPendingPaymentRequest,
  getPendingJoinGroupRequest,
  getPendingPaymentRequest,
  handleQortalDeepLink,
} from '../utils/paymentLink';
import { subscribeToEvent, unsubscribeFromEvent } from '../utils/events';
import { APP_LOCK_EVENT_TTL_MS } from '../lib/appLockEventGate';

// src/test/setup.ts stubs asmcrypto out; link parsing checks addresses.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);

const ADDRESS = 'QgB7zMfujQMLkisp1Lc8PBkVYs75sYB3vV';
// A registered name: links may name the recipient instead of an address.
const RECIPIENT = 'AliceShop';
const PASSWORD = 'correct horse';
const PAY_LINK = `qortal://pay?recipient=${RECIPIENT}&amount=1.5`;

type HarnessProps = { authenticated: boolean };

const store = getDefaultStore();
let clock = 1_000_000;

/** App's wiring: the lock decides when the wallet is open and unlocked. */
const useHarness = ({ authenticated }: HarnessProps) => {
  const lock = useAppLock({
    authenticated,
    mainWindow: true,
    walletAddress: authenticated ? ADDRESS : null,
    verifyPassword: async (password) => {
      if (password !== PASSWORD) throw new Error('wrong password');
    },
  });
  const send = useSendQortOverlay({
    walletUnlocked: lock.walletUnlocked,
    walletUnlockedRef: lock.walletUnlockedRef,
    address: authenticated ? ADDRESS : '',
    now: () => clock,
  });
  return { lock, send };
};

const mount = (authenticated: boolean) =>
  renderHook((props: HarnessProps) => useHarness(props), {
    initialProps: { authenticated },
  });

beforeEach(() => {
  clock = 1_000_000;
  store.set(appLockedAtom, false);
  store.set(isIdleAtom, false);
  markAppSessionUnlocked(ADDRESS);
});

afterEach(() => {
  clearPendingPaymentRequest();
  clearPendingJoinGroupRequest();
  clearAppLockLatch();
  clearAppSessionUnlocked();
  window.sessionStorage.clear();
  window.localStorage.clear();
});

describe('useSendQortOverlay (GO-10)', () => {
  it('opens a payment link at the login screen only after the login', () => {
    const { result, rerender } = mount(false);
    act(() => {
      handleQortalDeepLink(PAY_LINK);
    });
    expect(result.current.send.isOpen).toBe(false);

    // The verified login wrote the marker (see beforeEach).
    rerender({ authenticated: true });
    expect(result.current.send.isOpen).toBe(true);
    expect(result.current.send.paymentTo).toBe(RECIPIENT);
    expect(result.current.send.paymentAmount).toBe(1.5);
    expect(getPendingPaymentRequest()).toBeNull();
  });

  it('holds a payment link that arrives while locked and opens Send after the unlock', async () => {
    const { result } = mount(true);
    act(() => result.current.lock.lockApp());
    act(() => {
      handleQortalDeepLink(PAY_LINK);
    });
    expect(result.current.send.isOpen).toBe(false);

    await act(() => result.current.lock.unlockApp(PASSWORD));
    expect(result.current.send.isOpen).toBe(true);
    expect(result.current.send.paymentTo).toBe(RECIPIENT);
  });

  it('drops a waiting link once it has gone stale', async () => {
    const { result } = mount(true);
    act(() => result.current.lock.lockApp());
    act(() => {
      handleQortalDeepLink(PAY_LINK);
    });
    clock += PENDING_DEEP_LINK_TTL_MS + 1;

    await act(() => result.current.lock.unlockApp(PASSWORD));
    expect(result.current.send.isOpen).toBe(false);
    expect(getPendingPaymentRequest()).toBeNull();
  });

  it("opens a waiting link after GO's time was corrected", () => {
    // The phone is an hour behind; GO learns it while the link waits.
    let correction = 0;
    const phoneNow = () => clock;
    vi.spyOn(Date, 'now').mockImplementation(() => phoneNow() + correction);
    window.__goClock = { phoneNow, setOffset: () => {} };
    const joinGroup = vi.fn((_event: CustomEvent) =>
      clearPendingJoinGroupRequest()
    );
    try {
      // Without a clock of its own, as App uses it.
      const walletUnlockedRef = { current: false };
      const { result, rerender } = renderHook(
        ({ unlocked }: { unlocked: boolean }) => {
          walletUnlockedRef.current = unlocked;
          return useSendQortOverlay({
            walletUnlocked: unlocked,
            walletUnlockedRef,
            address: unlocked ? ADDRESS : '',
          });
        },
        { initialProps: { unlocked: false } }
      );
      act(() => {
        handleQortalDeepLink(PAY_LINK);
        handleQortalDeepLink('qortal://use-group/action-join/groupid-42');
      });
      subscribeToEvent('globalActionJoinGroup', joinGroup);
      correction = 60 * 60_000;

      rerender({ unlocked: true });
      expect(result.current.isOpen).toBe(true);
      expect(result.current.paymentTo).toBe(RECIPIENT);
      expect(joinGroup).toHaveBeenCalledTimes(1);
    } finally {
      unsubscribeFromEvent('globalActionJoinGroup', joinGroup);
      delete window.__goClock;
      vi.restoreAllMocks();
    }
  });

  it('closing Send only closes it and forgets the recipient', () => {
    const { result } = mount(true);
    act(() => {
      handleQortalDeepLink(PAY_LINK);
    });
    expect(result.current.send.isOpen).toBe(true);

    act(() => result.current.send.close());
    expect(result.current.send.isOpen).toBe(false);
    expect(result.current.send.paymentTo).toBe('');
    expect(result.current.send.paymentAmount).toBeUndefined();
    // Still signed in and unlocked: nothing about the session changed.
    expect(result.current.lock.walletUnlocked).toBe(true);
    expect(result.current.lock.lockScreenActive).toBe(false);
  });

  it('starts the next Send empty after a payment and Continue', () => {
    const { result } = mount(true);
    act(() => {
      handleQortalDeepLink(PAY_LINK);
    });
    act(() => result.current.send.markSent());
    expect(result.current.send.isOpen).toBe(false);
    expect(result.current.send.isSuccessOpen).toBe(true);

    act(() => result.current.send.continueAfterSuccess());
    expect(result.current.send.isSuccessOpen).toBe(false);

    act(() => result.current.send.openManual());
    expect(result.current.send.isOpen).toBe(true);
    expect(result.current.send.paymentTo).toBe('');
    expect(result.current.send.paymentAmount).toBeUndefined();
  });

  it('opens a manual Send empty even after Send was left prefilled', () => {
    const { result } = mount(true);
    act(() => {
      handleQortalDeepLink(PAY_LINK);
    });
    act(() => result.current.send.openManual());
    expect(result.current.send.paymentTo).toBe('');
    expect(result.current.send.paymentAmount).toBeUndefined();
  });

  it('does not open a delivered link again on the next login', () => {
    const { result, rerender } = mount(true);
    act(() => {
      handleQortalDeepLink(PAY_LINK);
    });
    act(() => result.current.send.close());

    rerender({ authenticated: false });
    act(() => result.current.send.closeAll());
    rerender({ authenticated: true });
    expect(result.current.send.isOpen).toBe(false);
  });

  it('delivers a join-group link held by the lock exactly once', async () => {
    // As the join window does: the link it opened for is done.
    const joinGroup = vi.fn((_event: CustomEvent) =>
      clearPendingJoinGroupRequest()
    );
    subscribeToEvent('globalActionJoinGroup', joinGroup);
    try {
      const { result } = mount(true);
      act(() => result.current.lock.lockApp());
      act(() => {
        handleQortalDeepLink('qortal://use-group/action-join/groupid-42');
      });
      expect(joinGroup).not.toHaveBeenCalled();

      await act(() => result.current.lock.unlockApp(PASSWORD));
      expect(joinGroup).toHaveBeenCalledTimes(1);
      expect(joinGroup.mock.calls[0][0].detail).toEqual({ groupId: '42' });
      expect(getPendingJoinGroupRequest()).toBeNull();
    } finally {
      unsubscribeFromEvent('globalActionJoinGroup', joinGroup);
    }
  });

  it('keeps a join-group link that reached the open wallet but nothing opened, and offers it again after the next unlock', async () => {
    const joinGroup = vi.fn();
    subscribeToEvent('globalActionJoinGroup', joinGroup);
    try {
      const { result } = mount(true);
      act(() => {
        handleQortalDeepLink('qortal://use-group/action-join/groupid-42');
      });
      expect(joinGroup).toHaveBeenCalledTimes(1);
      // No join window took it: it still waits.
      expect(getPendingJoinGroupRequest()).toBe('42');

      act(() => result.current.lock.lockApp());
      await act(() => result.current.lock.unlockApp(PASSWORD));
      expect(joinGroup).toHaveBeenCalledTimes(2);
      expect(joinGroup.mock.calls[1][0].detail).toEqual({ groupId: '42' });
    } finally {
      unsubscribeFromEvent('globalActionJoinGroup', joinGroup);
    }
  });

  it('forgets a join-group link that nothing opened once it has gone stale', async () => {
    const joinGroup = vi.fn();
    subscribeToEvent('globalActionJoinGroup', joinGroup);
    try {
      const { result } = mount(true);
      act(() => {
        handleQortalDeepLink('qortal://use-group/action-join/groupid-42');
      });
      clock += PENDING_DEEP_LINK_TTL_MS + 1;

      act(() => result.current.lock.lockApp());
      await act(() => result.current.lock.unlockApp(PASSWORD));
      expect(joinGroup).toHaveBeenCalledTimes(1);
      expect(getPendingJoinGroupRequest()).toBeNull();
    } finally {
      unsubscribeFromEvent('globalActionJoinGroup', joinGroup);
    }
  });

  it('forgets a join-group link held by the lock once it has gone stale', async () => {
    // One clock for the lock's hold and the link's arrival.
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    const joinGroup = vi.fn((_event: CustomEvent) =>
      clearPendingJoinGroupRequest()
    );
    subscribeToEvent('globalActionJoinGroup', joinGroup);
    try {
      const { result } = mount(true);
      act(() => result.current.lock.lockApp());
      act(() => {
        handleQortalDeepLink('qortal://use-group/action-join/groupid-42');
      });
      clock += PENDING_DEEP_LINK_TTL_MS + 1;

      await act(() => result.current.lock.unlockApp(PASSWORD));
      expect(joinGroup).not.toHaveBeenCalled();
      expect(getPendingJoinGroupRequest()).toBeNull();
    } finally {
      unsubscribeFromEvent('globalActionJoinGroup', joinGroup);
      vi.restoreAllMocks();
    }
  });

  it('still opens a join-group link held by the lock longer than the lock holds events, while it is fresh', async () => {
    vi.spyOn(Date, 'now').mockImplementation(() => clock);
    const joinGroup = vi.fn((_event: CustomEvent) =>
      clearPendingJoinGroupRequest()
    );
    subscribeToEvent('globalActionJoinGroup', joinGroup);
    try {
      const { result } = mount(true);
      act(() => result.current.lock.lockApp());
      act(() => {
        handleQortalDeepLink('qortal://use-group/action-join/groupid-42');
      });
      // Past the lock's own hold, inside the link's.
      clock += APP_LOCK_EVENT_TTL_MS + 1;
      expect(APP_LOCK_EVENT_TTL_MS + 1).toBeLessThan(PENDING_DEEP_LINK_TTL_MS);

      await act(() => result.current.lock.unlockApp(PASSWORD));
      expect(joinGroup).toHaveBeenCalledTimes(1);
      expect(joinGroup.mock.calls[0][0].detail).toEqual({ groupId: '42' });
    } finally {
      unsubscribeFromEvent('globalActionJoinGroup', joinGroup);
      vi.restoreAllMocks();
    }
  });

  it('forgets a join-group link the join window opened for, at the login', () => {
    // The join window is there from the login on (App mounts it then).
    let windowThere = false;
    const joinGroup = vi.fn((_event: CustomEvent) => {
      if (windowThere) clearPendingJoinGroupRequest();
    });
    subscribeToEvent('globalActionJoinGroup', joinGroup);
    try {
      const { rerender } = mount(false);
      act(() => {
        handleQortalDeepLink('qortal://use-group/action-join/groupid-42');
      });
      expect(getPendingJoinGroupRequest()).toBe('42');
      windowThere = true;
      rerender({ authenticated: true });
      expect(joinGroup).toHaveBeenCalledTimes(2);
      expect(getPendingJoinGroupRequest()).toBeNull();

      rerender({ authenticated: false });
      rerender({ authenticated: true });
      expect(joinGroup).toHaveBeenCalledTimes(2);
    } finally {
      unsubscribeFromEvent('globalActionJoinGroup', joinGroup);
    }
  });
});
