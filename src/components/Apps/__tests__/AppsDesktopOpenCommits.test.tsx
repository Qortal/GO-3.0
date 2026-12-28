import { ThemeProvider } from '@mui/material/styles';
import { act, render, screen } from '@testing-library/react';
import { getDefaultStore, useAtomValue } from 'jotai';
import { forwardRef, Profiler, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NODE = 'http://127.0.0.1:12391';

// What the mocks below saw: renders of the viewer, the tab strip's tabs.
const seen = vi.hoisted(() => ({
  viewerRenders: 0,
  tabProps: [] as Array<Record<string, any>>,
}));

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
// A vi.fn, not memoized: its calls count AppsDesktop's renders.
vi.mock('../AppsLibraryDesktop', () => ({
  AppsLibraryDesktop: vi.fn(() => null),
}));
vi.mock('../AppsCategoryDesktop', () => ({ AppsCategoryDesktop: () => null }));
vi.mock('../TabComponent', () => ({
  default: (props: Record<string, any>) => {
    seen.tabProps.push(props);
    return null;
  },
}));
vi.mock('../AppViewerContainer', () => ({
  default: forwardRef<HTMLDivElement, { app: Record<string, unknown> }>(
    ({ app }, ref) => {
      seen.viewerRenders += 1;
      return (
        <div
          data-testid="app-viewer"
          data-name={String(app?.name)}
          data-path={String(app?.path ?? '')}
          data-tabid={String(app?.tabId)}
          ref={ref}
        />
      );
    }
  ),
}));
vi.mock('../appNodeStatus', () => ({
  invalidateAppNodeStatuses: vi.fn(),
  resetAppNodeStatuses: vi.fn(),
  watchAppNodeStatus: vi.fn(),
}));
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
// A qortal:// link with a path: its parts, as the real parser gives them.
vi.mock('../../Chat/MessageDisplay', () => ({
  extractComponents: vi.fn((link: string) => {
    const match = /^qortal:\/\/(APP|WEBSITE)\/([^/]+)\/?(.*)$/.exec(link);
    return match
      ? { service: match[1], name: match[2], path: match[3] || undefined }
      : null;
  }),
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
  CustomizedSnackbars: () => null,
}));

import { navigationControllerAtom, userInfoAtom } from '../../../atoms/global';
import { lightTheme } from '../../../styles/theme-light';
import { executeEvent } from '../../../utils/events';
import { loadMobileOpenTabsSession } from '../../Mobile/mobileOpenTabsSession';
import { mobileQappFrameShowingAtom } from '../../Mobile/mobileQappFrame';
import { AppsDesktop } from '../AppsDesktop';
import { AppsLibraryDesktop } from '../AppsLibraryDesktop';

const store = getDefaultStore();

let commits = 0;
// The shell's section switch (Group's, for Home, Chat and the widgets).
let setView: (view: string) => void = () => {};
// The phone shell's view of the frame flag, one entry per render.
let flagSeen: boolean[] = [];
const FrameFlagReader = () => {
  flagSeen.push(useAtomValue(mobileQappFrameShowingAtom));
  return null;
};

const Harness = ({ initialView }: { initialView: string }) => {
  const [mode, setMode] = useState('home');
  const [devMode, setDevMode] = useState('home');
  const [desktopViewMode, setDesktopViewMode] = useState(initialView);
  setView = setDesktopViewMode;
  return (
    <Profiler id="shell" onRender={() => (commits += 1)}>
      <AppsDesktop
        desktopViewMode={desktopViewMode}
        devMode={devMode}
        mode={mode}
        setDesktopViewMode={setDesktopViewMode}
        setDevMode={setDevMode}
        setMode={setMode}
        show={desktopViewMode === 'apps'}
      />
      <FrameFlagReader />
    </Profiler>
  );
};

const renderShell = async (initialView: string) => {
  // The theme sits above the shell, as in main.tsx.
  render(
    <ThemeProvider theme={lightTheme}>
      <Harness initialView={initialView} />
    </ThemeProvider>
  );
  await settle(1000);
};

const settle = async (ms = 300) => {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
};

const dispatch = (type: string, data?: unknown) => {
  act(() => {
    document.dispatchEvent(new CustomEvent(type, { detail: { data } }));
  });
};

const viewers = () =>
  screen.queryAllByTestId('app-viewer').map((el) => ({
    name: el.getAttribute('data-name'),
    path: el.getAttribute('data-path'),
    tabId: el.getAttribute('data-tabid'),
  }));

const appsDesktopRenders = () =>
  vi.mocked(AppsLibraryDesktop).mock.calls.length;

const usePhoneWidth = () => {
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
};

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
  commits = 0;
  flagSeen = [];
  seen.viewerRenders = 0;
  seen.tabProps = [];
  store.set(mobileQappFrameShowingAtom, false);
  store.set(navigationControllerAtom, {});
  store.set(userInfoAtom, null);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

// Opening a Q-App on a phone: its viewer mounts (and starts loading) in the
// render of the tap itself, not in a second one driven by effects. (On a wide
// screen the tab strip's drag-and-drop measures the new tab in a commit of
// its own.)
describe('AppsDesktop opening a Q-App', () => {
  beforeEach(() => usePhoneWidth());

  it('opens from another section in one commit, frame flag included', async () => {
    await renderShell('home');
    const commitsBefore = commits;
    const rendersBefore = appsDesktopRenders();

    dispatch('addTab', { service: 'APP', name: 'Q-Tube' });

    expect(viewers().map((v) => v.name)).toEqual(['Q-Tube']);
    expect(commits - commitsBefore).toBe(1);
    expect(appsDesktopRenders() - rendersBefore).toBe(1);
    expect(seen.viewerRenders).toBe(1);
    // The shell saw the frame in that same commit.
    expect(flagSeen[flagSeen.length - 1]).toBe(true);
    expect(store.get(mobileQappFrameShowingAtom)).toBe(true);
  });

  it('opens from the library with one render of the Apps screen', async () => {
    await renderShell('apps');
    const rendersBefore = appsDesktopRenders();
    const flagRendersBefore = flagSeen.length;

    dispatch('addTab', { service: 'APP', name: 'Q-Tube' });

    expect(viewers().map((v) => v.name)).toEqual(['Q-Tube']);
    expect(appsDesktopRenders() - rendersBefore).toBe(1);
    expect(seen.viewerRenders).toBe(1);
    // Inside Apps the flag follows a render later, so the shell does not
    // render in the tap's first frame (only the flag's reader does here).
    const flagRenders = flagSeen.slice(flagRendersBefore);
    expect(flagRenders[0]).toBe(false);
    expect(flagRenders[flagRenders.length - 1]).toBe(true);
  });

  it('opens a link to an open app on its tab at once', async () => {
    await renderShell('apps');
    dispatch('addTab', { service: 'APP', name: 'Q-Mail' });
    dispatch('newTabWindow');
    // Then Home, where a chat link to the app is tapped.
    act(() => setView('home'));
    await settle();
    expect(store.get(mobileQappFrameShowingAtom)).toBe(false);
    const commitsBefore = commits;
    const rendersBefore = appsDesktopRenders();
    const viewerRendersBefore = seen.viewerRenders;

    dispatch('addTab', {
      service: 'APP',
      name: 'Q-Mail',
      path: 'inbox',
      navigateIfAlreadyOpen: true,
    });

    expect(viewers().map((v) => v.name)).toEqual(['Q-Mail']);
    // No second render driven by the effects, the frame flag included.
    expect(commits - commitsBefore).toBe(1);
    expect(appsDesktopRenders() - rendersBefore).toBe(1);
    expect(seen.viewerRenders - viewerRendersBefore).toBeLessThanOrEqual(1);
    expect(flagSeen[flagSeen.length - 1]).toBe(true);
  });

  it('opens a Dev Mode zip picked again on its tab at once', async () => {
    const zip = (build: string) => ({
      url: `${NODE}/render/hash/${build}`,
      isPreview: true,
      isDevZip: true,
      service: 'APP',
      name: 'Dev: my-app',
      label: 'my-app',
      filePath: '',
    });
    await renderShell('apps');
    dispatch('addTab', zip('build-a'));
    const [first] = viewers();
    dispatch('newTabWindow');
    // Then Home, where Dev Mode picks the zip again.
    act(() => setView('home'));
    await settle();
    expect(store.get(mobileQappFrameShowingAtom)).toBe(false);
    const commitsBefore = commits;
    const rendersBefore = appsDesktopRenders();

    dispatch('addTab', zip('build-b'));

    expect(viewers().map((v) => v.tabId)).toEqual([first.tabId]);
    // No second render driven by the effects, the frame flag included.
    expect(commits - commitsBefore).toBe(1);
    expect(appsDesktopRenders() - rendersBefore).toBe(1);
    expect(flagSeen[flagSeen.length - 1]).toBe(true);
  });

  it('loads a restored tab only once picked, in the render that picks it', async () => {
    store.set(userInfoAtom, { address: 'QADDRESS', name: 'me' });
    const restored = { tabId: 'r1', service: 'APP', name: 'Q-Mail' };
    vi.mocked(loadMobileOpenTabsSession).mockResolvedValueOnce({
      tabs: [restored],
      selectedTabId: null,
      viewerTabOrder: ['r1'],
    } as never);
    await renderShell('apps');
    // Restored, not opened: no /render request yet.
    expect(viewers()).toEqual([]);
    const rendersBefore = appsDesktopRenders();

    dispatch('setSelectedTab', restored);

    expect(viewers().map((v) => v.tabId)).toEqual(['r1']);
    expect(appsDesktopRenders() - rendersBefore).toBe(1);
  });

  it('keeps an app a link opened before the saved tabs were read', async () => {
    store.set(userInfoAtom, { address: 'QADDRESS', name: 'me' });
    const restored = { tabId: 'r1', service: 'APP', name: 'Q-Mail' };
    let answer: (session: unknown) => void = () => {};
    vi.mocked(loadMobileOpenTabsSession).mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)) as never
    );
    await renderShell('home');
    dispatch('addTab', { service: 'APP', name: 'Q-Tube' });
    answer({ tabs: [restored], selectedTabId: null, viewerTabOrder: ['r1'] });
    await settle();

    // Still on screen, with the saved tab beside it.
    expect(viewers().map((v) => v.name)).toEqual(['Q-Tube']);
    expect(store.get(mobileQappFrameShowingAtom)).toBe(true);
    dispatch('setSelectedTab', restored);
    expect(viewers().map((v) => v.name)).toEqual(['Q-Mail', 'Q-Tube']);
  });

  it('gives an app a tapped alert opened before that no second tab', async () => {
    store.set(userInfoAtom, { address: 'QADDRESS', name: 'me' });
    let tabs: { tabId: string; name: string; identifier?: string }[] = [];
    const onTabs = (event: Event) =>
      (tabs = (event as CustomEvent).detail.data.tabs);
    document.addEventListener('setTabsToNav', onTabs);
    let answer: (session: unknown) => void = () => {};
    vi.mocked(loadMobileOpenTabsSession).mockReturnValueOnce(
      new Promise((resolve) => (answer = resolve)) as never
    );
    await renderShell('home');
    dispatch('addTab', {
      service: 'APP',
      name: 'Q-Mail',
      navigateIfAlreadyOpen: true,
    });
    const [{ tabId }] = viewers();
    const saved = [
      { tabId: 'r1', service: 'APP', name: 'q-mail' },
      { tabId: 'r2', service: 'APP', name: 'Q-Mail', identifier: 'other' },
      { tabId: 'r3', service: 'WEBSITE', name: 'Q-Mail' },
      { tabId: 'r4', service: 'APP', name: 'Q-Tube' },
    ];
    answer({
      tabs: saved,
      selectedTabId: null,
      viewerTabOrder: saved.map((tab) => tab.tabId),
    });
    await settle();
    // The tab list goes out a moment after it changed.
    await settle();
    document.removeEventListener('setTabsToNav', onTabs);

    expect(tabs.map((tab) => tab.tabId)).toEqual(['r2', 'r3', 'r4', tabId]);
    expect(viewers().map((v) => v.tabId)).toEqual([tabId]);
  });
});

// The tab strip's hand-off animation (85 and 220 ms, then the first finger
// move) is for the wide screen's strip only.
describe('AppsDesktop tab hand-off', () => {
  // The library opened, then a tab closed there: addTab is subscribed again
  // with the library's "add tab" focus on, so the next app opens with the
  // hand-off (as it can on a phone today).
  const openWithLibraryFocused = async () => {
    await renderShell('apps');
    dispatch('addTab', { service: 'APP', name: 'Q-Mail' });
    dispatch('addTab', { service: 'APP', name: 'Q-Tube' });
    dispatch('newTabWindow');
    const first = viewers()[0].tabId;
    dispatch('removeTab', { tabId: first });
    await settle(500);
  };

  it('does not run on a phone', async () => {
    usePhoneWidth();
    await openWithLibraryFocused();
    const addListener = vi.spyOn(window, 'addEventListener');

    dispatch('addTab', { service: 'APP', name: 'Q-Blog' });
    const afterAdd = appsDesktopRenders();
    await settle(300);

    expect(appsDesktopRenders()).toBe(afterAdd);
    expect(
      addListener.mock.calls.filter(([type]) => type === 'pointermove')
    ).toEqual([]);
    addListener.mockRestore();
  });

  it('still animates the wide screen tab strip', async () => {
    await openWithLibraryFocused();

    dispatch('addTab', { service: 'APP', name: 'Q-Blog' });
    const newTabId = viewers().find((v) => v.name === 'Q-Blog')!.tabId;
    const entering = () =>
      seen.tabProps
        .filter((props) => props.app?.tabId === newTabId)
        .map((props) => props.isEntering);
    expect(entering()).toContain(true);
    const afterAdd = appsDesktopRenders();
    await settle(300);

    expect(appsDesktopRenders()).toBeGreaterThan(afterAdd);
    expect(entering()[entering().length - 1]).toBe(false);
  });
});

describe('AppsDesktop and the Q-Apps navigation state', () => {
  it('does not render when an open app reports a navigation', async () => {
    await renderShell('apps');
    dispatch('addTab', { service: 'APP', name: 'Q-Tube' });
    const rendersBefore = appsDesktopRenders();

    act(() => {
      store.set(navigationControllerAtom, {
        anything: { currentLink: 'qortal://APP/Q-Tube/video/1' },
      });
    });

    expect(appsDesktopRenders()).toBe(rendersBefore);
  });

  it('duplicates a tab at the link it is showing now', async () => {
    await renderShell('apps');
    dispatch('addTab', { service: 'APP', name: 'Q-Tube' });
    const tabId = viewers()[0].tabId!;
    act(() => {
      store.set(navigationControllerAtom, {
        [tabId]: { currentLink: 'qortal://APP/Q-Tube/video/xyz' },
      });
    });
    const tabProps = [...seen.tabProps]
      .reverse()
      .find((props) => props.app?.tabId === tabId)!;

    act(() => tabProps.onDuplicate());

    expect(viewers().map((v) => [v.name, v.path])).toEqual([
      ['Q-Tube', ''],
      ['Q-Tube', 'video/xyz'],
    ]);
  });

  it('hands the library the same props when it renders for itself', async () => {
    await renderShell('apps');
    const lastProps = () => {
      const calls = vi.mocked(AppsLibraryDesktop).mock.calls;
      return calls[calls.length - 1][0] as unknown as Record<string, unknown>;
    };
    const before = lastProps();
    const rendersBefore = appsDesktopRenders();

    act(() =>
      executeEvent('sidebarOverlayVisibility', {
        data: { isVisible: true, width: 40 },
      })
    );

    expect(appsDesktopRenders()).toBeGreaterThan(rendersBefore);
    const after = lastProps();
    expect(
      Object.keys(after).filter((key) => after[key] !== before[key])
    ).toEqual([]);
  });
});
