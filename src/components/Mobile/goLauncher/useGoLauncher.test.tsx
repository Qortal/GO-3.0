import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { createStore, Provider, useAtomValue } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// What the app reads at sign-in, for real: this phone's own saved apps, the
// ones saved on QDN, and the move of the old Tabs folders. Only the phone's
// storage and the answer from QDN are stand-ins.
const phone = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../../../utils/platform', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  isGoApp: () => true,
}));
vi.mock('../../../utils/chromeStorage', () => ({
  getData: vi.fn(async (key: string) =>
    phone.has(key) ? structuredClone(phone.get(key)) : null
  ),
  storeData: vi.fn(async (key: string, value: unknown) => {
    phone.set(key, structuredClone(value));
    return 'ok';
  }),
}));
vi.mock('../../Chat/MessageDisplay', () => ({ extractComponents: vi.fn() }));
vi.mock('../../../hooks/qdnSavedSettings', () => ({
  getExtSavedSettingsRecord: vi.fn(async () => ({
    hasPublishRecord: true,
    timestamp: Date.now() - 3_600_000,
  })),
  getExtSavedSettings: vi.fn(async () => ({
    sortablePinnedApps: [
      { name: 'Q-Blog', service: 'APP' },
      { name: 'Q-Shop', service: 'APP' },
    ],
  })),
}));

import { sortablePinnedAppsAtom, userInfoAtom } from '../../../atoms/global';
import { useQortalGetSaveSettings } from '../../../hooks/useQortalGetSaveSettings';
import { useRetrieveDataLocalStorage } from '../../../hooks/useRetrieveDataLocalStorage';
import { mobileTabOrganizationStateAtom } from '../mobileTabOrganizationStore';
import { resetGoSavedAppsStorage } from './goSavedAppsStorage';
import { useGoLauncher } from './useGoLauncher';

/** A Tabs folder from before, holding Q-Tube, which isn't pinned. */
const OLD_TABS = {
  folders: [
    {
      id: 'folder_1',
      name: 'Library',
      order: 0,
      row: 1,
      size: 'small',
      tabKeys: ['APP|Q-Tube'],
    },
  ],
  tabOverrides: {},
  tabFolderMap: { 'APP|Q-Tube': 'folder_1' },
  savedTabs: {
    'APP|Q-Tube': { service: 'APP', name: 'Q-Tube', label: 'Q-Tube' },
  },
  folderRowCount: 2,
};

const useSignedInApp = () => {
  const userInfo = useAtomValue(userInfoAtom);
  useRetrieveDataLocalStorage(userInfo?.address);
  useQortalGetSaveSettings(userInfo?.name, true, userInfo?.address);
  useGoLauncher();
};

let store: ReturnType<typeof createStore>;
const signIn = async (address: string) => {
  phone.set(`hub_mobile_tab_org_${address}`, OLD_TABS);
  localStorage.setItem(
    `ext_saved_settings:${address}`,
    JSON.stringify({
      sortablePinnedApps: [{ name: 'Q-Mail', service: 'APP' }],
      timestamp: Date.now() - 7_200_000,
    })
  );
  renderHook(() => useSignedInApp(), {
    wrapper: ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    ),
  });
  // The wallet's own part of the account info; the node hasn't answered.
  act(() => store.set(userInfoAtom, { address, nameKnown: false }));
  await waitFor(() =>
    expect(
      store.get(mobileTabOrganizationStateAtom).organization
    ).toMatchObject({ movedToBookmarks: true })
  );
};
const pins = () =>
  (store.get(sortablePinnedAppsAtom) as { name: string }[]).map(
    (app) => app.name
  );

describe('pins from the old Tabs folders', () => {
  beforeEach(() => {
    phone.clear();
    localStorage.clear();
    resetGoSavedAppsStorage();
    store = createStore();
  });
  afterEach(cleanup);

  it('wait for the pins saved on QDN while the name is not known yet', async () => {
    const address = 'QaccountWithName';
    await signIn(address);
    expect(pins()).toEqual(['Q-Mail']);

    act(() => store.set(userInfoAtom, { address, name: 'alice' }));
    await waitFor(() => expect(pins()).toContain('Q-Tube'));
    expect(pins()).toEqual(expect.arrayContaining(['Q-Blog', 'Q-Shop']));
  });

  it('join at once when the node says the account has no name', async () => {
    const address = 'QaccountWithoutName';
    await signIn(address);
    expect(pins()).toEqual(['Q-Mail']);

    act(() => store.set(userInfoAtom, { address, name: '' }));
    await waitFor(() => expect(pins()).toEqual(['Q-Mail', 'Q-Tube']));
  });
});
