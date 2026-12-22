import { act, cleanup, render, screen } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { forwardRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { __setGoLayoutForTests } from '../../layout/goLayout';
import { nodeInfosAtom } from '../../atoms/global';
import { MobileTopBar } from './MobileTopBar';

const searchRenders = vi.hoisted(() => ({ count: 0 }));

// The bar as in MobileTopBar.goNav.test.tsx, with everything it hosts
// stubbed; the search field counts its renders.
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../../atoms/global', async () => {
  const { atom: a } = await import('jotai');
  return {
    nodeInfosAtom: a({}),
    p2pHealthAtom: a(null),
    rawWalletAtom: a(null),
    selectedNodeInfoAtom: a(null),
    mobileChatComposeActiveAtom: a(false),
    mobileFullscreenComposerActiveAtom: a(false),
    mobileGroupPanelOpenAtom: a(false),
    navigationControllerAtom: a({}),
    userInfoAtom: a(null),
  };
});
vi.mock('../../appUpdate/appUpdateAtoms', async () => {
  const { atom: a } = await import('jotai');
  return { appUpdateReleaseAtom: a(null), appUpdateSeenVersionAtom: a(null) };
});
vi.mock('../../appUpdate/appUpdateController', () => ({
  openAppUpdateWindow: vi.fn(),
}));
vi.mock('../../lib/p2pHealth', () => ({ computeP2pHealth: () => null }));
vi.mock('../../bridge/capacitorBridge', () => ({
  onMobileReticulumStatus: () => () => {},
}));
vi.mock('../CoreSyncStatus', () => ({ CoreSyncStatus: () => null }));
vi.mock('../Language/LanguageSelector', () => ({ default: () => null }));
vi.mock('../Theme/ThemeSelector', () => ({ default: () => null }));
vi.mock('../Reticulum/ReticulumTopBadge', () => ({ default: () => null }));
vi.mock('../GeneralNotifications', () => ({
  GeneralNotifications: forwardRef(() => null),
}));
vi.mock('../../utils/openQChatTab', () => ({
  filterAppTabsForMobile: (tabs: unknown[]) => tabs,
  isQChatOpenTab: () => false,
}));
vi.mock('../../utils/events', () => ({ executeEvent: vi.fn() }));
vi.mock('./useOpenTabs', () => ({
  useOpenTabs: () => ({ tabs: [], selectedTab: null }),
}));
vi.mock('./tabQortalLink', () => ({ liveTabQortalUrl: () => '' }));
vi.mock('./useTopBarPin', () => ({ useTopBarPin: () => null }));
vi.mock('../QortalUserAvatar', () => ({ QortalUserAvatar: () => null }));
vi.mock('../Transfers/QdnDownloadsNotice', () => ({
  useQdnDownloadsBadge: () => ({ unseen: 0 }),
}));
vi.mock('./vendorFreezeHintStore', () => ({
  claimVendorFreezeCardPop: () => false,
  useVendorFreezeHint: () => ({ bell: null }),
}));
vi.mock('../../utils/walletAvatarCache', () => ({
  getWalletAvatarCache: () => Promise.resolve(null),
  fetchWalletAvatarDataUrl: () => Promise.resolve(null),
  setWalletAvatarCache: () => Promise.resolve(),
}));
vi.mock('../Group/groupApi', () => ({
  getPrimaryNameForAvatar: () => Promise.resolve(''),
}));
vi.mock('../../hooks/useUnseenNotificationCount', () => ({
  useUnseenNotificationCount: () => ({
    hasNewNotifications: false,
    unseenCount: 0,
  }),
}));
vi.mock('../../constants/constants', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../constants/constants')>()),
  HTTPS_EXT_NODE_QORTAL_LINK: 'https://ext-node.qortal.link',
}));
vi.mock('./MintingPublicNodeDialog', () => ({
  MintingPublicNodeDialog: () => null,
}));
vi.mock('./MobileAccountPanel', () => ({ MobileAccountPanel: () => null }));
vi.mock('../App/dialogSurface', () => ({
  dialogContentSx: {},
  getDialogPaperSx: () => ({}),
}));
vi.mock('../../utils/mobileSafeArea', () => ({
  SAFE_AREA_TOP: 'var(--safe-area-inset-top, 0px)',
  SAFE_AREA_BOTTOM: 'var(--safe-area-inset-bottom, 0px)',
  SAFE_AREA_LEFT: 'var(--safe-area-inset-left, 0px)',
  SAFE_AREA_RIGHT: 'var(--safe-area-inset-right, 0px)',
}));
vi.mock('./MobileTabBar', () => ({
  MobileTabBar: ({ variant }: { variant?: string }) => (
    <div data-testid={`tab-bar-${variant ?? 'bottom'}`} />
  ),
}));
vi.mock('./MobileTopBarSearch', () => ({
  MobileTopBarSearch: () => {
    searchRenders.count += 1;
    return <input aria-label="search" />;
  },
}));

// What the node's admin/status socket pushes; isSynchronizing turns true for
// a moment every minute or so on a public node.
const status = (isSynchronizing: boolean, syncPercent = 100) => ({
  height: 2815131,
  isSynchronizing,
  numberOfConnections: 16,
  syncPercent,
});

// The default MUI theme's success and warning colours.
const GREEN = 'rgb(46, 125, 50)';
const ORANGE = 'rgb(237, 108, 2)';

describe('MobileTopBar while GO is in the background', () => {
  let frames: FrameRequestCallback[] = [];
  let hidden = false;

  const setPageHidden = (next: boolean) => {
    hidden = next;
    document.dispatchEvent(new Event('visibilitychange'));
  };

  // The first frame back, then the task after it (afterNextPaint).
  const paintFrame = async () => {
    await act(async () => {
      const pending = frames;
      frames = [];
      for (const callback of pending) callback(0);
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  const coreDot = () => {
    const button = screen.getByRole('button', {
      name: 'Core connection status',
    });
    return button.querySelector('img')!.nextElementSibling as HTMLElement;
  };

  beforeEach(() => {
    frames = [];
    hidden = false;
    searchRenders.count = 0;
    Object.defineProperty(document, 'hidden', {
      configurable: true,
      get: () => hidden,
    });
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }))
    );
    __setGoLayoutForTests({ go: true, width: 393, stableHeight: 873 });
  });

  afterEach(() => {
    cleanup();
    __setGoLayoutForTests(null);
    vi.unstubAllGlobals();
    delete (document as { hidden?: boolean }).hidden;
  });

  const renderBar = () => {
    const store = createStore();
    store.set(nodeInfosAtom, status(false));
    render(
      <Provider store={store}>
        <MobileTopBar
          userInfo={null}
          onOpenWalletsApp={vi.fn()}
          onOpenSendQort={vi.fn()}
          onOpenDrawerLookup={vi.fn()}
          onOpenMinting={vi.fn()}
          onOpenSettings={vi.fn()}
          onLogout={vi.fn()}
          desktopViewMode="home"
          setDesktopViewMode={vi.fn()}
        />
      </Provider>
    );
    return store;
  };

  it('does not redraw the bar or its search field for sync flips while hidden', async () => {
    const store = renderBar();
    expect(getComputedStyle(coreDot()).backgroundColor).toBe(GREEN);
    const rendersBefore = searchRenders.count;

    setPageHidden(true);
    act(() => store.set(nodeInfosAtom, status(true)));
    act(() => store.set(nodeInfosAtom, status(false)));
    act(() => store.set(nodeInfosAtom, status(true, 99)));
    expect(searchRenders.count).toBe(rendersBefore);

    // Back on screen: the newest state, in one redraw after the first frame.
    setPageHidden(false);
    expect(searchRenders.count).toBe(rendersBefore);
    await paintFrame();
    expect(searchRenders.count).toBe(rendersBefore + 1);
    expect(getComputedStyle(coreDot()).backgroundColor).toBe(ORANGE);
  });

  it('redraws nothing on a return when the flips ended where they began', async () => {
    const store = renderBar();
    const rendersBefore = searchRenders.count;

    setPageHidden(true);
    act(() => store.set(nodeInfosAtom, status(true)));
    act(() => store.set(nodeInfosAtom, status(false)));
    setPageHidden(false);
    await paintFrame();

    expect(searchRenders.count).toBe(rendersBefore);
    expect(getComputedStyle(coreDot()).backgroundColor).toBe(GREEN);
  });

  it('still follows the node at once on screen', () => {
    const store = renderBar();
    act(() => store.set(nodeInfosAtom, status(true)));
    expect(getComputedStyle(coreDot()).backgroundColor).toBe(ORANGE);
    act(() => store.set(nodeInfosAtom, status(false)));
    expect(getComputedStyle(coreDot()).backgroundColor).toBe(GREEN);
  });
});
