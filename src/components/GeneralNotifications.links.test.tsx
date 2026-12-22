import { ThemeProvider } from '@mui/material/styles';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../i18n/i18n';

const resolveRegisteredName = vi.hoisted(() => vi.fn());
vi.mock('../utils/qdnNameDisplay', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/qdnNameDisplay')>()),
  resolveRegisteredName,
}));
// The node GO uses; the panel's name lookups get no answer from it here.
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

import { paymentNotificationsAtom, userInfoAtom } from '../atoms/global';
import { lightTheme } from '../styles/theme-light';
import { GeneralNotifications } from './GeneralNotifications';

// A tap on a notification in the bell panel opens its link through the one
// opener (openQortalLink.ts). A Q-App's notification still opens that Q-App
// (notificationOwnerApp.ts): a page link in it opens the Q-App's start page.
describe('a page link in the bell panel', () => {
  const WATCHED = ['addTab', 'open-apps-mode', 'openAppPage'];
  let events: [string, unknown][] = [];
  const record = (e: Event) => events.push([e.type, (e as CustomEvent).detail]);

  const notification = (link: string, appName?: string) => ({
    type: 'notification',
    event: 'RESOURCE_PUBLISHED',
    data: {
      service: 'DOCUMENT',
      name: 'Alice',
      identifier: 'post-1',
      created: Date.now(),
    },
    ...(appName ? { appName, appService: 'APP' } : {}),
    link,
    message: { en: 'Alice posted' },
  });

  /** Opens the bell panel and taps the one notification in it. */
  const tapNotification = async (item: Record<string, unknown>) => {
    // The list is the signed-in account's.
    getDefaultStore().set(userInfoAtom, { address: 'QADDR' });
    getDefaultStore().set(paymentNotificationsAtom, [item]);
    render(
      <ThemeProvider theme={lightTheme}>
        <GeneralNotifications />
      </ThemeProvider>
    );
    fireEvent.click(screen.getByRole('button', { name: /notifications/i }));
    const row = await screen.findByText('Alice posted');
    await act(async () => {
      fireEvent.click(row);
    });
    // The page is asked for once the apps view shows (a 0 ms timer).
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
  };

  beforeEach(() => {
    events = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, json: async () => null }))
    );
    resolveRegisteredName.mockResolvedValue('Torq');
    WATCHED.forEach((name) => document.addEventListener(name, record));
  });

  afterEach(() => {
    cleanup();
    WATCHED.forEach((name) => document.removeEventListener(name, record));
    getDefaultStore().set(paymentNotificationsAtom, []);
    getDefaultStore().set(userInfoAtom, null);
    resolveRegisteredName.mockReset();
    vi.unstubAllGlobals();
  });

  it("opens the Q-App's own start page for a Q-App's notification", async () => {
    await tapNotification(
      notification('qortal://use-app-page/APP/Quitter', 'torq')
    );
    expect(events).toEqual([
      [
        'addTab',
        {
          data: {
            service: 'APP',
            name: 'Torq',
            identifier: undefined,
            path: '',
            navigateIfAlreadyOpen: true,
          },
        },
      ],
      ['open-apps-mode', {}],
    ]);
  });

  it("opens the page from a notification that isn't a Q-App's", async () => {
    await tapNotification(notification('qortal://use-app-page/APP/Torq'));
    expect(events).toEqual([
      ['open-apps-mode', {}],
      ['openAppPage', { data: { name: 'Torq', service: 'APP' } }],
    ]);
  });
});
