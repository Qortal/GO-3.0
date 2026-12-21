import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { useEffect } from 'react';

// GO: App mounts one TaskManager for the phone shell, outside the top bar,
// so the ongoing transactions are followed while the bar is away. The
// TaskManager is a stand-in that counts its mounts; the rest is App as it
// is, without what doesn't take part (as in App.joinWindow.test.tsx).
const taskManagers = vi.hoisted(() => ({ mounted: 0, live: 0 }));
vi.mock('./components/TaskManager/TaskManager', () => ({
  TaskManager: (props: { hideTrigger?: boolean; explorer?: boolean }) => {
    useEffect(() => {
      taskManagers.mounted += 1;
      taskManagers.live += 1;
      return () => {
        taskManagers.live -= 1;
      };
    }, []);
    return (
      <div
        data-explorer={String(props.explorer)}
        data-hide-trigger={String(props.hideTrigger)}
        data-testid="task-manager"
      />
    );
  },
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
  memberGroupsAtom,
  mobileFullscreenComposerActiveAtom,
  rawWalletAtom,
  reticulumEnabledAtom,
} from './atoms/global';
import { clearAppSessionUnlocked, markAppSessionUnlocked } from './lib/appLock';
import { lightTheme } from './styles/theme-light';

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
  return store;
};

/** A phone is narrower than 900 px (theme md), a desktop window is not. */
const useWidth = (phone: boolean) =>
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: phone && /max-width:\s*899/.test(query),
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }))
  );

beforeEach(() => {
  taskManagers.mounted = 0;
  taskManagers.live = 0;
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

describe('the ongoing transactions in App', () => {
  it('runs one TaskManager in the phone shell, without a button or the Explorer', async () => {
    useWidth(true);
    renderApp();
    await act(async () => {});
    const managers = screen.getAllByTestId('task-manager');
    expect(managers).toHaveLength(1);
    expect(managers[0].getAttribute('data-hide-trigger')).toBe('true');
    expect(managers[0].getAttribute('data-explorer')).toBe('false');
    expect(taskManagers.live).toBe(1);
  });

  it('keeps it running while the full-screen composer hides the top bar', async () => {
    useWidth(true);
    const store = renderApp();
    await act(async () => {});
    expect(taskManagers.mounted).toBe(1);
    await act(async () => {
      store.set(mobileFullscreenComposerActiveAtom, true);
    });
    expect(screen.getAllByTestId('task-manager')).toHaveLength(1);
    await act(async () => {
      store.set(mobileFullscreenComposerActiveAtom, false);
    });
    // The same one throughout: never mounted again.
    expect(taskManagers.mounted).toBe(1);
    expect(taskManagers.live).toBe(1);
  });

  it('leaves it to the nav bar in the wide layout', async () => {
    useWidth(false);
    renderApp();
    await act(async () => {});
    // The nav bar (stubbed here) holds the wide layout's own.
    expect(screen.queryAllByTestId('task-manager')).toHaveLength(0);
  });
});
