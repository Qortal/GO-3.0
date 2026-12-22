import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { forwardRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AccountPanelNames } from './MobileAccountPanel';
import { MobileTopBar } from './MobileTopBar';
import {
  chooseName,
  rememberAccountNames,
  resetChosenNameMemory,
} from '../../utils/chosenName';

// GO: the name the top bar uses for the account, and the names it gives the
// account panel. The panel and the avatar are stubbed to show what they get;
// everything else the bar hosts is stubbed.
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
// The account's names are read from this node (useAccountNames).
vi.mock('../../utils/globalApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/globalApi')>()),
  getBaseApiReact: () => 'http://node.test',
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
// The tab on screen, if any (set per test).
const openTabs = vi.hoisted(() => ({
  tabs: [] as Record<string, unknown>[],
  selectedTab: null as Record<string, unknown> | null,
}));
vi.mock('./useOpenTabs', () => ({
  useOpenTabs: () => openTabs,
}));
vi.mock('./tabQortalLink', () => ({ liveTabQortalUrl: () => '' }));
vi.mock('./useTopBarPin', () => ({ useTopBarPin: () => null }));
vi.mock('../QortalUserAvatar', () => ({
  QortalUserAvatar: ({ primaryName }: { primaryName?: string }) => (
    <span data-testid="bar-avatar" data-name={primaryName} />
  ),
}));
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
vi.mock('./MobileAccountPanel', () => ({
  MobileAccountPanel: ({
    open,
    primaryName,
    shownName,
    accountNames,
  }: {
    open: boolean;
    primaryName: string;
    shownName?: string;
    accountNames?: AccountPanelNames | null;
  }) =>
    open ? (
      <div
        aria-label="account panel"
        data-primary-name={primaryName}
        data-shown-name={shownName}
        data-names={accountNames?.names.join('|')}
        data-status={accountNames?.status}
        data-open-tabs={accountNames?.openTabIds.join('|')}
      />
    ) : null,
}));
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
  MobileTopBarSearch: ({
    onExpandedChange,
  }: {
    onExpandedChange: (v: boolean) => void;
  }) => (
    <button
      type="button"
      aria-label="open search"
      onClick={() => onExpandedChange(true)}
    />
  ),
}));

const ADDRESS = 'QAccount';

/** Core's list of the account's names, answered per request. */
let coreNames: string[];
let namesReads: number;

beforeEach(() => {
  window.localStorage.clear();
  resetChosenNameMemory();
  coreNames = ['Viewer', 'Second Name'];
  namesReads = 0;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      if (String(url).includes(`/names/address/${ADDRESS}`)) {
        namesReads += 1;
        return {
          ok: true,
          status: 200,
          json: async () => coreNames.map((name) => ({ name })),
        };
      }
      return { ok: false, status: 404, json: async () => ({}) };
    })
  );
});

afterEach(() => {
  cleanup();
  openTabs.tabs = [];
  openTabs.selectedTab = null;
  window.localStorage.clear();
  resetChosenNameMemory();
  vi.unstubAllGlobals();
});

const renderBar = () =>
  render(
    <Provider store={createStore()}>
      <MobileTopBar
        userInfo={{ address: ADDRESS, name: 'Viewer' }}
        onOpenWalletsApp={vi.fn()}
        onOpenSendQort={vi.fn()}
        onOpenDrawerLookup={vi.fn()}
        onOpenMinting={vi.fn()}
        onOpenSettings={vi.fn()}
        onLogout={vi.fn()}
        desktopViewMode="chat"
        setDesktopViewMode={vi.fn()}
      />
    </Provider>
  );

const barAvatarName = () =>
  screen.getByTestId('bar-avatar').getAttribute('data-name');

const openPanel = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
  return screen.getByLabelText('account panel');
};

describe('the top bar and the name chosen in the account panel', () => {
  it('shows the primary name without a choice', async () => {
    renderBar();
    await waitFor(() => expect(namesReads).toBe(1));
    expect(barAvatarName()).toBe('Viewer');
  });

  it("shows the chosen name once Core lists it among the account's names", async () => {
    window.localStorage.setItem(
      `chosen-name-v1:${ADDRESS}`,
      JSON.stringify({ chosen: 'Second Name', uses: {} })
    );
    renderBar();
    // A choice from an earlier run counts once Core has listed the names.
    await waitFor(() => expect(barAvatarName()).toBe('Second Name'));
  });

  it('drops a chosen name Core no longer lists for the account', async () => {
    window.localStorage.setItem(
      `chosen-name-v1:${ADDRESS}`,
      JSON.stringify({ chosen: 'Second Name', uses: {} })
    );
    coreNames = ['Viewer'];
    renderBar();
    await waitFor(() => expect(namesReads).toBe(1));
    expect(barAvatarName()).toBe('Viewer');
  });

  it('follows a switch at once', async () => {
    renderBar();
    await waitFor(() => expect(namesReads).toBe(1));
    act(() => chooseName(ADDRESS, 'Second Name', 'Viewer'));
    expect(barAvatarName()).toBe('Second Name');
  });

  it('gives the panel the names, the name in use and the open tabs, and reads the names again when it opens', async () => {
    openTabs.tabs = [{ tabId: 'tab-1' }, { tabId: 'tab-2' }, { name: 'x' }];
    rememberAccountNames(ADDRESS, ['Viewer', 'Second Name']);
    chooseName(ADDRESS, 'Second Name', 'Viewer');
    renderBar();
    await waitFor(() => expect(namesReads).toBe(1));
    coreNames = ['Viewer', 'Second Name', 'Third'];
    const panel = openPanel();
    await waitFor(() => expect(namesReads).toBe(2));
    await waitFor(() =>
      expect(panel.getAttribute('data-names')).toBe('Viewer|Second Name|Third')
    );
    expect(panel.getAttribute('data-primary-name')).toBe('Viewer');
    expect(panel.getAttribute('data-shown-name')).toBe('Second Name');
    expect(panel.getAttribute('data-status')).toBe('ready');
    expect(panel.getAttribute('data-open-tabs')).toBe('tab-1|tab-2');
  });

  it('falls back to the primary name when the panel opens after the chosen name was sold', async () => {
    coreNames = ['Viewer', 'Second Name', 'Third'];
    renderBar();
    await waitFor(() => expect(namesReads).toBe(1));
    act(() => chooseName(ADDRESS, 'Second Name', 'Viewer'));
    expect(barAvatarName()).toBe('Second Name');

    // Sold while GO runs: the account keeps its other two names.
    coreNames = ['Viewer', 'Third'];
    const panel = openPanel();
    await waitFor(() => expect(namesReads).toBe(2));

    await waitFor(() => expect(barAvatarName()).toBe('Viewer'));
    expect(panel.getAttribute('data-shown-name')).toBe('Viewer');
    // The names still owned stay there to switch to.
    expect(panel.getAttribute('data-names')).toBe('Viewer|Third');
    expect(window.localStorage.getItem(`chosen-name-v1:${ADDRESS}`)).toContain(
      '"chosen":null'
    );

    act(() => chooseName(ADDRESS, 'Third', 'Viewer'));
    expect(barAvatarName()).toBe('Third');
  });
});
