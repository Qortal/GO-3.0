import { ThemeProvider } from '@mui/material/styles';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../i18n/i18n';

vi.mock('../utils/globalApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/globalApi')>()),
  getBaseApiReact: () => 'http://127.0.0.1:12391',
}));
// The bell panel's heavy neighbours, not under test here.
vi.mock('../qortal/get', () => ({ revokeAppNotificationRules: vi.fn() }));
vi.mock('../qortal/qortal-requests', () => ({
  getAppsWithNotificationPermission: vi.fn(async () => []),
  getNotificationOsPushDisabledMap: vi.fn(async () => ({})),
  getNotificationPermissionKey: vi.fn(() => ''),
  setNotificationOsPushDisabled: vi.fn(),
  setPermission: vi.fn(),
}));

import { userInfoAtom } from '../atoms/global';
import { appLockedAtom } from '../atoms/presence';
import {
  findAppBudget,
  refillAppBudget,
  resetAppBudgetsForTests,
  takeFromAppBudget,
} from '../qortal/appBudgets';
import { lightTheme } from '../styles/theme-light';
import { appBudgetsWindowAtom } from './AppBudgets/appBudgetsWindowState';
import { GeneralNotifications } from './GeneralNotifications';

// The app budget notice is a card in the bell, counted in its badge.
const ACCOUNT = 'QViewer';
const APP = { service: 'APP' as const, name: 'Opened-App' };
const NOTICE = 'Opened-App used its budget for 50 actions in the last day';
const store = getDefaultStore();

const busyDay = (app: { service: 'APP'; name: string } = APP) =>
  act(() => {
    const start = Date.now();
    refillAppBudget(ACCOUNT, app, {
      amount: BigInt(100000000),
      expiresAt: null,
      limits: 'none',
    });
    for (let i = 0; i < 50; i += 1) {
      const decision = takeFromAppBudget({
        address: ACCOUNT,
        app,
        kind: 'vote',
        count: 1,
        fee: BigInt(1000000),
        now: start + i,
      });
      if (decision.kind !== 'take') throw new Error(decision.kind);
      decision.ticket.done({ poll: `poll-${i}` });
      decision.ticket.release();
    }
  });

const renderBell = () => {
  store.set(userInfoAtom, { address: ACCOUNT });
  render(
    <ThemeProvider theme={lightTheme}>
      <GeneralNotifications />
    </ThemeProvider>
  );
};

// Hidden from the accessibility tree while its own panel is open.
const bell = () =>
  screen.getByRole('button', { hidden: true, name: /^notifications/i });

describe('the app budget notice in the bell', () => {
  beforeEach(() => {
    window.localStorage.clear();
    resetAppBudgetsForTests();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, json: async () => null }))
    );
  });

  afterEach(() => {
    cleanup();
    store.set(userInfoAtom, null);
    store.set(appLockedAtom, false);
    store.set(appBudgetsWindowAtom, {
      open: false,
      app: null,
      tabId: null,
      activityFor: null,
    });
    vi.unstubAllGlobals();
  });

  it('counts in the badge and sits in the panel until it is answered', async () => {
    renderBell();
    expect(bell().getAttribute('aria-label')).toMatch(/no unread/);
    busyDay();
    expect(bell().getAttribute('aria-label')).toMatch(/1 unread/);
    fireEvent.click(bell());
    expect(await screen.findByText(NOTICE)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'OK' }));
    await waitFor(() => expect(screen.queryByText(NOTICE)).toBeNull());
    expect(bell().getAttribute('aria-label')).toMatch(/no unread/);
  });

  it('closes the panel and opens the budget with See them', async () => {
    renderBell();
    busyDay();
    fireEvent.click(bell());
    fireEvent.click(await screen.findByRole('button', { name: 'See them' }));
    expect(store.get(appBudgetsWindowAtom)).toMatchObject({
      open: true,
      activityFor: findAppBudget(ACCOUNT, APP).id,
    });
    await waitFor(() => expect(screen.queryByText(NOTICE)).toBeNull());
    expect(findAppBudget(ACCOUNT, APP).notice.seen).toBe(true);
  });

  it("answers every budget's notice with Clear all", async () => {
    const OTHER_APP = { service: 'APP' as const, name: 'Other-App' };
    renderBell();
    busyDay();
    busyDay(OTHER_APP);
    expect(bell().getAttribute('aria-label')).toMatch(/1 unread/);
    fireEvent.click(bell());
    expect(await screen.findByText(NOTICE)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /clear all/i }));
    await waitFor(() => expect(screen.queryByText(NOTICE)).toBeNull());
    // The other app's notice doesn't take its place.
    expect(screen.queryByText(/Other-App used its budget/)).toBeNull();
    expect(bell().getAttribute('aria-label')).toMatch(/no unread/);
    expect(findAppBudget(ACCOUNT, APP).notice.seen).toBe(true);
    expect(findAppBudget(ACCOUNT, OTHER_APP).notice.seen).toBe(true);
  });

  it('is not counted while GO is locked', () => {
    renderBell();
    act(() => store.set(appLockedAtom, true));
    busyDay();
    expect(bell().getAttribute('aria-label')).toMatch(/no unread/);
  });
});
