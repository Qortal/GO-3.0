import { act, renderHook } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { createHash } from 'crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reticulumDirectSummariesAtom } from '../atoms/global';
import { appLockedAtom } from '../atoms/presence';
import {
  dropReticulumDmKeys,
  hasReticulumDmKey,
  setReticulumDmKeyAccount,
} from '../lib/reticulum/e2eDmKeys';
import { useReticulumChatLock } from './useReticulumChatLock';
import { useReticulumDmKeys } from './useReticulumDmKeys';

const ACCOUNT = 'Account-A';
const PEER = 'Account-B';

const conversationIdOf = (a: string, b: string) => {
  const [x, y] = [a, b].sort();
  return createHash('sha256').update(`rchat-dm-v1:${x}:${y}`).digest('hex');
};

const store = getDefaultStore();
let setLocked: ReturnType<typeof vi.fn>;
let setE2eKeys: ReturnType<typeof vi.fn>;
let sendMessage: ReturnType<typeof vi.fn>;
let originalSendMessage: typeof window.sendMessage;
let originalReticulumChat: typeof window.reticulumChat;

async function settle() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });
}

type AppState = {
  extState: string;
  appLocked: boolean;
  lockScreenActive: boolean;
  address: string;
};

/** The two hooks as App mounts them, from App's own state. */
function mountApp(initial: AppState) {
  return renderHook(
    (state: AppState) => {
      const walletUnlocked =
        state.extState === 'authenticated' && !state.lockScreenActive;
      useReticulumDmKeys({
        managed: true,
        authenticated: walletUnlocked,
        enabled: true,
        address: state.address,
        getDirectHistory: async () => [],
      });
      useReticulumChatLock({
        managed: true,
        locked:
          state.extState === 'authenticated' &&
          (state.appLocked || state.lockScreenActive),
      });
    },
    { initialProps: initial }
  );
}

beforeEach(() => {
  originalSendMessage = window.sendMessage;
  originalReticulumChat = window.reticulumChat;
  setLocked = vi.fn(async () => ({ success: true }));
  setE2eKeys = vi.fn(async () => ({ success: true }));
  sendMessage = vi.fn(
    async (_action: string, payload: { peerAddress: string }) => ({
      conversationId: conversationIdOf(ACCOUNT, payload.peerAddress),
      key: Buffer.from(new Uint8Array(32).fill(7)).toString('base64'),
    })
  );
  window.sendMessage = sendMessage as never;
  (window as { reticulumChat?: unknown }).reticulumChat = {
    setLocked,
    setE2eKeys,
    onReadinessChanged: vi.fn(() => () => {}),
  };
  act(() => {
    store.set(appLockedAtom, false);
    store.set(reticulumDirectSummariesAtom, {
      [PEER]: {
        peerAddress: PEER,
        lastEvent: {
          eventId: 'e1',
          senderAddress: PEER,
          senderPublicKey: `${PEER}-key`,
          timestamp: 1,
        },
      },
    });
  });
});

afterEach(() => {
  window.sendMessage = originalSendMessage;
  (window as { reticulumChat?: unknown }).reticulumChat = originalReticulumChat;
  act(() => {
    store.set(appLockedAtom, false);
    store.set(reticulumDirectSummariesAtom, {});
  });
  setReticulumDmKeyAccount(null);
  dropReticulumDmKeys();
});

describe('useReticulumChatLock', () => {
  it('tells the engine when the app locks and unlocks', () => {
    const { rerender } = renderHook(
      (locked: boolean) => useReticulumChatLock({ managed: true, locked }),
      { initialProps: false }
    );
    expect(setLocked).toHaveBeenLastCalledWith(false);
    rerender(true);
    expect(setLocked).toHaveBeenLastCalledWith(true);
    rerender(false);
    expect(setLocked).toHaveBeenLastCalledWith(false);
    expect(setLocked).toHaveBeenCalledTimes(3);
  });

  it('does nothing outside the app window', () => {
    renderHook(() => useReticulumChatLock({ managed: false, locked: true }));
    expect(setLocked).not.toHaveBeenCalled();
  });

  it('ignores an engine that refuses or is missing', async () => {
    setLocked.mockRejectedValueOnce(new Error('not running'));
    renderHook(() => useReticulumChatLock({ managed: true, locked: true }));
    await settle();
    (window as { reticulumChat?: unknown }).reticulumChat = undefined;
    expect(() =>
      renderHook(() => useReticulumChatLock({ managed: true, locked: false }))
    ).not.toThrow();
  });
});

describe('Q-Chat keys with the app lock', () => {
  const conversationId = conversationIdOf(ACCOUNT, PEER);

  it('derives and hands over DM keys only after the unlock', async () => {
    const app = mountApp({
      extState: 'authenticated',
      appLocked: true,
      lockScreenActive: true,
      address: ACCOUNT,
    });
    act(() => store.set(appLockedAtom, true));
    await settle();
    expect(setLocked).toHaveBeenLastCalledWith(true);
    expect(sendMessage).not.toHaveBeenCalled();
    expect(setE2eKeys).not.toHaveBeenCalled();

    act(() => store.set(appLockedAtom, false));
    app.rerender({
      extState: 'authenticated',
      appLocked: false,
      lockScreenActive: false,
      address: ACCOUNT,
    });
    await settle();
    expect(setLocked).toHaveBeenLastCalledWith(false);
    expect(sendMessage).toHaveBeenCalledWith('deriveReticulumDmKey', {
      peerAddress: PEER,
      peerPublicKey: `${PEER}-key`,
    });
    expect(setE2eKeys).toHaveBeenCalledWith(
      expect.objectContaining({
        account: ACCOUNT,
        dm: [expect.objectContaining({ conversationId })],
      })
    );
    expect(hasReticulumDmKey(ACCOUNT, conversationId)).toBe(true);
  });

  it('drops the keys and locks the engine when the app locks', async () => {
    const app = mountApp({
      extState: 'authenticated',
      appLocked: false,
      lockScreenActive: false,
      address: ACCOUNT,
    });
    await settle();
    expect(hasReticulumDmKey(ACCOUNT, conversationId)).toBe(true);

    act(() => store.set(appLockedAtom, true));
    app.rerender({
      extState: 'authenticated',
      appLocked: true,
      lockScreenActive: true,
      address: ACCOUNT,
    });
    await settle();
    expect(setLocked).toHaveBeenLastCalledWith(true);
    expect(hasReticulumDmKey(ACCOUNT, conversationId)).toBe(false);
  });

  it('drops the keys on logout', async () => {
    const app = mountApp({
      extState: 'authenticated',
      appLocked: false,
      lockScreenActive: false,
      address: ACCOUNT,
    });
    await settle();
    expect(hasReticulumDmKey(ACCOUNT, conversationId)).toBe(true);

    app.rerender({
      extState: 'not-authenticated',
      appLocked: false,
      lockScreenActive: false,
      address: '',
    });
    await settle();
    expect(hasReticulumDmKey(ACCOUNT, conversationId)).toBe(false);
    expect(setLocked).toHaveBeenLastCalledWith(false);
  });
});
