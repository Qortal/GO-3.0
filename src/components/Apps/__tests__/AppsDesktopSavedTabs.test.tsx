import { ThemeProvider } from '@mui/material/styles';
import { act, render, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { forwardRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NODE = 'http://127.0.0.1:12391';

vi.mock('../../../App', () => ({ getBaseApiReact: () => NODE }));
vi.mock('../../../atoms/global', async () => {
  const { atom } = await import('jotai');
  return {
    isNewTabWindowAtom: atom(false),
    navigationControllerAtom: atom({}),
    rawWalletAtom: atom(null),
    userInfoAtom: atom(null),
  };
});
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'en' }, t: (k: string) => k }),
}));
// The phone's storage; the saved tabs and open counts are the real ones.
const storage = vi.hoisted(() => ({
  data: new Map<string, unknown>(),
  // Answers wait here while a test holds the storage back.
  held: null as Array<() => void> | null,
}));
vi.mock('../../../utils/chromeStorage', () => ({
  getData: vi.fn(async (key: string) => {
    if (storage.held) {
      await new Promise<void>((resolve) => storage.held!.push(resolve));
    }
    return structuredClone(storage.data.get(key)) ?? null;
  }),
  storeData: vi.fn(async (key: string, value: unknown) => {
    storage.data.set(key, structuredClone(value));
  }),
}));
vi.mock('../AppsHomeDesktop', () => ({ AppsHomeDesktop: () => null }));
vi.mock('../AppsDevModeHome', () => ({ AppsDevModeHome: () => null }));
vi.mock('../AppInfo', () => ({ AppInfo: () => null }));
vi.mock('../AppPublish', () => ({ AppPublish: () => null }));
vi.mock('../AppsLibraryDesktop', () => ({ AppsLibraryDesktop: () => null }));
vi.mock('../AppsCategoryDesktop', () => ({ AppsCategoryDesktop: () => null }));
vi.mock('../TabComponent', () => ({ default: () => null }));
vi.mock('../AppViewerContainer', () => ({
  default: forwardRef<
    HTMLDivElement,
    { app: Record<string, unknown>; hide: boolean; isSelected: boolean }
  >(({ app, hide, isSelected }, ref) => (
    <div
      data-testid="app-viewer"
      data-name={String(app?.name)}
      data-shown={String(isSelected && !hide)}
      ref={ref}
    />
  )),
}));
vi.mock('../appNodeStatus', () => ({
  invalidateAppNodeStatuses: vi.fn(),
  watchAppNodeStatus: vi.fn(),
}));
vi.mock('../../../hooks/useAppRatings', () => ({
  RatingsCacheInitializer: () => null,
  useAppRatings: () => ({ refreshRatings: vi.fn() }),
}));
const openPrivateApp = vi.hoisted(() => vi.fn());
vi.mock('../../../hooks/useHandlePrivateApps', () => ({
  useHandlePrivateApps: () => ({ openApp: openPrivateApp }),
}));
vi.mock('../../../qortal/qortal-requests', () => ({
  clearSessionPermissionsByTabId: vi.fn(),
}));
vi.mock('../../Chat/MessageDisplay', () => ({
  extractComponents: vi.fn(() => null),
}));
vi.mock('../../Snackbar/Snackbar', () => ({
  CustomizedSnackbars: () => null,
}));

import { rawWalletAtom, userInfoAtom } from '../../../atoms/global';
import { clearSessionPermissionsByTabId } from '../../../qortal/qortal-requests';
import { lightTheme } from '../../../styles/theme-light';
import { subscribeToEvent, unsubscribeFromEvent } from '../../../utils/events';
import { openOrSelectTab, type OpenTab } from '../../Mobile/useOpenTabs';
import { AppsDesktop } from '../AppsDesktop';

const ALICE = 'QAlice';
const BOB = 'QBob';

const Harness = () => {
  const [mode, setMode] = useState('home');
  const [devMode, setDevMode] = useState('home');
  const [desktopViewMode, setDesktopViewMode] = useState('home');
  return (
    <ThemeProvider theme={lightTheme}>
      <AppsDesktop
        desktopViewMode={desktopViewMode}
        devMode={devMode}
        mode={mode}
        setDesktopViewMode={setDesktopViewMode}
        setDevMode={setDevMode}
        setMode={setMode}
        show={desktopViewMode !== 'home'}
      />
    </ThemeProvider>
  );
};

type Nav = { tabs: OpenTab[]; selectedTab: OpenTab | null };

let store: ReturnType<typeof createStore>;
let narrow = true;
const widthListeners = new Set<() => void>();
/** A phone turned sideways can be as wide as a small computer screen. */
const turnPhone = async (upright: boolean) => {
  narrow = upright;
  act(() => widthListeners.forEach((listener) => listener()));
  await settle();
};
let nav: Nav | null;
const recordNav = (e: CustomEvent) => {
  nav = e.detail?.data;
};

// React renders when an act ends: a read, what it shows and what that saves
// or tells the shell take one each.
const settle = async () => {
  for (let round = 0; round < 4; round += 1) {
    await act(async () => {
      await vi.advanceTimersByTimeAsync(500);
    });
  }
};

const fire = async (type: string, data: unknown) => {
  act(() => {
    document.dispatchEvent(new CustomEvent(type, { detail: { data } }));
  });
  await settle();
};

/** An open tab of a public app, as a list saved earlier holds it. */
const savedTab = (name: string, more: Record<string, unknown> = {}) => ({
  tabId: `${name}-tab`,
  service: 'APP',
  name,
  label: name,
  ...more,
});

const tabsKey = (address: string) => `hub_mobile_open_tabs_${address}`;

const saveTabs = (address: string, ...tabs: { tabId: string }[]) =>
  storage.data.set(tabsKey(address), {
    tabs,
    selectedTabId: null,
    viewerTabOrder: tabs.map((tab) => tab.tabId),
  });

const savedNames = (address: string) =>
  (storage.data.get(tabsKey(address)) as Nav | undefined)?.tabs.map(
    (tab) => tab.name
  );

const openNames = () => nav?.tabs.map((tab) => tab.name);

const shownApps = () =>
  screen
    .queryAllByTestId('app-viewer')
    .filter((el) => el.getAttribute('data-shown') === 'true')
    .map((el) => el.getAttribute('data-name'));

/** The shell opens once the wallet is unlocked, with what is known then. */
const unlock = async (
  walletAddress: string | null,
  infoAddress: string | null
) => {
  store.set(
    rawWalletAtom,
    (walletAddress ? { address0: walletAddress } : null) as never
  );
  store.set(
    userInfoAtom,
    (infoAddress ? { address: infoAddress } : null) as never
  );
  const view = render(
    <Provider store={store}>
      <Harness />
    </Provider>
  );
  await settle();
  return view;
};

/** The node's account info arrives. */
const accountInfo = async (address: string) => {
  act(() => store.set(userInfoAtom, { address } as never));
  await settle();
};

beforeEach(() => {
  vi.useFakeTimers();
  storage.data.clear();
  storage.held = null;
  nav = null;
  openPrivateApp.mockClear();
  vi.mocked(clearSessionPermissionsByTabId).mockClear();
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ ok: false, json: async () => [] }))
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  // AppsDesktop's phone test is theme.breakpoints.down('md').
  narrow = true;
  widthListeners.clear();
  vi.stubGlobal('matchMedia', (query: string) => ({
    get matches() {
      return narrow && query.includes('max-width');
    },
    media: query,
    onchange: null,
    addEventListener: (_type: string, listener: () => void) =>
      widthListeners.add(listener),
    removeEventListener: (_type: string, listener: () => void) =>
      widthListeners.delete(listener),
    addListener() {},
    removeListener() {},
    dispatchEvent: () => false,
  }));
  subscribeToEvent('setTabsToNav', recordNav);
  store = createStore();
});

afterEach(() => {
  unsubscribeFromEvent('setTabsToNav', recordNav);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('the open tabs saved per account', () => {
  it("shows the unlocked account's tabs while the account info is still another's", async () => {
    saveTabs(ALICE, savedTab('Alice-App'));
    saveTabs(BOB, savedTab('Bob-App'));

    await unlock(BOB, ALICE);
    expect(openNames()).toEqual(['Bob-App']);
    await accountInfo(BOB);

    expect(openNames()).toEqual(['Bob-App']);
    expect(savedNames(BOB)).toEqual(['Bob-App']);
    expect(savedNames(ALICE)).toEqual(['Alice-App']);
  });

  it('brings the tabs back when the account info comes after the unlock', async () => {
    saveTabs(ALICE, savedTab('Q-Tube'), savedTab('Q-Mail'));

    await unlock(ALICE, null);
    expect(openNames()).toEqual(['Q-Tube', 'Q-Mail']);
    await accountInfo(ALICE);

    expect(openNames()).toEqual(['Q-Tube', 'Q-Mail']);
    expect(savedNames(ALICE)).toEqual(['Q-Tube', 'Q-Mail']);
  });

  it('brings them back after logging out and in again', async () => {
    const { unmount } = await unlock(ALICE, ALICE);
    await fire('addTab', { service: 'APP', name: 'Q-Tube' });
    await fire('addTab', { service: 'WEBSITE', name: 'Q-Site' });
    unmount();

    await unlock(ALICE, null);
    await accountInfo(ALICE);

    expect(openNames()).toEqual(['Q-Tube', 'Q-Site']);
    expect(savedNames(ALICE)).toEqual(['Q-Tube', 'Q-Site']);
  });

  it('a tab brought back starts without what its app was allowed before', async () => {
    saveTabs(ALICE, savedTab('Q-Tube'), savedTab('Q-Mail'));

    await unlock(ALICE, null);

    expect(
      vi.mocked(clearSessionPermissionsByTabId).mock.calls.map(([id]) => id)
    ).toEqual(['Q-Tube-tab', 'Q-Mail-tab']);
  });

  it('waits for the account when only the account info can name it', async () => {
    saveTabs(ALICE, savedTab('Q-Tube'));

    await unlock(null, null);
    expect(savedNames(ALICE)).toEqual(['Q-Tube']);
    await accountInfo(ALICE);

    expect(openNames()).toEqual(['Q-Tube']);
    expect(savedNames(ALICE)).toEqual(['Q-Tube']);
  });

  it('keeps a tab opened before the saved ones are back, on screen too', async () => {
    saveTabs(ALICE, savedTab('Q-Mail'));
    storage.held = [];
    await unlock(ALICE, ALICE);

    await fire('addTab', { service: 'APP', name: 'Q-Tube' });
    expect(savedNames(ALICE)).toEqual(['Q-Mail']);
    const answers = storage.held;
    storage.held = null;
    answers.forEach((answer) => answer());
    await settle();

    expect(openNames()).toEqual(['Q-Mail', 'Q-Tube']);
    expect(nav?.selectedTab?.name).toBe('Q-Tube');
    expect(shownApps()).toEqual(['Q-Tube']);
    expect(savedNames(ALICE)).toEqual(['Q-Mail', 'Q-Tube']);
  });

  it('saves a tab opened while an account without saved tabs is read', async () => {
    storage.held = [];
    await unlock(ALICE, ALICE);
    await fire('addTab', { service: 'APP', name: 'Q-Tube' });
    const answers = storage.held;
    storage.held = null;
    answers.forEach((answer) => answer());
    await settle();

    expect(savedNames(ALICE)).toEqual(['Q-Tube']);
  });

  it("keeps a new tab when the saved ones already fill the phone's limit", async () => {
    saveTabs(
      ALICE,
      ...Array.from({ length: 30 }, (_, index) => savedTab(`App-${index}`))
    );
    storage.held = [];
    await unlock(ALICE, ALICE);
    await fire('addTab', { service: 'APP', name: 'Q-Tube' });
    const answers = storage.held;
    storage.held = null;
    answers.forEach((answer) => answer());
    await settle();

    expect(openNames()).toHaveLength(30);
    expect(openNames()?.[29]).toBe('Q-Tube');
  });

  it('keeps the saved tabs when GO is opened sideways, then turned upright', async () => {
    saveTabs(ALICE, savedTab('Q-Mail'));
    narrow = false;
    await unlock(ALICE, ALICE);
    await fire('addTab', { service: 'APP', name: 'Q-Tube' });
    expect(openNames()).toEqual(['Q-Tube']);

    await turnPhone(true);

    expect(openNames()).toEqual(['Q-Mail', 'Q-Tube']);
    expect(shownApps()).toEqual(['Q-Tube']);
    expect(savedNames(ALICE)).toEqual(['Q-Mail', 'Q-Tube']);
  });

  it("never saves one account's tabs for another when the account changes", async () => {
    saveTabs(ALICE, savedTab('Alice-App'));
    saveTabs(BOB, savedTab('Bob-App'));
    await unlock(ALICE, ALICE);
    await fire('setSelectedTab', nav!.tabs[0]);
    expect(shownApps()).toEqual(['Alice-App']);

    act(() => {
      store.set(rawWalletAtom, { address0: BOB } as never);
    });
    await settle();

    expect(openNames()).toEqual(['Bob-App']);
    expect(nav?.selectedTab).toBeNull();
    expect(shownApps()).toEqual([]);
    expect(savedNames(BOB)).toEqual(['Bob-App']);
    expect(savedNames(ALICE)).toEqual(['Alice-App']);
  });

  it('counts an opened app for the unlocked account', async () => {
    await unlock(BOB, ALICE);
    await fire('addTab', { service: 'APP', name: 'Q-Tube' });

    expect(
      Object.values(
        (storage.data.get(`hub_mobile_app_open_counts_${BOB}`) as object) ?? {}
      )
    ).toEqual([1]);
    expect(storage.data.has(`hub_mobile_app_open_counts_${ALICE}`)).toBe(false);
  });
});

describe('a public tab opened with an identifier', () => {
  const LINKED = { service: 'APP', name: 'Q-Blog', identifier: 'post-1' };

  it('stays open when it is picked again', async () => {
    await unlock(ALICE, ALICE);
    await fire('addTab', LINKED);
    await fire('addTab', { service: 'APP', name: 'Q-Tube' });
    const [linked] = nav!.tabs;

    // The Apps button, then the tab's card in the Apps window.
    await fire('setSelectedTab', linked);
    expect(shownApps()).toEqual(['Q-Blog']);
    await fire('setSelectedTab', nav!.tabs[1]);
    act(() => openOrSelectTab(linked));
    await settle();

    expect(shownApps()).toEqual(['Q-Blog']);
    expect(nav!.tabs[0].tabId).toBe(linked.tabId);
    expect(openPrivateApp).not.toHaveBeenCalled();
  });

  it('comes back as a public tab, also from a list saved as private', async () => {
    saveTabs(
      ALICE,
      savedTab('Q-Blog', {
        identifier: 'post-1',
        isPrivate: true,
        privateAppProperties: {
          service: 'APP',
          name: 'Q-Blog',
          identifier: 'post-1',
          appName: 'Q-Blog',
        },
      })
    );
    await unlock(ALICE, null);

    await fire('setSelectedTab', nav!.tabs[0]);

    expect(shownApps()).toEqual(['Q-Blog']);
    expect(openPrivateApp).not.toHaveBeenCalled();
    const [saved] = (storage.data.get(tabsKey(ALICE)) as Nav).tabs;
    expect(saved).toMatchObject({ name: 'Q-Blog', identifier: 'post-1' });
    expect(saved.isPrivate).toBeUndefined();
    expect(saved.privateAppProperties).toBeUndefined();
  });

  it('a private app brought back is still opened through its group', async () => {
    const properties = {
      service: 'APP',
      name: 'Alice',
      identifier: 'private-1',
      groupId: 7,
      appName: 'Secret',
    };
    saveTabs(
      ALICE,
      savedTab('Alice', {
        identifier: 'private-1',
        isPrivate: true,
        privateAppProperties: properties,
      })
    );
    await unlock(ALICE, ALICE);

    await fire('setSelectedTab', nav!.tabs[0]);

    expect(openPrivateApp).toHaveBeenCalledWith(properties);
    // Its tab stays, also when the app cannot be fetched, and is the one the
    // app opens in.
    expect(openNames()).toEqual(['Alice']);
    const { tabId } = nav!.tabs[0];
    await fire('addTab', {
      service: 'APP',
      name: 'Alice',
      identifier: 'private-1',
      isPrivate: true,
      isPreview: true,
      url: 'https://localhost/private-app/',
      privateAppProperties: properties,
    });
    expect(nav!.tabs.map((tab) => tab.tabId)).toEqual([tabId]);
  });
});
