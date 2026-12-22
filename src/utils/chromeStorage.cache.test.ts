import { Preferences } from '@capacitor/preferences';
import { beforeEach, expect, it, vi } from 'vitest';

vi.mock('@capacitor/preferences', () => ({
  Preferences: {
    get: vi.fn(async () => ({ value: null })),
    set: vi.fn(async () => {}),
    remove: vi.fn(async () => {}),
  },
}));

import {
  getData,
  invalidateStorageCache,
  removeData,
  removeKeysAndLogout,
  storeData,
} from './chromeStorage';

beforeEach(() => {
  vi.clearAllMocks();
});

const logout = (keys: string[]) =>
  removeKeysAndLogout(
    keys,
    { source: { postMessage: vi.fn() }, origin: 'test' } as any,
    { requestId: 'logout' }
  );

/** Stores a value, then answers the next uncached read of it only on release. */
const storedThenHeldRead = async (key: string, value: unknown) => {
  await storeData(key, value);
  const saved = vi
    .mocked(Preferences.set)
    .mock.calls.find(([arg]) => arg.key === `vault_${key}`)![0].value;
  invalidateStorageCache();
  let release: () => void;
  vi.mocked(Preferences.get).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = () => resolve({ value: saved });
      })
  );
  const read = getData(key);
  await vi.waitFor(() => expect(Preferences.get).toHaveBeenCalledOnce());
  return { read, release: () => release() };
};

it('keeps no value from a read that overlapped a logout', async () => {
  const { read, release } = await storedThenHeldRead('keyPair', {
    publicKey: 'A',
  });
  const leaving = logout(['keyPair']);
  release();
  await expect(read).resolves.toEqual({ publicKey: 'A' });
  await leaving;
  expect(await getData('keyPair')).toBeNull();
});

it('keeps no value from a read that overlapped a removal', async () => {
  const { read, release } = await storedThenHeldRead('walletInfo', {
    address0: 'QA',
  });
  const removing = removeData('walletInfo');
  release();
  await read;
  await removing;
  expect(await getData('walletInfo')).toBeNull();
});

it('keeps the newer value when a read overlapped a write', async () => {
  const { read, release } = await storedThenHeldRead('keyPair', {
    publicKey: 'A',
  });
  await storeData('keyPair', { publicKey: 'B' });
  release();
  await read;
  expect(await getData('keyPair')).toEqual({ publicKey: 'B' });
});

it('still caches a read that overlapped nothing', async () => {
  const { read, release } = await storedThenHeldRead('keyPair', {
    publicKey: 'A',
  });
  release();
  await read;
  expect(await getData('keyPair')).toEqual({ publicKey: 'A' });
  expect(Preferences.get).toHaveBeenCalledOnce();
});
