import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Presence and account endpoints against GO's time (src/utils/goClock.ts).
const native = vi.hoisted(() => ({
  listener: null as ((event: { frame: string }) => void) | null,
  presenceStarts: 0,
  commands: [] as Array<{ action: string; payload: any }>,
}));
vi.mock('../plugins/Reticulum', () => ({
  Reticulum: new Proxy(
    {},
    {
      get: (_target, prop) => {
        if (typeof prop !== 'string' || prop === 'then') return undefined;
        if (prop === 'addListener') {
          return (_name: string, cb: (event: { frame: string }) => void) => {
            native.listener = cb;
            return Promise.resolve({ remove: () => Promise.resolve() });
          };
        }
        if (prop === 'presenceStart') {
          return () => {
            native.presenceStarts += 1;
            return Promise.resolve({ started: true });
          };
        }
        if (prop === 'presenceCommand') {
          return ({ action, payload, id }) => {
            native.commands.push({ action, payload });
            queueMicrotask(() =>
              native.listener?.({
                frame: JSON.stringify({ type: 'resp', id, ok: true }),
              })
            );
            return Promise.resolve({});
          };
        }
        return () => Promise.resolve({});
      },
    }
  ),
}));

const clock = vi.hoisted(() => ({
  ready: (() => {}) as () => void,
  wait: Promise.resolve() as Promise<void>,
  listener: null as null | ((stepMs: number) => void),
}));
vi.mock('../utils/goClock', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/goClock')>()),
  clockReady: () => clock.wait,
  subscribeGoClock: (listener: (stepMs: number) => void) => {
    clock.listener = listener;
    return () => {};
  },
}));

const HOUR = 3_600_000;
const PEER_HASH = 'b'.repeat(32);
const STORED = 'qortal.go.account-endpoints.v1';

type Bridge = typeof import('./capacitorBridge');
let bridge: Bridge;

const frame = (event: string, payload: Record<string, unknown>) =>
  native.listener?.({
    frame: JSON.stringify({ type: 'event', event, payload }),
  });
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
/** Time goes on by the wall as before, but reads differently: a correction. */
const step = (ms: number) => {
  vi.setSystemTime(Date.now() + ms);
  clock.listener!(ms);
};

beforeEach(async () => {
  native.listener = null;
  native.presenceStarts = 0;
  native.commands = [];
  localStorage.removeItem(STORED);
  clock.wait = new Promise((resolve) => {
    clock.ready = resolve;
  });
  vi.useFakeTimers();
  vi.resetModules();
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'error').mockImplementation(() => {});
  const { Capacitor } = await import('@capacitor/core');
  vi.spyOn(Capacitor, 'isNativePlatform').mockReturnValue(true);
  bridge = await import('./capacitorBridge');
});
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  localStorage.removeItem(STORED);
});

/** Installed, and Python ready once the clock is. */
const startBridge = async () => {
  bridge.installReticulumBridges();
  void bridge.ensureReticulumBridgeStarted();
  clock.ready();
  await settle();
  frame('ready', { destinationHash: 'a'.repeat(32) });
  await settle();
};
const hear = (address: string) =>
  frame('presence_message', {
    route: { destinationHash: PEER_HASH },
    envelope: {
      id: `heartbeat-${address}`,
      type: 'PRESENCE_HEARTBEAT',
      senderAddress: address,
      timestamp: Date.now(),
      payload: { address, publicKey: 'pk', sessionId: 's', status: 'online' },
      signature: 'sig',
    },
  });

describe('the bridge and the clock', () => {
  it('starts Python once the time is known', async () => {
    bridge.installReticulumBridges();
    void bridge.ensureReticulumBridgeStarted();
    await settle(5_000);
    expect(native.presenceStarts).toBe(0);
    clock.ready();
    await settle();
    expect(native.presenceStarts).toBe(1);
  });

  it('judges the saved endpoints by the right time', async () => {
    const saved = Date.now();
    localStorage.setItem(
      STORED,
      JSON.stringify([
        {
          address: 'QPeer',
          destinationHash: PEER_HASH,
          sessionId: 's',
          lastSeen: saved,
        },
      ])
    );
    // The page starts two hours ahead; the correction comes before `ready`.
    vi.setSystemTime(saved + 2 * HOUR);
    bridge.installReticulumBridges();
    vi.setSystemTime(saved + 1_000);
    clock.ready();
    await settle();
    expect(bridge.getReticulumChatPresenceSnapshot().leases).toEqual([
      expect.objectContaining({ address: 'QPeer', lastSeen: saved }),
    ]);
  });

  it('takes an endpoint saved in the future for heard now', async () => {
    const now = Date.now();
    localStorage.setItem(
      STORED,
      JSON.stringify([
        {
          address: 'QPeer',
          destinationHash: PEER_HASH,
          sessionId: 's',
          lastSeen: now + HOUR,
        },
      ])
    );
    bridge.installReticulumBridges();
    clock.ready();
    await settle();
    expect(bridge.getReticulumChatPresenceSnapshot().leases[0].lastSeen).toBe(
      now
    );
  });

  it('keeps the age of what it heard when the time steps', async () => {
    await startBridge();
    hear('QPeer');
    await settle(1_000);
    step(-HOUR);
    expect(await window.presence!.getAllOnline()).toHaveLength(1);
    expect(
      Date.now() - bridge.getReticulumChatPresenceSnapshot().leases[0].lastSeen
    ).toBe(1_000);
    // Gone as usual, not an hour later.
    await settle(95_000);
    expect(await window.presence!.getAllOnline()).toEqual([]);
  });

  it('gives Python its leases again after a step, not after a small one', async () => {
    await startBridge();
    hear('QPeer');
    await settle(1_000);
    native.commands = [];
    const synced = () =>
      native.commands.filter((c) => c.action === 'overlay_sync_state');
    clock.listener!(40);
    await settle();
    expect(synced()).toHaveLength(0);
    step(-HOUR);
    await settle();
    expect(synced()).toHaveLength(1);
    expect(synced()[0].payload.accountEndpointLeases[0].lastSeen).toBe(
      Date.now() - 1_000
    );
  });
});
