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
import { Provider, createStore, getDefaultStore } from 'jotai';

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
vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
// The details dialog fetches from the node; it is not under test here.
vi.mock('../MobileTabAppDetailsDialog', () => ({
  MobileTabAppDetailsDialog: ({
    open,
    displayTitle,
  }: {
    open: boolean;
    displayTitle: string;
  }) => (open ? <div role="dialog">details of {displayTitle}</div> : null),
}));

import { availableQappsAtom } from '../../../atoms/appsAtoms';
import {
  isUsingImportExportSettingsAtom,
  settingsQDNLastUpdatedAtom,
  sortablePinnedAppsAtom,
  userInfoAtom,
} from '../../../atoms/global';
import { appLockedAtom } from '../../../atoms/presence';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../../utils/events';
import { setPinnedAppsAccount } from '../../../utils/pinnedAppsStorage';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import { closeGoWindows } from '../../../utils/closeGoWindows';
import { APP_BOOKMARKS_STORAGE_KEY } from '../../Apps/AppBookmarks/bookmarkStorage';
import { savedAppsStateAtom } from '../../Apps/AppsLauncher/savedAppsSync';
import { OpenTabsSection } from './OpenTabsSection';

const ADDRESS = 'QPhone';
const bookmarkStore = new Map<string, unknown>();

type Tab = Record<string, unknown>;

const showTabs = (tabs: Tab[], selectedTab: Tab | null = null) => {
  act(() => {
    executeEvent('setTabsToNav', { data: { tabs, selectedTab } });
  });
};

const cards = () =>
  Array.from(document.querySelectorAll<HTMLElement>('[data-open-tab]'));
const cardOf = (key: string) =>
  document.querySelector(`[data-open-tab="${key}"] > div`) as HTMLElement;
const isClosing = (element: HTMLElement) => {
  const style = getComputedStyle(element);
  return (
    style.animation.includes('goTabCardOut') || style.pointerEvents === 'none'
  );
};
const wait = async (ms: number) => {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });
};

/**
 * A long press: the card's menu is there before the finger lifts, and the
 * click that lifting it makes goes nowhere.
 */
const longPress = async (element: Element) => {
  fireEvent.mouseDown(element, { button: 0, clientX: 10, clientY: 10 });
  await wait(330);
  expect(
    screen.getByRole('dialog', { name: 'core:tabs_home.tab_options' })
  ).toBeInTheDocument();
  fireEvent.mouseUp(window, { clientX: 10, clientY: 10 });
  fireEvent.click(document.querySelector('.MuiBackdrop-root') ?? element);
  expect(
    screen.getByRole('dialog', { name: 'core:tabs_home.tab_options' })
  ).toBeInTheDocument();
};
const menuGone = () =>
  waitFor(() =>
    expect(
      screen.queryByRole('dialog', { name: 'core:tabs_home.tab_options' })
    ).toBeNull()
  );

const renderSection = async ({ isVisible = true } = {}) => {
  bookmarkStore.set(APP_BOOKMARKS_STORAGE_KEY, {
    [ADDRESS]: {
      folders: [{ id: 'f1', name: 'Media', createdAt: 1, updatedAt: 1 }],
      bookmarks: [],
      updatedAt: 1,
    },
  });
  const store = createStore();
  store.set(userInfoAtom, { address: ADDRESS, name: 'alice' });
  store.set(isUsingImportExportSettingsAtom, false as never);
  store.set(settingsQDNLastUpdatedAtom, 10 as never);
  store.set(savedAppsStateAtom, {
    address: ADDRESS,
    status: 'read',
    saved: { pins: [], data: { folders: [], bookmarks: [] }, order: [] },
    hasCopy: false,
  });
  store.set(sortablePinnedAppsAtom, [{ name: 'Q-Mail', service: 'APP' }]);
  const ui = (visible: boolean) => (
    <Provider store={store}>
      <ThemeProvider theme={createTheme()}>
        <OpenTabsSection isVisible={visible} />
      </ThemeProvider>
    </Provider>
  );
  const view = render(ui(isVisible));
  // Ready once the phone's own store was read: long presses work then.
  await waitFor(() =>
    expect(
      (prefs.get(`hub_mobile_tab_org_${ADDRESS}`) as any)?.movedToBookmarks
    ).toBe(true)
  );
  await wait(20);
  return {
    container: view.container,
    setVisible: (visible: boolean) => view.rerender(ui(visible)),
  };
};

const events = new Map<string, unknown[]>();
const listeners = new Map<string, (event: CustomEvent) => void>();
const NAMES = [
  'removeTab',
  'closeAllTabs',
  'closeTabs',
  'addTab',
  'updateOpenTab',
  'openGlobalSnackBar',
  'setSelectedTab',
];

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
  for (const name of NAMES) {
    const seen: unknown[] = [];
    events.set(name, seen);
    // The snack bar's detail is its message; the tab events wrap theirs.
    const listener = (event: CustomEvent) =>
      seen.push(event.detail?.data ?? event.detail);
    listeners.set(name, listener);
    subscribeToEvent(name, listener);
  }
});
afterEach(() => {
  for (const [name, listener] of listeners)
    unsubscribeFromEvent(name, listener);
  listeners.clear();
  // The section is mounted with the Apps window: start each test empty.
  showTabs([]);
  setPinnedAppsAccount(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('OpenTabsSection', () => {
  it('shows a card per app, windows of one app on one card, Q-Chat left out', async () => {
    await renderSection();
    showTabs([
      { tabId: 'a', service: 'APP', name: 'Q-Tube' },
      { tabId: 'b', service: 'APP', name: 'Q-Shop' },
      { tabId: 'c', service: 'APP', name: 'Q-Tube', path: 'channel/x' },
      { tabId: 'q', service: 'INTERNAL', internal: 'q-chat' },
    ]);

    expect(cards()).toHaveLength(2);
    // The number of open tabs (windows), not of cards.
    expect(screen.getByText('3')).toBeInTheDocument();
    expect(screen.getAllByLabelText('core:tabs_home.window_n')).toHaveLength(2);
  });

  it('goes back to a tab when its card is tapped', async () => {
    await renderSection();
    showTabs([{ tabId: 'a', service: 'APP', name: 'Q-Tube' }]);

    fireEvent.click(screen.getByRole('button', { name: 'Q-Tube' }));

    expect(events.get('setSelectedTab')).toEqual([
      expect.objectContaining({ tabId: 'a' }),
    ]);
  });

  it('Close all asks AppsDesktop to close every tab', async () => {
    await renderSection();
    showTabs([
      { tabId: 'a', service: 'APP', name: 'Q-Tube', lock: true },
      { tabId: 'b', service: 'APP', name: 'Q-Shop' },
    ]);

    fireEvent.click(screen.getByText('core:tabs_home.close_all'));

    // AppsDesktop keeps the locked ones; the section follows its list.
    expect(events.get('closeAllTabs')).toHaveLength(1);
    expect(events.get('removeTab')).toEqual([]);
  });

  it("a locked tab's × asks without hiding its card", async () => {
    await renderSection();
    showTabs([{ tabId: 'a', service: 'APP', name: 'Q-Tube', lock: true }]);

    fireEvent.click(screen.getByLabelText('core:tabs_home.close_tab'));
    // AppsDesktop asks first; Cancel keeps the tab, so no new list comes.
    await wait(400);

    expect(events.get('removeTab')).toEqual([{ tabId: 'a' }]);
    expect(isClosing(cardOf('APP|q-tube'))).toBe(false);
  });

  it('an unlocked card shrinks away before it closes', async () => {
    await renderSection();
    showTabs([{ tabId: 'b', service: 'APP', name: 'Q-Mail' }]);

    fireEvent.click(screen.getByLabelText('core:tabs_home.close_tab'));

    expect(events.get('removeTab')).toEqual([]);
    expect(isClosing(cardOf('APP|q-mail'))).toBe(true);
    await wait(400);
    expect(events.get('removeTab')).toEqual([{ tabId: 'b' }]);
  });

  it('closing a card with several windows closes only the one it shows', async () => {
    await renderSection();
    showTabs([
      { tabId: 'a', service: 'APP', name: 'Q-Tube' },
      { tabId: 'c', service: 'APP', name: 'Q-Tube', path: 'channel/x' },
    ]);

    fireEvent.click(screen.getByLabelText('core:tabs_home.close_tab'));

    expect(events.get('removeTab')).toHaveLength(1);
  });

  it('long-press opens the options; Change address saves the new page', async () => {
    await renderSection();
    showTabs([
      { tabId: 'a', service: 'APP', name: 'Q-Tube', path: 'channel/x' },
    ]);

    await longPress(screen.getByRole('button', { name: 'Q-Tube' }));
    fireEvent.click(screen.getByText('core:tabs_home.change_address'));
    const input = (await screen.findByLabelText(
      'core:bookmarks.qortal_link'
    )) as HTMLInputElement;
    expect(input.value).toContain('qortal://APP/Q-Tube');

    fireEvent.change(input, { target: { value: 'APP/Q-Tube/video/y' } });
    fireEvent.click(screen.getByText('core:action.save'));

    await waitFor(() =>
      expect(events.get('updateOpenTab')).toEqual([
        expect.objectContaining({
          tabId: 'a',
          service: 'APP',
          name: 'Q-Tube',
          path: 'video/y',
        }),
      ])
    );
  });

  it('Change address takes a name for its app, not for a website', async () => {
    getDefaultStore().set(availableQappsAtom, [
      { service: 'APP', name: 'Torq' },
    ] as never);
    await renderSection();
    showTabs([{ tabId: 'a', service: 'APP', name: 'Q-Tube' }]);
    await longPress(screen.getByRole('button', { name: 'Q-Tube' }));
    fireEvent.click(screen.getByText('core:tabs_home.change_address'));
    fireEvent.change(
      await screen.findByLabelText('core:bookmarks.qortal_link'),
      { target: { value: 'torq' } }
    );
    fireEvent.click(screen.getByText('core:action.save'));
    await waitFor(() =>
      expect(events.get('updateOpenTab')).toEqual([
        expect.objectContaining({ tabId: 'a', service: 'APP', name: 'Torq' }),
      ])
    );
    getDefaultStore().set(availableQappsAtom, []);
  });

  it('Change address changes nothing once GO is locked', async () => {
    let answer = () => {};
    const answered = new Promise<void>((resolve) => (answer = resolve));
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        await answered;
        return { ok: true, json: async () => [] };
      })
    );
    await renderSection();
    showTabs([{ tabId: 'a', service: 'APP', name: 'Q-Tube' }]);
    await longPress(screen.getByRole('button', { name: 'Q-Tube' }));
    fireEvent.click(screen.getByText('core:tabs_home.change_address'));
    fireEvent.change(
      await screen.findByLabelText('core:bookmarks.qortal_link'),
      { target: { value: 'torq' } }
    );
    fireEvent.click(screen.getByText('core:action.save'));
    act(() => getDefaultStore().set(appLockedAtom, true));
    answer();
    await wait(20);
    expect(events.get('updateOpenTab')).toEqual([]);
    getDefaultStore().set(appLockedAtom, false);
  });

  it('a short tap goes to the tab, without the menu', async () => {
    await renderSection();
    showTabs([{ tabId: 'a', service: 'APP', name: 'Q-Tube' }]);
    const card = screen.getByRole('button', { name: 'Q-Tube' });

    fireEvent.mouseDown(card, { button: 0, clientX: 10, clientY: 10 });
    await wait(120);
    fireEvent.mouseUp(window, { clientX: 10, clientY: 10 });
    fireEvent.click(card);
    await wait(300);

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(events.get('setSelectedTab')).toHaveLength(1);
  });

  it('the menu closes the tab with one tap', async () => {
    await renderSection();
    showTabs([
      { tabId: 'a', service: 'APP', name: 'Q-Tube' },
      { tabId: 'b', service: 'APP', name: 'Q-Shop' },
    ]);

    await longPress(screen.getByRole('button', { name: 'Q-Tube' }));
    fireEvent.click(
      screen.getByRole('button', { name: 'core:tabs_home.close_tab' })
    );
    await menuGone();
    await wait(200);

    expect(events.get('removeTab')).toEqual([{ tabId: 'a' }]);
  });

  it('Close others leaves the app that was held, with all its windows', async () => {
    await renderSection();
    showTabs([
      { tabId: 'a', service: 'APP', name: 'Q-Tube' },
      { tabId: 'b', service: 'APP', name: 'Q-Shop' },
      { tabId: 'c', service: 'APP', name: 'Q-Tube', path: 'channel/x' },
      { tabId: 'd', service: 'APP', name: 'Q-Mail', lock: true },
      { tabId: 'q', service: 'INTERNAL', internal: 'q-chat' },
    ]);

    await longPress(screen.getByRole('button', { name: 'Q-Tube' }));
    fireEvent.click(screen.getByText('core:tabs_home.close_others'));

    expect(isClosing(cardOf('APP|q-shop'))).toBe(true);
    // It may stay: AppsDesktop closes no locked tab without asking.
    expect(isClosing(cardOf('APP|q-mail'))).toBe(false);
    expect(isClosing(cardOf('APP|q-tube'))).toBe(false);
    await wait(200);
    expect(events.get('closeTabs')).toEqual([{ tabIds: ['b', 'd'] }]);
    expect(events.get('removeTab')).toEqual([]);
  });

  it('closes every window of an app that has several', async () => {
    await renderSection();
    showTabs([
      { tabId: 'a', service: 'APP', name: 'Q-Tube' },
      { tabId: 'c', service: 'APP', name: 'Q-Tube', path: 'channel/x' },
    ]);

    await longPress(screen.getByRole('button', { name: 'Q-Tube' }));
    expect(screen.queryByText('core:tabs_home.close_others')).toBeNull();
    fireEvent.click(screen.getByText('core:tabs_home.close_windows'));
    await wait(200);

    expect(events.get('closeTabs')).toEqual([{ tabIds: ['a', 'c'] }]);
  });

  it('pins the app from the menu, which stays open', async () => {
    await renderSection();
    showTabs([{ tabId: 'b', service: 'APP', name: 'Q-Shop' }]);

    await longPress(screen.getByRole('button', { name: 'Q-Shop' }));
    fireEvent.click(screen.getByRole('button', { name: 'core:action.pin' }));

    expect(
      await screen.findByRole('button', { name: 'core:action.unpin' })
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('opens the app once more, beside the tab', async () => {
    await renderSection();
    showTabs([{ tabId: 'b', service: 'APP', name: 'Q-Shop', path: 'item/1' }]);

    await longPress(screen.getByRole('button', { name: 'Q-Shop' }));
    fireEvent.click(screen.getByText('core:tabs_home.new_window'));

    expect(events.get('addTab')).toEqual([
      expect.objectContaining({ service: 'APP', name: 'Q-Shop' }),
    ]);
  });

  it('offers no link, pin or folder for an app that is only on this phone', async () => {
    await renderSection();
    showTabs([
      {
        tabId: 'z',
        service: 'APP',
        name: 'Dev: my-app',
        isDevZip: true,
        isPreview: true,
        url: 'http://node/render/hash/x',
      },
    ]);

    await longPress(cardOf('APP|dev: my-app').querySelector('[role=button]')!);

    for (const text of [
      'core:action.pin',
      'core:link_window.share',
      'core:tabs_home.new_window',
      'core:tabs_home.add_to_folder',
      'core:tabs_home.change_address',
      'core:tabs_home.app_details',
    ]) {
      expect(screen.queryByText(text)).toBeNull();
    }
    expect(screen.getByText('core:tabs_home.close_tab')).toBeInTheDocument();
    expect(screen.getByText('core:tabs_home.rename_tab')).toBeInTheDocument();
  });

  it('will not save an address it cannot read', async () => {
    await renderSection();
    showTabs([{ tabId: 'a', service: 'APP', name: 'Q-Tube' }]);

    await longPress(screen.getByRole('button', { name: 'Q-Tube' }));
    fireEvent.click(await screen.findByText('core:tabs_home.change_address'));
    const input = await screen.findByLabelText('core:bookmarks.qortal_link');
    fireEvent.change(input, { target: { value: 'APP/../x' } });

    expect(
      screen.getByText('core:action.save').closest('button')
    ).toBeDisabled();
  });

  it('adds a tab to a pinned folder from its options and says so', async () => {
    await renderSection();
    showTabs([{ tabId: 'b', service: 'APP', name: 'Q-Shop', path: 'cart' }]);

    await longPress(screen.getByRole('button', { name: 'Q-Shop' }));
    // The folders come out from under their row.
    expect(screen.queryByRole('menuitem', { name: 'Media' })).toBeNull();
    fireEvent.click(screen.getByText('core:tabs_home.add_to_folder'));
    fireEvent.click(await screen.findByRole('menuitem', { name: 'Media' }));

    await waitFor(() => {
      const stored = (
        bookmarkStore.get(APP_BOOKMARKS_STORAGE_KEY) as Record<string, any>
      )[ADDRESS];
      expect(stored.bookmarks).toEqual([
        expect.objectContaining({ appName: 'Q-Shop', folderId: 'f1' }),
      ]);
    });
    expect(events.get('openGlobalSnackBar')).toEqual([
      expect.objectContaining({
        message: 'core:tabs_home.added_to_folder',
        type: 'success',
      }),
    ]);
  });

  it('shows the app details from the options', async () => {
    await renderSection();
    showTabs([{ tabId: 'a', service: 'APP', name: 'Q-Tube' }]);

    await longPress(screen.getByRole('button', { name: 'Q-Tube' }));
    fireEvent.click(await screen.findByText('core:tabs_home.app_details'));

    expect(await screen.findByText('details of Q-Tube')).toBeInTheDocument();
  });

  it('Back closes the address dialog, then nothing more', async () => {
    await renderSection();
    showTabs([{ tabId: 'a', service: 'APP', name: 'Q-Tube' }]);
    const pressBack = () => {
      const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
      act(() => {
        window.dispatchEvent(event);
      });
      return event;
    };

    await longPress(screen.getByRole('button', { name: 'Q-Tube' }));
    expect(pressBack().defaultPrevented).toBe(true);
    await menuGone();

    await longPress(screen.getByRole('button', { name: 'Q-Tube' }));
    fireEvent.click(await screen.findByText('core:tabs_home.change_address'));
    await screen.findByLabelText('core:bookmarks.qortal_link');
    expect(pressBack().defaultPrevented).toBe(true);
    await waitFor(() =>
      expect(screen.queryByLabelText('core:bookmarks.qortal_link')).toBeNull()
    );

    // Nothing of the section is open: the press goes on to the window.
    expect(pressBack().defaultPrevented).toBe(false);
  });

  it('closes its dialogs when GO closes its windows', async () => {
    await renderSection();
    showTabs([{ tabId: 'a', service: 'APP', name: 'Q-Tube' }]);

    await longPress(screen.getByRole('button', { name: 'Q-Tube' }));
    fireEvent.click(await screen.findByText('core:tabs_home.rename_tab'));
    await screen.findByLabelText('core:tabs_home.app_name');
    act(() => closeGoWindows());

    await waitFor(() =>
      expect(screen.queryByLabelText('core:tabs_home.app_name')).toBeNull()
    );
  });

  it('shows nothing while no app tab is open', async () => {
    const { container } = await renderSection();
    expect(container).toHaveTextContent('');

    // Q-Chat's tab is not an app tab.
    showTabs([{ tabId: 'q', service: 'INTERNAL', internal: 'q-chat' }]);
    expect(container).toHaveTextContent('');

    showTabs([{ tabId: 'a', service: 'APP', name: 'Q-Tube' }]);
    expect(container).toHaveTextContent('core:tabs_home.open_tabs');
    showTabs([]);
    expect(container).toHaveTextContent('');
  });
});
