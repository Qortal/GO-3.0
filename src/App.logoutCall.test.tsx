import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { cleanup, render, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { useEffect } from 'react';

// Logging out during a 1:1 call: the hang-up has to go out before anything
// it needs is taken away. App as it is, without what doesn't take part (as
// in App.joinWindow.test.tsx).
const steps = vi.hoisted(() => ({
  order: [] as string[],
  logout: null as null | (() => Promise<void>),
}));
vi.mock('./lib/call/endCallForLogout', () => ({
  endCallForLogout: async () => {
    // Slower than any later step that would not wait for it.
    await new Promise((resolve) => setTimeout(resolve, 20));
    steps.order.push('hang-up');
  },
}));
vi.mock('./components/App/UnsavedChangesDialog', () => ({
  UnsavedChangesDialog: (props: { open: boolean; onConfirm: () => void }) => {
    useEffect(() => {
      if (props.open) props.onConfirm();
    });
    return null;
  },
}));
vi.mock('./components/App/LazyAuthenticatedShell', () => ({
  LazyAuthenticatedShell: (props: { logoutFunc: () => Promise<void> }) => {
    steps.logout = props.logoutFunc;
    return null;
  },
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
  usePresence: () => ({
    sendOfflineBeforeLogout: async () => {
      steps.order.push('offline-notice');
    },
  }),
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
import { clearAppSessionUnlocked, markAppSessionUnlocked } from './lib/appLock';
import { lightTheme } from './styles/theme-light';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const ADDRESS = `Q${'A'.repeat(33)}`;

beforeEach(() => {
  steps.order = [];
  steps.logout = null;
  global.fetch = vi.fn(
    async () => new Response('{}')
  ) as unknown as typeof fetch;
  window.sendMessage = vi.fn(async (action: string) => {
    if (action === 'logout') steps.order.push('key-removed');
    return {};
  }) as never;
  vi.stubGlobal('audioSurface', {
    sendCommand: async (command: { type: string }) => {
      if (command.type === 'logout-cleanup') steps.order.push('media-closed');
      return { ok: true };
    },
  });
  vi.stubGlobal('reticulumChat', {
    clearLocalAccountState: async () => {
      steps.order.push('calls-forgotten');
    },
  });
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: false,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }))
  );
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

it('logging out hangs up before the media, the call record and the key go', async () => {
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
  await waitFor(() => expect(steps.logout).toBeTruthy());

  const loggedOut = steps.logout?.();
  await waitFor(() => expect(steps.order).toContain('key-removed'));
  await loggedOut;

  expect(steps.order.slice(0, 5)).toEqual([
    'hang-up',
    'media-closed',
    'offline-notice',
    'calls-forgotten',
    'key-removed',
  ]);
});
