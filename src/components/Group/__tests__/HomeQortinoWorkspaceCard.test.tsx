import React, { Activity, createContext } from 'react';
import {
  act,
  cleanup,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';
import { createStore, Provider as JotaiProvider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { balanceAtom, txListAtom, userInfoAtom } from '../../../atoms/global';
import ErrorBoundary from '../../../common/ErrorBoundary';
import { HomeQortinoWorkspaceCard } from '../HomeQortinoWorkspaceCard';

vi.mock('../../../App', () => ({
  getBaseApiReact: () => 'http://localhost:12391',
  getArbitraryEndpointReact: () => '/arbitrary/resources/search',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
  extStates: {},
}));

vi.mock('../../../utils/events', () => ({
  executeEvent: vi.fn(),
  subscribeToEvent: vi.fn(),
  unsubscribeFromEvent: vi.fn(),
}));

i18n.init({
  lng: 'en',
  fallbackLng: 'en',
  resources: {
    en: {
      group: {},
    },
  },
  interpolation: { escapeValue: false },
});

const theme = createTheme();
const LS_KEY = 'getting_started_status';

const renderCard = ({
  address = 'QADDR',
  balance = 0,
  name = null,
  nameKnown,
  qortinoSettings = null,
  windows,
}: {
  address?: string;
  balance?: number | null;
  name?: string | null;
  nameKnown?: boolean;
  qortinoSettings?: unknown;
  windows?: { qortino: HTMLElement | null; workspace: HTMLElement | null };
} = {}) => {
  const store = createStore();
  store.set(userInfoAtom, address ? { address, name, nameKnown } : null);
  store.set(balanceAtom, balance);
  store.set(txListAtom, []);

  global.fetch = vi.fn().mockResolvedValue({
    json: () => Promise.resolve([]),
  }) as typeof fetch;

  window.sendMessage = vi.fn(async (type: string) => {
    if (type === 'getUserSettings') {
      return qortinoSettings;
    }

    return null;
  }) as typeof window.sendMessage;

  const view = render(
    <JotaiProvider store={store}>
      <ThemeProvider theme={theme}>
        <I18nextProvider i18n={i18n}>
          <ErrorBoundary fallback={<div>boundary fallback</div>}>
            <HomeQortinoWorkspaceCard windows={windows} />
          </ErrorBoundary>
        </I18nextProvider>
      </ThemeProvider>
    </JotaiProvider>
  );
  return { ...view, store };
};

describe('HomeQortinoWorkspaceCard', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  it('renders the onboarding workspace without tripping the boundary', async () => {
    renderCard();

    await waitFor(() => {
      expect(screen.getByText('Getting started')).toBeInTheDocument();
    });

    expect(screen.getByText('QORTINO')).toBeInTheDocument();
    expect(screen.queryByText('boundary fallback')).not.toBeInTheDocument();
  });

  it('waits with Getting started until the node has said whether there is a name', async () => {
    const { store } = renderCard({ balance: 10, nameKnown: false });
    await waitFor(() => {
      expect(screen.getByText('QORTINO')).toBeInTheDocument();
    });
    expect(screen.queryByText('Getting started')).not.toBeInTheDocument();
    expect(screen.queryByText('QORT acquired')).not.toBeInTheDocument();

    act(() => store.set(userInfoAtom, { address: 'QADDR', name: '' }));
    expect(screen.getByText('Getting started')).toBeInTheDocument();
    expect(screen.getAllByText('QORT acquired').length).toBeGreaterThan(0);
  });

  it('renders the unlocked companion view without tripping the boundary', async () => {
    localStorage.setItem(`${LS_KEY}_QADDR`, 'completed');

    renderCard({
      balance: 10,
      name: 'b-test',
      qortinoSettings: {
        hotkeys: Array.from({ length: 8 }, () => null),
        mode: 'empty',
        musicPlaying: false,
        musicQuery: '',
        onboardingCelebrationSeen: true,
        repeatMode: 'all',
        selectedTrackId: 'midnight-relay',
        version: 1,
      },
    });

    await waitFor(() => {
      expect(screen.getByText('QORTINO')).toBeInTheDocument();
    });

    expect(
      screen.getByText('Choose what this workspace shows.')
    ).toBeInTheDocument();
    expect(screen.queryByText('boundary fallback')).not.toBeInTheDocument();
  });
});

describe('HomeQortinoWorkspaceCard in windows of their own', () => {
  const unlocked = {
    hotkeys: Array.from({ length: 6 }, () => null),
    mode: 'empty',
    musicPlaying: false,
    musicQuery: '',
    onboardingCelebrationSeen: true,
    repeatMode: 'all',
    selectedTrackId: 'midnight-relay',
    version: 1,
  };
  const slots: HTMLElement[] = [];
  const slot = (id: string) => {
    const node = document.createElement('div');
    node.dataset.slot = id;
    document.body.appendChild(node);
    slots.push(node);
    return node;
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  afterEach(() => {
    cleanup();
    slots.splice(0).forEach((node) => node.remove());
  });

  // Getting started comes before Qortino in his window, so the options he
  // points to ("Pick any option above") are right above him.
  const expectGettingStartedOverQortino = (qortino: HTMLElement) => {
    const gettingStarted = within(qortino).getByText('Getting started');
    const name = within(qortino).getByText('QORTINO');
    expect(
      gettingStarted.compareDocumentPosition(name) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
    expect(qortino.textContent).toContain('Pick any option above.');
  };

  it('shows the workspace in its window and Qortino in his', async () => {
    localStorage.setItem(`${LS_KEY}_QADDR`, 'completed');
    const workspace = slot('workspace');
    const qortino = slot('qortino');
    const view = renderCard({
      balance: 10,
      name: 'b-test',
      qortinoSettings: unlocked,
      windows: { qortino, workspace },
    });

    await waitFor(() => {
      expect(
        within(workspace).getByText('Choose what this workspace shows.')
      ).toBeInTheDocument();
    });
    expect(within(qortino).getByText('QORTINO')).toBeInTheDocument();
    // Neither holds the other's part, and the card's own place holds none.
    expect(within(workspace).queryByText('QORTINO')).toBeNull();
    expect(
      within(qortino).queryByText('Choose what this workspace shows.')
    ).toBeNull();
    expect(within(view.container).queryByText('QORTINO')).toBeNull();
  });

  it('shows Getting started over Qortino in his window', async () => {
    const workspace = slot('workspace');
    const qortino = slot('qortino');
    const view = renderCard({ windows: { qortino, workspace } });

    await waitFor(() => {
      expect(within(qortino).getByText('Getting started')).toBeInTheDocument();
    });
    expectGettingStartedOverQortino(qortino);
    expect(within(workspace).queryByText('Getting started')).toBeNull();
    expect(within(view.container).queryByText('Getting started')).toBeNull();
  });

  it('keeps Getting started over Qortino while the workspace window is hidden', async () => {
    const qortino = slot('qortino');
    renderCard({ windows: { qortino, workspace: null } });

    await waitFor(() => {
      expect(within(qortino).getByText('Getting started')).toBeInTheDocument();
    });
    expectGettingStartedOverQortino(qortino);
  });

  it('shows Getting started in the workspace window while Qortino is hidden', async () => {
    const workspace = slot('workspace');
    renderCard({ windows: { qortino: null, workspace } });

    await waitFor(() => {
      expect(
        within(workspace).getByText('Getting started')
      ).toBeInTheDocument();
    });
    expect(screen.queryByText('QORTINO')).toBeNull();
  });

  it('shows Qortino alone while the workspace window is hidden', async () => {
    localStorage.setItem(`${LS_KEY}_QADDR`, 'completed');
    const qortino = slot('qortino');
    renderCard({
      balance: 10,
      name: 'b-test',
      qortinoSettings: unlocked,
      windows: { qortino, workspace: null },
    });

    await waitFor(() => {
      expect(within(qortino).getByText('QORTINO')).toBeInTheDocument();
    });
    expect(screen.queryByText('Choose what this workspace shows.')).toBeNull();
  });

  it('shows the workspace alone while Qortino is hidden', async () => {
    localStorage.setItem(`${LS_KEY}_QADDR`, 'completed');
    const workspace = slot('workspace');
    renderCard({
      balance: 10,
      name: 'b-test',
      qortinoSettings: unlocked,
      windows: { qortino: null, workspace },
    });

    await waitFor(() => {
      expect(
        within(workspace).getByText('Choose what this workspace shows.')
      ).toBeInTheDocument();
    });
    expect(screen.queryByText('QORTINO')).toBeNull();
  });
});

describe("HomeQortinoWorkspaceCard in Home's parked <Activity>", () => {
  const SETTINGS_KEY = 'home-qortino-workspace-v1';
  const saved = {
    hotkeys: Array.from({ length: 6 }, () => null),
    mode: 'empty',
    musicPlaying: false,
    musicQuery: '',
    onboardingCelebrationSeen: true,
    repeatMode: 'all',
    selectedTrackId: 'midnight-relay',
    version: 1,
  };

  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
  });

  // `account`: a fixed answer to getUserSettings, or the account's settings
  // as a store that addUserSettings writes to.
  const mountParked = async (
    account: unknown | { current: unknown; isStore: true }
  ) => {
    const store = createStore();
    store.set(userInfoAtom, { address: 'QADDR', name: 'b-test' });
    store.set(balanceAtom, 10);
    store.set(txListAtom, []);
    const fetchMock = vi.fn().mockResolvedValue({
      json: () => Promise.resolve([]),
    });
    global.fetch = fetchMock as unknown as typeof fetch;
    const accountStore =
      (account as { isStore?: boolean } | null)?.isStore === true
        ? (account as { current: unknown })
        : null;
    const sendMessage = vi.fn(
      async (
        type: string,
        payload?: { keyValue?: { key?: string; value?: unknown } }
      ) => {
        if (type === 'getUserSettings') {
          return accountStore ? accountStore.current : account;
        }
        if (type === 'addUserSettings' && accountStore) {
          accountStore.current = payload?.keyValue?.value;
        }
        return null;
      }
    );
    window.sendMessage = sendMessage as unknown as typeof window.sendMessage;
    const tree = (visible: boolean) => (
      <JotaiProvider store={store}>
        <ThemeProvider theme={theme}>
          <I18nextProvider i18n={i18n}>
            <Activity mode={visible ? 'visible' : 'hidden'}>
              <HomeQortinoWorkspaceCard />
            </Activity>
          </I18nextProvider>
        </ThemeProvider>
      </JotaiProvider>
    );
    const view = render(tree(true));
    const calls = (type: string) =>
      sendMessage.mock.calls.filter(([callType]) => callType === type).length;
    const avatarChecks = () =>
      fetchMock.mock.calls.filter(([url]) =>
        String(url).includes('identifier=qortal_avatar')
      ).length;
    const flush = () =>
      act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    const hideAndShow = async (whileHidden?: () => void) => {
      act(() => view.rerender(tree(false)));
      whileHidden?.();
      await act(async () => {
        view.rerender(tree(true));
      });
      await flush();
    };
    await waitFor(() => expect(calls('getUserSettings')).toBe(1));
    await flush();
    return { calls, avatarChecks, hideAndShow };
  };

  it('reads and saves nothing again on a show with nothing changed', async () => {
    localStorage.setItem(`${LS_KEY}_QADDR`, 'completed');
    localStorage.setItem(`${SETTINGS_KEY}_QADDR`, JSON.stringify(saved));
    const { calls, avatarChecks, hideAndShow } = await mountParked(saved);
    // The account already holds what the local copy holds.
    expect(calls('addUserSettings')).toBe(0);
    expect(avatarChecks()).toBe(1);

    await hideAndShow();

    expect(calls('getUserSettings')).toBe(1);
    expect(calls('addUserSettings')).toBe(0);
    expect(avatarChecks()).toBe(1);
  });

  it('loads again when the local copy changed while hidden', async () => {
    localStorage.setItem(`${LS_KEY}_QADDR`, 'completed');
    localStorage.setItem(`${SETTINGS_KEY}_QADDR`, JSON.stringify(saved));
    const { calls, hideAndShow } = await mountParked(saved);

    await hideAndShow(() => {
      // What the music controller saves while Home is hidden.
      localStorage.setItem(
        `${SETTINGS_KEY}_QADDR`,
        JSON.stringify({ ...saved, selectedTrackId: 'another-track' })
      );
    });

    await waitFor(() => expect(calls('getUserSettings')).toBe(2));
  });

  it('keeps what the music controller saved while hidden in both copies', async () => {
    localStorage.setItem(`${LS_KEY}_QADDR`, 'completed');
    localStorage.setItem(`${SETTINGS_KEY}_QADDR`, JSON.stringify(saved));
    const account = { current: saved as unknown, isStore: true as const };
    const { calls, hideAndShow } = await mountParked(account);
    const changed = { ...saved, repeatMode: 'one' };

    await hideAndShow(() => {
      // The controller saves to both copies while Home is hidden.
      localStorage.setItem(`${SETTINGS_KEY}_QADDR`, JSON.stringify(changed));
      account.current = changed;
    });
    await waitFor(() => expect(calls('getUserSettings')).toBe(2));
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    // The save effect first runs with the state from before the hide; that
    // must not land over the controller's copy.
    expect(
      JSON.parse(localStorage.getItem(`${SETTINGS_KEY}_QADDR`) ?? 'null')
    ).toEqual(changed);
    expect(account.current).toEqual(changed);
  });

  it('still writes the account copy once when the account has none', async () => {
    const { calls, hideAndShow } = await mountParked(null);
    await waitFor(() => expect(calls('addUserSettings')).toBe(1));

    await hideAndShow();

    expect(calls('getUserSettings')).toBe(1);
    expect(calls('addUserSettings')).toBe(1);
  });
});
