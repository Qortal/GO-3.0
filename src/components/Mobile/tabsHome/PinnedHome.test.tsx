import React from 'react';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { Provider, createStore } from 'jotai';

const prefs = vi.hoisted(() => new Map<string, unknown>());

vi.mock('../../../utils/chromeStorage', () => ({
  getData: vi.fn(async (key: string) =>
    prefs.has(key) ? structuredClone(prefs.get(key)) : null
  ),
  storeData: vi.fn(async (key: string, value: unknown) => {
    prefs.set(key, structuredClone(value));
    return 'Data saved successfully';
  }),
}));
vi.mock('../../Chat/MessageDisplay', () => ({ extractComponents: vi.fn() }));
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string) => key,
  }),
}));

import {
  isUsingImportExportSettingsAtom,
  settingsQDNLastUpdatedAtom,
  sortablePinnedAppsAtom,
  userInfoAtom,
} from '../../../atoms/global';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../../utils/events';
import { handleSetGlobalApikey } from '../../../utils/globalApi';
import { setPinnedAppsAccount } from '../../../utils/pinnedAppsStorage';
import { APP_BOOKMARKS_STORAGE_KEY } from '../../Apps/AppBookmarks/bookmarkStorage';
import { saveLauncherView } from '../../Apps/AppsLauncher/launcherItems';
import { savedAppsStateAtom } from '../../Apps/AppsLauncher/savedAppsSync';
import {
  layoutSheetOpenAtom,
  privateAppToUpdateAtom,
} from '../appsTopBar/appsTopBarState';
import { goDevModeEnabledAtom } from '../devMode/devModeApp';
import { goBookmarksStateAtom } from '../goLauncher/goLauncherStore';
import { FOLDER_TO_OPEN_MS, folderToOpenAtom } from './folderToOpen';
import { PinnedHome } from './PinnedHome';

const ADDRESS = 'QPhone';
const bookmarkStore = new Map<string, unknown>();

const tileKeys = () =>
  Array.from(document.querySelectorAll('[data-home-tile]')).map((tile) =>
    tile.getAttribute('data-home-tile')
  );

/** QDN holds a layout with one pinned app. */
const savedLayout = {
  address: ADDRESS,
  status: 'read' as const,
  saved: {
    pins: [{ name: 'Q-Mail', service: 'APP' }],
    data: { folders: [], bookmarks: [] },
    order: [],
  } as never,
  hasCopy: true,
};

const renderPinned = async (scrollParent: HTMLElement | null = null) => {
  bookmarkStore.set(APP_BOOKMARKS_STORAGE_KEY, {
    [ADDRESS]: {
      folders: [{ id: 'f1', name: 'Media', createdAt: 1, updatedAt: 1 }],
      bookmarks: [
        {
          id: 'b1',
          name: 'Q-Tube',
          service: 'APP',
          appName: 'Q-Tube',
          path: '',
          link: 'qortal://APP/Q-Tube',
          folderId: 'f1',
          createdAt: 1,
          updatedAt: 1,
        },
        {
          id: 'b2',
          name: 'Posts',
          service: 'APP',
          appName: 'Q-Blog',
          path: 'posts',
          link: 'qortal://APP/Q-Blog/posts',
          folderId: null,
          createdAt: 1,
          updatedAt: 1,
        },
      ],
      updatedAt: 1,
    },
  });
  // As Hub left it: the folder first, the bookmark after Q-Mail.
  saveLauncherView(ADDRESS, {
    order: ['folder:f1', 'APP-Q-Mail', 'bookmark:b2'],
    openFolders: [],
  });
  const store = createStore();
  store.set(userInfoAtom, { address: ADDRESS, name: 'alice' });
  store.set(isUsingImportExportSettingsAtom, false as never);
  store.set(settingsQDNLastUpdatedAtom, 10 as never);
  // QDN's settings were read and hold no saved apps yet.
  store.set(savedAppsStateAtom, {
    address: ADDRESS,
    status: 'read',
    saved: { pins: [], data: { folders: [], bookmarks: [] }, order: [] },
    hasCopy: false,
  });
  store.set(sortablePinnedAppsAtom, [
    { name: 'Q-Tube', service: 'APP' },
    { name: 'Q-Mail', service: 'APP' },
    { name: 'Q-Wallets', service: 'APP' },
  ]);
  render(
    <Provider store={store}>
      <ThemeProvider theme={createTheme()}>
        <PinnedHome
          isVisible
          onBrowseApps={vi.fn()}
          scrollParent={scrollParent}
        />
      </ThemeProvider>
    </Provider>
  );
  await waitFor(() => expect(tileKeys().length).toBeGreaterThan(0));
  // Ready once the phone's own store was read too: long presses work then.
  await waitFor(() =>
    expect(
      (prefs.get(`hub_mobile_tab_org_${ADDRESS}`) as any)?.movedToBookmarks
    ).toBe(true)
  );
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });
  return store;
};

/** A long press that is let go without moving: the tile's menu. */
const longPress = async (element: Element) => {
  fireEvent.mouseDown(element, { button: 0, clientX: 10, clientY: 10 });
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 430));
  });
  fireEvent.mouseUp(window, { clientX: 10, clientY: 10 });
};

beforeAll(() => {
  globalThis.ResizeObserver ??= class {
    observe() {}
    unobserve() {}
    disconnect() {}
  } as unknown as typeof ResizeObserver;
});

beforeEach(() => {
  prefs.clear();
  bookmarkStore.clear();
  localStorage.clear();
  setPinnedAppsAccount(ADDRESS);
  vi.stubGlobal('appStorage', {
    get: async (key: string) => structuredClone(bookmarkStore.get(key)),
    set: async (key: string, value: unknown) => {
      bookmarkStore.set(key, structuredClone(value));
    },
    delete: async () => undefined,
  });
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360);
});
afterEach(() => {
  setPinnedAppsAccount(null);
  handleSetGlobalApikey(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const isFolderOpen = () =>
  !!document.querySelector('[aria-label="core:tabs_home.close_folder"]');

describe('PinnedHome', () => {
  it('opens the folder it came on screen for, once', async () => {
    // Without its animation, which jsdom has none of.
    vi.stubGlobal('matchMedia', () => ({
      matches: true,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
    }));
    const store = await renderPinned();
    expect(isFolderOpen()).toBe(false);

    act(() => store.set(folderToOpenAtom, { id: 'f1', at: Date.now() }));
    expect(isFolderOpen()).toBe(true);
    expect(store.get(folderToOpenAtom)).toBeNull();
  });

  it('leaves a folder closed that was asked for long ago, or is gone', async () => {
    const store = await renderPinned();
    for (const asked of [
      { id: 'f1', at: Date.now() - FOLDER_TO_OPEN_MS - 1 },
      { id: 'gone', at: Date.now() },
    ]) {
      act(() => store.set(folderToOpenAtom, asked));
      expect(isFolderOpen()).toBe(false);
      expect(store.get(folderToOpenAtom)).toBeNull();
    }
  });

  it("shows the desktop Hub's launcher: apps, bookmarks and folders in its order", async () => {
    await renderPinned();

    // Q-Tube is in the folder, so it shows there, not in the row.
    expect(tileKeys()).toEqual([
      'folder:f1',
      'APP-Q-Mail',
      'bookmark:b2',
      'APP-Q-Wallets',
    ]);
    const bookmarkTile = document.querySelector(
      '[data-home-tile="bookmark:b2"]'
    )!;
    expect(bookmarkTile.textContent).toContain('Posts');
    expect(
      bookmarkTile.querySelector('[data-testid="BookmarkIcon"]')
    ).not.toBeNull();
  });

  it('opens a bookmark at its page', async () => {
    await renderPinned();
    const opened: unknown[] = [];
    const listen = (event: CustomEvent) => opened.push(event.detail?.data);
    subscribeToEvent('addTab', listen);

    fireEvent.click(screen.getByRole('button', { name: 'Posts' }));
    unsubscribeFromEvent('addTab', listen);

    expect(opened).toEqual([
      expect.objectContaining({ name: 'Q-Blog', path: 'posts' }),
    ]);
  });

  it('unpins an app from its long-press menu and offers to save that', async () => {
    const store = await renderPinned();

    await longPress(
      document.querySelector('[data-home-tile="APP-Q-Wallets"] .go-lift')!
    );
    fireEvent.click(await screen.findByText('core:action.unpin_app'));

    await waitFor(() => expect(tileKeys()).not.toContain('APP-Q-Wallets'));
    expect(store.get(sortablePinnedAppsAtom)).toEqual([
      { name: 'Q-Tube', service: 'APP' },
      { name: 'Q-Mail', service: 'APP' },
    ]);
    expect(await screen.findByText('core:launcher.save_title')).toBeVisible();
  });

  describe('the menu of a private app', () => {
    const privatePin = (name: string) => ({
      isPreview: true,
      isPrivate: true,
      privateAppProperties: {
        appName: 'Notes',
        groupId: 42,
        identifier: 'q-notes',
        name,
        service: 'DOCUMENT',
      },
    });
    const openMenu = async (pin: unknown) => {
      const store = await renderPinned();
      act(() => store.set(sortablePinnedAppsAtom, [pin] as never));
      await waitFor(() => expect(screen.getByText('Notes')).toBeVisible());
      await longPress(
        screen.getByText('Notes').closest('.go-lift') ??
          document.querySelector('[data-home-tile*="q-notes"] .go-lift')!
      );
      await screen.findByText('core:action.unpin_app');
      return store;
    };

    it('leads to publishing a new version of an own one', async () => {
      const store = await openMenu(privatePin('alice'));
      fireEvent.click(screen.getByText('core:developer.update'));
      expect(store.get(privateAppToUpdateAtom)).toEqual({
        groupId: 42,
        identifier: 'q-notes',
        name: 'alice',
        service: 'DOCUMENT',
      });
    });

    it("does so for the account's other names, and for nobody else's", async () => {
      handleSetGlobalApikey({ url: 'http://127.0.0.1:12391', apikey: '' });
      const fetchNames = vi.fn(async (_url: string) => ({
        ok: true,
        json: async () => [{ name: 'alice' }, { name: 'alice-work' }],
      }));
      vi.stubGlobal('fetch', fetchNames);
      const store = await openMenu(privatePin('alice-work'));
      expect(
        await screen.findByText('core:developer.update')
      ).toBeInTheDocument();
      expect(fetchNames.mock.calls.map(([url]) => url)).toContain(
        `http://127.0.0.1:12391/names/address/${ADDRESS}?limit=0`
      );
      fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

      act(() =>
        store.set(sortablePinnedAppsAtom, [privatePin('carol')] as never)
      );
      await longPress(
        document.querySelector('[data-home-tile*="carol"] .go-lift')!
      );
      await screen.findByText('core:action.unpin_app');
      await waitFor(() => expect(fetchNames.mock.calls.length).toBe(2));
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
      expect(screen.queryByText('core:developer.update')).toBeNull();
    });
  });

  it('offers to save only once the pinned apps came into view', async () => {
    let report: (shown: boolean) => void = () => undefined;
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: (entries: unknown[]) => void) {
          report = (isIntersecting) =>
            act(() => callback([{ isIntersecting }]));
        }
        observe() {}
        disconnect() {}
      }
    );
    try {
      // The library's scroller, in the library's own box.
      const library = document.createElement('div');
      const scroller = library.appendChild(document.createElement('div'));
      document.body.appendChild(library);
      const store = await renderPinned(scroller);
      act(() => {
        store.set(sortablePinnedAppsAtom, [{ name: 'Q-Mail', service: 'APP' }]);
      });
      // The open tabs fill the screen.
      report(false);
      expect(screen.queryByText('core:launcher.save_title')).toBeNull();

      report(true);
      const card = await screen.findByText('core:launcher.save_title');
      expect(library).toContainElement(card);
      expect(scroller).not.toContainElement(card);
      library.remove();
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('moves a bookmark into a folder from its menu', async () => {
    await renderPinned();

    await longPress(
      document.querySelector('[data-home-tile="bookmark:b2"] .go-lift')!
    );
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Media' }));

    await waitFor(() => expect(tileKeys()).not.toContain('bookmark:b2'));
    await waitFor(() => {
      const stored = (
        bookmarkStore.get(APP_BOOKMARKS_STORAGE_KEY) as Record<string, any>
      )[ADDRESS];
      expect(
        stored.bookmarks.find((entry: { id: string }) => entry.id === 'b2')
          .folderId
      ).toBe('f1');
    });
  });

  it('has no row of buttons under the tiles', async () => {
    const store = await renderPinned();
    act(() => {
      store.set(goDevModeEnabledAtom, true);
      store.set(savedAppsStateAtom, savedLayout);
    });
    // The offer to save this phone's layout, which shows now, has its own.
    fireEvent.click(await screen.findByText('core:launcher.save_later'));
    await waitFor(() =>
      expect(screen.queryByText('core:launcher.save_title')).toBeNull()
    );
    expect(
      screen
        .queryAllByRole('button')
        .filter((button) => !button.closest('[data-home-tile]'))
    ).toEqual([]);
  });

  it('opens the sheet from the empty page, once QDN holds a layout', async () => {
    const store = await renderPinned();
    // Nothing pinned: no apps, no folders, no bookmarks.
    act(() => {
      store.set(sortablePinnedAppsAtom, []);
      store.set(goBookmarksStateAtom, {
        address: ADDRESS,
        data: { folders: [], bookmarks: [] },
        ready: true,
      } as never);
    });
    await screen.findByText('core:tabs_home.empty_hint');
    act(() => {
      store.set(savedAppsStateAtom, savedLayout);
    });
    const [button] = await screen.findAllByRole('button', {
      name: 'core:launcher.restore',
    });
    fireEvent.click(button);
    expect(store.get(layoutSheetOpenAtom)).toBe(true);
  });

  describe('open tabs', () => {
    const showTabs = (tabs: Record<string, unknown>[]) => {
      act(() => {
        executeEvent('setTabsToNav', { data: { tabs, selectedTab: null } });
      });
    };

    it('has no cards of them: those are over it', async () => {
      await renderPinned();
      showTabs([
        { tabId: 'a', service: 'APP', name: 'Q-Tube' },
        { tabId: 'b', service: 'APP', name: 'Q-Shop' },
      ]);

      expect(document.querySelector('[data-open-tab]')).toBeNull();
      expect(screen.queryByText('core:tabs_home.close_all')).toBeNull();
      expect(screen.queryByLabelText('core:tabs_home.close_tab')).toBeNull();
      expect(screen.getByText('core:tabs.pinned')).toBeInTheDocument();
    });
  });
});
