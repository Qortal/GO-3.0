import { createContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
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

vi.mock('../../../utils/globalApi', () => ({
  getBaseApiReactForAvatar: () => 'http://localhost:12391',
}));
vi.mock('../../../App', () => ({
  getBaseApiReact: () => 'http://localhost:12391',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn(async () => true) }),
  extStates: {},
}));
vi.mock('../../../background/background', () => ({
  groupApi: 'http://localhost:12391',
  groupApiSocket: 'ws://localhost:12391',
  cleanUrl: vi.fn((url: string) => url),
  getFee: vi.fn(async () => ({ fee: '0.01' })),
  getProtocol: vi.fn(() => 'http'),
  performPowTask: vi.fn(async () => ({ success: true, nonce: 0, hash: '00' })),
  walletVersion: 2,
}));
vi.mock('../../../hooks/useSecureScreen', () => ({ useSecureScreen: vi.fn() }));
vi.mock('../../../common/ImageUploader', () => ({
  default: ({ children }: { children: React.ReactNode }) => (
    <div data-testid="pick-avatar">{children}</div>
  ),
}));

i18n.init({
  lng: 'en',
  fallbackLng: 'en',
  resources: { en: {} },
  interpolation: { escapeValue: false },
});

import { balanceAtom, userInfoAtom } from '../../../atoms/global';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import { executeEvent } from '../../../utils/events';
import { HomeProfileCard } from '../HomeProfileCard';

const ADDRESS = 'QVosNNasvHkNBAQ6rCYVepY3ax8XQsyv1H';

const theme = createTheme({
  palette: {
    other: { positive: '#00a000', danger: '#d00000', unread: '#1976d2' },
  },
});

const renderCard = () => {
  const store = createStore();
  store.set(userInfoAtom, { name: 'alice', address: ADDRESS });
  store.set(balanceAtom, 1);
  return render(
    <JotaiProvider store={store}>
      <ThemeProvider theme={theme}>
        <I18nextProvider i18n={i18n}>
          <HomeProfileCard />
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

describe('Android Back on the account window', () => {
  beforeEach(() => {
    (window as unknown as { sendMessage: unknown }).sendMessage = vi.fn();
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('closes the avatar panel, and GO stays', async () => {
    renderCard();
    act(() => {
      executeEvent('openAvatarUpload', {});
    });
    await screen.findByTestId('pick-avatar');

    expect(pressBack()).toBe(true);
    // Closed (it fades out): the next Back is GO's again.
    expect(pressBack()).toBe(false);
  });

  it('closes the status menu, and GO stays', async () => {
    const { container } = renderCard();
    const status = container.querySelector<HTMLElement>(
      '[aria-haspopup="menu"]'
    );
    expect(status).not.toBeNull();
    fireEvent.click(status as HTMLElement);
    await screen.findByRole('menu');

    expect(pressBack()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(pressBack()).toBe(false);
  });
});
