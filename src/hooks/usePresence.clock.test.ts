import React from 'react';
import { act, renderHook } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { extStateAtom, userInfoAtom } from '../atoms/global';

// GO's heartbeats when its time steps (src/utils/goClock.ts).
const clock = vi.hoisted(() => ({
  listener: null as null | ((stepMs: number) => void),
}));
vi.mock('../utils/goClock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/goClock')>()),
  subscribeGoClock: (listener: (stepMs: number) => void) => {
    clock.listener = listener;
    return () => {
      clock.listener = null;
    };
  },
}));
vi.mock('../utils/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/platform')>()),
  isCapacitor: () => true,
}));
vi.mock('../plugins/QortalBackground', () => ({
  QortalBackground: {
    addListener: async () => ({ remove: async () => {} }),
  },
}));

import { usePresence } from './usePresence';

const HOUR = 3_600_000;
const ok = async () => ({ success: true });
const announce = vi.fn(ok);
const heartbeat =
  vi.fn<(envelope: { timestamp: number }) => Promise<object>>(ok);
const scheduleSignedHeartbeats =
  vi.fn<
    (
      address: string,
      envelopes: Array<{ timestamp: number }>
    ) => Promise<object>
  >(ok);
let hidden = false;
const settle = (ms = 0) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  vi.spyOn(document, 'hidden', 'get').mockImplementation(() => hidden);
  Object.assign(window as any, {
    sendMessage: vi.fn(async () => ({ signature: 'sig' })),
    appStorage: { get: async () => null, set: vi.fn(), delete: vi.fn() },
    electronAPI: {
      reticulumGetStatus: async () => ({ onlineRemoteHubInterfaces: 2 }),
      reticulumGetLocalDestinationHash: async () => ({
        destinationHash: 'a'.repeat(32),
      }),
    },
    presence: {
      announce,
      heartbeat,
      scheduleSignedHeartbeats,
      cancelSignedHeartbeats: vi.fn(ok),
      offline: vi.fn(ok),
      getStatus: async () => ({ online: true, lastSeen: null, sessions: [] }),
      getOnlineAddresses: async () => [],
      getAllOnline: async () => [],
      onUpdateBatch: () => () => {},
      onCleared: () => () => {},
      onStarted: () => () => {},
    },
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as any).electronAPI;
  delete (window as any).presence;
});

it('sends a heartbeat and signs the later ones again with the new time', async () => {
  const store = createStore();
  store.set(extStateAtom, 'authenticated');
  store.set(userInfoAtom, { address: 'Qme', publicKey: 'pub' });
  const { unmount } = renderHook(() => usePresence(), {
    wrapper: ({ children }: { children: React.ReactNode }) =>
      React.createElement(Provider, { store }, children),
  });
  await settle(3_000);
  expect(announce).toHaveBeenCalled();
  heartbeat.mockClear();

  act(() => clock.listener!(40));
  await settle();
  expect(heartbeat).not.toHaveBeenCalled();

  vi.setSystemTime(Date.now() - HOUR);
  act(() => clock.listener!(-HOUR));
  await settle();
  expect(heartbeat).toHaveBeenCalledTimes(1);
  expect(Date.now() - heartbeat.mock.lastCall![0].timestamp).toBe(0);
  expect(scheduleSignedHeartbeats).not.toHaveBeenCalled();

  // Off screen, the ones Python holds carry the old time as well.
  hidden = true;
  vi.setSystemTime(Date.now() - HOUR);
  act(() => clock.listener!(-HOUR));
  await settle();
  const [, signed] = scheduleSignedHeartbeats.mock.calls[0];
  expect(signed[0].timestamp - Date.now()).toBeLessThan(60_000);
  expect(signed[0].timestamp).toBeGreaterThanOrEqual(Date.now());

  unmount();
  expect(clock.listener).toBeNull();
});
