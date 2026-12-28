import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The page side of the Q-Chat encryption calls: the lock never boots the
// engine and reaches one that boots later, keys go only to a ready engine,
// signed sends wait for chat to be on, and the key events reach subscribers.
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

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((ev: MessageEvent) => void) | null = null;
  onerror: ((ev: unknown) => void) | null = null;
  constructor() {
    FakeWorker.instances.push(this);
  }
  postMessage(): void {}
  terminate(): void {}
  /** A message from the worker, as the browser delivers it. */
  send(data: unknown): void {
    this.onmessage?.({ data, currentTarget: this } as unknown as MessageEvent);
  }
}

type IndexModule = typeof import('./index');
let mod: IndexModule;
let portPosts: any[];

const ACCOUNT = 'QfdpbaGasRtFSYyFu73xsnghgXHcRYrLTP';
const KEYS = {
  account: ACCOUNT,
  group: [{ groupId: 7, scope: 'g', keyNumber: 1, key: `${'A'.repeat(43)}=` }],
};

const api = () => (window as any).reticulumChat;
const rpcs = (method?: string) =>
  portPosts.filter((m) => m?.t === 'rpc' && (!method || m.method === method));

/** Answer the RPCs posted so far that are not answered yet. */
const answered = new Set<number>();
async function answerRpcs(
  worker: FakeWorker,
  value: unknown = { success: true }
): Promise<void> {
  await vi.advanceTimersByTimeAsync(0);
  for (const msg of rpcs()) {
    if (answered.has(msg.id)) continue;
    answered.add(msg.id);
    worker.send({ t: 'rpcres', id: msg.id, ok: true, value });
  }
}

/** Boot the engine (as a readiness listener does) and let it report ready. */
async function bootEngine(): Promise<FakeWorker> {
  void api().getReadinessStatus();
  await vi.advanceTimersByTimeAsync(0);
  const worker = FakeWorker.instances[FakeWorker.instances.length - 1];
  worker.send({ t: 'engine-ready' });
  await vi.advanceTimersByTimeAsync(200);
  return worker;
}

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  FakeWorker.instances = [];
  portPosts = [];
  answered.clear();
  vi.spyOn(MessagePort.prototype, 'postMessage').mockImplementation(
    (msg: unknown) => {
      portPosts.push(msg);
    }
  );
  vi.stubGlobal('Worker', FakeWorker);
  (window as any).sendMessage = vi.fn(() => new Promise(() => {}));
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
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

describe('setLocked', () => {
  it('does not boot the engine', async () => {
    await expect(api().setLocked(true)).resolves.toEqual({ success: true });
    await expect(api().setLocked(false)).resolves.toEqual({ success: true });
    expect(FakeWorker.instances).toHaveLength(0);
    const diagnostics = await mod.getMobileReticulumChatDiagnostics();
    expect(diagnostics.readiness.state).toBe('idle');
  });

  it('tells a running engine, as a boolean', async () => {
    const worker = await bootEngine();
    const locked = api().setLocked(true);
    const unlocked = api().setLocked('yes');
    await answerRpcs(worker);
    await expect(locked).resolves.toEqual({ success: true });
    await expect(unlocked).resolves.toEqual({ success: true });
    expect(rpcs('setLocked').map((m) => m.args)).toEqual([[true], [false]]);
  });

  it('locks an engine that boots while the app is locked, before anything else', async () => {
    await api().setLocked(true);
    void api().getReadinessStatus();
    await vi.advanceTimersByTimeAsync(0);
    const worker = FakeWorker.instances[0];
    const waiting = api().getSubscriptions();
    worker.send({ t: 'engine-ready' });
    await vi.advanceTimersByTimeAsync(200);
    const methods = rpcs().map((m) => m.method);
    expect(methods[0]).toBe('setLocked');
    expect(rpcs('setLocked')[0].args).toEqual([true]);
    expect(methods).toContain('getSubscriptions');
    await answerRpcs(worker, []);
    await expect(waiting).resolves.toEqual([]);
  });

  it('boots an unlocked engine without a lock call', async () => {
    await api().setLocked(false);
    await bootEngine();
    expect(rpcs('setLocked')).toHaveLength(0);
  });

  it('answers instead of rejecting when the engine fails', async () => {
    const worker = await bootEngine();
    const pending = api().setLocked(true);
    await vi.advanceTimersByTimeAsync(0);
    worker.send({
      t: 'rpcres',
      id: rpcs('setLocked')[0].id,
      ok: false,
      error: 'boom',
    });
    await expect(pending).resolves.toEqual({
      success: false,
      error: 'not_running',
    });
  });
});

describe('setE2eKeys', () => {
  it('answers not_running before the engine is ready, without booting it', async () => {
    await expect(api().setE2eKeys(KEYS)).resolves.toEqual({
      success: false,
      error: 'not_running',
    });
    expect(FakeWorker.instances).toHaveLength(0);
    // Starting is not ready either: the page hands keys over at `ready`.
    void api().getReadinessStatus();
    await expect(api().setE2eKeys(KEYS)).resolves.toEqual({
      success: false,
      error: 'not_running',
    });
    expect(rpcs('setE2eKeys')).toHaveLength(0);
  });

  it('hands keys to a ready engine', async () => {
    const worker = await bootEngine();
    const sent = api().setE2eKeys(KEYS);
    await answerRpcs(worker, { success: true });
    await expect(sent).resolves.toEqual({ success: true });
    expect(rpcs('setE2eKeys').map((m) => m.args)).toEqual([[KEYS]]);
  });

  it('sends nothing while the app is locked', async () => {
    await bootEngine();
    void api().setLocked(true);
    await expect(api().setE2eKeys(KEYS)).resolves.toEqual({
      success: false,
      error: 'locked',
    });
    expect(rpcs('setE2eKeys')).toHaveLength(0);
  });

  it('answers not_running again once the engine stops', async () => {
    await bootEngine();
    mod.stopMobileReticulumChat();
    await expect(api().setE2eKeys(KEYS)).resolves.toEqual({
      success: false,
      error: 'not_running',
    });
    expect(FakeWorker.instances).toHaveLength(1);
  });
});

describe('the account after the engine starts again', () => {
  it('is registered with the new engine before keys handed over at ready', async () => {
    const first = await bootEngine();
    const registered = api().setLocalDmAddresses([ACCOUNT]);
    await answerRpcs(first);
    await expect(registered).resolves.toEqual({ success: true });
    // The key loaders hand their keys over as readiness turns `ready`.
    api().onReadinessChanged((status: { state: string }) => {
      if (status.state === 'ready') void api().setE2eKeys(KEYS);
    });
    mod.stopMobileReticulumChat();
    portPosts.length = 0;
    await bootEngine();
    const methods = rpcs().map((m) => m.method);
    expect(methods.indexOf('setLocalDmAddresses')).toBe(0);
    expect(rpcs('setLocalDmAddresses')[0].args).toEqual([[ACCOUNT]]);
    expect(methods).toContain('setE2eKeys');
  });

  it('is not registered again once the page cleared it', async () => {
    const first = await bootEngine();
    void api().setLocalDmAddresses([ACCOUNT]);
    void api().setLocalDmAddresses([]);
    await answerRpcs(first);
    mod.stopMobileReticulumChat();
    portPosts.length = 0;
    await bootEngine();
    expect(rpcs('setLocalDmAddresses')).toHaveLength(0);
  });
});

describe('the other encryption calls', () => {
  it('go to the engine with their arguments', async () => {
    const worker = await bootEngine();
    const calls = [
      api().getDirectE2eState(ACCOUNT, 'Qpeer'),
      api().getE2eGroups(),
      api().markE2eGroup(7, 'recipients'),
      api().reserveAuthorSequence(7, ACCOUNT, 'a'),
      api().applyChannelMetadata('ev1'),
    ];
    await answerRpcs(worker);
    await Promise.all(calls);
    expect(
      rpcs()
        .filter((m) => m.method !== 'setLocked')
        .map((m) => [m.method, m.args])
    ).toEqual([
      ['getDirectE2eState', [ACCOUNT, 'Qpeer']],
      ['getE2eGroups', []],
      ['markE2eGroup', [7, 'recipients']],
      ['reserveAuthorSequence', [7, ACCOUNT, 'a']],
      ['applyChannelMetadata', ['ev1']],
    ]);
  });

  it('send key notices and access notes only while chat is on', async () => {
    let enabled: unknown = false;
    (window as any).sendMessage = vi.fn(async () => enabled);
    const notice = {
      groupId: 7,
      scope: 'g',
      keyNumber: 2,
      fingerprint: '0123456789abcdef',
      memberCount: 3,
      kind: 'n',
    };
    await expect(api().sendGroupKeyNotice(notice)).resolves.toEqual({
      success: false,
      error: 'not_running',
    });
    await expect(api().sendGroupAccessPing(7, 'j', [ACCOUNT])).resolves.toEqual(
      { ok: false, reason: 'not-ready' }
    );
    expect(FakeWorker.instances).toHaveLength(0);

    enabled = null;
    const worker = await bootEngine();
    const sentNotice = api().sendGroupKeyNotice(notice);
    const sentPing = api().sendGroupAccessPing(7, 'j', [ACCOUNT]);
    await answerRpcs(worker, { ok: true });
    await expect(sentNotice).resolves.toEqual({ ok: true });
    await expect(sentPing).resolves.toEqual({ ok: true });
    expect(
      rpcs()
        .filter((m) => m.method !== 'setLocked')
        .map((m) => [m.method, m.args])
    ).toEqual([
      ['sendGroupKeyNotice', [notice]],
      ['sendGroupAccessPing', [7, 'j', [ACCOUNT]]],
    ]);
  });
});

describe('key events', () => {
  const subscriptions = [
    ['onKeysNeeded', 'reticulumChat:keysNeeded'],
    ['onGroupKeyNotice', 'reticulumChat:groupKeyNotice'],
    ['onAdminGroupsStale', 'reticulumChat:adminGroupsStale'],
    ['onGroupAccessRequest', 'reticulumChat:groupAccessRequest'],
  ] as const;

  it('subscribing does not boot the engine', () => {
    for (const [name] of subscriptions) api()[name](() => {});
    expect(FakeWorker.instances).toHaveLength(0);
  });

  it('reach their subscribers until they unsubscribe', async () => {
    const received: Array<[string, unknown]> = [];
    const unsubscribers = subscriptions.map(([name]) =>
      api()[name]((payload: unknown) => received.push([name, payload]))
    );
    const worker = await bootEngine();
    subscriptions.forEach(([, channel], index) => {
      worker.send({ t: 'evt', channel, payload: { groupId: 7, index } });
    });
    expect(received).toEqual(
      subscriptions.map(([name], index) => [name, { groupId: 7, index }])
    );
    for (const unsubscribe of unsubscribers) unsubscribe();
    worker.send({
      t: 'evt',
      channel: 'reticulumChat:keysNeeded',
      payload: { groupId: 8 },
    });
    expect(received).toHaveLength(subscriptions.length);
  });
});
