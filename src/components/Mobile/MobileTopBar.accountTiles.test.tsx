import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { forwardRef } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  taskWindowOpenAtom,
  txIndicatorAtom,
} from '../TaskManager/taskWindowState';
import { getDefaultStore } from 'jotai';
import {
  refillAppBudget,
  resetAppBudgetsForTests,
} from '../../qortal/appBudgets';
import {
  appBudgetsWindowAtom,
  closeAppBudgetsWindow,
} from '../AppBudgets/appBudgetsWindowState';
import type { AccountAction } from './MobileAccountPanel';
import { MobileTopBar } from './MobileTopBar';
import enCore from '../../i18n/locales/en/core.json';

// GO: the account panel's tiles and the ring around the avatar. The panel
// is stubbed to list its tiles; everything else the bar hosts is stubbed.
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
vi.mock('./MobileAccountPanel', () => ({
  MobileAccountPanel: ({
    open,
    actions,
  }: {
    open: boolean;
    actions: AccountAction[];
  }) =>
    open ? (
      <ul aria-label="account panel">
        {actions.map((action) => (
          <li key={action.label}>
            <button
              data-accent={action.accent ? 'true' : 'false'}
              data-badge={action.badge ?? ''}
              type="button"
              onClick={action.onClick}
            >
              {action.label}
            </button>
          </li>
        ))}
      </ul>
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

const openExplorer = vi.fn();
const renderBar = (store = createStore(), desktopViewMode = 'chat') => {
  render(
    <Provider store={store}>
      <MobileTopBar
        userInfo={{ address: 'QAccount', name: 'Viewer' }}
        onOpenWalletsApp={vi.fn()}
        onOpenSendQort={vi.fn()}
        onOpenDrawerLookup={openExplorer}
        onOpenMinting={vi.fn()}
        onOpenSettings={vi.fn()}
        onLogout={vi.fn()}
        desktopViewMode={desktopViewMode}
        setDesktopViewMode={vi.fn()}
      />
    </Provider>
  );
  return store;
};

const openAccountPanel = () => {
  fireEvent.click(screen.getByRole('button', { name: 'Account menu' }));
  return screen.getByRole('list', { name: 'account panel' });
};

const tileLabels = () =>
  screen
    .getAllByRole('button')
    .filter((button) => button.closest('ul'))
    .map((button) => button.textContent);

afterEach(() => {
  cleanup();
  openTabs.tabs = [];
  openTabs.selectedTab = null;
  closeAppBudgetsWindow();
  window.localStorage.clear();
  resetAppBudgetsForTests();
});

describe('the account panel’s ongoing transactions tile', () => {
  it('comes right after Notifications', () => {
    renderBar();
    openAccountPanel();
    const labels = tileLabels();
    const notifications = labels.indexOf('Notifications');
    expect(notifications).toBe(0);
    expect(labels.slice(notifications, notifications + 3)).toEqual([
      'Notifications',
      'core:app_budgets.tile',
      'core:message.generic.ongoing_transactions',
    ]);
    // Shown with the first letter capitalised: "Budgets", then "Ongoing
    // transactions".
    expect(enCore.app_budgets.tile).toBe('budgets');
    expect(enCore.message.generic.ongoing_transactions).toBe(
      'ongoing transactions'
    );
  });

  it('counts those on their way', () => {
    const store = createStore();
    store.set(txIndicatorAtom, {
      state: 'pending',
      run: null,
      pending: 2,
      publish: null,
    });
    renderBar(store);
    openAccountPanel();
    const tile = screen.getByRole('button', {
      name: 'core:message.generic.ongoing_transactions',
    });
    expect(tile.getAttribute('data-badge')).toBe('2');
    expect(tile.getAttribute('data-accent')).toBe('true');
  });

  it('has no count with none on their way', () => {
    renderBar();
    openAccountPanel();
    const tile = screen.getByRole('button', {
      name: 'core:message.generic.ongoing_transactions',
    });
    expect(tile.getAttribute('data-badge')).toBe('');
    expect(tile.getAttribute('data-accent')).toBe('false');
  });

  it('opens the ongoing transactions window', () => {
    const store = renderBar();
    openAccountPanel();
    fireEvent.click(
      screen.getByRole('button', {
        name: 'core:message.generic.ongoing_transactions',
      })
    );
    expect(store.get(taskWindowOpenAtom)).toBe(true);
  });
});

describe('the account panel’s budgets tile', () => {
  const APP_TAB = { tabId: 't1', name: 'Opened-App', service: 'APP' };
  const showApp = (tab: Record<string, unknown>) => {
    openTabs.tabs = [tab];
    openTabs.selectedTab = tab;
  };
  const budgetsTile = () =>
    screen.getByRole('button', { name: 'core:app_budgets.tile' });

  it('opens the budgets window with the app on screen', () => {
    showApp(APP_TAB);
    renderBar(createStore(), 'apps');
    openAccountPanel();
    fireEvent.click(budgetsTile());
    expect(getDefaultStore().get(appBudgetsWindowAtom)).toEqual({
      open: true,
      app: { service: 'APP', name: 'Opened-App' },
      tabId: 't1',
      activityFor: null,
    });
  });

  it.each([
    ['another view is on screen', APP_TAB, 'chat'],
    ['a page of GO is on screen', { tabId: 't2', service: 'INTERNAL' }, 'apps'],
    [
      'a private app is on screen',
      {
        tabId: 't3',
        name: 'Opened-App',
        service: 'APP',
        isPrivate: true,
        privateAppProperties: { name: 'Opened-App', service: 'APP' },
      },
      'apps',
    ],
  ])('opens it with every budget and no app when %s', (_label, tab, mode) => {
    showApp(tab);
    renderBar(createStore(), mode);
    openAccountPanel();
    fireEvent.click(budgetsTile());
    expect(getDefaultStore().get(appBudgetsWindowAtom)).toMatchObject({
      open: true,
      app: null,
      tabId: null,
    });
  });

  it('is marked while the app on screen has a budget running', () => {
    refillAppBudget(
      'QAccount',
      { service: 'APP', name: 'Opened-App' },
      {
        amount: BigInt(100000000),
        expiresAt: Date.now() + 86_400_000,
        limits: 'standard',
      }
    );
    showApp(APP_TAB);
    renderBar(createStore(), 'apps');
    openAccountPanel();
    expect(budgetsTile().getAttribute('data-accent')).toBe('true');
  });

  it('is not marked for another account’s budget', () => {
    refillAppBudget(
      'QOtherAccount',
      { service: 'APP', name: 'Opened-App' },
      {
        amount: BigInt(100000000),
        expiresAt: Date.now() + 86_400_000,
        limits: 'standard',
      }
    );
    showApp(APP_TAB);
    renderBar(createStore(), 'apps');
    openAccountPanel();
    expect(budgetsTile().getAttribute('data-accent')).toBe('false');
  });
});

describe('the account panel’s Explorer tile', () => {
  it('is named Explorer, as everywhere else that opens it', () => {
    renderBar();
    openAccountPanel();
    expect(tileLabels()).not.toContain('Address book');
    openExplorer.mockClear();
    fireEvent.click(
      screen.getByRole('button', { name: 'core:quick_tools_pad.user_search' })
    );
    expect(openExplorer).toHaveBeenCalledTimes(1);
    expect(enCore.quick_tools_pad.user_search).toBe('Explorer');
  });
});

describe('the ring around the account avatar', () => {
  it('sits in the avatar’s corner and describes the avatar button', () => {
    const store = renderBar();
    const ring = screen.getByTestId('AvatarTxRing');
    expect(ring.closest('[data-go-notifications-anchor]')).not.toBeNull();
    expect(ring.getAttribute('data-state')).toBe('idle');
    act(() => {
      store.set(txIndicatorAtom, {
        state: 'pending',
        run: null,
        pending: 1,
        publish: null,
      });
    });
    expect(ring.getAttribute('data-state')).toBe('pending');
    const avatar = screen.getByRole('button', { name: 'Account menu' });
    const describedBy = avatar.getAttribute('aria-describedby');
    expect(describedBy).toBeTruthy();
    expect(document.getElementById(describedBy!)?.textContent).toBe(
      'core:tx_window.bar.pending'
    );
  });
});
