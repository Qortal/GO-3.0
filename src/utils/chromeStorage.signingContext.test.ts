import { SecureStoragePlugin } from '@evva/capacitor-secure-storage-plugin';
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
  getSigningContextRevision,
  getData,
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

it.each(['keyPair', 'walletInfo', 'apiKey'])(
  'counts a written %s as a change, unknown while it is being written',
  async (key) => {
    const before = getSigningContextRevision();
    expect(before).not.toBeNull();
    const write = storeData(key, { a: 1 });
    expect(getSigningContextRevision()).toBeNull();
    await write;
    expect(getSigningContextRevision()).toBeGreaterThan(before!);
  }
);

it('counts switching away and back, where the values end up the same', async () => {
  await storeData('apiKey', { url: 'https://first.invalid' });
  const before = getSigningContextRevision();
  await storeData('apiKey', { url: 'https://other.invalid' });
  await storeData('apiKey', { url: 'https://first.invalid' });
  expect(await getData('apiKey')).toEqual({ url: 'https://first.invalid' });
  expect(getSigningContextRevision()).toBeGreaterThan(before!);
});

it('stays unknown until every overlapping write is done', async () => {
  let finishFirst: () => void;
  vi.mocked(Preferences.set).mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishFirst = resolve as () => void;
      })
  );
  const first = storeData('keyPair', { a: 1 });
  await vi.waitFor(() => expect(Preferences.set).toHaveBeenCalledOnce());
  await storeData('walletInfo', { a: 1 });
  expect(getSigningContextRevision()).toBeNull();
  finishFirst!();
  await first;
  expect(getSigningContextRevision()).not.toBeNull();
});

it('does not count reads or other settings', async () => {
  await storeData('walletInfo', { address0: 'Q' });
  const before = getSigningContextRevision();
  await getData('walletInfo');
  await getData('keyPair');
  await storeData('QmyAddress-userSettings', { a: 1 });
  await removeData('something-else');
  await logout(['active-groups-directs']);
  expect(getSigningContextRevision()).toBe(before);
});

it('counts a removal and a logout', async () => {
  const start = getSigningContextRevision();
  await removeData('apiKey');
  const removed = getSigningContextRevision();
  expect(removed).toBeGreaterThan(start!);
  const leaving = logout(['tempPublish-Q', 'keyPair', 'walletInfo']);
  expect(getSigningContextRevision()).toBeNull();
  await leaving;
  expect(getSigningContextRevision()).toBeGreaterThan(removed!);
});

it('leaves no change marked as running after a failed write or removal', async () => {
  const before = getSigningContextRevision();
  vi.mocked(Preferences.set).mockRejectedValueOnce(new Error('storage full'));
  await expect(storeData('apiKey', {})).rejects.toThrow('storage full');
  expect(getSigningContextRevision()).toBeGreaterThan(before!);
  vi.mocked(Preferences.remove).mockRejectedValueOnce(new Error('gone'));
  vi.mocked(SecureStoragePlugin.remove).mockRejectedValueOnce(
    new Error('gone')
  );
  await removeData('apiKey');
  expect(getSigningContextRevision()).not.toBeNull();
});
