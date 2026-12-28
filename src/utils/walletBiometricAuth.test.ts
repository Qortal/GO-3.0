import { beforeEach, describe, expect, it, vi } from 'vitest';

// The real storage layer on a phone's two stores, kept in maps: what is left
// in them is what stays on the phone.
const phone = vi.hoisted(() => ({
  native: true,
  prefs: new Map<string, string>(),
  secure: new Map<string, string>(),
  launchPrompt: null as boolean | null,
  // Lets a test hold one read of the preferences on its way back.
  beforeRead: null as null | ((key: string) => Promise<void> | void),
}));

vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async ({ key }: { key: string }) => {
      const value = phone.prefs.get(key) ?? null;
      await phone.beforeRead?.(key);
      return { value };
    }),
    set: vi.fn(async ({ key, value }: { key: string; value: string }) => {
      phone.prefs.set(key, value);
    }),
    remove: vi.fn(async ({ key }: { key: string }) => {
      phone.prefs.delete(key);
    }),
  },
}));
vi.mock('@evva/capacitor-secure-storage-plugin', () => ({
  SecureStoragePlugin: {
    // The plugin rejects for a key it does not hold.
    get: vi.fn(async ({ key }: { key: string }) => {
      if (!phone.secure.has(key)) throw new Error('no such key');
      return { value: phone.secure.get(key) };
    }),
    set: vi.fn(async ({ key, value }: { key: string; value: string }) => {
      phone.secure.set(key, value);
      return { value: true };
    }),
    remove: vi.fn(async ({ key }: { key: string }) => {
      if (!phone.secure.delete(key)) throw new Error('no such key');
      return { value: true };
    }),
  },
}));
vi.mock('../plugins/QortalBiometric', () => ({
  deleteQortalBiometricSecret: vi.fn(async () => undefined),
  getQortalBiometricEarlyPromptState: vi.fn(async () => 'none'),
  isQortalBiometricHardwareAvailable: vi.fn(async () => true),
  setQortalBiometricAutoPrompt: vi.fn(async (enabled: boolean) => {
    phone.launchPrompt = enabled;
  }),
  verifyQortalBiometric: vi.fn(async () => undefined),
  warmUpQortalBiometric: vi.fn(async () => undefined),
}));
vi.mock('./platform', () => ({ isCapacitor: () => phone.native }));
vi.mock('./decryptWallet', () => ({
  decryptStoredWallet: vi.fn(async () => new Uint8Array()),
  precomputeWalletKdfKey: vi.fn(async () => undefined),
}));

const ALICE = 'QRj9ttCJoCmV4kb9GxSHP75ZQWWi7LqPQG';
const BOB = 'QM8eUjZLNTQS9wosWJbcvPEtAUeMkcEraS';
const CAROL = 'Qc436qUreT8v42qUbxWh2U2QJD6SZzXTNg';
const DAVE = 'QdSnUy6sUiEnaN87dWmE92g1uQjrvPgrWG';
const STORAGE_KEY = 'storageSessionAesKey';

type Biometric = typeof import('./walletBiometricAuth');
type Storage = typeof import('./chromeStorage');
let auth: Biometric;
let storage: Storage;

/** The app is closed and opened again: only what is on the phone is left. */
async function restart() {
  vi.resetModules();
  auth = await import('./walletBiometricAuth');
  storage = await import('./chromeStorage');
}

/** Accounts of which the phone still holds a password, in any store. */
const passwordsOnPhone = () =>
  [
    ...phone.prefs.keys(),
    ...phone.secure.keys(),
    ...Object.keys({ ...localStorage }),
  ]
    .filter((key) => /biometric_unlock_|biometric\.pwd\./.test(key))
    .map((key) => key.replace(/^.*(?:biometric_unlock_|biometric\.pwd\.)/, ''));

const enabledOnPhone = () => {
  const saved = phone.prefs.get('walletBiometricEnabledAddresses') ?? '[]';
  expect(localStorage.getItem('walletBiometricEnabledAddresses') ?? '[]').toBe(
    saved
  );
  return JSON.parse(saved);
};

beforeEach(async () => {
  phone.native = true;
  phone.prefs.clear();
  phone.secure.clear();
  phone.launchPrompt = null;
  phone.beforeRead = null;
  localStorage.clear();
  await restart();
});

describe('turning fingerprint unlock off', () => {
  it("deletes the account's password and leaves the other's", async () => {
    await auth.storeBiometricCredentials(ALICE, 'alice password');
    await auth.storeBiometricCredentials(BOB, 'bob password');

    await auth.disableBiometricUnlock(ALICE);

    expect(passwordsOnPhone()).toEqual([BOB]);
    expect(enabledOnPhone()).toEqual([BOB]);
    // Neither from memory now, nor from storage after a restart.
    await expect(auth.isBiometricUnlockConfigured(ALICE)).resolves.toBe(false);
    await restart();
    await expect(auth.isBiometricUnlockConfigured(ALICE)).resolves.toBe(false);
    await expect(auth.readBiometricUnlockPassword(BOB)).resolves.toBe(
      'bob password'
    );
  });

  it('drops the key that opens the stored sign-in with the last account', async () => {
    await auth.storeBiometricCredentials(ALICE, 'alice password');
    await restart();
    await storage.storeData('keyPair', { privateKey: 'secret' });
    expect(phone.secure.has(STORAGE_KEY)).toBe(true);

    await auth.disableBiometricUnlock(ALICE);

    expect(phone.secure.has(STORAGE_KEY)).toBe(false);
    await restart();
    await expect(storage.getData('keyPair')).resolves.toBeNull();
  });

  it('keeps no password from a read that was under way', async () => {
    await auth.storeBiometricCredentials(ALICE, 'alice password');
    await restart();
    let release: () => void;
    let started: () => void;
    const reading = new Promise<void>((resolve) => {
      started = resolve;
    });
    phone.beforeRead = (key) => {
      if (key !== `vault_biometric_unlock_${ALICE}`) return;
      phone.beforeRead = null;
      started();
      return new Promise<void>((resolve) => {
        release = resolve;
      });
    };
    const { deleteQortalBiometricSecret } =
      await import('../plugins/QortalBiometric');
    const read = auth.isBiometricUnlockConfigured(ALICE);
    await reading;
    // The read comes back while the last copy is being deleted.
    vi.mocked(deleteQortalBiometricSecret).mockImplementationOnce(async () => {
      release();
      await read;
    });

    await auth.disableBiometricUnlock(ALICE);

    await expect(auth.isBiometricUnlockConfigured(ALICE)).resolves.toBe(false);
    expect(auth.getBiometricEnabledAddressesSync([ALICE])).toEqual([]);
  });
});

describe('accounts removed by an older build', () => {
  it('forgets every account that is no longer saved, and only those', async () => {
    await auth.storeBiometricCredentials(ALICE, 'alice password');
    await restart();
    await auth.storeBiometricCredentials(BOB, 'bob password');
    await auth.storeBiometricCredentials(CAROL, 'carol password');
    expect(phone.secure.has(STORAGE_KEY)).toBe(true);
    await restart();

    await expect(
      auth.forgetStaleBiometricAddresses([ALICE, DAVE])
    ).resolves.toBe(true);

    expect(passwordsOnPhone()).toEqual([ALICE]);
    expect(enabledOnPhone()).toEqual([ALICE]);
    // Another account still unlocks with the fingerprint.
    expect(phone.secure.has(STORAGE_KEY)).toBe(true);
    await expect(auth.readBiometricUnlockPassword(ALICE)).resolves.toBe(
      'alice password'
    );
  });

  it('deletes the unencrypted copies of the first builds too', async () => {
    await auth.storeBiometricCredentials(ALICE, 'alice password');
    phone.prefs.set(
      'walletBiometricEnabledAddresses',
      JSON.stringify([ALICE, BOB])
    );
    phone.prefs.set(`biometric_unlock_${BOB}`, 'bob password');
    phone.prefs.set(`qortal.biometric.pwd.${BOB}`, 'bob password');
    localStorage.setItem(`biometric_unlock_${BOB}`, 'bob password');
    localStorage.setItem(`qortal.biometric.pwd.${BOB}`, 'bob password');
    await restart();

    await auth.forgetStaleBiometricAddresses([ALICE]);

    expect(passwordsOnPhone()).toEqual([ALICE]);
    expect(enabledOnPhone()).toEqual([ALICE]);
  });

  it('leaves the account signed in last, saved or not', async () => {
    // Opened from a backup file without saving it: still in use until it is
    // logged out.
    await auth.storeBiometricCredentials(ALICE, 'alice password');
    localStorage.setItem('qortal:last-authenticated-wallet-address', ALICE);
    await expect(auth.forgetStaleBiometricAddresses([BOB])).resolves.toBe(
      false
    );
    expect(passwordsOnPhone()).toEqual([ALICE]);

    localStorage.removeItem('qortal:last-authenticated-wallet-address');
    await expect(auth.forgetStaleBiometricAddresses([BOB])).resolves.toBe(true);
    expect(passwordsOnPhone()).toEqual([]);
  });

  it('forgets them also when no account is saved any more', async () => {
    await auth.storeBiometricCredentials(ALICE, 'alice password');
    await auth.storeBiometricCredentials(BOB, 'bob password');
    await restart();
    // Opened from a backup file without saving it, and not logged out.
    localStorage.setItem('qortal:last-authenticated-wallet-address', BOB);

    await expect(auth.forgetStaleBiometricAddresses([])).resolves.toBe(true);
    expect(passwordsOnPhone()).toEqual([BOB]);
    expect(enabledOnPhone()).toEqual([BOB]);

    localStorage.removeItem('qortal:last-authenticated-wallet-address');
    await expect(auth.forgetStaleBiometricAddresses([])).resolves.toBe(true);
    expect(passwordsOnPhone()).toEqual([]);
    expect(enabledOnPhone()).toEqual([]);
    expect(phone.secure.has(STORAGE_KEY)).toBe(false);
    expect(phone.launchPrompt).toBe(false);
    // Nothing left to forget.
    await expect(auth.forgetStaleBiometricAddresses([])).resolves.toBe(false);
  });

  it('removes nothing when the saved accounts have no address', async () => {
    await auth.storeBiometricCredentials(ALICE, 'alice password');
    await restart();
    phone.launchPrompt = true;

    for (const list of [[''], ['  '], [undefined as unknown as string]]) {
      await expect(auth.forgetStaleBiometricAddresses(list)).resolves.toBe(
        false
      );
    }

    expect(passwordsOnPhone()).toEqual([ALICE]);
    expect(enabledOnPhone()).toEqual([ALICE]);
    expect(phone.launchPrompt).toBe(true);
  });

  it('leaves everything alone when every account is still saved', async () => {
    await auth.storeBiometricCredentials(ALICE, 'alice password');
    await restart();
    phone.launchPrompt = true;

    // Addresses are compared as they are stored: without spaces around them.
    await expect(
      auth.forgetStaleBiometricAddresses([BOB, ` ${ALICE} `])
    ).resolves.toBe(false);

    expect(passwordsOnPhone()).toEqual([ALICE]);
    expect(phone.launchPrompt).toBe(true);
  });

  it('arms the launch prompt again for the account at the top', async () => {
    await auth.storeBiometricCredentials(ALICE, 'alice password');
    await auth.storeBiometricCredentials(BOB, 'bob password');
    auth.updateEarlyBiometricPromptForTopWallet(ALICE);
    expect(phone.launchPrompt).toBe(true);

    await auth.forgetStaleBiometricAddresses([ALICE]);
    expect(phone.launchPrompt).toBe(false);
    auth.updateEarlyBiometricPromptForTopWallet(ALICE);
    expect(phone.launchPrompt).toBe(true);
  });

  it('does nothing outside the phone app', async () => {
    await auth.storeBiometricCredentials(ALICE, 'alice password');
    phone.native = false;

    await expect(auth.forgetStaleBiometricAddresses([BOB])).resolves.toBe(
      false
    );
    expect(passwordsOnPhone()).toEqual([ALICE]);
  });
});

it('never reads the password of an account that is not on the list', async () => {
  await auth.storeBiometricCredentials(ALICE, 'alice password');
  await auth.storeBiometricCredentials(BOB, 'bob password');
  await restart();
  const read: string[] = [];
  phone.beforeRead = (key) => {
    read.push(key);
  };

  expect(auth.getBiometricEnabledAddressesSync([ALICE, CAROL])).toEqual([
    ALICE,
  ]);
  await expect(
    auth.getBiometricEnabledAddresses([ALICE, CAROL])
  ).resolves.toEqual([ALICE]);

  expect(read.filter((key) => key.includes(BOB))).toEqual([]);
  // Without a list: every account that has it.
  expect(auth.getBiometricEnabledAddressesSync()).toEqual([ALICE, BOB]);
  await expect(auth.getBiometricEnabledAddresses()).resolves.toEqual([
    ALICE,
    BOB,
  ]);
});
