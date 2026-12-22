import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

// GO: App mounts the Explorer where User lookup was, so every way into it
// (the openUserLookupDrawer event: Home's quick tool, a name's menu, a
// Q-App's OPEN_USER_LOOKUP) opens it, and Android Back closes it. The rest is
// App as it is, without what doesn't take part (as in
// App.ongoingTransactions.test.tsx).
vi.mock('./components/App/LazyAuthenticatedShell', () => ({
  LazyAuthenticatedShell: () => null,
  prefetchAuthenticatedShell: () => undefined,
}));
vi.mock('./components/CoreSetup.tsx', () => ({ CoreSetup: () => null }));
vi.mock('./components/Desktop/GlobalQortalNavBar.tsx', () => ({
  GlobalQortalNavBar: () => null,
}));
vi.mock('./components/Desktop/CustomTitleBar', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  CustomTitleBar: () => null,
}));
vi.mock('./contexts/GroupCallContext', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  GroupCallProvider: ({ children }) => children,
}));
vi.mock('./context/VoiceCallContext', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  VoiceCallProvider: ({ children }) => children,
}));
vi.mock('./contexts/CallSwitchGuardContext', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  CallSwitchGuardProvider: ({ children }) => children,
}));
vi.mock('./hooks/useAuth.tsx', () => ({
  useAuth: () => ({
    isNodeValid: vi.fn(),
    authenticate: vi.fn(),
    getBalanceFunc: vi.fn(),
    handleSaveNodeInfo: vi.fn(),
    validateApiKeyFromRegistration: vi.fn(),
  }),
}));
vi.mock('./hooks/usePresence', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  usePresence: () => ({ sendOfflineBeforeLogout: vi.fn() }),
}));
vi.mock('./hooks/useBlockUsers.tsx', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  useBlockedAddressesLoader: () => undefined,
}));
vi.mock('./hooks/useRetrieveDataLocalStorage.tsx', () => ({
  useRetrieveDataLocalStorage: () => undefined,
}));
vi.mock('./hooks/useQortalGetSaveSettings.tsx', () => ({
  useQortalGetSaveSettings: () => undefined,
}));
vi.mock('./hooks/useReticulumDmAccountRegistration', () => ({
  useReticulumDmAccountRegistration: () => undefined,
}));
vi.mock('./hooks/useAppMessageHandler', () => ({
  useAppMessageHandler: () => undefined,
}));
vi.mock('./background/background.ts', () => ({
  getFee: vi.fn(),
  getApiKeyFromStorage: vi.fn(async () => null),
  groupApi: 'http://node',
  getWallets: vi.fn(async () => []),
  storeWallets: vi.fn(async () => undefined),
}));

import App from './App';
import {
  extStateAtom,
  memberGroupsAtom,
  rawWalletAtom,
  reticulumEnabledAtom,
} from './atoms/global';
import { ANDROID_BACK_EVENT } from './bridge/capacitorBridge';
import { clearAppSessionUnlocked, markAppSessionUnlocked } from './lib/appLock';
import { lightTheme } from './styles/theme-light';
import { executeEvent } from './utils/events';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const ADDRESS = `Q${'A'.repeat(33)}`;

const renderApp = () => {
  const store = createStore();
  markAppSessionUnlocked(ADDRESS);
  store.set(rawWalletAtom, { address0: ADDRESS } as never);
  store.set(extStateAtom, 'authenticated');
  store.set(memberGroupsAtom, [] as never);
  store.set(reticulumEnabledAtom, false);
  render(
    <Provider store={store}>
      <ThemeProvider theme={lightTheme}>
        <I18nextProvider i18n={i18n}>
          <App />
        </I18nextProvider>
      </ThemeProvider>
    </Provider>
  );
};

/** A phone is narrower than 900 px (theme md). */
const onPhone = () =>
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: /max-width:\s*899/.test(query),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }))
  );

const pressBack = () => {
  const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

/** The Explorer's window, found by its title. */
const explorer = () =>
  screen
    .queryAllByRole('dialog')
    .find((dialog) => dialog.querySelector('#explorer-window-title'));

beforeEach(() => {
  global.fetch = vi.fn(
    async () => new Response('{}')
  ) as unknown as typeof fetch;
  window.sendMessage = vi.fn(async () => ({})) as never;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  clearAppSessionUnlocked();
  delete window.sendMessage;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the Explorer in App', () => {
  it('opens for the event every way into User lookup sends, and Android Back closes it', async () => {
    onPhone();
    renderApp();
    await act(async () => {});
    expect(explorer()).toBeUndefined();

    act(() => {
      executeEvent('openUserLookupDrawer', {});
    });
    await waitFor(() => expect(explorer()).toBeDefined());

    // Its start page: Back closes it.
    expect(pressBack()).toBe(true);
    await waitFor(() => expect(explorer()).toBeUndefined());
  });
});
