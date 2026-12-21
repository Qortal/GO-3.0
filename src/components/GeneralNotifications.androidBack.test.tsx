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
import { ANDROID_BACK_EVENT } from '../bridge/capacitorBridge';
import { lightTheme } from '../styles/theme-light';
import { GeneralNotifications } from './GeneralNotifications';

// Android Back with the notifications panel open (from the bell, or from
// the account panel's Notifications tile), or its settings or history,
// closes what is on top; with none of them open it is left to GO, which
// goes to the background.
const store = getDefaultStore();

/** A hardware back press, as the Capacitor bridge sends it. */
const pressBack = () => {
  const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

const openPanel = async () => {
  store.set(userInfoAtom, { address: 'QViewer' });
  render(
    <ThemeProvider theme={lightTheme}>
      <GeneralNotifications />
    </ThemeProvider>
  );
  fireEvent.click(screen.getByRole('button', { name: /^notifications/i }));
  await screen.findByRole('button', { name: 'Notification history' });
};

const panelOpen = () =>
  screen.queryByRole('button', { name: 'Notification history' }) !== null;
const dialogOpen = () => screen.queryByRole('dialog') !== null;

describe('Android Back in the notifications panel', () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, json: async () => null }))
    );
  });

  afterEach(() => {
    cleanup();
    store.set(userInfoAtom, null);
    vi.unstubAllGlobals();
  });

  it('closes the panel, then is left to GO', async () => {
    await openPanel();
    expect(pressBack()).toBe(true);
    await waitFor(() => expect(panelOpen()).toBe(false));
    expect(pressBack()).toBe(false);
  });

  it('closes the settings first, back to the panel', async () => {
    await openPanel();
    fireEvent.click(
      screen.getByRole('button', { name: 'Notification settings' })
    );
    await waitFor(() => expect(dialogOpen()).toBe(true));
    expect(pressBack()).toBe(true);
    await waitFor(() => expect(dialogOpen()).toBe(false));
    expect(panelOpen()).toBe(true);
    expect(pressBack()).toBe(true);
    await waitFor(() => expect(panelOpen()).toBe(false));
    expect(pressBack()).toBe(false);
  });

  it('closes the history', async () => {
    await openPanel();
    fireEvent.click(
      screen.getByRole('button', { name: 'Notification history' })
    );
    await waitFor(() => expect(dialogOpen()).toBe(true));
    expect(pressBack()).toBe(true);
    await waitFor(() => expect(dialogOpen()).toBe(false));
    expect(pressBack()).toBe(false);
  });
});
