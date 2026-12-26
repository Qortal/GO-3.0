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
import { I18nextProvider } from 'react-i18next';

// A node saved on a domain that is no longer Qortal's: App keeps the public node
// instead and says so once. The rest is App as it is, without what doesn't take
// part (as in App.ongoingTransactions.test.tsx).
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
  selectedNodeInfoAtom,
} from './atoms/global';
import { ANDROID_BACK_EVENT } from './bridge/capacitorBridge';
import { LoadingSnackbar } from './components/Snackbar/LoadingSnackbar';
import i18n from './i18n/i18n';
import { clearAppSessionUnlocked, markAppSessionUnlocked } from './lib/appLock';
import { lightTheme } from './styles/theme-light';
import { getBaseApiReact, handleSetGlobalApikey } from './utils/globalApi';

// Each test renders the whole App, which can pass Vitest's 5 s default on a busy
// machine. The extra time is for this file only.
vi.setConfig({ testTimeout: 20_000 });

const ADDRESS = `Q${'A'.repeat(33)}`;
const PUBLIC_NODE = { url: 'https://ext-node.qortal.link', apikey: '' };
const ENGLISH =
  'apinode.qortalnodes.live is no longer a Qortal node. GO now uses the public node.';
const GERMAN =
  'apinode.qortalnodes.live ist kein Qortal-Node mehr. GO nutzt jetzt den öffentlichen Node.';

const startWith = async (savedNode: unknown) => {
  window.sendMessage = vi.fn(async (action: string) =>
    action === 'getApiKey' ? savedNode : {}
  ) as never;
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
  await act(async () => {});
  return store;
};

const nodesSaved = () =>
  vi
    .mocked(window.sendMessage)
    .mock.calls.filter(([action]) => action === 'setApiKey');

beforeEach(() => {
  global.fetch = vi.fn(
    async () => new Response('{}')
  ) as unknown as typeof fetch;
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
});

afterEach(async () => {
  cleanup();
  clearAppSessionUnlocked();
  handleSetGlobalApikey(null);
  await i18n.changeLanguage('en');
  delete window.sendMessage;
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('App with a saved node that is no longer Qortal’s', () => {
  const moved = { ...PUBLIC_NODE, movedFrom: 'apinode.qortalnodes.live' };

  it('saves the public node in its place once and says so', async () => {
    const store = await startWith(moved);

    expect(await screen.findByText(ENGLISH)).toBeInTheDocument();
    expect(nodesSaved()).toEqual([['setApiKey', PUBLIC_NODE]]);
    expect(store.get(selectedNodeInfoAtom)).toEqual(PUBLIC_NODE);
    expect(getBaseApiReact()).toBe(PUBLIC_NODE.url);
  });

  it('says so in the app’s language, also while its texts still load', async () => {
    // As at a start in German: the language is set, its texts are on their way.
    void i18n.changeLanguage('de');
    expect(i18n.hasResourceBundle('de', 'core')).toBe(false);
    await startWith(moved);

    expect(await screen.findByText(GERMAN)).toBeInTheDocument();
    expect(screen.queryByText(ENGLISH)).not.toBeInTheDocument();
  });

  it('keeps the note when signing in shows its own message, until Close', async () => {
    await startWith(moved);
    expect(await screen.findByText(ENGLISH)).toBeInTheDocument();

    // As Group does right after signing in, while its list loads.
    const info = { message: 'setting up group... please wait.' };
    const { rerender } = render(<LoadingSnackbar open info={info} />);
    expect(await screen.findByText('Setting up group...')).toBeInTheDocument();
    expect(screen.getByText(ENGLISH)).toBeInTheDocument();
    rerender(<LoadingSnackbar open={false} info={info} />);
    await waitFor(() =>
      expect(screen.queryByText('Setting up group...')).not.toBeInTheDocument()
    );
    expect(screen.getByText(ENGLISH)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    await waitFor(() =>
      expect(screen.queryByText(ENGLISH)).not.toBeInTheDocument()
    );
  });

  it('closes the note with the Android back button', async () => {
    await startWith(moved);
    expect(await screen.findByText(ENGLISH)).toBeInTheDocument();

    const back = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
    act(() => {
      window.dispatchEvent(back);
    });
    expect(back.defaultPrevented).toBe(true);
    await waitFor(() =>
      expect(screen.queryByText(ENGLISH)).not.toBeInTheDocument()
    );
  });

  it('leaves any other saved node alone, without a note', async () => {
    const own = { url: 'http://192.168.1.5:12391', apikey: 'key' };
    const store = await startWith(own);

    expect(nodesSaved()).toEqual([]);
    expect(store.get(selectedNodeInfoAtom)).toEqual(own);
    expect(screen.queryByText(/no longer a Qortal node/)).toBeNull();
  });
});
