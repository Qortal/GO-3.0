import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

// Loads the real background.ts (src/test/setup.ts mocks it for every other
// test) with storage and its heaviest imports replaced, to see what it makes
// of a node saved on a domain that is no longer Qortal's.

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
vi.mock('../background-cases', () => ({}));
vi.mock('../../chatComputePow.worker.js?worker', () => ({
  default: class {},
}));

import { storeData } from '../../utils/chromeStorage';

type Background = typeof import('../background');
let bg: Background;

const PUBLIC_NODE = 'https://ext-node.qortal.link';
const RETIRED = 'https://apinode.qortalnodes.live';
const KEY = 'test-node-key';

beforeAll(async () => {
  bg = await vi.importActual<Background>('../background');
}, 60_000);

beforeEach(() => {
  storage.values = {};
  vi.mocked(storeData).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a saved node whose address is no longer Qortal’s', () => {
  beforeEach(() => {
    storage.values.apiKey = { url: RETIRED, apikey: KEY, name: 'Old node' };
  });

  it('reads as the public node, without its key, and says what it was', async () => {
    await expect(bg.getApiKeyFromStorage()).resolves.toEqual({
      url: PUBLIC_NODE,
      apikey: '',
      movedFrom: 'apinode.qortalnodes.live',
    });
    expect(storeData).not.toHaveBeenCalled();
  });

  it('gets no request and no key', async () => {
    await expect(bg.createEndpoint('/admin/status')).resolves.toBe(
      `${PUBLIC_NODE}/admin/status`
    );
    await expect(bg.getBaseApi()).resolves.toBe(PUBLIC_NODE);
    await expect(bg.isUsingLocal()).resolves.toBe(false);
  });
});

describe('any other saved node', () => {
  it.each([
    { url: 'http://192.168.1.5:12391', apikey: KEY, name: 'Mine' },
    { url: PUBLIC_NODE, apikey: '' },
  ])('stays as saved: $url', async (node) => {
    storage.values.apiKey = node;
    await expect(bg.getApiKeyFromStorage()).resolves.toBe(node);
  });

  it('is null when none is saved', async () => {
    await expect(bg.getApiKeyFromStorage()).resolves.toBeNull();
  });
});

describe('the saved node list', () => {
  const home = { url: 'http://192.168.1.5:12391', apikey: KEY, name: 'Home' };
  const vps = { url: 'https://node.example:12391', apikey: '', name: 'VPS' };
  const saved = [
    home,
    { url: RETIRED, apikey: KEY, name: 'Old node' },
    vps,
    { url: 'https://apinode4.qortalnodes.live/', apikey: '' },
  ];

  it('leaves those addresses out and keeps the others in order', async () => {
    storage.values.customNodes = saved;
    await expect(bg.getCustomNodesFromStorage()).resolves.toEqual([home, vps]);
    expect(storeData).not.toHaveBeenCalled();
  });

  it('does the same with the desktop wallet storage', async () => {
    const walletStorage = { get: vi.fn(async () => saved), set: vi.fn() };
    vi.stubGlobal('walletStorage', walletStorage);
    await expect(bg.getCustomNodesFromStorage()).resolves.toEqual([home, vps]);
    expect(walletStorage.set).not.toHaveBeenCalled();

    walletStorage.get.mockResolvedValue(undefined as never);
    await expect(bg.getCustomNodesFromStorage()).resolves.toBeNull();
  });

  it('is null when nothing is saved', async () => {
    await expect(bg.getCustomNodesFromStorage()).resolves.toBeNull();
  });
});
