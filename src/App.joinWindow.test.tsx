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
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

// App as it is, with its fee confirmation and the join window it mounts for
// both layouts. Only what doesn't take part is left out: the signed-in shell,
// the top and title bars, the call providers and the hooks that talk to the
// node.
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
import { clearAppSessionUnlocked, markAppSessionUnlocked } from './lib/appLock';
import { getFee } from './background/background.ts';
import { lightTheme } from './styles/theme-light';
import { executeEvent } from './utils/events';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const joinsSent = () =>
  vi
    .mocked(window.sendMessage)
    .mock.calls.filter(([type]) => type === 'joinGroup');

const ADDRESS = `Q${'A'.repeat(33)}`;

const renderApp = () => {
  const store = createStore();
  // Signed in and unlocked, as after a verified login.
  markAppSessionUnlocked(ADDRESS);
  store.set(rawWalletAtom, { address0: ADDRESS } as never);
  store.set(extStateAtom, 'authenticated');
  store.set(memberGroupsAtom, [{ groupId: 5 }] as never);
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

/** A phone is narrower than 900 px (theme md), a desktop window is not. */
let phoneWidth = false;
const widthListeners = new Set<() => void>();
const useWidth = (phone: boolean) => {
  phoneWidth = phone;
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      get matches() {
        return phoneWidth && /max-width:\s*899/.test(query);
      },
      media: query,
      addEventListener: (_type: string, listener: () => void) =>
        widthListeners.add(listener),
      removeEventListener: (_type: string, listener: () => void) =>
        widthListeners.delete(listener),
      addListener: () => undefined,
      removeListener: () => undefined,
    }))
  );
};

/** The screen turns (or the window is resized) across 900 px. */
const turnScreen = (phone: boolean) =>
  act(async () => {
    phoneWidth = phone;
    widthListeners.forEach((listener) => listener());
  });

describe.each([
  ['on a phone', true],
  ['on a desktop', false],
])("App's join window %s", (_where, phone) => {
  beforeEach(() => {
    global.fetch = vi.fn(async (url: string) => {
      const groupId = Number(String(url).split('/').pop());
      return new Response(
        JSON.stringify({ groupId, groupName: 'Seven', isOpen: true })
      );
    }) as unknown as typeof fetch;
    vi.mocked(getFee).mockResolvedValue({ fee: '0.01' } as never);
    window.sendMessage = vi.fn(async () => ({})) as never;
    useWidth(phone);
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
    widthListeners.clear();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('opens for a join link, shows the fee before it sends a join, and sends it once accepted', async () => {
    renderApp();
    await act(async () => {
      executeEvent('globalActionJoinGroup', { groupId: '7' });
    });
    expect(await screen.findByText(/Seven/)).toBeInTheDocument();
    // One join window, never one from each layout.
    const windows = screen.getAllByRole('dialog');
    expect(windows).toHaveLength(1);
    // The phone layout's window, over the Apps window's open tabs.
    if (phone) {
      expect(windows[0].closest('.MuiDialog-root')).toHaveStyle({
        zIndex: '2100',
      });
    }

    await act(async () => {
      fireEvent.click(screen.getByText(/^action\.join$/i));
    });
    expect(await screen.findByText('0.01 QORT')).toBeInTheDocument();
    expect(joinsSent()).toEqual([]);

    const accept = screen.getByTestId('payment-publish-accept');
    await waitFor(() => expect(accept).not.toBeDisabled(), { timeout: 3000 });
    await act(async () => {
      fireEvent.click(accept);
    });
    expect(joinsSent()).toEqual([
      ['joinGroup', expect.objectContaining({ groupId: 7 })],
    ]);
  });

  it('keeps its window and the join being confirmed when the screen turns across 900 px', async () => {
    renderApp();
    await act(async () => {
      executeEvent('globalActionJoinGroup', { groupId: '7' });
    });
    expect(await screen.findByText(/Seven/)).toBeInTheDocument();

    // The window that is open stays open, once.
    await turnScreen(!phone);
    expect(screen.getByText(/Seven/)).toBeInTheDocument();
    const windows = screen.getAllByRole('dialog');
    expect(windows).toHaveLength(1);
    // Drawn for the layout it is in now.
    const zIndex = getComputedStyle(
      windows[0].closest('.MuiDialog-root') as Element
    ).zIndex;
    expect(zIndex === '2100').toBe(!phone);

    await act(async () => {
      fireEvent.click(screen.getByText(/^action\.join$/i));
    });
    expect(await screen.findByText('0.01 QORT')).toBeInTheDocument();

    // The join whose fee is up is still sent once accepted.
    await turnScreen(phone);
    const accept = screen.getByTestId('payment-publish-accept');
    await waitFor(() => expect(accept).not.toBeDisabled(), { timeout: 3000 });
    await act(async () => {
      fireEvent.click(accept);
    });
    await waitFor(() =>
      expect(joinsSent()).toEqual([
        ['joinGroup', expect.objectContaining({ groupId: 7 })],
      ])
    );
  });
});
