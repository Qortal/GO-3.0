import { createContext } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';
import { createStore, Provider as JotaiProvider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { balanceAtom, txListAtom, userInfoAtom } from '../../../atoms/global';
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

// jsdom lays nothing out: the picker's list shows every row.
vi.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({
    count,
    getItemKey,
  }: {
    count: number;
    getItemKey: (index: number) => string;
  }) => ({
    getTotalSize: () => count * 88,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: getItemKey(index),
        start: index * 88,
      })),
    measure: () => {},
    measureElement: () => {},
    scrollToOffset: () => {},
  }),
}));

i18n.init({
  lng: 'en',
  fallbackLng: 'en',
  resources: { en: { group: {} } },
  interpolation: { escapeValue: false },
});

const app = (name: string) => ({
  name,
  service: 'APP',
  identifier: 'default',
  metadata: { title: name },
});

// The library on the node: the official apps, their "+" versions, Q-Blog
// and SubWire.
const LIBRARY = [
  'Ear-Bump',
  'Q-Blog',
  'Q-Mail',
  'Q-Mail+',
  'Q-Share',
  'Q-Share+',
  'Q-Trade',
  'Q-Tube',
  'SubWire',
  'Torq',
].map(app);

const openPicker = async (hotkeys: (string | null)[]) => {
  localStorage.setItem('getting_started_status_QADDR', 'completed');
  const store = createStore();
  store.set(userInfoAtom, { address: 'QADDR', name: 'b-test' });
  store.set(balanceAtom, 10);
  store.set(txListAtom, []);
  window.sendMessage = vi.fn(async (type: string) =>
    type === 'getUserSettings'
      ? {
          hotkeys,
          mode: 'hotkeys',
          musicPlaying: false,
          musicQuery: '',
          onboardingCelebrationSeen: true,
          repeatMode: 'all',
          selectedTrackId: 'midnight-relay',
          version: 1,
        }
      : null
  ) as typeof window.sendMessage;
  render(
    <JotaiProvider store={store}>
      <ThemeProvider theme={createTheme()}>
        <I18nextProvider i18n={i18n}>
          <HomeQortinoWorkspaceCard />
        </I18nextProvider>
      </ThemeProvider>
    </JotaiProvider>
  );
  const [addApp] = await screen.findAllByText('Add app');
  fireEvent.click(addApp);
  await screen.findByText('Recommended');
};

/** The names of the recommended apps, in the picker's order. */
const recommended = () =>
  screen.getAllByText('[ CURATED ]').map((badge) => {
    const row = badge.closest('button');
    const label = row?.querySelectorAll('p')[1];
    return label?.textContent;
  });

describe("Qortino's hotkey picker", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const parsed = new URL(url);
        const catalog =
          parsed.pathname === '/arbitrary/resources/search' &&
          parsed.searchParams.get('default') === 'true';
        const service = parsed.searchParams.get('service');
        return {
          ok: true,
          json: async () => (catalog && service === 'APP' ? LIBRARY : []),
        };
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('recommends the official apps and SubWire, not the "+" ones or Q-Blog', async () => {
    await openPicker(Array.from({ length: 6 }, () => null));
    await waitFor(() => expect(recommended()).toContain('Q-Share'));
    expect(recommended()).toEqual([
      'Q-Tube',
      'Torq',
      'Q-Share',
      'Q-Mail',
      'SubWire',
      'Q-Trade',
      'Ear-Bump',
    ]);
    // Still in the library, for anyone who wants them.
    for (const name of ['Q-Blog', 'Q-Mail+', 'Q-Share+']) {
      expect(screen.getAllByText(name).length).toBeGreaterThan(0);
    }
  });

  it('recommends the same apps while the library cannot be read', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false, json: async () => [] }))
    );
    vi.spyOn(console, 'error').mockImplementation(() => {});
    await openPicker(Array.from({ length: 6 }, () => null));
    await waitFor(() =>
      expect(recommended()).toEqual([
        'Q-Tube',
        'Torq',
        'Q-Share',
        'Q-Mail',
        'SubWire',
        'Q-Trade',
        'Ear-Bump',
      ])
    );
  });

  it('keeps a hotkey already set to a "+" app or Q-Blog', async () => {
    await openPicker([
      'APP::Q-Share+',
      'APP::Q-Blog',
      ...Array.from({ length: 4 }, () => null),
    ]);
    await waitFor(() => expect(recommended()).toContain('Q-Share'));
    // On the workspace, behind the picker.
    const onWorkspace = (name: string) =>
      screen
        .getAllByText(name)
        .filter((element) => !element.closest('[role="dialog"]'));
    expect(onWorkspace('Q-Share+')).toHaveLength(1);
    expect(onWorkspace('Q-Blog')).toHaveLength(1);
  });
});
