import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The chat engine and GO's time (src/utils/goClock.ts): when it starts, and
// what a correction does to a running one.
const clock = vi.hoisted(() => ({
  ready: (() => {}) as () => void,
  wait: Promise.resolve() as Promise<void>,
  state: null as null | { offsetMs: number; rev: number },
  listener: null as null | ((stepMs: number) => void),
}));
vi.mock('../../utils/goClock', () => ({
  GO_CLOCK_STEP_MS: 3_000,
  rawNow: () => Date.now(),
  setGoClockNode: () => {},
  clockReady: () => clock.wait,
  getClockState: () => clock.state,
  subscribeGoClock: (listener: (stepMs: number) => void) => {
    clock.listener = listener;
    return () => {};
  },
}));
vi.mock('../../bridge/capacitorBridge', () => ({
  ensureReticulumBridgeStarted: () => new Promise(() => {}),
  getAppLifecycleState: () => 'foreground',
  getRelayProfile: () => 'leaf',
  getReticulumChatPresenceSnapshot: () => ({
    peers: [],
    leases: [],
    healthy: false,
  }),
  isCapacitor: () => true,
  presenceCommandWithResult: () => new Promise(() => {}),
  registerPythonEventTap: () => () => {},
  reportOwnOutboxPending: () => {},
  subscribeAppLifecycle: () => () => {},
  subscribeDeviceNetworkRegained: () => () => {},
  subscribeRelayProfile: () => () => {},
}));
vi.mock('../../App', () => ({ getBaseApiReact: () => 'http://127.0.0.1:1' }));
vi.mock('../../plugins/Reticulum', () => ({ Reticulum: {} }));

const HOUR = 3_600_000;

class FakeWorker {
  static instances: FakeWorker[] = [];
  posted: any[] = [];
  terminated = false;
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor() {
    FakeWorker.instances.push(this);
  }
  postMessage(msg: unknown): void {
    this.posted.push(msg);
  }
  terminate(): void {
    this.terminated = true;
  }
  send(data: unknown): void {
    this.onmessage?.({ data, currentTarget: this } as unknown as MessageEvent);
  }
  ofType(t: string) {
    return this.posted.filter((msg) => msg?.t === t);
  }
}

let mod: typeof import('./index');
const start = () => (window as any).reticulumChat.getReadinessStatus();
const settle = (ms = 0) => vi.advanceTimersByTimeAsync(ms);
const startReady = async () => {
  void start();
  await settle();
  const worker = FakeWorker.instances[0];
  worker.send({ t: 'engine-ready' });
  await settle(200);
  return worker;
};

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  FakeWorker.instances = [];
  clock.wait = Promise.resolve();
  clock.state = null;
  vi.stubGlobal('Worker', FakeWorker);
  (window as any).sendMessage = vi.fn(() => new Promise(() => {}));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  mod = await import('./index');
  mod.installMobileReticulumChat();
});
afterEach(() => {
  mod.stopMobileReticulumChat();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete (window as any).reticulumChat;
});

describe('the engine starts once the time is known', () => {
  beforeEach(() => {
    clock.wait = new Promise((resolve) => {
      clock.ready = resolve;
    });
  });

  it('and boots with the correction in use by then', async () => {
    void start();
    await settle(5_000);
    expect(FakeWorker.instances).toHaveLength(0);
    clock.state = { offsetMs: HOUR, rev: 2 };
    clock.ready();
    await settle();
    expect(FakeWorker.instances).toHaveLength(1);
    expect(FakeWorker.instances[0].ofType('boot')).toEqual([
      expect.objectContaining({ clockOffsetMs: HOUR }),
    ]);
  });

  it('but not when it was stopped meanwhile', async () => {
    const waiting = (window as any).reticulumChat.getSubscriptions();
    const answer = expect(waiting).rejects.toThrow(
      'Reticulum chat engine stopped'
    );
    await settle();
    mod.stopMobileReticulumChat();
    clock.ready();
    await settle(1_000);
    await answer;
    expect(FakeWorker.instances).toHaveLength(0);
    expect(
      (await mod.getMobileReticulumChatDiagnostics()).readiness.state
    ).toBe('idle');
  });

  it('and only once when it was stopped and started again meanwhile', async () => {
    void start();
    await settle();
    mod.stopMobileReticulumChat();
    void start();
    clock.ready();
    await settle();
    expect(FakeWorker.instances).toHaveLength(1);
  });
});

describe('a correction while the engine runs', () => {
  it('is no more than a message when GO’s time runs on evenly', async () => {
    const worker = await startReady();
    expect(worker.ofType('boot')[0].clockOffsetMs).toBe(0);
    clock.state = { offsetMs: HOUR, rev: 3 };
    clock.listener!(40);
    expect(worker.ofType('clock')).toEqual([
      { t: 'clock', offsetMs: HOUR, rev: 3 },
    ]);
    await settle(2_000);
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it('starts the engine again when GO’s time steps', async () => {
    const worker = await startReady();
    clock.state = { offsetMs: HOUR, rev: 3 };
    clock.listener!(-HOUR);
    expect(worker.ofType('stop')).toHaveLength(1);
    await settle(600);
    expect(worker.terminated).toBe(true);
    expect(FakeWorker.instances).toHaveLength(2);
    expect(FakeWorker.instances[1].ofType('boot')[0].clockOffsetMs).toBe(HOUR);
  });

  it('starts no engine that was not running', async () => {
    clock.state = { offsetMs: HOUR, rev: 3 };
    clock.listener!(-HOUR);
    await settle(2_000);
    expect(FakeWorker.instances).toHaveLength(0);
  });
});
