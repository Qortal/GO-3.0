import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

// App as it is, without what doesn't take part (as in App.joinWindow.test.tsx).
vi.mock('./components/TaskManager/TaskManager', () => ({
  TaskManager: () => null,
}));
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
  rawWalletAtom,
  reticulumEnabledAtom,
  userInfoAtom,
} from './atoms/global';
import { lightTheme } from './styles/theme-light';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const ALICE = { address: `Q${'A'.repeat(33)}`, name: 'alice' };
const BOB = { address: `Q${'B'.repeat(33)}`, name: 'bob' };

/** GO opened with `picked` chosen on the login screen, still locked. */
const pickWallet = async (picked: string) => {
  const store = createStore();
  store.set(rawWalletAtom, { address0: picked } as never);
  store.set(extStateAtom, 'not-authenticated');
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
  await act(async () => {});
  expect(window.sendMessage).toHaveBeenCalledWith('userInfo');
  return store;
};

beforeEach(() => {
  global.fetch = vi.fn(
    async () => new Response('{}')
  ) as unknown as typeof fetch;
  // The background answers for the account signed in last: Alice.
  window.sendMessage = vi.fn(async (action: string) =>
    action === 'userInfo' ? ALICE : {}
  ) as never;
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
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
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  delete window.sendMessage;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('the account info in App before the unlock', () => {
  it("is not the last signed-in account's when another one is picked", async () => {
    const store = await pickWallet(BOB.address);
    expect(store.get(userInfoAtom)).toBeNull();
  });

  it('is there early for the account signed in last', async () => {
    const store = await pickWallet(ALICE.address);
    expect(store.get(userInfoAtom)).toEqual(ALICE);
  });
});
