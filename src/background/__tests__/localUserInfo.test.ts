import { beforeEach, describe, expect, it, vi } from 'vitest';

// The app's own request path (sendMessage, background listener, handler) with
// only storage and the node replaced: what the wallet knows of the account
// must come through while the node doesn't answer.

// src/test/setup.ts mocks background.ts for the other tests.
vi.unmock('../background');
const storage = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));

vi.mock('../../utils/chromeStorage', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getData: vi.fn(async (key: string) => storage.values[key] ?? null),
  storeData: vi.fn(async (key: string, value: unknown) => {
    storage.values[key] = value;
  }),
}));
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
vi.mock('../../qortal/qortal-requests', () => ({
  getNotificationOsPushDisabled: vi.fn(() => false),
}));
vi.mock('../../qdn/publish/publish', () => ({}));
vi.mock('../../chatComputePow.worker.js?worker', () => ({
  default: class {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    postMessage() {}
  },
}));

import '../../messaging/MessagesToBackground';
import '../background';

const WALLET = { address0: 'Qaccount', publicKey: 'account-key' };
const ask = (action: string) => window.sendMessage(action, {}, 10_000);

beforeEach(() => {
  storage.values = { walletInfo: WALLET };
  // jsdom leaves a posted message's origin and source empty; both listeners
  // check them.
  vi.spyOn(window, 'postMessage').mockImplementation((data: unknown) => {
    setTimeout(() =>
      window.dispatchEvent(
        new MessageEvent('message', {
          data,
          origin: window.location.origin,
          source: window,
        })
      )
    );
  });
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    })
  );
});

describe('localUserInfo', () => {
  it('answers from the wallet while the node is out of reach', async () => {
    expect(await ask('userInfo')).toMatchObject({
      error: 'User not authenticated',
    });
    expect(await ask('localUserInfo')).toEqual({
      address: 'Qaccount',
      publicKey: 'account-key',
      nameKnown: false,
    });
  });

  it('refuses with no wallet signed in', async () => {
    storage.values = {};
    expect(await ask('localUserInfo')).toMatchObject({
      error: 'User not authenticated',
    });
  });
});
