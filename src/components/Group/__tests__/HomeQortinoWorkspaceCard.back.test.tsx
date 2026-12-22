import { createContext } from 'react';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';
import { createStore, Provider as JotaiProvider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { balanceAtom, txListAtom, userInfoAtom } from '../../../atoms/global';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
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

const renderCard = (mode: 'empty' | 'hotkeys') => {
  localStorage.setItem('getting_started_status_QADDR', 'completed');
  const store = createStore();
  store.set(userInfoAtom, { address: 'QADDR', name: 'b-test' });
  store.set(balanceAtom, 10);
  store.set(txListAtom, []);
  window.sendMessage = vi.fn(async (type: string) =>
    type === 'getUserSettings'
      ? {
          hotkeys: Array.from({ length: 6 }, () => null),
          mode,
          musicPlaying: false,
          musicQuery: '',
          onboardingCelebrationSeen: true,
          repeatMode: 'all',
          selectedTrackId: 'midnight-relay',
          version: 1,
        }
      : null
  ) as typeof window.sendMessage;
  return render(
    <JotaiProvider store={store}>
      <ThemeProvider theme={createTheme()}>
        <I18nextProvider i18n={i18n}>
          <HomeQortinoWorkspaceCard />
        </I18nextProvider>
      </ThemeProvider>
    </JotaiProvider>
  );
};

const pressBack = () => {
  const back = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(back);
  });
  return back.defaultPrevented;
};

describe('Android Back on the hotkeys window', () => {
  beforeEach(() => {
    localStorage.clear();
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => [] }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('closes the hotkey picker, and GO stays', async () => {
    renderCard('hotkeys');
    const [addApp] = await screen.findAllByText('Add app');
    fireEvent.click(addApp);
    await screen.findByText('Select hotkeys');

    expect(pressBack()).toBe(true);
    await waitFor(() =>
      expect(screen.queryByText('Select hotkeys')).not.toBeInTheDocument()
    );
    // Nothing is open any more: the next Back is GO's again.
    expect(pressBack()).toBe(false);
  });

  it('closes the module chooser', async () => {
    renderCard('empty');
    const prompt = await screen.findByText('Choose what this workspace shows.');
    const add = prompt.parentElement?.querySelector('button');
    expect(add).toBeTruthy();
    fireEvent.click(add as HTMLButtonElement);
    await screen.findByText('Choose a module');

    expect(pressBack()).toBe(true);
    await waitFor(() =>
      expect(screen.queryByText('Choose a module')).not.toBeInTheDocument()
    );
    expect(pressBack()).toBe(false);
  });
});
