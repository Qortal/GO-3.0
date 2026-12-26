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
// test) with storage, the password KDF and the altcoin worker replaced, so
// the unlock and send paths run the real key derivation and key check on a
// known decrypted seed.

const storage = vi.hoisted(() => ({
  values: {} as Record<string, unknown>,
  writes: [] as string[],
  // Lets a test hold a write in progress.
  beforeWrite: null as null | ((key: string, value: unknown) => Promise<void>),
}));
const decrypted = vi.hoisted(() => ({ seed: new Uint8Array(0) as Uint8Array }));
const altcoinVersions = vi.hoisted(() => [] as unknown[]);

vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
vi.mock('../../utils/chromeStorage', () => ({
  getData: vi.fn(async (key: string) => {
    if (key in storage.values) return storage.values[key];
    throw new Error(`No ${key} in storage`);
  }),
  storeData: vi.fn(async (key: string, value: unknown) => {
    storage.writes.push(key);
    if (storage.beforeWrite) await storage.beforeWrite(key, value);
    storage.values[key] = value;
  }),
  removeData: vi.fn(async (key: string) => {
    delete storage.values[key];
  }),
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
// The password check and KDF are not under test: "decrypting" gives the seed
// the test chose.
vi.mock('../../utils/decryptWallet', () => ({
  decryptStoredWallet: vi.fn(async () => decrypted.seed.slice()),
}));
vi.mock('../../utils/generateWallet/deriveAltcoinFields', () => ({
  deriveAltcoinFieldsInWorker: vi.fn(
    async (_seed: Uint8Array, version: unknown) => {
      altcoinVersions.push(version);
      return { ltcAddress: 'LtestAddress' };
    }
  ),
}));

import { deriveAltcoinFieldsInWorker } from '../../utils/generateWallet/deriveAltcoinFields';
import { removeKeysAndLogout } from '../../utils/chromeStorage';
import { publicKeyBelongsToAddress } from '../../encryption/addressKeyCheck';
import PhraseWalletUntyped from '../../utils/generateWallet/phrase-wallet';
import {
  getUnlockTimingSnapshot,
  resetUnlockTimingsForTests,
} from '../../utils/unlockTimings';

/* eslint-disable @typescript-eslint/no-explicit-any */
const PhraseWallet = PhraseWalletUntyped as any;
/* eslint-enable @typescript-eslint/no-explicit-any */

type Background = typeof import('../background');
let bg: Background;

function seedBytes(length: number, fill: number): Uint8Array {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i++) bytes[i] = (fill * 41 + i * 13) & 0xff;
  return bytes;
}

function addressFor(seed: Uint8Array, version: number): string {
  return new PhraseWallet(seed.slice(), version, { qortOnly: true })
    ._addresses[0].address;
}

const seed32 = seedBytes(32, 1);
const seed64 = seedBytes(64, 2);
const v1Account = addressFor(seed32, 1);
const v2Account = addressFor(seed64, 2);
const otherAccount = addressFor(seedBytes(64, 3), 2);
const short = (address: string) =>
  `${address.slice(0, 7)}…${address.slice(-5)}`;

function entry(fields: Record<string, unknown>) {
  return {
    encryptedSeed: 'encryptedSeedOf' + String(fields.address0),
    iv: 'iv',
    salt: 'salt',
    mac: 'mac',
    kdfThreads: 16,
    ...fields,
  };
}

const unlock = (wallet: Record<string, unknown>) =>
  bg.decryptWallet({
    password: 'pw',
    wallet,
    // As decryptWalletCase passes it.
    walletVersion: (wallet.version as number) || 2,
  });

beforeAll(async () => {
  bg = await vi.importActual<Background>('../background');
});

beforeEach(() => {
  storage.values = {};
  storage.writes = [];
  storage.beforeWrite = null;
  altcoinVersions.length = 0;
  resetUnlockTimingsForTests();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('decryptWallet key check', () => {
  it('stores the key of a consistent entry as before', async () => {
    const wallet = entry({ address0: v2Account, version: 2 });
    storage.values.wallets = [wallet];
    decrypted.seed = seed64;

    await expect(unlock(wallet)).resolves.toBe(true);

    const keyPair = storage.values.keyPair as { publicKey: string };
    expect(publicKeyBelongsToAddress(keyPair.publicKey, v2Account)).toBe(true);
    // (The altcoin merge may already have added ltcAddress.)
    expect(storage.values.walletInfo).toMatchObject({
      ...wallet,
      publicKey: keyPair.publicKey,
    });
    expect(storage.writes).not.toContain('wallets');
    await bg.ensureAltcoinKeyPair();
    expect(altcoinVersions).toEqual([2]);
    expect(
      getUnlockTimingSnapshot().events.some((e) => e.step === 'wallet-check')
    ).toBe(false);
  });

  it('heals an entry that lost its version 1 and saves the fix', async () => {
    const wallet = entry({ address0: v1Account, name: 'saybin' });
    const someoneElse = entry({ address0: otherAccount, version: 2 });
    const otherCopy = {
      ...entry({ address0: v1Account }),
      encryptedSeed: 'anotherCopy',
    };
    storage.values.wallets = [someoneElse, wallet, otherCopy];
    decrypted.seed = seed32;

    await expect(unlock(wallet)).resolves.toBe(true);

    const keyPair = storage.values.keyPair as { publicKey: string };
    expect(publicKeyBelongsToAddress(keyPair.publicKey, v1Account)).toBe(true);
    expect(storage.values.walletInfo).toMatchObject({
      address0: v1Account,
      name: 'saybin',
      version: 1,
      publicKey: keyPair.publicKey,
    });
    expect(storage.values.wallets).toEqual([
      someoneElse,
      { ...wallet, version: 1 },
      otherCopy,
    ]);
    const note = getUnlockTimingSnapshot().events.find(
      (e) => e.step === 'wallet-check'
    );
    expect(note?.detail).toBe('version fixed 2→1');
    // Never an address or key in the ring.
    expect(JSON.stringify(getUnlockTimingSnapshot())).not.toContain(v1Account);

    // The altcoin keys come from the same, corrected derivation.
    await bg.ensureAltcoinKeyPair();
    expect(altcoinVersions).toEqual([1]);
  });

  it('stores nothing and names both accounts when the key is another account', async () => {
    const wallet = entry({ address0: otherAccount, version: 2 });
    storage.values.wallets = [wallet];
    decrypted.seed = seed64;

    const failure = unlock(wallet);
    await expect(failure).rejects.toThrow(short(otherAccount));
    await expect(failure).rejects.toThrow(short(v2Account));
    await expect(failure).rejects.toThrow(/Remove the account from GO/);

    expect(storage.writes).toEqual([]);
    expect(storage.values.keyPair).toBeUndefined();
    expect(storage.values.walletInfo).toBeUndefined();
    expect(altcoinVersions).toEqual([]);
  });
});

// The other coins' keys are added to the stored wallet some seconds after an
// unlock. Fee signing waits for that, as it changes the account's record.
describe('waitForAltcoinKeys', () => {
  const unlockAccount = async () => {
    const wallet = entry({ address0: v2Account, version: 2 });
    storage.values.wallets = [wallet];
    decrypted.seed = seed64;
    await unlock(wallet);
  };

  it('ends only after the keys are stored', async () => {
    let derived: (fields: { ltcAddress: string }) => void;
    vi.mocked(deriveAltcoinFieldsInWorker).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          derived = resolve as typeof derived;
        })
    );
    await unlockAccount();
    const ended = vi.fn();
    const waiting = bg.waitForAltcoinKeys().then(ended);
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ended).not.toHaveBeenCalled();
    expect(storage.writes).toEqual(['keyPair', 'walletInfo']);

    derived!({ ltcAddress: 'LlateAddress' });
    await waiting;
    expect(storage.writes).toEqual([
      'keyPair',
      'walletInfo',
      'keyPair',
      'walletInfo',
    ]);
    expect(storage.values.walletInfo).toMatchObject({
      ltcAddress: 'LlateAddress',
    });
  });

  it('ends without an error when they could not be derived', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(deriveAltcoinFieldsInWorker).mockRejectedValueOnce(
      new Error('worker failed')
    );
    await unlockAccount();
    await expect(bg.waitForAltcoinKeys()).resolves.toBeUndefined();
    await expect(bg.ensureAltcoinKeyPair()).resolves.toMatchObject({
      privateKey: expect.any(String),
    });
  });
});

// Logging out and unlocking another account can happen while the first
// account's other-coin keys are still being derived (up to 120 s).
describe('other coins keys after an account switch', () => {
  type Fields = { ltcAddress: string; btcPrivateKey: string };
  const seedA = seed64;
  const seedB = seedBytes(64, 3);
  const walletA = entry({ address0: v2Account, version: 2 });
  const walletB = entry({ address0: otherAccount, version: 2 });
  const fieldsA: Fields = { ltcAddress: 'LofA', btcPrivateKey: 'btcKeyOfA' };
  const fieldsB: Fields = { ltcAddress: 'LofB', btcPrivateKey: 'btcKeyOfB' };

  // Each unlock's derivation waits until the test finishes it.
  const deriveLater = () => {
    let finish: (fields: Fields) => void;
    vi.mocked(deriveAltcoinFieldsInWorker).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve as typeof finish;
        }) as never
    );
    return (fields: Fields) => finish(fields);
  };
  const unlockAs = async (
    wallet: Record<string, unknown>,
    seed: Uint8Array
  ) => {
    const finish = deriveLater();
    decrypted.seed = seed;
    await unlock(wallet);
    return finish;
  };
  const logOut = () => {
    delete storage.values.keyPair;
    delete storage.values.walletInfo;
  };
  const keyPair = () =>
    storage.values.keyPair as Record<string, string> & { publicKey: string };
  const walletInfo = () => storage.values.walletInfo as Record<string, unknown>;
  const settle = () => new Promise((resolve) => setTimeout(resolve, 20));
  // Holds the merge in the middle of its keyPair write.
  const holdMergeWrite = () => {
    let release: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let mergeWriting: () => void;
    const writing = new Promise<void>((resolve) => {
      mergeWriting = resolve;
    });
    storage.beforeWrite = async (key, value) => {
      if (key === 'keyPair' && (value as Fields).btcPrivateKey) {
        storage.beforeWrite = null;
        mergeWriting();
        await held;
      }
    };
    return { release: () => release(), writing };
  };

  let quiet: { mockRestore: () => void };
  beforeEach(() => {
    storage.values.wallets = [walletA, walletB];
    quiet = vi.spyOn(console, 'info').mockImplementation(() => {});
  });
  afterEach(() => {
    quiet.mockRestore();
  });

  it("drops A's keys when B was unlocked meanwhile", async () => {
    const finishA = await unlockAs(walletA, seedA);
    logOut();
    const finishB = await unlockAs(walletB, seedB);
    const keyPairB = { ...keyPair() };
    expect(publicKeyBelongsToAddress(keyPairB.publicKey, otherAccount)).toBe(
      true
    );
    const writes = storage.writes.length;

    finishA(fieldsA);
    await settle();
    expect(storage.writes.length).toBe(writes);
    expect(keyPair()).toEqual(keyPairB);
    expect(walletInfo().ltcAddress).toBeUndefined();

    finishB(fieldsB);
    await bg.waitForAltcoinKeys();
    expect(keyPair()).toEqual({ ...keyPairB, ...fieldsB });
    expect(walletInfo()).toMatchObject({
      address0: otherAccount,
      ltcAddress: 'LofB',
    });
  });

  it("keeps B's keys when B's derivation ended first", async () => {
    const finishA = await unlockAs(walletA, seedA);
    logOut();
    const finishB = await unlockAs(walletB, seedB);
    finishB(fieldsB);
    await bg.waitForAltcoinKeys();
    const merged = { ...keyPair() };
    expect(merged.btcPrivateKey).toBe('btcKeyOfB');

    finishA(fieldsA);
    await settle();
    expect(keyPair()).toEqual(merged);
    expect(walletInfo().ltcAddress).toBe('LofB');
    await expect(bg.ensureAltcoinKeyPair()).resolves.toEqual(merged);
  });

  it("gives B no keys of A's when B's derivation fails", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const finishA = await unlockAs(walletA, seedA);
    logOut();
    vi.mocked(deriveAltcoinFieldsInWorker).mockRejectedValueOnce(
      new Error('Altcoin HD timed out')
    );
    decrypted.seed = seedB;
    await unlock(walletB);
    await bg.waitForAltcoinKeys();
    const keyPairB = { ...keyPair() };

    finishA(fieldsA);
    await settle();
    expect(keyPair()).toEqual(keyPairB);
    expect(keyPair().btcPrivateKey).toBeUndefined();
    expect(walletInfo().ltcAddress).toBeUndefined();
  });

  it('logs out after a merge already writing, not under it', async () => {
    const finishA = await unlockAs(walletA, seedA);
    const { release, writing } = holdMergeWrite();
    finishA(fieldsA);
    await writing;

    const removed = new Promise<void>((resolve) => {
      vi.mocked(removeKeysAndLogout).mockImplementationOnce(async () => {
        logOut();
        resolve();
      });
    });
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'backgroundMessage', action: 'logout', requestId: 1 },
        origin: window.location.origin,
        source: window,
      })
    );
    await settle();
    release();
    await removed;
    await settle();
    expect(storage.values.keyPair).toBeUndefined();
    expect(storage.values.walletInfo).toBeUndefined();
  });

  it('still merges when the same account was unlocked again', async () => {
    const first = await unlockAs(walletA, seedA);
    logOut();
    const second = await unlockAs(walletA, seedA);
    first(fieldsA);
    await settle();
    expect(keyPair().btcPrivateKey).toBe('btcKeyOfA');
    expect(walletInfo().ltcAddress).toBe('LofA');
    second(fieldsA);
    await bg.waitForAltcoinKeys();
    expect(publicKeyBelongsToAddress(keyPair().publicKey, v2Account)).toBe(
      true
    );
  });

  it("lets B's unlock wait for a merge already writing", async () => {
    const finishA = await unlockAs(walletA, seedA);
    const { release, writing } = holdMergeWrite();
    finishA(fieldsA);
    await writing;

    const finishB = deriveLater();
    decrypted.seed = seedB;
    const unlockingB = unlock(walletB);
    await settle();
    release();
    await unlockingB;

    expect(publicKeyBelongsToAddress(keyPair().publicKey, otherAccount)).toBe(
      true
    );
    expect(keyPair().btcPrivateKey).toBeUndefined();
    expect(walletInfo()).toMatchObject({ address0: otherAccount });
    expect(walletInfo().ltcAddress).toBeUndefined();
    finishB(fieldsB);
    await bg.waitForAltcoinKeys();
    expect(keyPair().btcPrivateKey).toBe('btcKeyOfB');
  });

  it('brings nothing of a removed account back', async () => {
    // One merge is writing while the account is removed, one ends later.
    const finishFirst = await unlockAs(walletA, seedA);
    const finishSecond = await unlockAs(walletA, seedA);
    const { release, writing } = holdMergeWrite();
    finishFirst(fieldsA);
    await writing;

    const removing = bg.removeStoredSession(v2Account);
    await settle();
    release();
    await removing;
    finishSecond(fieldsA);
    await settle();

    expect(storage.values).toEqual({ wallets: [walletA, walletB] });
  });
});

describe('removeStoredSession', () => {
  const signedInAs = async (address: string, seed: Uint8Array) => {
    decrypted.seed = seed;
    await unlock(entry({ address0: address, version: 2 }));
    await bg.waitForAltcoinKeys();
    Object.assign(storage.values, {
      'active-groups-directs': { directs: ['a contact'] },
      [`tempPublish-${address}`]: {},
      [`group-data-${address}`]: {},
      [`${address}-publishData`]: {},
      apiKey: { url: 'http://127.0.0.1:12391' },
    });
  };

  it("deletes all of the removed account's sign-in", async () => {
    await signedInAs(v2Account, seed64);
    expect(storage.values.keyPair).toBeDefined();

    await bg.removeStoredSession(v2Account);

    expect(Object.keys(storage.values)).toEqual(['apiKey']);
  });

  it("leaves another account's sign-in alone", async () => {
    await signedInAs(v2Account, seed64);
    const before = structuredClone(storage.values);

    await bg.removeStoredSession(otherAccount);

    expect(storage.values).toEqual(before);
  });

  it('finds the key by itself when its wallet was not stored', async () => {
    // Closed in the middle of an unlock: v2Account's key, but still the
    // wallet of the account before it.
    await signedInAs(v2Account, seed64);
    const other = { address0: otherAccount };
    storage.values.walletInfo = other;

    await bg.removeStoredSession(v2Account);

    expect(storage.values.keyPair).toBeUndefined();
    expect(storage.values.walletInfo).toEqual(other);
    expect(storage.values['active-groups-directs']).toBeDefined();
  });

  it('has nothing to do when nobody is signed in', async () => {
    storage.values.wallets = [];
    await bg.removeStoredSession(v2Account);
    expect(storage.values).toEqual({ wallets: [] });
  });

  it('leaves nothing for the logout after it, which fails quietly', async () => {
    await signedInAs(v2Account, seed64);
    await bg.removeStoredSession(v2Account);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    vi.mocked(removeKeysAndLogout).mockClear();

    window.dispatchEvent(
      new MessageEvent('message', {
        data: { type: 'backgroundMessage', action: 'logout', requestId: 2 },
        origin: window.location.origin,
        source: window,
      })
    );

    // Caught, not an unhandled rejection. No answer either: App would leave
    // the unlock screen the user may have opened by then.
    await vi.waitFor(() =>
      expect(log).toHaveBeenCalledWith(
        expect.objectContaining({ message: 'No wallet saved' })
      )
    );
    expect(removeKeysAndLogout).not.toHaveBeenCalled();
    log.mockRestore();
  });
});

describe('sendCoin password path', () => {
  it('refuses to sign with a key that is not the account', async () => {
    const fetchMock = vi.fn(async (url: string) => {
      throw new Error(`unexpected request ${url}`);
    });
    vi.stubGlobal('fetch', fetchMock);
    storage.values.apiKey = { url: 'http://127.0.0.1:12391', apikey: '' };
    storage.values.walletInfo = entry({ address0: otherAccount, version: 2 });
    decrypted.seed = seed64;

    const failure = bg.sendCoin(
      {
        password: 'pw',
        amount: 1,
        receiver: v1Account,
        approvedFee: '0.01000000',
      },
      false
    );
    await expect(failure).rejects.toThrow(short(otherAccount));
    await expect(failure).rejects.toThrow(short(v2Account));
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
