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
import type { AccountAction } from './MobileAccountPanel';
import { MobileTopBar } from './MobileTopBar';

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
vi.mock('../../constants/constants', () => ({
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

const renderBar = (store = createStore()) => {
  render(
    <Provider store={store}>
      <MobileTopBar
        userInfo={{ address: 'QAccount', name: 'Viewer' }}
        onOpenWalletsApp={vi.fn()}
        onOpenSendQort={vi.fn()}
        onOpenDrawerLookup={vi.fn()}
        onOpenMinting={vi.fn()}
        onOpenSettings={vi.fn()}
        onLogout={vi.fn()}
        onOpenTabs={vi.fn()}
        desktopViewMode="chat"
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
});

describe('the account panel’s ongoing transactions tile', () => {
  it('comes right after Notifications', () => {
    renderBar();
    openAccountPanel();
    const labels = tileLabels();
    const notifications = labels.indexOf('Notifications');
    expect(notifications).toBe(0);
    expect(labels.slice(notifications, notifications + 2)).toEqual([
      'Notifications',
      'core:message.generic.ongoing_transactions',
    ]);
  });

  it('counts those on their way', () => {
    const store = createStore();
    store.set(txIndicatorAtom, { state: 'pending', run: null, pending: 2 });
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

describe('the ring around the account avatar', () => {
  it('sits in the avatar’s corner and describes the avatar button', () => {
    const store = renderBar();
    const ring = screen.getByTestId('AvatarTxRing');
    expect(ring.closest('[data-go-notifications-anchor]')).not.toBeNull();
    expect(ring.getAttribute('data-state')).toBe('idle');
    act(() => {
      store.set(txIndicatorAtom, { state: 'pending', run: null, pending: 1 });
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
