import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// Q-Chat encryption wiring in the worker host: the key IPC, the lock, DM
// state, access notes, the 3.1 handler contracts, the filtered key events
// and the Core checks the engine is given. The engine itself is a fake.
const engine = vi.hoisted(() => ({
  manager: undefined as any,
  startOptions: [] as any[],
}));

vi.mock('../../../electron/src/reticulum-chat', () => ({
  startReticulumChatManager: vi.fn(
    (_bridge: unknown, _dbPath: unknown, options: unknown) => {
      engine.startOptions.push(options);
      return engine.manager;
    }
  ),
  stopReticulumChatManager: vi.fn(),
  getReticulumChatManager: () => engine.manager,
}));
vi.mock('../../../electron/src/reticulum-resource-store', () => ({
  ReticulumResourceStore: class {},
}));
vi.mock('./wireBridge', () => ({
  MobileReticulumBridge: class {
    on(): void {}
    hasAdmittedOverlayLink(): boolean {
      return false;
    }
    markStopped(): void {}
    sweepStagingOnce(): void {}
    dispatchPythonEvent(): void {}
  },
}));
vi.mock('./resourceStaging', () => ({ ReticulumResourceStaging: class {} }));

const ACCOUNT = 'QfdpbaGasRtFSYyFu73xsnghgXHcRYrLTP';
const PEER = 'QM8eUjZLNTQS9wosWJbcvPEtAUeMkcEraS';
const KEY = `${'A'.repeat(43)}=`;
const CONVERSATION = 'ab'.repeat(32);
const FINGERPRINT = '0123456789abcdef';

type Listener = (payload: unknown) => void;

function makeManager(overrides: Record<string, unknown> = {}) {
  const listeners = new Map<string, Listener[]>();
  let locked = false;
  const admins = new Set<number>();
  return {
    admins,
    on: vi.fn((name: string, fn: Listener) => {
      listeners.set(name, [...(listeners.get(name) ?? []), fn]);
    }),
    emit(name: string, payload: unknown) {
      for (const fn of listeners.get(name) ?? []) fn(payload);
    },
    setLocalDmAddresses: vi.fn(),
    clearLocalAccountState: vi.fn(async () => {}),
    setLocked: vi.fn((value: boolean) => {
      locked = value;
    }),
    isLocked: () => locked,
    isLocalGroupAdmin: (groupId: number) => admins.has(groupId),
    setE2eKeys: vi.fn(() => ({
      ok: true,
      added: {
        conversations: [CONVERSATION],
        groupScopes: [{ groupId: 7, scope: 'g' }],
        rejected: 0,
      },
    })),
    getE2eGroupIds: vi.fn(() => [7]),
    getE2eGroupRecords: vi.fn(() => [
      { groupId: 7, envelopeStored: true },
      { groupId: 9, envelopeStored: false },
    ]),
    markE2eGroup: vi.fn(() => ({ ok: true })),
    sendGroupKeyNotice: vi.fn(async () => ({
      ok: true,
      routed: true,
      direct: 2,
    })),
    getDirectE2eState: vi.fn(() => ({
      conversationId: CONVERSATION,
      encrypted: true,
      streams: [],
      peerPublicKey: null,
    })),
    sendGroupAccessPing: vi.fn(async () => ({
      ok: true,
      reachedAdmins: 1,
      routed: false,
    })),
    reserveAuthorSequence: vi.fn(async () => ({
      authorStreamId: 's',
      authorSeq: 1,
    })),
    applyChannelMetadataEvent: vi.fn(async () => true),
    ...overrides,
  };
}

let handleMainMessage: (data: any) => void;
let startEngine: (config: unknown) => void;

beforeEach(async () => {
  vi.useFakeTimers();
  vi.resetModules();
  vi.spyOn(self, 'postMessage').mockImplementation(() => {});
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  engine.manager = undefined;
  engine.startOptions = [];
  ({ handleMainMessage, startEngine } = await import('./engineHost'));
});

afterEach(() => {
  handleMainMessage({ t: 'stop' });
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.useRealTimers();
});

const posted = () =>
  (self.postMessage as unknown as { mock: { calls: any[][] } }).mock.calls.map(
    (call) => call[0]
  );

let nextRpcCallId = 9_000;
/** One worker RPC from the page, answered by the host; resolves to its reply. */
const rpcReply = async (method: string, args: unknown[] = []) => {
  const id = ++nextRpcCallId;
  handleMainMessage({ t: 'rpc', id, method, args });
  await vi.advanceTimersByTimeAsync(0);
  return posted().find((msg: any) => msg?.t === 'rpcres' && msg.id === id);
};
const rpcCall = async (method: string, args: unknown[] = []) =>
  (await rpcReply(method, args))?.value;

const events = (channel: string) =>
  posted()
    .filter((msg: any) => msg?.t === 'evt' && msg.channel === channel)
    .map((msg: any) => msg.payload);

const keysInput = {
  account: ACCOUNT,
  dm: [{ conversationId: CONVERSATION, key: KEY }],
  group: [{ groupId: 7, scope: 'g', keyNumber: 1, key: KEY }],
};

describe('setE2eKeys', () => {
  it('answers not_running before the engine runs', async () => {
    await expect(rpcCall('setE2eKeys', [keysInput])).resolves.toEqual({
      success: false,
      error: 'not_running',
    });
  });

  it('refuses a call with the wrong shape before anything else', async () => {
    await expect(rpcCall('setE2eKeys', ['keys'])).resolves.toEqual({
      success: false,
      error: 'invalid',
    });
  });

  it('takes keys only for an account registered since the last sign-out', async () => {
    const manager = makeManager();
    engine.manager = manager;
    await expect(rpcCall('setE2eKeys', [keysInput])).resolves.toEqual({
      success: false,
      error: 'account_changed',
    });
    await rpcCall('setLocalDmAddresses', [[ACCOUNT]]);
    await expect(rpcCall('setE2eKeys', [keysInput])).resolves.toEqual({
      success: true,
      added: {
        conversations: [CONVERSATION],
        groupScopes: [{ groupId: 7, scope: 'g' }],
        rejected: 0,
      },
    });
    // Checked and copied field by field on the way in.
    expect(manager.setE2eKeys).toHaveBeenCalledWith({
      account: ACCOUNT,
      dm: [{ conversationId: CONVERSATION, key: KEY }],
      group: [{ groupId: 7, scope: 'g', keyNumber: 1, key: KEY }],
    });

    await rpcCall('clearLocalAccountState');
    expect(manager.clearLocalAccountState).toHaveBeenCalledTimes(1);
    await expect(rpcCall('setE2eKeys', [keysInput])).resolves.toEqual({
      success: false,
      error: 'account_changed',
    });
    await rpcCall('setLocalDmAddresses', [[ACCOUNT]]);
    expect((await rpcCall('setE2eKeys', [keysInput])).success).toBe(true);

    // Clearing the registration (lock screen, sign-out) stops keys too.
    await rpcCall('setLocalDmAddresses', [[]]);
    expect(await rpcCall('setE2eKeys', [keysInput])).toEqual({
      success: false,
      error: 'account_changed',
    });
    expect(manager.setE2eKeys).toHaveBeenCalledTimes(2);
  });

  it('forgets the registration when the engine stops', async () => {
    engine.manager = makeManager();
    await rpcCall('setLocalDmAddresses', [[ACCOUNT]]);
    handleMainMessage({ t: 'stop' });
    expect(await rpcCall('setE2eKeys', [keysInput])).toEqual({
      success: false,
      error: 'account_changed',
    });
  });

  it("passes on the engine's refusal and counts rejected entries", async () => {
    const manager = makeManager({
      setE2eKeys: vi.fn(() => ({ ok: false, reason: 'locked' })),
    });
    engine.manager = manager;
    await rpcCall('setLocalDmAddresses', [[ACCOUNT]]);
    expect(await rpcCall('setE2eKeys', [keysInput])).toEqual({
      success: false,
      error: 'locked',
    });
    manager.setE2eKeys = vi.fn(() => ({ ok: true, added: undefined }));
    expect(
      await rpcCall('setE2eKeys', [
        { ...keysInput, dm: [{ conversationId: 'x', key: KEY }] },
      ])
    ).toEqual({
      success: true,
      added: { conversations: [], groupScopes: [], rejected: 1 },
    });
  });
});

describe('group marker and key notices', () => {
  it('lists the encrypting groups and those with stored envelopes', async () => {
    expect(await rpcCall('getE2eGroups')).toEqual({
      success: false,
      groupIds: [],
      error: 'not_running',
    });
    engine.manager = makeManager();
    expect(await rpcCall('getE2eGroups')).toEqual({
      success: true,
      groupIds: [7, 9],
      envelopeStoredGroupIds: [7],
    });
  });

  it('marks a group for the registered account only', async () => {
    const manager = makeManager();
    engine.manager = manager;
    expect(await rpcCall('markE2eGroup', [7, 'other'])).toEqual({
      success: false,
      error: 'invalid',
    });
    expect(await rpcCall('markE2eGroup', [7, 'recipients'])).toEqual({
      success: false,
      error: 'account_changed',
    });
    await rpcCall('setLocalDmAddresses', [[ACCOUNT]]);
    expect(await rpcCall('markE2eGroup', [7, 'recipients'])).toEqual({
      success: true,
    });
    expect(manager.markE2eGroup).toHaveBeenCalledWith(7, 'recipients');
  });

  it('sends a key notice unless locked or signed out', async () => {
    const manager = makeManager();
    engine.manager = manager;
    const notice = {
      groupId: 7,
      scope: 'g',
      keyNumber: 2,
      fingerprint: FINGERPRINT,
      memberCount: 3,
      kind: 'n',
    };
    expect(await rpcCall('sendGroupKeyNotice', [notice])).toEqual({
      success: false,
      error: 'no_account',
    });
    await rpcCall('setLocalDmAddresses', [[ACCOUNT]]);
    expect(await rpcCall('sendGroupKeyNotice', [notice])).toEqual({
      success: true,
      routed: true,
      direct: 2,
    });
    await rpcCall('setLocked', [true]);
    expect(await rpcCall('sendGroupKeyNotice', [notice])).toEqual({
      success: false,
      error: 'locked',
    });
    expect(manager.sendGroupKeyNotice).toHaveBeenCalledTimes(1);
  });
});

describe('setLocked', () => {
  it('needs a boolean and tells a running engine', async () => {
    expect(await rpcCall('setLocked', ['yes'])).toEqual({
      success: false,
      error: 'locked must be a boolean',
    });
    // No engine: nothing to lock, and nothing is started for it.
    expect(await rpcCall('setLocked', [true])).toEqual({ success: true });
    expect(engine.startOptions).toHaveLength(0);
    const manager = makeManager();
    engine.manager = manager;
    expect(await rpcCall('setLocked', [true])).toEqual({ success: true });
    expect(await rpcCall('setLocked', [false])).toEqual({ success: true });
    expect(manager.setLocked.mock.calls).toEqual([[true], [false]]);
  });
});

describe('getDirectE2eState', () => {
  it('answers the state of a local account conversation', async () => {
    expect((await rpcCall('getDirectE2eState', [ACCOUNT, PEER])).success).toBe(
      false
    );
    const manager = makeManager();
    engine.manager = manager;
    expect(await rpcCall('getDirectE2eState', [ACCOUNT, PEER])).toEqual({
      success: true,
      conversationId: CONVERSATION,
      encrypted: true,
      streams: [],
      peerPublicKey: null,
    });
    manager.getDirectE2eState.mockReturnValueOnce(null);
    expect(await rpcCall('getDirectE2eState', [undefined, PEER])).toEqual({
      success: false,
      error: 'not_local_account',
    });
    expect(manager.getDirectE2eState).toHaveBeenLastCalledWith('', PEER);
  });
});

describe('sendGroupAccessPing', () => {
  it('checks its arguments and keeps only address strings', async () => {
    expect(await rpcCall('sendGroupAccessPing', [7, 'j', [PEER]])).toEqual({
      ok: false,
      reason: 'not-ready',
    });
    const manager = makeManager();
    engine.manager = manager;
    expect(await rpcCall('sendGroupAccessPing', ['7', 'j', [PEER]])).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(await rpcCall('sendGroupAccessPing', [7, 'x', [PEER]])).toEqual({
      ok: false,
      reason: 'invalid',
    });
    expect(
      await rpcCall('sendGroupAccessPing', [7, 'r', [PEER, 5, null]])
    ).toEqual({ ok: true, reachedAdmins: 1, routed: false });
    expect(manager.sendGroupAccessPing).toHaveBeenCalledWith(7, 'r', [PEER]);
    manager.sendGroupAccessPing.mockRejectedValueOnce(new Error('down'));
    expect(await rpcCall('sendGroupAccessPing', [7, 'j', [PEER]])).toEqual({
      ok: false,
      reason: 'unsent',
    });
  });
});

describe('handler contracts from Hub 3.1', () => {
  it('reserves on the admin stream only for scope a', async () => {
    const manager = makeManager();
    engine.manager = manager;
    await rpcCall('reserveAuthorSequence', [7, ACCOUNT, 'a']);
    await rpcCall('reserveAuthorSequence', [7, ACCOUNT, 'g']);
    await rpcCall('reserveAuthorSequence', [7, ACCOUNT]);
    expect(manager.reserveAuthorSequence.mock.calls).toEqual([
      [7, ACCOUNT, 'a'],
      [7, ACCOUNT, null],
      [7, ACCOUNT, null],
    ]);
  });

  it('applies channel settings by event ID alone', async () => {
    const manager = makeManager();
    engine.manager = manager;
    expect(
      await rpcCall('applyChannelMetadata', ['ev1', { name: 'renderer copy' }])
    ).toEqual({ success: true });
    expect(manager.applyChannelMetadataEvent).toHaveBeenCalledWith('ev1');
    expect(await rpcCall('applyChannelMetadata', [''])).toEqual({
      success: false,
    });
  });
});

describe('key events', () => {
  const start = () => {
    const manager = makeManager();
    engine.manager = manager;
    startEngine({ apiBase: 'http://127.0.0.1:12391', apiKeyConfigured: false });
    return manager;
  };

  it('passes on checked key requests, never while locked or for another admin list', () => {
    const manager = start();
    manager.emit('keysNeeded', {
      groupId: 7,
      scope: 'g',
      keyNumber: 3,
      fingerprint: FINGERPRINT,
      extra: 'dropped',
    });
    manager.emit('keysNeeded', { groupId: 7, scope: 'a', keyNumber: 1 });
    manager.emit('keysNeeded', { groupId: 7, scope: 'x', keyNumber: 1 });
    manager.admins.add(8);
    manager.emit('keysNeeded', { groupId: 8, scope: 'a', keyNumber: 1 });
    manager.setLocked(true);
    manager.emit('keysNeeded', { groupId: 7, scope: 'g', keyNumber: 4 });
    expect(events('reticulumChat:keysNeeded')).toEqual([
      { groupId: 7, scope: 'g', keyNumber: 3, fingerprint: FINGERPRINT },
      { groupId: 8, scope: 'a', keyNumber: 1 },
    ]);
  });

  it('passes on checked key notices and admin-group refreshes', () => {
    const manager = start();
    const notice = {
      groupId: 7,
      scope: 'g',
      keyNumber: 2,
      fingerprint: FINGERPRINT,
      memberCount: 3,
      kind: 'n',
      signer: PEER,
      receivedAt: 1_000,
    };
    manager.emit('groupKeyNotice', notice);
    manager.emit('groupKeyNotice', { ...notice, scope: 'a' });
    manager.emit('groupKeyNotice', { ...notice, signer: 'nope' });
    manager.emit('adminGroupsStale', { groupId: 7, account: ACCOUNT });
    manager.emit('adminGroupsStale', { groupId: 0, account: ACCOUNT });
    expect(events('reticulumChat:groupKeyNotice')).toEqual([notice]);
    expect(events('reticulumChat:adminGroupsStale')).toEqual([
      { groupId: 7, account: ACCOUNT },
    ]);
    manager.setLocked(true);
    manager.emit('groupKeyNotice', notice);
    manager.emit('adminGroupsStale', { groupId: 7, account: ACCOUNT });
    expect(events('reticulumChat:groupKeyNotice')).toHaveLength(1);
    expect(events('reticulumChat:adminGroupsStale')).toHaveLength(1);
  });

  it('forwards group access requests as they come', () => {
    const manager = start();
    const request = { groupId: 7, reason: 'j', authorAddress: PEER };
    manager.emit('groupAccessRequest', request);
    expect(events('reticulumChat:groupAccessRequest')).toEqual([request]);
  });
});

describe('Core checks handed to the engine', () => {
  const start = (config: Record<string, unknown> = {}) => {
    engine.manager = makeManager();
    startEngine({
      apiBase: 'http://127.0.0.1:12391',
      apiKeyConfigured: false,
      ...config,
    });
    return engine.startOptions[0];
  };

  it('answers many members in one request and leaves unanswered ones out', async () => {
    const fetchMock = vi.fn(async (_url: string, init: RequestInit) => {
      const asked = JSON.parse(String(init.body)) as string[];
      return {
        ok: true,
        status: 200,
        json: async () =>
          asked
            .filter((address) => address !== 'QUnanswered')
            .map((address) => ({
              address,
              isMember: address === ACCOUNT,
              isAdmin: false,
            })),
      };
    });
    vi.stubGlobal('fetch', fetchMock);
    const { validateGroupMembers } = start();
    const answer = validateGroupMembers(7, [
      ACCOUNT,
      ` ${PEER} `,
      'QUnanswered',
      ACCOUNT,
      '',
    ]);
    await vi.advanceTimersByTimeAsync(15);
    const members = await answer;
    expect([...members]).toEqual([
      [ACCOUNT, true],
      [PEER, false],
    ]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(JSON.parse(String(fetchMock.mock.calls[0][1].body))).toEqual([
      ACCOUNT,
      PEER,
      'QUnanswered',
    ]);
    await expect(validateGroupMembers(7, [])).resolves.toEqual(new Map());
    await expect(validateGroupMembers(0, [ACCOUNT])).resolves.toBeNull();
  });

  it('answers null when Core answers none of them', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, status: 503, json: async () => ({}) }))
    );
    const { validateGroupMembers } = start();
    const answer = validateGroupMembers(7, [ACCOUNT, PEER]);
    await vi.advanceTimersByTimeAsync(15);
    await expect(answer).resolves.toBeNull();
  });

  it('reads join requests from the selected Core, one request per group', async () => {
    const fetchMock = vi.fn(async (_url: string, _init: RequestInit) => ({
      ok: true,
      status: 200,
      json: async () => [
        { groupId: 7, joiner: PEER },
        { groupId: 8, joiner: ACCOUNT },
      ],
    }));
    vi.stubGlobal('fetch', fetchMock);
    const { validateGroupJoinRequest } = start({
      apiBase: 'http://127.0.0.1:12391/?apiKey=secret',
    });
    const answers = Promise.all([
      validateGroupJoinRequest(7, PEER),
      validateGroupJoinRequest(7, ` ${ACCOUNT}`),
    ]);
    await expect(answers).resolves.toEqual([true, false]);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const [url, init] = fetchMock.mock.calls[0];
    expect(url).toBe('http://127.0.0.1:12391/groups/joinrequests/7?limit=0');
    expect(init.method).toBe('GET');
    expect(init.headers).toBeUndefined();
    await expect(validateGroupJoinRequest(7, '')).resolves.toBe(false);
    await expect(validateGroupJoinRequest(-1, PEER)).resolves.toBe(false);
  });

  it("answers null when Core can't tell", async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      })
    );
    const { validateGroupJoinRequest } = start();
    await expect(validateGroupJoinRequest(7, PEER)).resolves.toBeNull();
  });

  it('asks nothing while a cold boot still holds checks back', async () => {
    const fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    const { validateGroupJoinRequest } = start({ apiKeyConfigured: undefined });
    await expect(validateGroupJoinRequest(7, PEER)).resolves.toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
