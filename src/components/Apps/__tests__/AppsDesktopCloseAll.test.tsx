import { ThemeProvider } from '@mui/material/styles';
import { act, render, screen } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { forwardRef, useEffect, useState } from 'react';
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
vi.mock('../AppsHomeDesktop', () => ({ AppsHomeDesktop: () => null }));
vi.mock('../AppsDevModeHome', () => ({ AppsDevModeHome: () => null }));
vi.mock('../AppInfo', () => ({ AppInfo: () => null }));
vi.mock('../AppPublish', () => ({ AppPublish: () => null }));
// The phone's Apps window (open tabs, pinned apps) is the library.
vi.mock('../AppsLibraryDesktop', () => ({
  AppsLibraryDesktop: ({ isShow }: { isShow: boolean }) =>
    isShow ? <div data-testid="apps-home" /> : null,
}));
vi.mock('../AppsCategoryDesktop', () => ({ AppsCategoryDesktop: () => null }));
// The computer's tab strip: only its Duplicate Tab is used here.
vi.mock('../TabComponent', () => ({
  default: ({
    app,
    onDuplicate,
  }: {
    app: { name?: string };
    onDuplicate: () => void;
  }) => (
    <button
      data-testid={`duplicate-${app?.name}`}
      onClick={onDuplicate}
      type="button"
    />
  ),
}));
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
  resetAppNodeStatuses: vi.fn(),
  watchAppNodeStatus: vi.fn(),
}));
vi.mock('../../../hooks/useAppRatings', () => ({
  RatingsCacheInitializer: () => null,
  useAppRatings: () => ({ refreshRatings: vi.fn() }),
}));
vi.mock('../../../hooks/useHandlePrivateApps', () => ({
  useHandlePrivateApps: () => ({ openApp: vi.fn() }),
}));
vi.mock('../../../qortal/qortal-requests', () => ({
  clearSessionPermissionsByTabId: vi.fn(),
}));
vi.mock('../../Chat/MessageDisplay', () => ({
  extractComponents: vi.fn(() => null),
}));
vi.mock('../../Mobile/mobileOpenTabsSession', () => ({
  loadMobileOpenTabsSession: vi.fn(async () => null),
  saveMobileOpenTabsSession: vi.fn(async () => undefined),
  serializeTabForSession: vi.fn(() => null),
}));
vi.mock('../../Mobile/mobileAppOpenCounts', () => ({
  incrementAppOpenCount: vi.fn((prev) => prev),
  loadAppOpenCounts: vi.fn(async () => ({})),
  saveAppOpenCounts: vi.fn(async () => undefined),
}));
vi.mock('../../Snackbar/Snackbar', () => ({
  CustomizedSnackbars: ({
    open,
    info,
  }: {
    open: boolean;
    info: { message?: string; type?: string } | null;
  }) =>
    open ? (
      <div data-testid="apps-snack" data-type={info?.type}>
        {info?.message}
      </div>
    ) : null,
}));

import { isNewTabWindowAtom, userInfoAtom } from '../../../atoms/global';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import { clearSessionPermissionsByTabId } from '../../../qortal/qortal-requests';
import { lightTheme } from '../../../styles/theme-light';
import { subscribeToEvent, unsubscribeFromEvent } from '../../../utils/events';
import { loadMobileOpenTabsSession } from '../../Mobile/mobileOpenTabsSession';
import { closeAllOpenTabs } from '../../Mobile/useOpenTabs';
import { AppsDesktop } from '../AppsDesktop';

/** Stands in for Group: the section (desktopViewMode) and its events. */
const Harness = () => {
  const [mode, setMode] = useState('home');
  const [devMode, setDevMode] = useState('home');
  const [desktopViewMode, setDesktopViewMode] = useState('apps');
  useEffect(() => {
    const toApps = () => setDesktopViewMode('apps');
    const toHome = () => setDesktopViewMode('home');
    subscribeToEvent('open-apps-mode', toApps);
    subscribeToEvent('open-home-mode', toHome);
    subscribeToEvent('return-from-apps-mode', toHome);
    return () => {
      unsubscribeFromEvent('open-apps-mode', toApps);
      unsubscribeFromEvent('open-home-mode', toHome);
      unsubscribeFromEvent('return-from-apps-mode', toHome);
    };
  }, []);
  return (
    <ThemeProvider theme={lightTheme}>
      <div
        data-testid="shell"
        data-mode={mode}
        data-section={desktopViewMode}
      />
      <AppsDesktop
        desktopViewMode={desktopViewMode}
        devMode={devMode}
        mode={mode}
        setDesktopViewMode={setDesktopViewMode}
        setDevMode={setDevMode}
        setMode={setMode}
        show={desktopViewMode === 'apps' || desktopViewMode === 'dev'}
      />
    </ThemeProvider>
  );
};

type NavData = {
  tabs: {
    tabId: string;
    name?: string;
    lock?: boolean;
    lockMessage?: string;
  }[];
  selectedTab: { tabId: string; name?: string } | null;
  isNewTabWindow?: boolean;
};

let isMobile = false;
let store: ReturnType<typeof createStore>;
let lastNav: NavData | null;
const recordNav = (e: CustomEvent) => {
  lastNav = e.detail?.data;
};

const fire = (type: string, data: unknown = {}) => {
  act(() => {
    document.dispatchEvent(new CustomEvent(type, { detail: { data } }));
  });
};

const settle = async () => {
  await act(async () => {
    vi.advanceTimersByTime(500);
  });
};

/** Opens the apps in order (the last one ends up on screen); their tab ids. */
const openApps = async (...names: string[]) => {
  for (const name of names) {
    fire('addTab', { service: 'APP', name });
    await settle();
  }
  return Object.fromEntries(
    (lastNav?.tabs ?? []).map((tab) => [tab.name, tab.tabId])
  ) as Record<string, string>;
};

const lock = (tabId: string) => fire('addLock', { tabId });

const shownApps = () =>
  screen
    .queryAllByTestId('app-viewer')
    .filter((el) => el.getAttribute('data-shown') === 'true')
    .map((el) => el.getAttribute('data-name'));

const shell = () => {
  const el = screen.getByTestId('shell');
  return {
    mode: el.getAttribute('data-mode'),
    section: el.getAttribute('data-section'),
  };
};

const navTabNames = () => lastNav?.tabs.map((tab) => tab.name);

beforeEach(() => {
  vi.useFakeTimers();
  isMobile = false;
  lastNav = null;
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
  vi.stubGlobal('matchMedia', (query: string) => ({
    matches: isMobile && query.includes('max-width'),
    media: query,
    onchange: null,
    addEventListener() {},
    removeEventListener() {},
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

const renderApps = async (phone: boolean) => {
  isMobile = phone;
  render(
    <Provider store={store}>
      <Harness />
    </Provider>
  );
  await settle();
};

describe('AppsDesktop Close All', () => {
  it('closes every tab and leaves Apps when none is locked', async () => {
    await renderApps(false);
    await openApps('Q-Tube', 'Q-Mail');
    await settle();

    fire('closeAllTabs');
    await settle();

    expect(navTabNames()).toEqual([]);
    expect(screen.queryAllByTestId('app-viewer')).toHaveLength(0);
    expect(shell().section).toBe('home');
    expect(screen.queryByTestId('apps-snack')).toBeNull();
  });

  it('keeps a locked tab open, says so, and keeps its permissions', async () => {
    await renderApps(false);
    const ids = await openApps('Q-Tube', 'Q-Mail', 'Q-Wallets');
    lock(ids['Q-Mail']);
    await settle();

    fire('closeAllTabs');
    await settle();

    expect(navTabNames()).toEqual(['Q-Mail']);
    // Q-Wallets was on screen and closed: the locked tab shows instead.
    expect(shownApps()).toEqual(['Q-Mail']);
    expect(shell()).toEqual({ mode: 'viewer', section: 'apps' });
    const snack = screen.getByTestId('apps-snack');
    expect(snack.getAttribute('data-type')).toBe('info');
    expect(snack.textContent).toBe('core:app_tab.locked_kept_open');
    const cleared = vi
      .mocked(clearSessionPermissionsByTabId)
      .mock.calls.map(([tabId]) => tabId);
    expect(cleared.sort()).toEqual([ids['Q-Tube'], ids['Q-Wallets']].sort());
  });

  it('shows the locked tab visited last, not the first one', async () => {
    await renderApps(false);
    const ids = await openApps('Q-Tube', 'Q-Mail', 'Q-Wallets');
    lock(ids['Q-Tube']);
    lock(ids['Q-Mail']);
    await settle();

    fire('closeAllTabs');
    await settle();

    expect(navTabNames()).toEqual(['Q-Tube', 'Q-Mail']);
    expect(shownApps()).toEqual(['Q-Mail']);
  });

  it('closes only the tabs it is asked to, and stays on the one on screen', async () => {
    await renderApps(false);
    const ids = await openApps('Q-Tube', 'Q-Mail', 'Q-Wallets');
    await settle();

    fire('closeTabs', { tabIds: [ids['Q-Tube'], ids['Q-Mail']] });
    await settle();

    expect(navTabNames()).toEqual(['Q-Wallets']);
    expect(shownApps()).toEqual(['Q-Wallets']);
    expect(screen.queryByTestId('apps-snack')).toBeNull();
    expect(clearSessionPermissionsByTabId).toHaveBeenCalledTimes(2);
    expect(clearSessionPermissionsByTabId).not.toHaveBeenCalledWith(
      ids['Q-Wallets']
    );
  });

  it('closes every tab when it is asked to close all there are', async () => {
    await renderApps(false);
    const ids = await openApps('Q-Tube', 'Q-Mail');

    fire('closeTabs', { tabIds: Object.values(ids) });
    await settle();

    expect(navTabNames()).toEqual([]);
    expect(shell().section).toBe('home');
  });

  it('stays on the locked tab that is on screen', async () => {
    await renderApps(false);
    const ids = await openApps('Q-Tube', 'Q-Mail');
    lock(ids['Q-Mail']);
    await settle();

    fire('closeAllTabs');
    await settle();

    expect(navTabNames()).toEqual(['Q-Mail']);
    expect(shownApps()).toEqual(['Q-Mail']);
  });

  it('with every tab locked, keeps them all and stays where it is', async () => {
    await renderApps(false);
    const ids = await openApps('Q-Tube', 'Q-Mail');
    lock(ids['Q-Tube']);
    lock(ids['Q-Mail']);
    await settle();

    fire('closeAllTabs');
    await settle();

    expect(navTabNames()).toEqual(['Q-Tube', 'Q-Mail']);
    expect(shownApps()).toEqual(['Q-Mail']);
    expect(shell()).toEqual({ mode: 'viewer', section: 'apps' });
    expect(screen.getByTestId('apps-snack').textContent).toBe(
      'core:app_tab.locked_kept_open'
    );
    expect(clearSessionPermissionsByTabId).not.toHaveBeenCalled();
  });

  it('on a computer, opens the locked tab from the new-tab window (as Hub)', async () => {
    await renderApps(false);
    const ids = await openApps('Q-Tube', 'Q-Mail');
    lock(ids['Q-Tube']);
    fire('newTabWindow');
    await settle();
    expect(shownApps()).toEqual([]);

    fire('closeAllTabs');
    await settle();

    expect(navTabNames()).toEqual(['Q-Tube']);
    expect(shownApps()).toEqual(['Q-Tube']);
    expect(store.get(isNewTabWindowAtom)).toBe(false);
  });

  describe('on a phone', () => {
    it('Close all with none locked on the Apps window stays in the window', async () => {
      await renderApps(true);
      await openApps('Q-Tube', 'Q-Mail');
      fire('newTabWindow');
      await settle();
      expect(screen.getByTestId('apps-home')).toBeTruthy();

      // The Open tabs section's Close all.
      act(() => closeAllOpenTabs());
      expect(lastNav).toMatchObject({
        isNewTabWindow: true,
        selectedTab: null,
        tabs: [],
      });
      await settle();

      expect(navTabNames()).toEqual([]);
      expect(screen.queryAllByTestId('app-viewer')).toHaveLength(0);
      expect(screen.getByTestId('apps-home')).toBeTruthy();
      expect(shell()).toEqual({ mode: 'library', section: 'apps' });
      expect(store.get(isNewTabWindowAtom)).toBe(true);
      expect(screen.queryByTestId('apps-snack')).toBeNull();
    });

    it('closing the last tab by its × on the Apps window stays in the window', async () => {
      await renderApps(true);
      const ids = await openApps('Q-Tube');
      fire('newTabWindow');
      await settle();

      fire('removeTab', { tabId: ids['Q-Tube'] });
      await settle();

      expect(navTabNames()).toEqual([]);
      expect(screen.getByTestId('apps-home')).toBeTruthy();
      expect(shell()).toEqual({ mode: 'library', section: 'apps' });
      expect(store.get(isNewTabWindowAtom)).toBe(true);
    });

    describe('after a restart, with the tabs restored and none picked', () => {
      const restore = async () => {
        vi.mocked(loadMobileOpenTabsSession).mockResolvedValueOnce({
          tabs: ['Q-Tube', 'Q-Mail'].map((name) => ({
            tabId: name,
            service: 'APP',
            name,
          })),
          selectedTabId: null,
          viewerTabOrder: [],
        });
        store.set(userInfoAtom, { address: 'Qaddress' } as never);
        await renderApps(true);
        await settle();
        expect(store.get(isNewTabWindowAtom)).toBe(false);
        expect(navTabNames()).toEqual(['Q-Tube', 'Q-Mail']);
        expect(screen.getByTestId('apps-home')).toBeTruthy();
      };

      it('closing a card opens no other app, and the last one keeps the window', async () => {
        await restore();
        fire('removeTab', { tabId: 'Q-Mail' });
        await settle();
        expect(navTabNames()).toEqual(['Q-Tube']);
        expect(shownApps()).toEqual([]);
        expect(screen.getByTestId('apps-home')).toBeTruthy();

        fire('removeTab', { tabId: 'Q-Tube' });
        await settle();
        expect(screen.getByTestId('apps-home')).toBeTruthy();
        expect(shell().section).toBe('apps');
      });

      it('Close all keeps the window', async () => {
        await restore();
        act(() => closeAllOpenTabs());
        await settle();
        expect(navTabNames()).toEqual([]);
        expect(screen.getByTestId('apps-home')).toBeTruthy();
        expect(shell().section).toBe('apps');
      });
    });

    it('closing the last tab while its app is on screen still leaves Apps', async () => {
      await renderApps(true);
      const ids = await openApps('Q-Tube');
      expect(shownApps()).toEqual(['Q-Tube']);

      fire('removeTab', { tabId: ids['Q-Tube'] });
      await settle();

      expect(navTabNames()).toEqual([]);
      expect(shell().section).toBe('home');
    });

    it('Close all on the Apps window keeps it open, with the locked tab still open', async () => {
      await renderApps(true);
      const ids = await openApps('Q-Tube', 'Q-Mail');
      lock(ids['Q-Tube']);
      // The Apps button over an app opens the Apps window (the library).
      fire('newTabWindow');
      await settle();
      expect(screen.getByTestId('apps-home')).toBeTruthy();

      // The Open tabs section's Close all.
      act(() => closeAllOpenTabs());
      // Told at once, before the nav's own catch-up.
      expect(lastNav).toMatchObject({
        isNewTabWindow: true,
        selectedTab: null,
        tabs: [{ name: 'Q-Tube' }],
      });
      await settle();

      expect(screen.getByTestId('apps-home')).toBeTruthy();
      expect(shownApps()).toEqual([]);
      expect(shell()).toEqual({ mode: 'library', section: 'apps' });
      expect(store.get(isNewTabWindowAtom)).toBe(true);
      expect(navTabNames()).toEqual(['Q-Tube']);
      expect(lastNav?.selectedTab).toBeNull();
      expect(screen.getByTestId('apps-snack').textContent).toBe(
        'core:app_tab.locked_kept_open'
      );
    });

    it('with every tab locked, Close all on the Apps window keeps them all and the window', async () => {
      await renderApps(true);
      const ids = await openApps('Q-Tube', 'Q-Mail');
      lock(ids['Q-Tube']);
      lock(ids['Q-Mail']);
      fire('newTabWindow');
      await settle();
      expect(screen.getByTestId('apps-home')).toBeTruthy();

      act(() => closeAllOpenTabs());
      await settle();

      expect(screen.getByTestId('apps-home')).toBeTruthy();
      expect(shownApps()).toEqual([]);
      expect(shell()).toEqual({ mode: 'library', section: 'apps' });
      expect(store.get(isNewTabWindowAtom)).toBe(true);
      expect(navTabNames()).toEqual(['Q-Tube', 'Q-Mail']);
      expect(lastNav?.selectedTab).toBeNull();
      expect(screen.getByTestId('apps-snack').textContent).toBe(
        'core:app_tab.locked_kept_open'
      );
      expect(clearSessionPermissionsByTabId).not.toHaveBeenCalled();
    });

    it('Close all sent over an app that closes shows the locked one', async () => {
      await renderApps(true);
      const ids = await openApps('Q-Tube', 'Q-Mail');
      lock(ids['Q-Tube']);
      await settle();
      expect(shownApps()).toEqual(['Q-Mail']);

      act(() => closeAllOpenTabs());
      await settle();

      expect(navTabNames()).toEqual(['Q-Tube']);
      expect(shownApps()).toEqual(['Q-Tube']);
      expect(shell()).toEqual({ mode: 'viewer', section: 'apps' });
    });

    it('a locked Dev Mode tab that takes over from a closed app shows in Dev Mode', async () => {
      await renderApps(true);
      fire('appsDevModeAddTab', { name: 'Draft', url: 'blob:dev-draft' });
      await settle();
      expect(shell().section).toBe('dev');
      const draftId = lastNav?.tabs[0]?.tabId as string;
      lock(draftId);
      await openApps('Q-Mail');
      expect(shell().section).toBe('apps');

      act(() => closeAllOpenTabs());
      await settle();

      expect(navTabNames()).toEqual(['Draft']);
      expect(shell().section).toBe('dev');
      expect(shownApps()).toEqual(['Draft']);
    });

    it('Close all sent over Home stays on Home; Apps then brings back the locked tab', async () => {
      await renderApps(true);
      const ids = await openApps('Q-Tube', 'Q-Mail');
      lock(ids['Q-Tube']);
      fire('open-home-mode');
      await settle();
      expect(shell().section).toBe('home');

      act(() => closeAllOpenTabs());
      await settle();

      expect(shell().section).toBe('home');
      expect(navTabNames()).toEqual(['Q-Tube']);
      expect(lastNav?.selectedTab?.tabId).toBe(ids['Q-Tube']);

      fire('open-apps-mode');
      await settle();
      expect(shownApps()).toEqual(['Q-Tube']);
    });
  });
});

describe('AppsDesktop: closing a locked tab', () => {
  const pressBack = () => {
    const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
    act(() => {
      window.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };
  const confirmShows = () =>
    screen.queryByText('question:permission.close_tab_confirmation') !== null;

  it('Android back closes the question first and keeps the tab', async () => {
    await renderApps(true);
    const ids = await openApps('Q-Tube', 'Q-Mail');
    lock(ids['Q-Mail']);
    await settle();
    // Nothing asked yet: Back is for whatever is under it.
    expect(pressBack()).toBe(false);

    fire('removeTab', { tabId: ids['Q-Mail'] });
    await settle();
    expect(confirmShows()).toBe(true);

    expect(pressBack()).toBe(true);
    await settle();

    expect(confirmShows()).toBe(false);
    expect(navTabNames()).toEqual(['Q-Tube', 'Q-Mail']);
    expect(pressBack()).toBe(false);
  });

  it('a tab closed just before Close all does not come back', async () => {
    await renderApps(true);
    const ids = await openApps('Q-Tube', 'Q-Mail', 'Q-Wallets');
    lock(ids['Q-Wallets']);
    await settle();

    // X on Q-Tube's card, then Close all within the moment after it.
    fire('removeTab', { tabId: ids['Q-Tube'] });
    await act(async () => {
      vi.advanceTimersByTime(150);
    });
    act(() => closeAllOpenTabs());
    await settle();
    await settle();

    expect(navTabNames()).toEqual(['Q-Wallets']);
  });

  it('a duplicate of a locked tab is not locked', async () => {
    await renderApps(false);
    const ids = await openApps('Q-Tube', 'Q-Mail');
    fire('addLock', { tabId: ids['Q-Mail'], lockMessage: 'Draft not sent' });
    await settle();

    act(() => {
      screen.getByTestId('duplicate-Q-Mail').click();
    });
    await settle();

    const mails = (lastNav?.tabs ?? []).filter((tab) => tab.name === 'Q-Mail');
    expect(mails).toHaveLength(2);
    const [original, copy] = mails;
    expect(original).toMatchObject({
      tabId: ids['Q-Mail'],
      lock: true,
      lockMessage: 'Draft not sent',
    });
    expect(copy.tabId).not.toBe(ids['Q-Mail']);
    expect(copy.lock).toBeFalsy();
    expect(copy.lockMessage).toBeUndefined();

    // Close all keeps only the tab its Q-App locked.
    fire('closeAllTabs');
    await settle();
    expect(lastNav?.tabs.map((tab) => tab.tabId)).toEqual([ids['Q-Mail']]);
  });
});
