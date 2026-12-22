import { createContext } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';
import { createStore, Provider as JotaiProvider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { balanceAtom, txListAtom, userInfoAtom } from '../../../atoms/global';
import ruCore from '../../../i18n/locales/ru/core.json';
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
  resources: { en: { core: { action: { close: 'Close' } }, group: {} } },
  interpolation: { escapeValue: false },
});

/** A phone (touch) or a mouse, as CSS media queries see it. */
const usePointer = (coarse: boolean) =>
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: coarse && query.includes('pointer: coarse'),
      media: query,
      onchange: null,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      addListener: vi.fn(),
      removeListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }))
  );

const renderHotkeys = async (addApp = 'Add app') => {
  localStorage.setItem('getting_started_status_QADDR', 'completed');
  const store = createStore();
  store.set(userInfoAtom, { address: 'QADDR', name: 'b-test' });
  store.set(balanceAtom, 10);
  store.set(txListAtom, []);
  window.sendMessage = vi.fn(async (type: string) =>
    type === 'getUserSettings'
      ? {
          hotkeys: Array.from({ length: 6 }, () => null),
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
  await screen.findAllByText(addApp);
};

const size = (element: HTMLElement) => {
  const style = window.getComputedStyle(element);
  return `${style.width} x ${style.height}`;
};

describe("The Hotkeys window's buttons", () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => [] }))
    );
  });

  afterEach(async () => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    await i18n.changeLanguage('en');
  });

  it('say what they do', async () => {
    usePointer(false);
    await renderHotkeys();
    expect(
      screen.getByRole('button', { name: 'Choose the apps' })
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Close Hotkeys' })
    ).toBeInTheDocument();
  });

  it('say it in the language GO is in', async () => {
    i18n.addResourceBundle('ru', 'core', ruCore);
    await i18n.changeLanguage('ru');
    usePointer(false);
    await renderHotkeys(ruCore.qortino_workspace.workspace_add_app);
    expect(screen.getByText('Горячие клавиши')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'Закрыть «Горячие клавиши»' })
    ).toBeInTheDocument();
  });

  it('take a thumb on a touch screen', async () => {
    usePointer(true);
    await renderHotkeys();
    const edit = screen.getByRole('button', { name: 'Choose the apps' });
    const close = screen.getByRole('button', { name: 'Close Hotkeys' });
    await waitFor(() => expect(size(edit)).toBe('44px x 44px'));
    expect(size(close)).toBe('44px x 44px');
    // The extra reaches into the room around them: the header keeps its
    // height and the icons their places.
    expect(window.getComputedStyle(close).margin).toBe('-7px');

    // The dialogs' X too, and it says what it does.
    fireEvent.click(edit);
    await screen.findByText('Select hotkeys');
    const dialogClose = screen.getByRole('button', { name: 'Close' });
    expect(size(dialogClose)).toBe('44px x 44px');
  });

  it('keep their size with a mouse', async () => {
    usePointer(false);
    await renderHotkeys();
    const edit = screen.getByRole('button', { name: 'Choose the apps' });
    expect(size(edit)).toBe('30px x 30px');
  });
});
