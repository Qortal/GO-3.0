import { act, renderHook, waitFor } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  settingsLocalLastUpdatedAtom,
  sortablePinnedAppsAtom,
  userInfoAtom,
} from '../../atoms/global';
import { APP_BOOKMARKS_STORAGE_KEY } from '../Apps/AppBookmarks/bookmarkStorage';
import { launcherEditsAtom } from '../Apps/AppsLauncher/launcherQdnSync';
import { useTopBarPin } from './useTopBarPin';
import type { OpenTab } from './useOpenTabs';

// Saved in the background, encrypted: that would end after the test did.
vi.mock('./mobileTabOrganization', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./mobileTabOrganization')>()),
  saveMobileTabOrganization: async () => {},
}));

const setup = (
  tab: OpenTab | null,
  url: string,
  pinned: any[] = [{ name: 'Q-Tube', service: 'APP' }]
) => {
  const store = createStore();
  store.set(sortablePinnedAppsAtom, pinned);
  store.set(settingsLocalLastUpdatedAtom, 0);
  store.set(userInfoAtom, { address: 'QAlice', name: 'Alice' });
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const hook = renderHook(
    ({ t, u }: { t: OpenTab | null; u: string }) => useTopBarPin(t, u),
    { wrapper, initialProps: { t: tab, u: url } }
  );
  return { store, hook };
};

const savedPins = () =>
  JSON.parse(localStorage.getItem('ext_saved_settings') || '{}')
    .sortablePinnedApps;

afterEach(() => {
  localStorage.clear();
  vi.unstubAllGlobals();
});

/** The account's bookmarks: Q-Tube and a page of Q-Blog, each in a folder. */
const withFolders = () => {
  const bookmark = (id: string, appName: string, path: string) => ({
    id,
    name: appName,
    service: 'APP',
    appName,
    path,
    link: `qortal://APP/${appName}`,
    folderId: id,
    createdAt: 1,
    updatedAt: 1,
  });
  const kept: Record<string, unknown> = {
    [APP_BOOKMARKS_STORAGE_KEY]: {
      QAlice: {
        folders: [
          { id: 'media', name: 'Media', createdAt: 1, updatedAt: 1 },
          { id: 'reading', name: 'Reading', createdAt: 1, updatedAt: 1 },
        ],
        bookmarks: [
          bookmark('media', 'Q-Tube', ''),
          bookmark('reading', 'Q-Blog', 'post/1'),
        ],
        updatedAt: 1,
      },
    },
  };
  vi.stubGlobal('appStorage', {
    get: async (key: string) => structuredClone(kept[key]),
    set: async (key: string, value: unknown) => {
      kept[key] = structuredClone(value);
    },
    delete: async () => undefined,
  });
  return () =>
    (kept[APP_BOOKMARKS_STORAGE_KEY] as any).QAlice.bookmarks.map(
      (entry: { appName: string }) => entry.appName
    );
};

describe('useTopBarPin', () => {
  it('pins the app on screen, and unpins it again', () => {
    const tab = { tabId: 't1', name: 'Q-Blog', service: 'APP' };
    const { store, hook } = setup(tab, 'qortal://APP/Q-Blog/post/1');
    expect(hook.result.current?.pinned).toBe(false);

    act(() => hook.result.current!.toggle());
    expect(store.get(sortablePinnedAppsAtom)).toEqual([
      { name: 'Q-Tube', service: 'APP' },
      { name: 'Q-Blog', service: 'APP' },
    ]);
    expect(savedPins()).toEqual(store.get(sortablePinnedAppsAtom));
    // Counts as a change to offer to save to QDN.
    expect(store.get(settingsLocalLastUpdatedAtom)).toBeGreaterThan(0);
    expect(hook.result.current?.pinned).toBe(true);

    act(() => hook.result.current!.toggle());
    expect(store.get(sortablePinnedAppsAtom)).toEqual([
      { name: 'Q-Tube', service: 'APP' },
    ]);
    expect(hook.result.current?.pinned).toBe(false);
  });

  it('counts each pin and unpin as a launcher change, to offer a save', () => {
    const tab = { tabId: 't1', name: 'Q-Blog', service: 'APP' };
    const { store, hook } = setup(tab, 'qortal://APP/Q-Blog');
    expect(store.get(launcherEditsAtom).count).toBe(0);

    act(() => hook.result.current!.toggle());
    expect(store.get(launcherEditsAtom)).toEqual({
      address: 'QAlice',
      count: 1,
    });
    act(() => hook.result.current!.toggle());
    expect(store.get(launcherEditsAtom)).toEqual({
      address: 'QAlice',
      count: 2,
    });
  });

  it('knows a pinned app whatever the case of its name', () => {
    const tab = { tabId: 't1', name: 'q-tube', service: 'app' };
    const { hook } = setup(tab, 'qortal://APP/q-tube');
    expect(hook.result.current?.pinned).toBe(true);
  });

  it('pins the website a link inside the tab went to', () => {
    const tab = { tabId: 't1', name: 'Q-Blog', service: 'APP' };
    const { store, hook } = setup(tab, 'qortal://WEBSITE/My%20Site/about');

    act(() => hook.result.current!.toggle());
    expect(store.get(sortablePinnedAppsAtom)).toContainEqual({
      name: 'My Site',
      service: 'WEBSITE',
    });
  });

  it('pins a private app as its tab says', () => {
    const tab = {
      tabId: 't1',
      name: 'Secret',
      service: 'APP',
      isPrivate: true,
      privateAppProperties: {
        name: 'Alice',
        service: 'DOCUMENT',
        identifier: 'private-app-1',
        groupId: 7,
        appName: 'Secret',
      },
    };
    const { store, hook } = setup(tab, 'qortal://DOCUMENT/Alice');

    act(() => hook.result.current!.toggle());
    const pins = store.get(sortablePinnedAppsAtom);
    const added = pins[pins.length - 1];
    expect(added).toMatchObject({
      isPrivate: true,
      privateAppProperties: {
        name: 'Alice',
        service: 'DOCUMENT',
        identifier: 'private-app-1',
        groupId: 7,
      },
    });
    expect(hook.result.current?.pinned).toBe(true);
  });

  it('has nothing to pin without a tab or on a GO page of its own', () => {
    expect(setup(null, '').hook.result.current).toBeNull();
    expect(
      setup({ tabId: 'w', internal: 'wallets' }, 'qortal://wallets').hook.result
        .current
    ).toBeNull();
  });

  it('knows the folder an app is in, and takes it out of it with its pin', async () => {
    const bookmarked = withFolders();
    const tab = { tabId: 't1', name: 'Q-Tube', service: 'APP' };
    const { store, hook } = setup(tab, 'qortal://APP/Q-Tube/channel/x');
    await waitFor(() =>
      expect(hook.result.current?.folder).toEqual({
        id: 'media',
        name: 'Media',
      })
    );
    expect(hook.result.current?.pinned).toBe(true);

    act(() => hook.result.current!.toggle());
    expect(hook.result.current).toMatchObject({ folder: null, pinned: false });
    expect(store.get(sortablePinnedAppsAtom)).toEqual([]);
    expect(store.get(launcherEditsAtom).count).toBe(1);
    await waitFor(() => expect(bookmarked()).toEqual(['Q-Blog']));

    act(() => hook.result.current!.toggle());
    expect(hook.result.current).toMatchObject({ folder: null, pinned: true });
  });

  it('counts an app that only stands in a folder as pinned', async () => {
    withFolders();
    const tab = { tabId: 't1', name: 'Q-Tube', service: 'APP' };
    const { hook } = setup(tab, 'qortal://APP/Q-Tube', []);
    await waitFor(() => expect(hook.result.current?.folder).toBeTruthy());
    expect(hook.result.current?.pinned).toBe(true);
  });

  it('knows the folder of a bookmarked page, only on that page', async () => {
    const bookmarked = withFolders();
    const tab = { tabId: 't1', name: 'Q-Blog', service: 'APP' };
    const { hook } = setup(tab, 'qortal://APP/Q-Blog/post/1', []);
    await waitFor(() =>
      expect(hook.result.current?.folder?.name).toBe('Reading')
    );
    // The page is there, the app is not pinned.
    expect(hook.result.current?.pinned).toBe(false);
    act(() => hook.result.current!.toggle());
    expect(hook.result.current?.pinned).toBe(true);
    expect(bookmarked()).toContain('Q-Blog');

    hook.rerender({ t: tab, u: 'qortal://APP/Q-Blog/post/2' });
    expect(hook.result.current?.folder).toBeNull();
  });

  it('follows the tab on screen', () => {
    const { hook } = setup(
      { tabId: 't1', name: 'Q-Tube', service: 'APP' },
      'qortal://APP/Q-Tube'
    );
    expect(hook.result.current?.pinned).toBe(true);
    hook.rerender({
      t: { tabId: 't2', name: 'Q-Mail', service: 'APP' },
      u: 'qortal://APP/Q-Mail',
    });
    expect(hook.result.current?.pinned).toBe(false);
  });
});
