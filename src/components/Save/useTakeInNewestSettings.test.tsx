import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';

const qdn = vi.hoisted(() => ({
  record: { hasPublishRecord: true, timestamp: 500 },
  settings: { sortablePinnedApps: [] } as unknown,
  read: 0,
}));
const apps = vi.hoisted(() => ({
  base: null as { updated: number | null } | null,
  takeIn: vi.fn(),
}));

vi.mock('../../hooks/qdnSavedSettings', () => ({
  getExtSavedSettingsRecord: async () => qdn.record,
  getExtSavedSettings: async () => {
    qdn.read += 1;
    return qdn.settings;
  },
}));
vi.mock('../Apps/AppsLauncher/savedAppsSync', () => ({
  useSavedAppsSync: () => ({
    readBase: async () => apps.base,
    takeIn: apps.takeIn,
  }),
}));

import { settingsQDNLastUpdatedAtom } from '../../atoms/global';
import {
  forgetSettingsCopies,
  rememberSettingsCopy,
} from '../../hooks/qdnSettingsCopy';
import { setPinnedAppsAccount } from '../../utils/pinnedAppsStorage';
import { useTakeInNewestSettings } from './useTakeInNewestSettings';

const ADDRESS = 'Qaddress';

const setUp = () => {
  const store = createStore();
  const { result } = renderHook(
    () => useTakeInNewestSettings(ADDRESS, 'simon'),
    { wrapper: ({ children }) => <Provider store={store}>{children}</Provider> }
  );
  const run = async () => {
    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current();
    });
    return outcome;
  };
  return { store, run };
};

beforeEach(() => {
  forgetSettingsCopies();
  setPinnedAppsAccount(ADDRESS);
  qdn.record = { hasPublishRecord: true, timestamp: 500 };
  qdn.settings = { sortablePinnedApps: [] };
  qdn.read = 0;
  apps.base = { updated: 100 };
  apps.takeIn.mockReset();
  apps.takeIn.mockResolvedValue({});
  rememberSettingsCopy(ADDRESS, { settings: {} as never, updated: 100 });
});

describe('reading the settings on QDN again', () => {
  it('takes in newer ones, with their time', async () => {
    const { store, run } = setUp();
    expect(await run()).toBe('read');
    expect(apps.takeIn).toHaveBeenCalledExactlyOnceWith(ADDRESS, {
      settings: qdn.settings,
      updated: 500,
    });
    expect(store.get(settingsQDNLastUpdatedAtom)).toBe(500);
  });

  it('leaves the ones known already alone, and older ones', async () => {
    const { run } = setUp();
    for (const timestamp of [100, 60]) {
      qdn.record = { hasPublishRecord: true, timestamp };
      expect(await run()).toBe('read');
    }
    expect(qdn.read).toBe(0);
    expect(apps.takeIn).not.toHaveBeenCalled();
  });

  it('says when the node lists none', async () => {
    qdn.record = { hasPublishRecord: false, timestamp: 0 };
    const { run } = setUp();
    expect(await run()).toBe('not-listed');
    expect(apps.takeIn).not.toHaveBeenCalled();
  });

  it("does not show another account's time after an account switch", async () => {
    const { store, run } = setUp();
    const before = store.get(settingsQDNLastUpdatedAtom);
    setPinnedAppsAccount('Qother');
    await run();
    expect(store.get(settingsQDNLastUpdatedAtom)).toBe(before);
  });

  it('throws when they cannot be read or taken in', async () => {
    const { run } = setUp();
    apps.takeIn.mockResolvedValueOnce(null);
    await expect(run()).rejects.toThrow();
    forgetSettingsCopies();
    qdn.settings = null;
    await expect(run()).rejects.toThrow();
  });
});
