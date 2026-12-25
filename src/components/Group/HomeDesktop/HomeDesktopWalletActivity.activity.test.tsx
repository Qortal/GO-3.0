import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { createStore, Provider } from 'jotai';
import { Activity } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../i18n/i18n';
import { balanceAtom, userInfoAtom } from '../../../atoms/global';
import { lightTheme } from '../../../styles/theme-light';
import { HomeDesktopWalletActivity } from './HomeDesktopWalletActivity';

vi.mock('../../../App', () => ({ getBaseApiReact: () => 'http://node' }));

const ME = 'QmeAddress000000000000000000000000';

// The recent entry's read; the history's pages carry an offset.
const isRecentRead = (url: unknown) =>
  String(url).includes('/transactions/search') &&
  !String(url).includes('offset=');
const isHistoryRead = (url: unknown) => String(url).includes('offset=');

describe("HomeDesktopWalletActivity in Home's parked <Activity>", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    fetchMock = vi.fn(async () => ({ ok: true, json: async () => [] }));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const shell = (store: ReturnType<typeof createStore>, visible: boolean) => (
    <Provider store={store}>
      <ThemeProvider theme={lightTheme}>
        <Activity mode={visible ? 'visible' : 'hidden'}>
          <HomeDesktopWalletActivity />
        </Activity>
      </ThemeProvider>
    </Provider>
  );

  const mount = async () => {
    const store = createStore();
    store.set(userInfoAtom, { address: ME });
    store.set(balanceAtom, 5);
    const view = render(shell(store, true));
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([url]) => isRecentRead(url))
      ).toHaveLength(1)
    );
    return { store, view };
  };

  const recentReads = () =>
    fetchMock.mock.calls.filter(([url]) => isRecentRead(url)).length;

  it('keeps the entry and an open history across a quick hide and show', async () => {
    const { store, view } = await mount();
    await act(async () => {
      fireEvent.click(screen.getByText('Transaction history'));
    });
    await waitFor(() =>
      expect(
        fetchMock.mock.calls.filter(([url]) => isHistoryRead(url))
      ).toHaveLength(1)
    );

    act(() => view.rerender(shell(store, false)));
    await act(async () => {
      view.rerender(shell(store, true));
    });
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 50));
    });

    expect(recentReads()).toBe(1);
    expect(
      fetchMock.mock.calls.filter(([url]) => isHistoryRead(url))
    ).toHaveLength(1);
    expect(
      screen.getByText('Transaction history').closest('button')
    ).toHaveAttribute('aria-expanded', 'true');
  });

  it('shows the amount of a small payment', async () => {
    fetchMock.mockImplementation(async (url: unknown) => ({
      ok: true,
      json: async () =>
        isRecentRead(url)
          ? [
              {
                type: 'PAYMENT',
                timestamp: Date.now(),
                signature: 'sig',
                creatorAddress: 'QaliceAddress00000000000000000000',
                recipient: ME,
                amount: '0.00100000',
              },
            ]
          : [],
    }));
    await mount();
    expect(await screen.findByText('+0.001 QORT')).toBeInTheDocument();
  });

  it('reloads after a show when the balance changed while hidden', async () => {
    const { store, view } = await mount();

    act(() => view.rerender(shell(store, false)));
    act(() => store.set(balanceAtom, 7));
    await act(async () => {
      view.rerender(shell(store, true));
    });

    await waitFor(() => expect(recentReads()).toBe(2), { timeout: 2000 });
    // Once: not again right away besides the balance's own reload.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 800));
    });
    expect(recentReads()).toBe(2);
  });

  it('still refreshes an open history when Home was left right after a payment', async () => {
    const { store, view } = await mount();
    const historyReads = () =>
      fetchMock.mock.calls.filter(([url]) => isHistoryRead(url)).length;
    await act(async () => {
      fireEvent.click(screen.getByText('Transaction history'));
    });
    await waitFor(() => expect(historyReads()).toBe(1));

    // The balance moves, and Home is left before its 650 ms refresh.
    act(() => store.set(balanceAtom, 9));
    act(() => view.rerender(shell(store, false)));
    await act(async () => {
      view.rerender(shell(store, true));
    });

    await waitFor(() => expect(historyReads()).toBe(2), { timeout: 2000 });
    expect(
      screen.getByText('Transaction history').closest('button')
    ).toHaveAttribute('aria-expanded', 'true');
  });

  it('reloads on the next show when the last load failed', async () => {
    fetchMock.mockImplementation(async () => ({
      ok: false,
      json: async () => [],
    }));
    const { store, view } = await mount();
    fetchMock.mockImplementation(async () => ({
      ok: true,
      json: async () => [],
    }));

    act(() => view.rerender(shell(store, false)));
    await act(async () => {
      view.rerender(shell(store, true));
    });

    await waitFor(() => expect(recentReads()).toBe(2));
  });
});
