import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';

// App as it is, with its account creation pages. Only what doesn't take part
// is left out: the signed-in shell, the bars, the call providers, the key
// making and the hooks that talk to the node.
const auth = vi.hoisted(() => ({ handleSaveNodeInfo: vi.fn() }));
const files = vi.hoisted(() => ({
  saveBackup: vi.fn(),
  savePhrase: vi.fn(),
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
// Android's side of GO, which isn't there: nothing is reported.
vi.mock('./plugins/QortalBackground', () => ({
  QortalBackground: {
    addListener: async () => ({ remove: () => undefined }),
    getDeviceNetwork: async () => ({ online: true }),
  },
}));
vi.mock('./components/Mobile/MobileBackgroundSetup', () => ({
  MobileBackgroundSetup: () => null,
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
    handleSaveNodeInfo: auth.handleSaveNodeInfo,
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
vi.mock('./utils/generateWallet/generateWallet', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  createAccount: vi.fn(async () => ({
    generateSaveWalletData: async () => ({ address0: ADDRESS }),
  })),
  saveFileToDisk: files.saveBackup,
  saveSeedPhraseToDisk: files.savePhrase,
}));

import App from './App';
import {
  extStateAtom,
  reticulumEnabledAtom,
  selectedNodeInfoAtom,
} from './atoms/global';
import i18n from './i18n/i18n';
import { clearAppSessionUnlocked } from './lib/appLock';
import { lightTheme } from './styles/theme-light';
import { subscribeToEvent, unsubscribeFromEvent } from './utils/events';

const ADDRESS = `Q${'A'.repeat(33)}`;
const REFUSED = 'GO needs storage permission to save files to Documents.';

// Some of these buttons are shown with a capital, some as they are.
const button = (key: string) => {
  const label = i18n.t(`auth:create_wallet.${key}`).toLowerCase();
  return screen.getByRole('button', {
    name: (name) => name.toLowerCase() === label,
  });
};
const tap = (key: string) =>
  act(async () => {
    fireEvent.click(button(key));
  });

/** Up to the page with the new seed phrase. */
const openSeedPhrasePage = async () => {
  const store = createStore();
  store.set(extStateAtom, 'create-wallet');
  store.set(reticulumEnabledAtom, false);
  const view = render(
    <Provider store={store}>
      <ThemeProvider theme={lightTheme}>
        <App />
      </ThemeProvider>
    </Provider>
  );
  await act(async () => undefined);
  const passwords = view.container.querySelectorAll('input[name^="create-w"]');
  expect(passwords).toHaveLength(2);
  passwords.forEach((field) =>
    fireEvent.change(field, { target: { value: 'secret' } })
  );
  await tap('continue');
  expect(button('export')).toBeInTheDocument();
  return store;
};

/** Up to the page that asks for a backup. */
const openBackupPage = async () => {
  const store = await openSeedPhrasePage();
  await tap('create_account');
  await waitFor(() => expect(button('backup_wallet')).toBeInTheDocument());
  return store;
};

describe('creating an account in GO', { timeout: 20_000 }, () => {
  let messages: { type: string; message: string }[] = [];
  const onMessage = (event: CustomEvent) => messages.push(event.detail);
  let decryptAnswer: unknown = true;

  beforeEach(() => {
    messages = [];
    decryptAnswer = true;
    auth.handleSaveNodeInfo.mockReset();
    files.saveBackup.mockReset().mockResolvedValue(true);
    files.savePhrase.mockReset();
    (window as any).Capacitor = {
      isNativePlatform: () => true,
      getPlatform: () => 'android',
    };
    window.sendMessage = vi.fn(async (action: string) =>
      action === 'decryptWallet' ? decryptAnswer : {}
    ) as never;
    global.fetch = vi.fn(async () => {
      throw new TypeError('Failed to fetch');
    }) as unknown as typeof fetch;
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
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      }
    );
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    subscribeToEvent('openGlobalSnackBar', onMessage);
  });

  afterEach(() => {
    unsubscribeFromEvent('openGlobalSnackBar', onMessage);
    cleanup();
    clearAppSessionUnlocked();
    delete window.sendMessage;
    delete (window as any).Capacitor;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('says where the exported seed phrase was saved', async () => {
    files.savePhrase.mockResolvedValue({
      folder: 'Documents/Qortal Go/Documents',
      name: 'qortal_seedphrase_2026-12-05_09-03-07.txt',
    });
    await openSeedPhrasePage();
    await tap('export');

    expect(messages).toEqual([
      expect.objectContaining({
        type: 'success',
        message:
          'Saved to Documents/Qortal Go/Documents/qortal_seedphrase_2026-12-05_09-03-07.txt',
      }),
    ]);
  });

  it('says when the seed phrase could not be exported', async () => {
    files.savePhrase.mockRejectedValue(new Error(REFUSED));
    await openSeedPhrasePage();
    await tap('export');

    expect(screen.getByRole('alert')).toHaveTextContent(REFUSED);
    expect(messages).toEqual([]);
  });

  it('says when the account could not be created', async () => {
    decryptAnswer = { error: 'Error saving data' };
    await openSeedPhrasePage();
    await tap('create_account');

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Could not create account.'
    );
    expect(button('create_account')).toBeInTheDocument();
  });

  it('says why the backup was not saved, until one is', async () => {
    files.saveBackup.mockRejectedValueOnce(new Error(REFUSED));
    await openBackupPage();
    await tap('backup_wallet');

    expect(screen.getByRole('alert')).toHaveTextContent(REFUSED);
    // The backup is still needed before GO opens.
    expect(button('enter_hub')).toBeDisabled();

    await tap('backup_wallet');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(button('enter_hub')).toBeEnabled();
  });

  it('enters GO on the chosen node even when it does not answer', async () => {
    // The public node answers, the tunnel to the user's own node does not.
    global.fetch = vi.fn(async (url: string) => {
      if (String(url).startsWith('http://127.0.0.1')) {
        throw new TypeError('Failed to fetch');
      }
      return new Response('{}');
    }) as unknown as typeof fetch;
    const store = await openBackupPage();
    await act(async () => {
      store.set(selectedNodeInfoAtom, {
        url: 'http://127.0.0.1:12391',
        apikey: 'key',
      });
    });
    await tap('backup_wallet');
    await tap('enter_hub');

    await waitFor(() => expect(store.get(extStateAtom)).toBe('authenticated'));
    expect(auth.handleSaveNodeInfo).not.toHaveBeenCalled();
  });
});
