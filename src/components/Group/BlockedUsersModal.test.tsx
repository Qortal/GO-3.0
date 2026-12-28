import { ThemeProvider } from '@mui/material/styles';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { node } = vi.hoisted(() => ({
  node: { url: '', name: vi.fn<(address: string) => Promise<string>>() },
}));
vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://node.test',
}));
vi.mock('./groupApi', () => ({
  getNameInfo: (address: string) => node.name(address),
}));
vi.mock('./groupQueues', () => ({
  requestQueueMemberNames: { enqueue: (task: () => unknown) => task() },
}));
vi.mock('../../utils/chromeStorage', () => ({
  getData: async () => ({ url: node.url, apikey: '' }),
}));

import '../../i18n/i18n';
import {
  blockedAddressesAtom,
  blockedNamesAtom,
  blockedUsersAtom,
  infoSnackGlobalAtom,
  isOpenBlockedModalAtom,
  rawWalletAtom,
  selectedNodeInfoAtom,
} from '../../atoms/global';
import { EMPTY_BLOCKED_USERS } from '../../lib/blocking/blockedUsers';
import { darkTheme } from '../../styles/theme-dark';
import { executeEvent } from '../../utils/events';
import { BlockedUsersModal } from './BlockedUsersModal';

const ME = `Q${'M'.repeat(33)}`;
const BOB = `Q${'B'.repeat(33)}`;

let store: ReturnType<typeof createStore>;

const useNode = (url: string) => {
  node.url = url;
  store.set(selectedNodeInfoAtom, { url, apikey: '' });
};

const renderModal = () =>
  render(
    <Provider store={store}>
      <ThemeProvider theme={darkTheme}>
        <BlockedUsersModal />
      </ThemeProvider>
    </Provider>
  );

const press = async (name: RegExp) => {
  fireEvent.click(
    within(await screen.findByRole('dialog')).getByRole('button', { name })
  );
  await act(async () => undefined);
};

const blockFromMenu = (name?: string) =>
  act(async () => {
    executeEvent('blockUserFromOutside', { user: BOB, name });
  });

const blocked = () => ({
  addresses: Object.keys(store.get(blockedAddressesAtom)),
  names: Object.keys(store.get(blockedNamesAtom)),
});

beforeEach(() => {
  localStorage.clear();
  store = createStore();
  store.set(blockedUsersAtom, EMPTY_BLOCKED_USERS);
  store.set(rawWalletAtom, { address0: ME } as never);
  useNode('https://ext-node.qortal.link');
  node.name.mockReset().mockResolvedValue('Bob');
  (window as unknown as { sendMessage: unknown }).sendMessage = vi.fn(
    async (_type: string, payload: { type: string }) =>
      payload.type === 'get' ? [] : true
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({ json: async () => ({}) }))
  );
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (window as unknown as { sendMessage?: unknown }).sendMessage;
});

describe('Block pressed in a menu', () => {
  it('asks once, blocks the address and its name, and leaves the list closed', async () => {
    renderModal();
    await blockFromMenu('Bob');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('Block Bob?')).toBeInTheDocument();
    expect(store.get(isOpenBlockedModalAtom)).toBe(false);
    expect(blocked().addresses).toEqual([]);

    await press(/^block$/i);
    expect(blocked()).toEqual({ addresses: [BOB], names: ['Bob'] });
    expect(store.get(infoSnackGlobalAtom)).toMatchObject({
      message: 'Account blocked.',
      type: 'success',
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
  });

  it.each([
    ['fails', () => Promise.reject(new Error('offline'))],
    ['never comes', () => new Promise<string>(() => undefined)],
  ])('blocks also when the answer for the name %s', async (_what, answer) => {
    node.name.mockImplementation(answer);
    renderModal();
    await blockFromMenu('Bob');
    await press(/^block$/i);
    expect(blocked()).toEqual({ addresses: [BOB], names: [] });
    // Shown with the name the menu gave.
    expect(store.get(blockedUsersAtom).accounts[ME].addresses[BOB].name).toBe(
      'Bob'
    );
  });

  it('blocks the name the node knows, not one the person made up', async () => {
    node.name.mockResolvedValue('Mallory');
    renderModal();
    await blockFromMenu('Bob');
    await press(/^block$/i);
    expect(blocked().names).toEqual(['Mallory']);
  });

  it('does nothing when it is cancelled, or for the own account', async () => {
    renderModal();
    await blockFromMenu('Bob');
    await press(/^cancel$/i);
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
    await act(async () => {
      executeEvent('blockUserFromOutside', { user: ME, name: 'Me' });
    });
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(blocked()).toEqual({ addresses: [], names: [] });
  });

  it('asks what to block on an own node', async () => {
    useNode('http://192.168.1.5:12391');
    renderModal();
    await blockFromMenu('Bob');
    await press(/block tsx/i);
    expect(blocked()).toEqual({ addresses: [BOB], names: [] });
  });

  it('does not say the person is blocked when only the name is', async () => {
    useNode('http://192.168.1.5:12391');
    renderModal();
    await blockFromMenu('Bob');
    await press(/block qdn data/i);
    expect(blocked()).toEqual({ addresses: [], names: ['Bob'] });
    expect(store.get(infoSnackGlobalAtom)).toMatchObject({
      message: 'What Bob publishes on QDN is blocked. Chats and calls are not.',
      type: 'success',
    });
    act(() => store.set(isOpenBlockedModalAtom, true));
    expect(
      await screen.findByText(/to block chats and calls, block the person's/i)
    ).toBeInTheDocument();
  });
});

describe('the list', () => {
  it('blocks a typed name that needs encoding, through its owner', async () => {
    const fetchMock = vi.fn(async (_url: string) => ({
      json: async () => ({ name: 'A/B?', owner: BOB }),
    }));
    vi.stubGlobal('fetch', fetchMock);
    store.set(isOpenBlockedModalAtom, true);
    renderModal();
    fireEvent.change(await screen.findByPlaceholderText(/name or address/i), {
      target: { value: 'A/B?' },
    });
    fireEvent.click(screen.getByRole('button', { name: /^block$/i }));
    await screen.findByText('Block A/B??');
    fireEvent.click(
      within(screen.getAllByRole('dialog').pop()).getByRole('button', {
        name: /^block$/i,
      })
    );
    await waitFor(() =>
      expect(blocked()).toEqual({ addresses: [BOB], names: ['A/B?'] })
    );
    expect(fetchMock.mock.calls[0][0]).toBe('http://node.test/names/A%2FB%3F');
  });

  it('shows a person once, with the name, and unblocks both', async () => {
    store.set(blockedUsersAtom, {
      accounts: {
        [ME]: {
          addresses: { [BOB]: { at: 1, name: 'Bob' } },
          names: { Bob: { at: 1 } },
        },
      },
      nodes: {},
    });
    store.set(blockedAddressesAtom, { [BOB]: true });
    store.set(blockedNamesAtom, { Bob: true });
    store.set(isOpenBlockedModalAtom, true);
    renderModal();
    expect(await screen.findAllByText('Bob')).toHaveLength(1);
    expect(screen.queryByText(/fetch names/i)).not.toBeInTheDocument();
    await press(/^unblock$/i);
    expect(blocked()).toEqual({ addresses: [], names: [] });
  });

  it('says so when the own node keeps the block', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    useNode('http://192.168.1.5:12391');
    (window as unknown as { sendMessage: unknown }).sendMessage = vi.fn(
      async (_type: string, payload: { type: string; listName: string }) =>
        payload.type === 'get'
          ? payload.listName === 'blockedAddresses'
            ? [BOB]
            : []
          : { error: 'Failed to remove from list' }
    );
    store.set(isOpenBlockedModalAtom, true);
    renderModal();
    await screen.findByText(BOB);
    await press(/^unblock$/i);
    await waitFor(() =>
      expect(store.get(infoSnackGlobalAtom)).toMatchObject({
        message: 'Unable to unblock user',
        type: 'error',
      })
    );
    expect(blocked().addresses).toEqual([BOB]);
  });
});
