import { ThemeProvider } from '@mui/material/styles';
import { act, render, screen } from '@testing-library/react';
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
vi.mock('../AppsHomeDesktop', () => ({ AppsHomeDesktop: () => null }));
vi.mock('../AppsDevModeHome', () => ({ AppsDevModeHome: () => null }));
vi.mock('../AppInfo', () => ({ AppInfo: () => null }));
vi.mock('../AppPublish', () => ({ AppPublish: () => null }));
// A vi.fn: its calls count AppsDesktop's renders (see 'memo' below).
vi.mock('../AppsLibraryDesktop', () => ({
  AppsLibraryDesktop: vi.fn(() => null),
}));
vi.mock('../AppsCategoryDesktop', () => ({ AppsCategoryDesktop: () => null }));
vi.mock('../TabComponent', () => ({ default: () => null }));
// The last tab each viewer was given, by tabId.
const shownApps = vi.hoisted(() => new Map<string, Record<string, unknown>>());
vi.mock('../AppViewerContainer', () => ({
  default: forwardRef<
    HTMLDivElement,
    { app: Record<string, unknown>; isSelected?: boolean }
  >(({ app, isSelected }, ref) => {
    shownApps.set(String(app?.tabId), app);
    return (
      <div
        data-testid="app-viewer"
        data-name={String(app?.name)}
        data-path={String(app?.path ?? '')}
        data-selected={String(Boolean(isSelected))}
        data-tabid={String(app?.tabId)}
        data-url={String(app?.url ?? '')}
        ref={ref}
      />
    );
  }),
}));
vi.mock('../appNodeStatus', () => ({
  invalidateAppNodeStatuses: vi.fn(),
  resetAppNodeStatuses: vi.fn(),
  watchAppNodeStatus: vi.fn(),
}));
// One refreshRatings for every render, as the real hook's useCallback.
const refreshRatings = vi.hoisted(() => vi.fn());
vi.mock('../../../hooks/useAppRatings', () => ({
  RatingsCacheInitializer: () => null,
  useAppRatings: () => ({ refreshRatings }),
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

import { lightTheme } from '../../../styles/theme-light';
import { AppsDesktop } from '../AppsDesktop';
import { AppsLibraryDesktop } from '../AppsLibraryDesktop';

const Harness = () => {
  const [mode, setMode] = useState('home');
  const [devMode, setDevMode] = useState('home');
  const [desktopViewMode, setDesktopViewMode] = useState('apps');
  return (
    <ThemeProvider theme={lightTheme}>
      <AppsDesktop
        desktopViewMode={desktopViewMode}
        devMode={devMode}
        mode={mode}
        setDesktopViewMode={setDesktopViewMode}
        setDevMode={setDevMode}
        setMode={setMode}
        show
      />
    </ThemeProvider>
  );
};

const addTab = (data: Record<string, unknown>) => {
  act(() => {
    document.dispatchEvent(new CustomEvent('addTab', { detail: { data } }));
  });
};

const viewers = () =>
  screen.queryAllByTestId('app-viewer').map((el) => ({
    name: el.getAttribute('data-name'),
    path: el.getAttribute('data-path'),
    selected: el.getAttribute('data-selected') === 'true',
    tabId: el.getAttribute('data-tabid'),
    url: el.getAttribute('data-url'),
  }));

// Audit GO-21: addTab is the one gate every route into a Q-App tab passes
// (chat links, deep links, notifications, SET_TAB, Qortino, the library).
describe('AppsDesktop addTab gate', () => {
  let navigations: { type: string; path: unknown }[];
  const recordNavigation = (e: Event) => {
    navigations.push({
      type: e.type,
      path: (e as CustomEvent).detail?.path,
    });
  };
  let tabId: string;

  beforeEach(() => {
    vi.useFakeTimers();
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
    navigations = [];
    render(<Harness />);
    addTab({ service: 'APP', name: 'Q-Wallets' });
    const open = viewers();
    expect(open).toHaveLength(1);
    expect(open[0].name).toBe('Q-Wallets');
    tabId = open[0].tabId as string;
    document.addEventListener(`navigateToPath-${tabId}`, recordNavigation);
  });

  afterEach(() => {
    document.removeEventListener(`navigateToPath-${tabId}`, recordNavigation);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('navigates an open app to an ordinary path', async () => {
    addTab({
      service: 'APP',
      name: 'Q-Wallets',
      path: 'qortal?authOnMount=true',
      navigateIfAlreadyOpen: true,
    });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(navigations).toEqual([
      { type: `navigateToPath-${tabId}`, path: 'qortal?authOnMount=true' },
    ]);
    expect(viewers()).toHaveLength(1);
    expect(screen.queryByTestId('apps-snack')).toBeNull();
  });

  it.each([
    '../../../render/APP/Evil',
    '%2e%2e/%2e%2e/render/APP/Evil',
    '..;/..;/render/APP/Evil',
    '%c0%ae%c0%ae/render/APP/Evil',
    '%252e%252e/render/APP/Evil',
  ])('refuses the path %j before navigating the open app', async (path) => {
    addTab({
      service: 'APP',
      name: 'Q-Wallets',
      path,
      navigateIfAlreadyOpen: true,
    });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(navigations).toEqual([]);
    expect(viewers()).toHaveLength(1);
    const snack = screen.getByTestId('apps-snack');
    expect(snack.getAttribute('data-type')).toBe('error');
    expect(snack.textContent).toBe('auth:message.error.invalid_qortal_link');
  });

  it.each([
    { service: 'APP', name: 'Q-Wallets', path: '../../../render/APP/Evil' },
    { service: 'APP', name: '..', path: 'render/APP/Evil' },
    { service: 'APP', name: 'Q-Wallets/../Evil' },
    { service: '../APP', name: 'Evil' },
  ])('opens no new tab for %j', async (data) => {
    addTab(data);
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(viewers().map((v) => v.name)).toEqual(['Q-Wallets']);
    expect(screen.getByTestId('apps-snack').textContent).toBe(
      'auth:message.error.invalid_qortal_link'
    );
  });

  it('still opens a second, ordinary app', () => {
    addTab({ service: 'APP', name: 'Q-Tube', path: 'video/abc' });
    expect(viewers().map((v) => [v.name, v.path])).toEqual([
      ['Q-Wallets', ''],
      ['Q-Tube', 'video/abc'],
    ]);
    expect(screen.queryByTestId('apps-snack')).toBeNull();
  });
});

// Group renders many times (a chat opening, a section switch) with the
// same props for AppsDesktop: none of those may re-render it.
describe('AppsDesktop memo', () => {
  let bumpParent: () => void = () => {};
  let showHome: () => void = () => {};
  const MemoHarness = () => {
    const [, setCount] = useState(0);
    const [mode, setMode] = useState('home');
    const [devMode, setDevMode] = useState('home');
    const [desktopViewMode, setDesktopViewMode] = useState('apps');
    bumpParent = () => setCount((n) => n + 1);
    showHome = () => setDesktopViewMode('home');
    return (
      <AppsDesktop
        desktopViewMode={desktopViewMode}
        devMode={devMode}
        mode={mode}
        setDesktopViewMode={setDesktopViewMode}
        setDevMode={setDevMode}
        setMode={setMode}
        show={desktopViewMode === 'apps'}
      />
    );
  };
  const libraryRenders = () => vi.mocked(AppsLibraryDesktop).mock.calls.length;

  beforeEach(() => {
    vi.useFakeTimers();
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
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('is not re-rendered when its parent renders with the same props', async () => {
    // The theme sits above the re-rendering parent, as in main.tsx (MUI's
    // ThemeProvider hands out a new theme object each time it renders).
    render(
      <ThemeProvider theme={lightTheme}>
        <MemoHarness />
      </ThemeProvider>
    );
    // Mount, its fetches and timers settle first.
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    const settled = libraryRenders();
    expect(settled).toBeGreaterThan(0);

    for (let i = 0; i < 3; i += 1) {
      act(() => bumpParent());
    }
    expect(libraryRenders()).toBe(settled);

    // A prop that changes still gets through.
    act(() => showHome());
    expect(libraryRenders()).toBeGreaterThan(settled);
  });

  it('hands the (memoized) library the same props when a Q-App opens', async () => {
    render(
      <ThemeProvider theme={lightTheme}>
        <MemoHarness />
      </ThemeProvider>
    );
    await act(async () => {
      vi.advanceTimersByTime(1000);
    });
    const lastProps = () => {
      const calls = vi.mocked(AppsLibraryDesktop).mock.calls;
      return calls[calls.length - 1][0] as unknown as Record<string, unknown>;
    };
    const before = lastProps();
    const rendersBefore = libraryRenders();
    addTab({ service: 'APP', name: 'Q-Tube' });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    // AppsDesktop rendered for its tabs; nothing the library takes changed.
    expect(libraryRenders()).toBeGreaterThan(rendersBefore);
    const after = lastProps();
    expect(
      Object.keys(after).filter((key) => after[key] !== before[key])
    ).toEqual([]);
  });
});

// Group hands AppsDesktop a render function that never changes on phones,
// because a Q-Chat Apps tab cannot exist there (see Group.tsx).
describe('AppsDesktop on a phone', () => {
  let openChatMode: ReturnType<typeof vi.fn<(event: Event) => void>>;
  // As Group's: Q-Chat content for a Q-Chat tab, nothing for the others.
  const renderInternalTab = vi.fn(
    ({ tab }: { tab: { internal?: string; name?: string } }) =>
      tab?.internal === 'q-chat' ? <div data-testid="qchat-tab" /> : null
  );
  const PhoneHarness = () => {
    const [mode, setMode] = useState('home');
    const [devMode, setDevMode] = useState('home');
    const [desktopViewMode, setDesktopViewMode] = useState('apps');
    return (
      <ThemeProvider theme={lightTheme}>
        <AppsDesktop
          desktopViewMode={desktopViewMode}
          devMode={devMode}
          mode={mode}
          renderInternalTab={renderInternalTab}
          setDesktopViewMode={setDesktopViewMode}
          setDevMode={setDevMode}
          setMode={setMode}
          show
        />
      </ThemeProvider>
    );
  };

  beforeEach(() => {
    vi.useFakeTimers();
    renderInternalTab.mockClear();
    openChatMode = vi.fn<(event: Event) => void>();
    document.addEventListener('open-chat-mode', openChatMode);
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
    // A phone-width screen: MUI's down('md') matches.
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: /max-width/.test(query),
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    );
  });

  afterEach(() => {
    document.removeEventListener('open-chat-mode', openChatMode);
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('sends a Q-Chat tab to the Chat panel and never renders it as a tab', async () => {
    render(<PhoneHarness />);
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    addTab({ internal: 'q-chat', name: 'Q-Chat', service: 'INTERNAL' });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(openChatMode).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('qchat-tab')).toBeNull();
    const renderedTabs = renderInternalTab.mock.calls.map(([args]) => args.tab);
    expect(renderedTabs.some((tab) => tab?.internal === 'q-chat')).toBe(false);

    // An ordinary app still opens (and goes past renderInternalTab).
    addTab({ service: 'APP', name: 'Q-Tube' });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(viewers().map((v) => v.name)).toEqual(['Q-Tube']);
    expect(
      renderInternalTab.mock.calls.some(([args]) => args.tab?.name === 'Q-Tube')
    ).toBe(true);
    expect(screen.queryByTestId('qchat-tab')).toBeNull();
  });
});

// Dev Mode: a zip picked again under the same name opens its new build in the
// tab already showing that app, not in a second tab that looks the same.
describe('AppsDesktop addTab, Dev Mode zip picked again', () => {
  // AppsDesktop's MAX_OPEN_APP_TABS.
  const MAX_TABS = 30;
  const devZip = (url: string, refreshFunc = vi.fn()) => ({
    url,
    isPreview: true,
    isDevZip: true,
    service: 'APP',
    name: 'Dev: my-app',
    label: 'my-app',
    filePath: '',
    refreshFunc,
  });
  const URL_A = `${NODE}/render/hash/build-a`;
  const URL_B = `${NODE}/render/hash/build-b`;

  beforeEach(() => {
    vi.useFakeTimers();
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
    shownApps.clear();
    render(<Harness />);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('loads the new build into the same tab and shows it', () => {
    const refreshA = vi.fn();
    const refreshB = vi.fn();
    addTab(devZip(URL_A, refreshA));
    const [first] = viewers();
    expect(first).toMatchObject({ name: 'Dev: my-app', url: URL_A });
    // Another app comes to the front.
    addTab({ service: 'APP', name: 'Q-Tube' });
    expect(viewers().map((v) => [v.name, v.selected])).toEqual([
      ['Dev: my-app', false],
      ['Q-Tube', true],
    ]);
    const qTubeTabId = viewers()[1].tabId;

    addTab(devZip(URL_B, refreshB));

    expect(viewers().map((v) => [v.name, v.tabId, v.url, v.selected])).toEqual([
      ['Dev: my-app', first.tabId, URL_B, true],
      ['Q-Tube', qTubeTabId, '', false],
    ]);
    // Refresh rebuilds the zip just picked, not the first one.
    expect(shownApps.get(first.tabId as string)?.refreshFunc).toBe(refreshB);
    expect(screen.queryByTestId('apps-snack')).toBeNull();
  });

  it('opens a zip of another name in a tab of its own', () => {
    addTab(devZip(URL_A));
    addTab({ ...devZip(URL_B), name: 'Dev: other-app' });
    expect(viewers().map((v) => [v.name, v.url])).toEqual([
      ['Dev: my-app', URL_A],
      ['Dev: other-app', URL_B],
    ]);
  });

  it('still opens a copy of a zip tab next to it on Duplicate', () => {
    addTab(devZip(URL_A));
    const [first] = viewers();
    const tab = shownApps.get(first.tabId as string);

    // Duplicate (duplicateTab): the tab's own data, to go after it.
    addTab({ afterTabId: first.tabId, ...tab });

    expect(viewers().map((v) => [v.name, v.url, v.selected])).toEqual([
      ['Dev: my-app', URL_A, false],
      ['Dev: my-app', URL_A, true],
    ]);
    expect(viewers()[1].tabId).not.toBe(first.tabId);
  });

  it('loads the new build with the most tabs already open', () => {
    addTab(devZip(URL_A));
    for (let i = 1; i < MAX_TABS; i += 1) {
      addTab({ service: 'APP', name: `App ${i}` });
    }
    expect(viewers()).toHaveLength(MAX_TABS);
    const devTabId = viewers()[0].tabId;

    addTab(devZip(URL_B));

    expect(viewers()).toHaveLength(MAX_TABS);
    expect(viewers()[0]).toMatchObject({
      name: 'Dev: my-app',
      selected: true,
      tabId: devTabId,
      url: URL_B,
    });
    expect(screen.queryByTestId('apps-snack')).toBeNull();

    // Any other new tab is still refused at the limit.
    addTab({ service: 'APP', name: 'One too many' });
    expect(viewers()).toHaveLength(MAX_TABS);
    expect(screen.getByTestId('apps-snack').textContent).toBe(
      'core:message.error.max_tabs_reached'
    );
  });
});
