import { ThemeProvider } from '@mui/material/styles';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Initialises the shared i18n instance so useTranslation resolves real strings.
import '../../i18n/i18n';
import { userInfoAtom } from '../../atoms/global';
import { appLockedAtom } from '../../atoms/presence';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import {
  findAppBudget,
  refillAppBudget,
  resetAppBudgetsForTests,
  takeFromAppBudget,
  type BudgetApp,
} from '../../qortal/appBudgets';
import { lightTheme } from '../../styles/theme-light';
import { closeGoWindows } from '../../utils/closeGoWindows';
import { AppBudgetsWindow } from './AppBudgetsWindow';
import {
  appBudgetsWindowAtom,
  budgetAppOfTab,
  closeAppBudgetsWindow,
  openAppBudgetsWindow,
} from './appBudgetsWindowState';

// GO's app budgets window, as the account panel's Budgets tile opens it:
// the app on screen first, then the account's other budgets.
vi.mock('../../utils/globalApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/globalApi')>()),
  getBaseApiReact: () => 'http://node.test',
  getBaseApiReactForAvatar: () => 'http://node.test',
}));

const ACCOUNT = 'QViewer';
const OTHER_ACCOUNT = 'QOtherViewer';
const QORT = BigInt(100000000);
const DAY = 24 * 60 * 60 * 1000;
const APP: BudgetApp = { service: 'APP', name: 'Opened-App' };
const SITE: BudgetApp = { service: 'WEBSITE', name: 'Opened-App' };
const APP_TAB = { tabId: 't1', name: 'Opened-App', service: 'APP' };

const store = getDefaultStore();
let viewMode = 'apps';
let shownTab: Record<string, unknown> | null = null;

const renderWindow = (mode = 'apps') => {
  viewMode = mode;
  shownTab = null;
  store.set(userInfoAtom, { address: ACCOUNT, name: 'Viewer' });
  render(
    <ThemeProvider theme={lightTheme}>
      <AppBudgetsWindow />
    </ThemeProvider>
  );
};

/** The tab on screen when the Budgets tile is tapped. */
const showTab = (tab: Record<string, unknown> | null) => {
  shownTab = tab;
};

const window_ = () => screen.queryByRole('dialog', { name: 'App budgets' });

/** Taps the Budgets tile. */
const openPanel = () => {
  act(() =>
    openAppBudgetsWindow({
      app: budgetAppOfTab(shownTab, viewMode),
      tabId: shownTab?.tabId ? String(shownTab.tabId) : null,
    })
  );
  return screen.getByRole('dialog', { name: 'App budgets' });
};

const give = (amount: bigint, app = APP, address = ACCOUNT) =>
  act(() => {
    refillAppBudget(address, app, {
      amount,
      expiresAt: Date.now() + 30 * DAY,
      limits: 'standard',
    });
  });

/** A hardware back press, as the Capacitor bridge sends it. */
const pressBack = () => {
  const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

beforeEach(() => {
  window.localStorage.clear();
  resetAppBudgetsForTests();
});

afterEach(() => {
  act(() => closeAppBudgetsWindow());
  store.set(userInfoAtom, null);
  store.set(appLockedAtom, false);
  vi.restoreAllMocks();
  vi.useRealTimers();
});

describe('the app budgets window', () => {
  it('lists every budget when no app is on screen, without a section for one app', () => {
    renderWindow('home');
    give(QORT);
    give(QORT, SITE);
    const panel = openPanel();
    expect(within(panel).queryByText('This app')).toBeNull();
    expect(within(panel).getByText('All budgets')).toBeTruthy();
    expect(within(panel).getByTestId('app-budget-APP-Opened-App')).toBeTruthy();
    expect(
      within(panel).getByTestId('app-budget-WEBSITE-Opened-App')
    ).toBeTruthy();
  });

  it('says there are none yet', () => {
    renderWindow('home');
    const panel = openPanel();
    expect(within(panel).getByText(/No budgets yet/)).toBeTruthy();
  });

  it('says that chat messages from apps still ask', () => {
    renderWindow('home');
    const panel = openPanel();
    expect(
      within(panel).getByText(/Chat messages from apps still ask/)
    ).toBeTruthy();
  });

  it('adds a budget for the app on screen, for this account only', () => {
    renderWindow();
    showTab(APP_TAB);
    const panel = openPanel();
    expect(within(panel).getByText('This app')).toBeTruthy();
    expect(within(panel).getByText(/Opened-App has no budget/)).toBeTruthy();
    // 1 QORT, a month and the standard limits are picked to start with.
    expect(
      within(panel).getByText('About 100 actions at 0.01 QORT each')
    ).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { name: 'Add budget' }));

    const budget = findAppBudget(ACCOUNT, APP);
    expect(budget).toMatchObject({
      total: '100000000',
      used: '0',
      limits: 'standard',
    });
    expect(budget.expiresAt).toBeGreaterThan(Date.now() + 27 * DAY);
    expect(findAppBudget(OTHER_ACCOUNT, APP)).toBeNull();
    expect(within(panel).getByText('0 of 1 QORT used')).toBeTruthy();
  });

  it('adds a custom amount with no end date and no limit', () => {
    renderWindow();
    showTab(APP_TAB);
    const panel = openPanel();
    fireEvent.click(within(panel).getByRole('button', { name: 'Custom' }));
    const add = within(panel).getByRole('button', { name: 'Add budget' });
    const field = within(panel).getByRole('textbox', {
      name: 'Amount in QORT',
    });
    fireEvent.change(field, { target: { value: '0.001' } });
    expect(within(panel).getByText('From 0.01 to 1,000 QORT')).toBeTruthy();
    expect((add as HTMLButtonElement).disabled).toBe(true);
    fireEvent.change(field, { target: { value: '2.5' } });
    fireEvent.click(within(panel).getByRole('button', { name: 'No end date' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'No limit' }));
    fireEvent.click(add);
    expect(findAppBudget(ACCOUNT, APP)).toMatchObject({
      total: '250000000',
      expiresAt: null,
      limits: 'none',
    });
  });

  it("doesn't take a website's budget for a Q-App of the same name", () => {
    renderWindow();
    showTab(APP_TAB);
    give(QORT, SITE);
    const panel = openPanel();
    expect(within(panel).getByText(/Opened-App has no budget/)).toBeTruthy();
    expect(within(panel).getByText('Other budgets')).toBeTruthy();
  });

  it.each([
    ['a launcher tab', { tabId: 't2', internal: 'launcher' }],
    ['a page of GO', { tabId: 't3', name: 'Wallets', service: 'INTERNAL' }],
    [
      'a preview',
      {
        tabId: 't5',
        name: 'Opened-App',
        service: 'APP',
        isPreview: true,
        url: 'blob:preview',
      },
    ],
    [
      'a private app',
      {
        tabId: 't4',
        name: 'Opened-App',
        service: 'APP',
        isPrivate: true,
        privateAppProperties: { name: 'Opened-App', service: 'APP' },
      },
    ],
  ])('offers no budget for %s', (_label, tab) => {
    renderWindow();
    showTab(tab);
    const panel = openPanel();
    expect(within(panel).queryByText('This app')).toBeNull();
  });

  it('offers no budget for an app while another view is on screen', () => {
    renderWindow('home');
    showTab(APP_TAB);
    const panel = openPanel();
    expect(within(panel).queryByText('This app')).toBeNull();
  });

  it('shows the other account its own budgets', () => {
    renderWindow();
    showTab(APP_TAB);
    give(QORT);
    act(() => {
      store.set(userInfoAtom, { address: OTHER_ACCOUNT, name: 'Other' });
    });
    const panel = openPanel();
    expect(within(panel).getByText(/Opened-App has no budget/)).toBeTruthy();
  });

  it('follows the budget as requests use it', () => {
    renderWindow();
    showTab(APP_TAB);
    give(QORT);
    const panel = openPanel();
    expect(within(panel).getByText('0 of 1 QORT used')).toBeTruthy();
    act(() => {
      const decision = takeFromAppBudget({
        address: ACCOUNT,
        app: APP,
        kind: 'vote',
        count: 1,
        fee: BigInt(1000000),
      });
      if (decision.kind === 'take') decision.ticket.done();
    });
    expect(within(panel).getByText('0.01 of 1 QORT used')).toBeTruthy();
    expect(within(panel).getByText('1 action')).toBeTruthy();
  });

  it('shows one budget with its actions when opened from the notice', () => {
    renderWindow('home');
    give(QORT);
    give(QORT, SITE);
    const id = findAppBudget(ACCOUNT, APP).id;
    act(() => openAppBudgetsWindow({ activityFor: id }));
    const panel = screen.getByRole('dialog', { name: 'App budgets' });
    expect(within(panel).getByTestId('app-budget-APP-Opened-App')).toBeTruthy();
    expect(
      within(panel).queryByTestId('app-budget-WEBSITE-Opened-App')
    ).toBeNull();
    expect(within(panel).queryByText('All budgets')).toBeNull();
  });
});

describe('what the window does with a budget', () => {
  const openWithBudget = () => {
    renderWindow();
    showTab(APP_TAB);
    give(QORT);
    return openPanel();
  };

  it('tops up what is left', () => {
    const panel = openWithBudget();
    fireEvent.click(within(panel).getByRole('button', { name: 'Top up' }));
    fireEvent.click(within(panel).getByRole('button', { name: '5 QORT' }));
    // The amount only: the end date and limits stay.
    expect(within(panel).queryByText('Ends')).toBeNull();
    fireEvent.click(
      within(panel).getAllByRole('button', { name: 'Top up' }).pop()
    );
    expect(findAppBudget(ACCOUNT, APP).total).toBe('600000000');
    expect(within(panel).getByText('0 of 6 QORT used')).toBeTruthy();
  });

  it('changes the end date and limits', () => {
    const panel = openWithBudget();
    fireEvent.click(within(panel).getByRole('button', { name: 'Change' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'In 1 year' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Higher' }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Save' }));
    const budget = findAppBudget(ACCOUNT, APP);
    expect(budget.limits).toBe('higher');
    expect(budget.expiresAt).toBeGreaterThan(Date.now() + 300 * DAY);
  });

  it('removes it after asking', () => {
    const panel = openWithBudget();
    fireEvent.click(within(panel).getByRole('button', { name: 'Remove' }));
    expect(
      within(panel).getByText(/Remove Opened-App's budget\?/)
    ).toBeTruthy();
    fireEvent.click(
      within(panel).getAllByRole('button', { name: 'Remove' }).pop()
    );
    expect(findAppBudget(ACCOUNT, APP)).toBeNull();
    expect(within(panel).getByText(/Opened-App has no budget/)).toBeTruthy();
  });

  it('lists an ended budget with Renew, which starts it again with the new amount', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    renderWindow('home');
    act(() => {
      refillAppBudget(
        ACCOUNT,
        APP,
        { amount: QORT, expiresAt: Date.now() + DAY, limits: 'standard' },
        Date.now()
      );
    });
    vi.setSystemTime(Date.now() + 2 * DAY);
    const panel = openPanel();
    expect(within(panel).getByText('Ended')).toBeTruthy();
    fireEvent.click(within(panel).getByRole('button', { expanded: false }));
    fireEvent.click(within(panel).getByRole('button', { name: 'Renew' }));
    fireEvent.click(within(panel).getByRole('button', { name: '10 QORT' }));
    fireEvent.click(
      within(panel).getAllByRole('button', { name: 'Renew' }).pop()
    );
    const budget = findAppBudget(ACCOUNT, APP);
    expect(BigInt(budget.total) - BigInt(budget.used)).toBe(QORT * BigInt(10));
    expect(budget.expiresAt).toBeGreaterThan(Date.now());
  });

  it('says so when the budget could not be saved', () => {
    const panel = openWithBudget();
    fireEvent.click(within(panel).getByRole('button', { name: 'Top up' }));
    vi.spyOn(console, 'error').mockImplementation(() => {});
    const setItem = vi
      .spyOn(Storage.prototype, 'setItem')
      .mockImplementation(() => {
        throw new Error('full');
      });
    fireEvent.click(
      within(panel).getAllByRole('button', { name: 'Top up' }).pop()
    );
    setItem.mockRestore();
    expect(
      within(panel).getByText("The budget couldn't be saved on this phone.")
    ).toBeTruthy();
    expect(findAppBudget(ACCOUNT, APP).total).toBe('100000000');
  });
});

describe('closing the app budgets window', () => {
  it('closes with Android Back, and Back is left alone once it is closed', async () => {
    renderWindow('home');
    openPanel();
    expect(pressBack()).toBe(true);
    expect(store.get(appBudgetsWindowAtom).open).toBe(false);
    await waitFor(() => expect(window_()).toBeNull());
    expect(pressBack()).toBe(false);
  });

  it("closes with GO's other windows", async () => {
    renderWindow('home');
    openPanel();
    act(() => closeGoWindows());
    expect(store.get(appBudgetsWindowAtom).open).toBe(false);
    await waitFor(() => expect(window_()).toBeNull());
  });

  it('closes with its close button', async () => {
    renderWindow('home');
    const panel = openPanel();
    fireEvent.click(within(panel).getByRole('button', { name: /close/i }));
    await waitFor(() => expect(window_()).toBeNull());
  });

  it('closes when GO locks, and stays closed after unlocking', async () => {
    renderWindow('home');
    openPanel();
    act(() => store.set(appLockedAtom, true));
    expect(store.get(appBudgetsWindowAtom).open).toBe(false);
    await waitFor(() => expect(window_()).toBeNull());
    act(() => store.set(appLockedAtom, false));
    expect(window_()).toBeNull();
  });

  it("closes when the account changes: it never shows one account's budgets to the next", async () => {
    renderWindow();
    showTab(APP_TAB);
    give(QORT);
    openPanel();
    act(() =>
      store.set(userInfoAtom, { address: OTHER_ACCOUNT, name: 'Other' })
    );
    expect(store.get(appBudgetsWindowAtom).open).toBe(false);
    await waitFor(() => expect(window_()).toBeNull());
  });

  it('does not open while signed out', () => {
    renderWindow('home');
    act(() => store.set(userInfoAtom, null));
    act(() => openAppBudgetsWindow({}));
    expect(window_()).toBeNull();
  });
});
