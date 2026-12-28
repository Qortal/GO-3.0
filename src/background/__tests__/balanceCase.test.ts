import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

// The real balanceCase and background.getBalanceInfo with a fake node: the
// account asked about can be another one than the stored wallet, which is the
// last signed-in account's until the picked one is unlocked.

const NODE = 'http://127.0.0.1:12391';
const storage = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));

vi.mock('../../utils/chromeStorage', () => ({
  getData: vi.fn(async (key: string) => {
    if (key in storage.values) return storage.values[key];
    throw new Error(`No ${key} in storage`);
  }),
  storeData: vi.fn(async () => undefined),
  removeKeysAndLogout: vi.fn(async () => undefined),
}));
vi.mock('../../qortal/qortal-requests.ts', () => ({
  getNotificationOsPushDisabled: vi.fn(() => false),
}));
vi.mock('../../qortal/qortal-requests', () => ({
  getNotificationOsPushDisabled: vi.fn(() => false),
}));
vi.mock('../../chatComputePow.worker.js?worker', () => ({
  default: class {},
}));
// The real background.ts (src/test/setup.ts mocks it) without its own import
// of the message handlers, which are loaded below.
vi.mock('../background.ts', async (importOriginal) => importOriginal());
vi.mock('../background-cases', () => ({}));
vi.mock('../../qortal/get.ts', () => ({}));
vi.mock('../../qdn/encryption/group-encryption', () => ({}));

type Cases = typeof import('../background-cases');
let balanceCase: Cases['balanceCase'];

const BALANCES = { QAlice: 12.5, QBob: 3 };

/** What the app gets when it asks for the balance with this payload. */
async function askBalance(payload: unknown) {
  const postMessage = vi.fn();
  await balanceCase(
    { requestId: 'r1', payload },
    { source: { postMessage }, origin: 'app://go' }
  );
  expect(postMessage).toHaveBeenCalledTimes(1);
  return postMessage.mock.calls[0][0];
}

beforeAll(async () => {
  ({ balanceCase } = await vi.importActual<Cases>('../background-cases'));
});

beforeEach(() => {
  storage.values = {
    apiKey: { url: NODE, apikey: '' },
    walletInfo: { address0: 'QAlice' },
  };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const address = url.replace(`${NODE}/addresses/balance/`, '');
      return { ok: address in BALANCES, json: async () => BALANCES[address] };
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('balanceCase', () => {
  it('answers for the account asked about, not the stored wallet', async () => {
    expect(await askBalance({ address: 'QBob' })).toMatchObject({ payload: 3 });
  });

  it('answers for the stored wallet when no account is named', async () => {
    expect(await askBalance({})).toMatchObject({ payload: 12.5 });
  });
});
