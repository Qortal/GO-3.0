import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../i18n/i18n';
import { nodeInfosAtom, userInfoAtom } from '../../../atoms/global';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import { lightTheme } from '../../../styles/theme-light';
import { InfoPreviewPanel } from './InfoPreviewPanel';

vi.mock('../../../App', () => ({ getBaseApiReact: () => 'http://node' }));
vi.mock('../../NotAuthenticated', () => ({ manifestData: { version: '3.0' } }));
vi.mock('../../Minting/MintingStats', () => ({
  accountTargetBlocks: () => 100,
}));
vi.mock('../../../hooks/useAuth', () => ({
  useAuth: () => ({ getBalanceFunc: vi.fn(), handleSaveNodeInfo: vi.fn() }),
}));
vi.mock('../../../hooks/useBlockUsers', () => ({
  useBlockedAddresses: () => ({ refreshBlockedUsers: vi.fn(async () => {}) }),
}));

const pressBack = () => {
  const back = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(back);
  });
  return back.defaultPrevented;
};

describe("Android Back on the Status window's node menu", () => {
  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => ({}) }))
    );
    // The node menu's saved custom nodes.
    vi.stubGlobal(
      'sendMessage',
      vi.fn(async () => [])
    );
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('closes the menu, and GO stays', async () => {
    const store = createStore();
    store.set(userInfoAtom, { address: 'QmeAddress' });
    store.set(nodeInfosAtom, {
      height: 2815131,
      isMintingPossible: false,
      isSynchronizing: false,
      numberOfConnections: 12,
      numberOfDataConnections: 4,
      syncPercent: 100,
    });
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <InfoPreviewPanel />
        </ThemeProvider>
      </Provider>
    );
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    fireEvent.click(screen.getByRole('button', { name: 'Change node' }));
    await screen.findByRole('menu');

    expect(pressBack()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    expect(pressBack()).toBe(false);
  });
});
