import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The "always allow" boxes of the approval window, kept by the real
// getPermission / setPermission: what one account ticks never counts for
// another account signed in on the same Hub.

vi.mock('../../background/background', async () =>
  (await import('./common')).backgroundFactory()
);
vi.mock('../../encryption/encryption', async () =>
  (await import('./common')).encryptionFactory()
);
vi.mock('../../components/Chat/AdminSpaceInner', async () =>
  (await import('./common')).adminSpaceFactory()
);
vi.mock('../../components/Chat/MessageDisplay', async () =>
  (await import('./common')).messageDisplayFactory()
);
vi.mock('../../components/Group/groupApi', async () =>
  (await import('./common')).groupApiFactory()
);
vi.mock('../../components/Group/groupDataPublishes', async () =>
  (await import('./common')).groupDataPublishesFactory()
);
vi.mock('../../components/Group/groupValidation', async () =>
  (await import('./common')).groupValidationFactory()
);
vi.mock('../../qdn/encryption/group-encryption', async () =>
  (await import('./common')).groupEncryptionFactory()
);
vi.mock('../../qdn/publish/publish', async () =>
  (await import('./common')).publishFactory()
);
vi.mock('../../transactions/TradeBotCreateRequest', async () =>
  (await import('./common')).tradeBotCreateFactory()
);
vi.mock('../../transactions/TradeBotDeleteRequest', async () =>
  (await import('./common')).tradeBotDeleteFactory()
);
vi.mock('../../transactions/signTradeBotTransaction', async () =>
  (await import('./common')).signTradeBotFactory()
);
vi.mock('../../transactions/transactions', async () =>
  (await import('./common')).transactionsFactory()
);
vi.mock('../../utils/events', async () =>
  (await import('./common')).eventsFactory()
);
vi.mock('../../utils/fileReading/index', async () =>
  (await import('./common')).fileReadingFactory()
);
vi.mock('../../utils/memeTypes', async () =>
  (await import('./common')).mimeTypesFactory()
);
vi.mock('../../utils/queue/queue', async () =>
  (await import('./common')).queueFactory()
);
vi.mock('../../utils/utils', async () =>
  (await import('./common')).utilsFactory()
);
vi.mock('short-unique-id', async () =>
  (await import('./common')).shortUidFactory()
);
vi.mock('../../utils/decode', async () =>
  (await import('./common')).decodeFactory()
);
vi.mock('i18next', async () => (await import('./common')).i18nFactory());
vi.mock('../../i18n/i18n', async () =>
  (await import('./common')).i18nFactory()
);
vi.mock('aes-js', async () => (await import('./common')).aesFactory());
vi.mock('../../encryption/Base58', async () =>
  (await import('./common')).base58Factory()
);
vi.mock('../../encryption/ed2curve', async () =>
  (await import('./common')).ed2curveFactory()
);
vi.mock('../../encryption/nacl-fast', async () =>
  (await import('./common')).naclFactory()
);
vi.mock('asmcrypto.js', async () =>
  (await import('./common')).asmcryptoFactory()
);
vi.mock('../../hooks/useQortalMessageListener', async () =>
  (await import('./common')).messageListenerFactory()
);
vi.mock('../../subscriptions/useInitializeMySubscriptions', () => ({
  triggerMemberGroupsFetch: vi.fn(),
}));
// Where the choices are kept when the Hub's own store isn't there.
const deviceStore = new Map<string, unknown>();
vi.mock('../../utils/chromeStorage', () => ({
  getData: vi.fn(async (key: string) =>
    deviceStore.has(key) ? structuredClone(deviceStore.get(key)) : null
  ),
  storeData: vi.fn(async (key: string, value: unknown) => {
    deviceStore.set(key, structuredClone(value));
    return 'ok';
  }),
  getSigningContextRevision: vi.fn(() => 0),
}));

import { getListItems, getUserAccount } from '../get';
import {
  clearAllSessionPermissions,
  getAppsWithNotificationPermission,
  getNotificationPermissionKey,
  getPermission,
  getQortalRequestPermissions,
  parseNotificationPermissionKey,
  setPermission,
} from '../qortal-requests';
import {
  createEndpoint,
  getApiKeyFromStorage,
  getSaveWallet,
} from '../../background/background';
import { currentAccountAddress } from '../../utils/currentAccountAddress';

const ACCOUNT_A = 'QAccountAAAAAAAAAAAAAAAAAAAAAAAAAA';
const ACCOUNT_B = 'QAccountBBBBBBBBBBBBBBBBBBBBBBBBBB';

type HubWindow = {
  __qortalCurrentAddress?: string | null;
  appStorage?: {
    get: (key: string) => Promise<unknown>;
    set: (key: string, value: unknown) => Promise<void>;
  };
};
const w = window as unknown as HubWindow;

/** The Hub's own store, as Electron gives it to the page. */
let hubStore: Record<string, unknown>;
const storedChoices = () =>
  (hubStore.qortalRequestPermissions ?? {}) as Record<string, unknown>;

const signIn = (address: string | null) => {
  if (address) w.__qortalCurrentAddress = address;
  else delete w.__qortalCurrentAddress;
};

type Prompt = { requestId: string };
let prompts: Prompt[];

// The approval window's answer; `always` ticks the request's "always" box.
const answer = (prompt: Prompt, accepted: boolean, always = false) =>
  window.dispatchEvent(
    new MessageEvent('message', {
      origin: window.location.origin,
      source: window,
      data: {
        action: 'QORTAL_REQUEST_PERMISSION_RESPONSE',
        requestId: prompt.requestId,
        result: always ? { accepted, checkbox1: true } : { accepted },
      },
    })
  );

const settle = () => vi.advanceTimersByTimeAsync(0);

let nextTab = 1;
/** GET_USER_ACCOUNT from the app in a new tab (no session permissions). */
const signInRequest = () =>
  getUserAccount({
    isFromExtension: true,
    appInfo: { tabId: nextTab++, name: 'Opened-App', service: 'APP' },
  });

const listRequest = () =>
  getListItems(
    { list_name: 'followedNames' },
    { tabId: nextTab++, name: 'Opened-App', service: 'APP' },
    true
  );

beforeEach(() => {
  vi.useFakeTimers();
  prompts = [];
  hubStore = {};
  deviceStore.clear();
  w.appStorage = {
    get: async (key) => structuredClone(hubStore[key]),
    set: async (key, value) => {
      hubStore[key] = structuredClone(value);
    },
  };
  signIn(ACCOUNT_A);
  vi.spyOn(window, 'postMessage').mockImplementation((message) => {
    if (message?.action !== 'QORTAL_REQUEST_PERMISSION') return;
    prompts.push({ requestId: message.requestId });
  });
  vi.mocked(getSaveWallet).mockImplementation(async () => ({
    address0: w.__qortalCurrentAddress,
    publicKey: `key of ${w.__qortalCurrentAddress}`,
  }));
  // A node of the user's own, not a gateway.
  vi.mocked(getApiKeyFromStorage).mockResolvedValue({
    url: 'http://127.0.0.1:12391',
  } as never);
  vi.mocked(createEndpoint).mockImplementation(async (path: string) => path);
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('["Publisher"]', { status: 200 }))
  );
});

afterEach(() => {
  clearAllSessionPermissions();
  delete w.appStorage;
  signIn(null);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('"always allow" boxes belong to the account that ticked them', () => {
  it('asks another account on the same Hub again', async () => {
    const first = signInRequest();
    await settle();
    expect(prompts).toHaveLength(1);
    answer(prompts[0], true, true);
    // The account's names come with it (none here).
    await expect(first).resolves.toMatchObject({
      address: ACCOUNT_A,
      publicKey: `key of ${ACCOUNT_A}`,
    });
    await settle();

    // The same account, in another tab: the box counts.
    await expect(signInRequest()).resolves.toMatchObject({
      address: ACCOUNT_A,
    });
    expect(prompts).toHaveLength(1);

    signIn(ACCOUNT_B);
    const forB = signInRequest();
    await settle();
    expect(prompts).toHaveLength(2);
    answer(prompts[1], true);
    await expect(forB).resolves.toMatchObject({ address: ACCOUNT_B });
    await settle();

    // B answered without the box; A's box still counts for A.
    signIn(ACCOUNT_A);
    await expect(signInRequest()).resolves.toMatchObject({
      address: ACCOUNT_A,
    });
    expect(prompts).toHaveLength(2);
  });

  it("doesn't let one account's lists box count for another", async () => {
    signIn(ACCOUNT_B);
    const forB = listRequest();
    await settle();
    answer(prompts[0], true, true);
    await expect(forB).resolves.toEqual(['Publisher']);
    await settle();

    signIn(ACCOUNT_A);
    const forA = listRequest();
    forA.catch(() => undefined);
    await settle();
    expect(prompts).toHaveLength(2);
    answer(prompts[1], false);
    await expect(forA).rejects.toThrow();
  });

  it('no longer counts a box ticked before boxes were kept per account, and clears it at the next one', async () => {
    const notificationKey = getNotificationPermissionKey('Opened-App');
    hubStore.qortalRequestPermissions = {
      'qAPPAutoAuth-Opened-App': true,
      qAPPAutoLists: true,
      [notificationKey]: true,
    };

    const request = signInRequest();
    await settle();
    expect(prompts).toHaveLength(1);
    answer(prompts[0], true, true);
    await request;
    await settle();

    expect(storedChoices()).toEqual({
      [notificationKey]: true,
      [`account:${ACCOUNT_A}:qAPPAutoAuth-Opened-App`]: true,
    });
  });

  it('keeps nothing and counts nothing while no account is signed in', async () => {
    hubStore.qortalRequestPermissions = { 'qAPPAutoAuth-Opened-App': true };
    signIn(null);

    await setPermission('qAPPAutoLists', true);
    expect(storedChoices()).toEqual({ 'qAPPAutoAuth-Opened-App': true });
    await expect(getPermission('qAPPAutoAuth-Opened-App')).resolves.toBe(null);
    await expect(getPermission('qAPPAutoLists')).resolves.toBe(null);
  });

  it("turns one account's box off without touching another's", async () => {
    await setPermission('qAPPSendChatMessage-Opened-App', true);
    signIn(ACCOUNT_B);
    await setPermission('qAPPSendChatMessage-Opened-App', true);

    signIn(ACCOUNT_A);
    await setPermission('qAPPSendChatMessage-Opened-App', false);
    await expect(getPermission('qAPPSendChatMessage-Opened-App')).resolves.toBe(
      false
    );
    signIn(ACCOUNT_B);
    await expect(getPermission('qAPPSendChatMessage-Opened-App')).resolves.toBe(
      true
    );
  });

  it('keeps choices per account where the Hub has no store of its own', async () => {
    delete w.appStorage;
    deviceStore.set('qortalRequestPermissions', {
      'qAPPAutoWalletBalance-Opened-App-BTC': true,
    });

    await expect(
      getPermission('qAPPAutoWalletBalance-Opened-App-BTC')
    ).resolves.toBe(null);
    await setPermission('qAPPAutoWalletBalance-Opened-App-BTC', true);
    await expect(
      getPermission('qAPPAutoWalletBalance-Opened-App-BTC')
    ).resolves.toBe(true);
    signIn(ACCOUNT_B);
    await expect(
      getPermission('qAPPAutoWalletBalance-Opened-App-BTC')
    ).resolves.toBe(null);
    expect(deviceStore.get('qortalRequestPermissions')).toEqual({
      [`account:${ACCOUNT_A}:qAPPAutoWalletBalance-Opened-App-BTC`]: true,
    });
  });
});

describe('saving choices one at a time', () => {
  /**
   * The Hub's store, writing in the order it was asked to and holding the
   * first write until `releaseFirst`, as a slow disk would.
   */
  const slowFirstWrite = () => {
    const write = w.appStorage.set;
    let releaseFirst: () => void = () => undefined;
    const first = new Promise<void>((resolve) => {
      releaseFirst = resolve;
    });
    let writes = 0;
    let order = Promise.resolve();
    w.appStorage.set = (key, value) => {
      writes += 1;
      const wait = writes === 1 ? first : Promise.resolve();
      order = order.then(() => wait).then(() => write(key, value));
      return order;
    };
    return { releaseFirst, writes: () => writes };
  };

  it('keeps both choices when the second is saved while the first still is', async () => {
    await setPermission('qAPPAutoAuth-Opened-App', true);
    await setPermission('qAPPSendChatMessage-Opened-App', true);
    const store = slowFirstWrite();

    const first = setPermission('qAPPAutoAuth-Opened-App', false);
    await vi.waitFor(() => expect(store.writes()).toBe(1));
    const second = setPermission('qAPPSendChatMessage-Opened-App', false);
    await settle();
    store.releaseFirst();
    await Promise.all([first, second]);

    expect(storedChoices()).toMatchObject({
      [`account:${ACCOUNT_A}:qAPPAutoAuth-Opened-App`]: false,
      [`account:${ACCOUNT_A}:qAPPSendChatMessage-Opened-App`]: false,
    });
  });

  it('keeps a choice with the account it was made under, though another signed in before it was saved', async () => {
    const store = slowFirstWrite();
    const first = setPermission('qAPPAutoAuth-Opened-App', false);
    await vi.waitFor(() => expect(store.writes()).toBe(1));
    const second = setPermission('qAPPSendChatMessage-Opened-App', false);
    signIn(ACCOUNT_B);
    store.releaseFirst();
    await Promise.all([first, second]);

    expect(storedChoices()).toEqual({
      [`account:${ACCOUNT_A}:qAPPAutoAuth-Opened-App`]: false,
      [`account:${ACCOUNT_A}:qAPPSendChatMessage-Opened-App`]: false,
    });
  });

  it("saves the next choice after one that couldn't be saved", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const write = w.appStorage.set;
    w.appStorage.set = vi
      .fn(write)
      .mockRejectedValueOnce(new Error('disk full'));
    await setPermission('qAPPAutoAuth-Opened-App', true);
    await setPermission('qAPPSendChatMessage-Opened-App', true);
    expect(storedChoices()).toEqual({
      [`account:${ACCOUNT_A}:qAPPSendChatMessage-Opened-App`]: true,
    });
  });
});

describe('notification permissions', () => {
  it('stay with the account they were given for, as before', async () => {
    await setPermission(getNotificationPermissionKey('Opened-App'), true);
    await setPermission('qAPPAutoLists', true);

    await expect(
      getPermission(getNotificationPermissionKey('Opened-App'))
    ).resolves.toBe(true);
    await expect(getAppsWithNotificationPermission()).resolves.toEqual([
      'opened-app',
    ]);
    signIn(ACCOUNT_B);
    await expect(
      getPermission(getNotificationPermissionKey('Opened-App'))
    ).resolves.toBe(null);
    await expect(getAppsWithNotificationPermission()).resolves.toEqual([]);
  });
});

// GO keeps the choices when an account signs out, and its notification sync
// between devices reads and writes the notification ones by address.
describe('on GO', () => {
  it("keeps an account's box through sign-out and counts it again at its next sign-in", async () => {
    const first = signInRequest();
    await settle();
    answer(prompts[0], true, true);
    await first;
    await settle();

    signIn(null);
    await expect(getPermission('qAPPAutoAuth-Opened-App')).resolves.toBe(null);

    signIn(ACCOUNT_A);
    await expect(signInRequest()).resolves.toMatchObject({
      address: ACCOUNT_A,
    });
    expect(prompts).toHaveLength(1);
    expect(storedChoices()).toEqual({
      [`account:${ACCOUNT_A}:qAPPAutoAuth-Opened-App`]: true,
    });
  });

  it('keeps the notification choices the device sync wrote when a box is saved', async () => {
    // As NotificationStateSync's remote plan writes them: by address.
    await setPermission(
      getNotificationPermissionKey('Opened-App', ACCOUNT_A),
      true
    );
    await setPermission(
      getNotificationPermissionKey('Q-Mail', ACCOUNT_B),
      false
    );

    signIn(ACCOUNT_B);
    await setPermission('qAPPSendChatMessage-Opened-App', true);

    const record = (await getQortalRequestPermissions()) as Record<
      string,
      unknown
    >;
    expect(record).toEqual({
      [getNotificationPermissionKey('Opened-App', ACCOUNT_A)]: true,
      [getNotificationPermissionKey('Q-Mail', ACCOUNT_B)]: false,
      [`account:${ACCOUNT_B}:qAPPSendChatMessage-Opened-App`]: true,
    });
    // The sync's snapshot only takes notification keys; the per-account
    // boxes are not read as notification choices.
    const parsed = Object.keys(record)
      .map((key) => parseNotificationPermissionKey(key))
      .filter(Boolean);
    expect(parsed).toEqual([
      { address: ACCOUNT_A, appName: 'opened-app' },
      { address: ACCOUNT_B, appName: 'q-mail' },
    ]);
  });

  // GO opens a wallet even when the node is slow or can't be reached, so the
  // node's account info can come late or not at all.
  it("counts the box while the node's account info hasn't come yet", async () => {
    vi.mocked(getSaveWallet).mockImplementation(async () => ({
      address0: ACCOUNT_A,
      publicKey: `key of ${ACCOUNT_A}`,
    }));
    // As App names the account: wallet open, no account info from the node.
    signIn(currentAccountAddress(undefined, ACCOUNT_A, true));

    const first = signInRequest();
    await settle();
    answer(prompts[0], true, true);
    await expect(first).resolves.toMatchObject({ address: ACCOUNT_A });
    await settle();

    await expect(signInRequest()).resolves.toMatchObject({
      address: ACCOUNT_A,
    });
    expect(prompts).toHaveLength(1);
    expect(storedChoices()).toEqual({
      [`account:${ACCOUNT_A}:qAPPAutoAuth-Opened-App`]: true,
    });
  });

  it('names no account before the wallet is open', () => {
    expect(currentAccountAddress(undefined, ACCOUNT_A, false)).toBe(null);
    expect(currentAccountAddress(null, '', true)).toBe(null);
    expect(currentAccountAddress(ACCOUNT_A, ACCOUNT_A, true)).toBe(ACCOUNT_A);
  });

  // Slow node, quick switch: the account info asked for the account signed in
  // before comes after the next account's wallet is open.
  it('never lets a late account-info answer name the account before', async () => {
    expect(currentAccountAddress(ACCOUNT_A, ACCOUNT_B, true)).toBe(ACCOUNT_B);

    vi.mocked(getSaveWallet).mockImplementation(async () => ({
      address0: ACCOUNT_A,
      publicKey: `key of ${ACCOUNT_A}`,
    }));
    signIn(currentAccountAddress(ACCOUNT_A, ACCOUNT_A, true));
    const first = signInRequest();
    await settle();
    answer(prompts[0], true, true);
    await expect(first).resolves.toMatchObject({ address: ACCOUNT_A });
    await settle();

    vi.mocked(getSaveWallet).mockImplementation(async () => ({
      address0: ACCOUNT_B,
      publicKey: `key of ${ACCOUNT_B}`,
    }));
    // B's wallet is open; the node's account info still names A.
    signIn(currentAccountAddress(ACCOUNT_A, ACCOUNT_B, true));
    const second = signInRequest();
    await settle();
    expect(prompts).toHaveLength(2);
    answer(prompts[1], true, true);
    await expect(second).resolves.toMatchObject({ address: ACCOUNT_B });
    // B's tick is kept as B's; A's choice is unchanged.
    expect(storedChoices()).toEqual({
      [`account:${ACCOUNT_A}:qAPPAutoAuth-Opened-App`]: true,
      [`account:${ACCOUNT_B}:qAPPAutoAuth-Opened-App`]: true,
    });
  });
});
