import { createContext } from 'react';
import { render, screen } from '@testing-library/react';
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

i18n.init({
  lng: 'en',
  fallbackLng: 'en',
  resources: { en: { group: {} } },
  interpolation: { escapeValue: false },
});

// What the node's search answers for the Q-App catalog. The app on the
// hotkey was just updated, so Core's search cache lists it with the
// identifier "default".
const SEARCH: Record<string, unknown[]> = {
  APP: [
    {
      name: 'fresh-app',
      service: 'APP',
      identifier: 'default',
      metadata: { title: 'Fresh From The Node' },
    },
    {
      name: 'other-app',
      service: 'APP',
      identifier: 'attachment',
      metadata: { title: 'Not An App Of The Library' },
    },
  ],
  WEBSITE: [],
};

const renderHotkeys = () => {
  localStorage.setItem('getting_started_status_QADDR', 'completed');
  const store = createStore();
  store.set(userInfoAtom, { address: 'QADDR', name: 'b-test' });
  store.set(balanceAtom, 10);
  store.set(txListAtom, []);
  window.sendMessage = vi.fn(async (type: string) =>
    type === 'getUserSettings'
      ? {
          hotkeys: [
            'APP::fresh-app',
            'APP::other-app',
            ...Array.from({ length: 6 }, () => null),
          ],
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
};

describe("Qortino's hotkeys on Home", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        const parsed = new URL(url);
        const service = parsed.searchParams.get('service') ?? '';
        const catalog =
          parsed.pathname === '/arbitrary/resources/search' &&
          parsed.searchParams.get('default') === 'true';
        return {
          ok: true,
          json: async () => (catalog ? (SEARCH[service] ?? []) : []),
        };
      })
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('know an app Core reports with the identifier "default"', async () => {
    renderHotkeys();
    // The catalog's title, not the name GO makes up for an unknown app.
    expect(await screen.findByText('Fresh From The Node')).toBeInTheDocument();
    // A resource under an identifier of its own is still left out.
    expect(screen.queryByText('Not An App Of The Library')).toBeNull();
    expect(screen.getByText('Other App')).toBeInTheDocument();
  });
});
