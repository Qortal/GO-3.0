import { ThemeProvider } from '@mui/material/styles';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import { userInfoAtom } from '../../atoms/global';
import { lightTheme } from '../../styles/theme-light';
import {
  chooseName,
  chosenNameFor,
  rememberAccountNames,
  resetChosenNameMemory,
} from '../../utils/chosenName';
import { GlobalQortalNavBar } from './GlobalQortalNavBar';

// The wide layout's account menu and the account's names; the bar's other
// widgets are not under test here.
vi.mock('../QMailStatus', () => ({ QMailStatus: () => null }));
vi.mock('../GeneralNotifications', () => ({
  GeneralNotifications: () => null,
}));
vi.mock('../TaskManager/TaskManager', () => ({ TaskManager: () => null }));
vi.mock('../GlobalActions/GlobalActions', () => ({
  GlobalActions: () => null,
}));
vi.mock('./SubscriptionsStatus', () => ({ SubscriptionsStatus: () => null }));
vi.mock('../Apps/AppBookmarks', () => ({ AppBookmarksButton: () => null }));
vi.mock('../../utils/globalApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/globalApi')>()),
  getBaseApiReact: () => 'http://node.test',
  getBaseApiReactForAvatar: () => 'http://node.test',
}));
vi.mock('../../hooks/useHandlePrivateApps', () => ({
  useHandlePrivateApps: () => ({ openApp: vi.fn(), status: '' }),
}));
vi.mock('../Apps/AppsLauncher/useLauncherBookmarks', () => ({
  useLauncherBookmarks: () => ({ data: null, isReady: true }),
}));

const ADDRESS = 'QViewer';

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
  window.localStorage.clear();
  resetChosenNameMemory();
  vi.unstubAllGlobals();
});

const renderBar = () => {
  const store = createStore();
  const userInfo = { address: ADDRESS, name: 'Viewer' };
  store.set(userInfoAtom, userInfo);
  render(
    <Provider store={store}>
      <ThemeProvider theme={lightTheme}>
        <GlobalQortalNavBar
          desktopViewMode="apps"
          utilityNav={{
            desktopViewMode: 'apps',
            extState: 'authenticated',
            isMainWindow: true,
            userInfo,
            onOpenSettings: vi.fn(),
            onOpenDrawerLookup: vi.fn(),
            onOpenWalletsApp: vi.fn(),
            onLock: vi.fn(),
            onLogout: vi.fn(),
            getUserInfo: vi.fn(async () => {}),
            onOpenMinting: vi.fn(),
            onBackupWallet: vi.fn(),
          }}
        />
      </ThemeProvider>
    </Provider>
  );
};

// Hidden from the accessibility tree while the menu is open over it.
const accountButton = () =>
  screen.getByRole('button', { hidden: true, name: /^Account menu, status/ });

/** The letter the account button's avatar shows (no picture in tests). */
const barAvatarLetter = () => accountButton().textContent;

/**
 * overflow-y as a browser takes it from the rules on `element`, the
 * overflow shorthand included (jsdom's computed style leaves that out).
 */
const overflowYOf = (element: Element) => {
  let value = '';
  for (const sheet of Array.from(document.styleSheets)) {
    for (const rule of Array.from(sheet.cssRules)) {
      if (!(rule instanceof CSSStyleRule)) continue;
      const classes = rule.selectorText.match(/^\.([\w-]+)$/);
      if (!classes || !element.classList.contains(classes[1])) continue;
      for (const property of Array.from(rule.style)) {
        if (property === 'overflow' || property === 'overflow-y') {
          // 'overflow: hidden auto' gives x, then y.
          value = rule.style.getPropertyValue(property).split(' ').pop() ?? '';
        }
      }
    }
  }
  return value;
};

const openMenu = () => {
  fireEvent.click(accountButton());
  return screen.getByRole('presentation');
};

describe('the account menu of the wide layout and the account names', () => {
  it('shows the name chosen on this device, with the primary name under it', async () => {
    window.localStorage.setItem(
      `chosen-name-v1:${ADDRESS}`,
      JSON.stringify({ chosen: 'Second Name', uses: {} })
    );
    renderBar();
    // A choice from an earlier run counts once Core has listed the names.
    await waitFor(() => expect(barAvatarLetter()).toBe('S'));

    const menu = openMenu();
    expect(within(menu).getByText('Primary name: Viewer')).toBeVisible();
    expect(
      within(menu).getByRole('menuitem', { name: 'Switch name' })
    ).toHaveTextContent('Second Name');
  });

  it("switches to another of the account's names", async () => {
    renderBar();
    await waitFor(() => expect(namesReads).toBe(1));
    expect(barAvatarLetter()).toBe('V');

    const menu = openMenu();
    fireEvent.click(
      within(menu).getByRole('menuitem', { name: 'Switch name' })
    );
    fireEvent.click(
      within(menu).getByRole('menuitemradio', { name: /Second Name/ })
    );

    expect(chosenNameFor(ADDRESS)).toBe('Second Name');
    expect(barAvatarLetter()).toBe('S');
    expect(within(menu).getByText('Primary name: Viewer')).toBeVisible();
  });

  it('falls back to the primary name when the menu opens after the chosen name was sold', async () => {
    rememberAccountNames(ADDRESS, ['Viewer', 'Second Name']);
    chooseName(ADDRESS, 'Second Name', 'Viewer');
    renderBar();
    await waitFor(() => expect(namesReads).toBe(1));
    expect(barAvatarLetter()).toBe('S');

    // Sold while GO runs.
    coreNames = ['Viewer'];
    const menu = openMenu();
    await waitFor(() => expect(namesReads).toBe(2));

    await waitFor(() => expect(barAvatarLetter()).toBe('V'));
    expect(chosenNameFor(ADDRESS)).toBeNull();
    expect(within(menu).queryByText(/^Primary name:/)).toBeNull();
    // One name left: nothing to switch to.
    expect(
      within(menu).queryByRole('menuitem', { name: 'Switch name' })
    ).toBeNull();
  });

  it('closes the list of names on Android Back, then the menu', async () => {
    renderBar();
    await waitFor(() => expect(namesReads).toBe(1));
    const menu = openMenu();
    fireEvent.click(
      within(menu).getByRole('menuitem', { name: 'Switch name' })
    );
    expect(
      within(menu).getByRole('group', { name: 'Your names' })
    ).toBeVisible();

    const back = () =>
      act(() => {
        window.dispatchEvent(
          new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true })
        );
      });
    back();
    expect(
      within(menu).queryByRole('group', { name: 'Your names' })
    ).toBeNull();
    expect(screen.getByRole('presentation')).toBeInTheDocument();

    back();
    await waitFor(() => expect(screen.queryByRole('presentation')).toBeNull());
  });

  it('scrolls when the menu with the names listed is taller than the window', async () => {
    renderBar();
    await waitFor(() => expect(namesReads).toBe(1));
    const menu = openMenu();
    await waitFor(() => expect(namesReads).toBe(2));
    fireEvent.click(
      within(menu).getByRole('menuitem', { name: 'Switch name' })
    );
    const paper = menu.querySelector('.MuiPopover-paper');
    expect(paper).not.toBeNull();
    // Popover keeps the menu within the window: the rows below its edge,
    // Send QORT among them, are reached by scrolling it.
    expect(overflowYOf(paper as Element)).toBe('auto');
  });

  it('has no name tile for an account with one name', async () => {
    coreNames = ['Viewer'];
    renderBar();
    await waitFor(() => expect(namesReads).toBe(1));
    const menu = openMenu();
    await waitFor(() => expect(namesReads).toBe(2));
    expect(within(menu).queryByText('Name')).toBeNull();
    expect(within(menu).queryByRole('menuitem')).toBeNull();
  });
});
