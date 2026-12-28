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

vi.mock('../App', () => ({ getBaseApiReact: () => 'http://node.test' }));
vi.mock('../utils/globalApi', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  getBaseApiReact: () => 'http://node.test',
}));
vi.mock('../utils/chromeStorage', () => ({ getData: async () => null }));

import '../i18n/i18n';
import {
  blockedAddressesAtom,
  blockedNamesAtom,
  blockedUsersAtom,
  infoSnackGlobalAtom,
  isRunningPublicNodeAtom,
  rawWalletAtom,
} from '../atoms/global';
import { EMPTY_BLOCKED_USERS } from '../lib/blocking/blockedUsers';
import { subscribeToEvent, unsubscribeFromEvent } from '../utils/events';
import { BlockedUsersModal } from './Group/BlockedUsersModal';
import { WrapperUserAction } from './WrapperUserAction';

const ME = `Q${'M'.repeat(33)}`;
const BOB = `Q${'B'.repeat(33)}`;
const MALLORY = `Q${'L'.repeat(33)}`;

let store: ReturnType<typeof createStore>;
const asked: unknown[] = [];
const onAsk = (event: Event) => asked.push((event as CustomEvent).detail);

const renderFor = (
  address: string | undefined,
  props: Record<string, unknown> = {}
) =>
  render(
    <Provider store={store}>
      <BlockedUsersModal />
      <WrapperUserAction
        address={address}
        name="Bob"
        disabled={false}
        reticulumUserCard={undefined}
        reticulumSilenceContext={undefined}
        {...props}
      >
        <span>person</span>
      </WrapperUserAction>
    </Provider>
  );

beforeEach(() => {
  localStorage.clear();
  asked.length = 0;
  store = createStore();
  store.set(blockedUsersAtom, EMPTY_BLOCKED_USERS);
  store.set(rawWalletAtom, { address0: ME } as never);
  store.set(isRunningPublicNodeAtom, true);
  subscribeToEvent('blockUserFromOutside', onAsk);
});

afterEach(() => {
  unsubscribeFromEvent('blockUserFromOutside', onAsk);
  vi.unstubAllGlobals();
});

describe.each([
  ['the Q-Chat menu', { reticulumMenu: true }, 'menuitem'],
  ['the classic menu', {}, 'button'],
])('Block in %s, on a public node', (_name, props, role) => {
  it('asks before it blocks', () => {
    renderFor(BOB, props);
    fireEvent.click(screen.getByText('person'));
    fireEvent.click(screen.getByRole(role, { name: /^block$/i }));
    expect(asked).toEqual([{ user: BOB, name: 'Bob' }]);
  });

  it('unblocks a blocked person instead of asking to block again', async () => {
    store.set(blockedUsersAtom, {
      accounts: { [ME]: { addresses: { [BOB]: { at: 1 } }, names: {} } },
      nodes: {},
    });
    store.set(blockedAddressesAtom, { [BOB]: true });
    renderFor(BOB, props);
    fireEvent.click(screen.getByText('person'));
    await act(async () => {
      fireEvent.click(screen.getByRole(role, { name: /^unblock$/i }));
    });
    expect(asked).toEqual([]);
    expect(store.get(blockedAddressesAtom)).toEqual({});
    expect(store.get(infoSnackGlobalAtom)).toMatchObject({
      message: 'Account unblocked.',
    });
  });

  it('is not offered for the own account', () => {
    renderFor(ME, props);
    fireEvent.click(screen.getByText('person'));
    expect(screen.queryByText(/^block$/i)).not.toBeInTheDocument();
  });
});

// Forum posts and announcements know their author by name only.
describe('a menu without an address', () => {
  const nodeSays = (answer: () => Promise<unknown>) =>
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) => {
        expect(url).toBe('http://node.test/names/Bob');
        return { json: answer };
      })
    );
  const choose = async (name: RegExp) => {
    fireEvent.click(screen.getByText('person'));
    await act(async () => {
      fireEvent.click(await screen.findByRole('button', { name }));
    });
  };

  it('blocks and unblocks the address along with the name', async () => {
    nodeSays(async () => ({ name: 'Bob', owner: BOB }));
    renderFor(undefined);
    await choose(/^block$/i);
    const question = (await screen.findByText('Block Bob?')).closest(
      '[role="dialog"]'
    ) as HTMLElement;
    await act(async () => {
      fireEvent.click(
        within(question).getByRole('button', { name: /^block$/i })
      );
    });
    expect(store.get(blockedAddressesAtom)).toEqual({ [BOB]: true });
    expect(store.get(blockedNamesAtom)).toEqual({ Bob: true });

    await choose(/^unblock$/i);
    await waitFor(() => expect(store.get(blockedNamesAtom)).toEqual({}));
    expect(store.get(blockedAddressesAtom)).toEqual({});
    expect(store.get(infoSnackGlobalAtom)).toMatchObject({
      message: 'Account unblocked.',
    });
  });

  // Mallory called herself Bob where she was blocked.
  it.each([
    ['only the owner of the name', async () => ({ owner: BOB }), [MALLORY]],
    ['who is kept with it, offline', () => Promise.reject(new Error()), []],
  ])('unblocks %s', async (_who, answer, left) => {
    nodeSays(answer);
    const entry = { at: 1, name: 'Bob' };
    store.set(blockedUsersAtom, {
      accounts: {
        [ME]: {
          addresses: { [BOB]: entry, [MALLORY]: entry },
          names: { Bob: { at: 1 } },
        },
      },
      nodes: {},
    });
    store.set(blockedAddressesAtom, { [BOB]: true, [MALLORY]: true });
    store.set(blockedNamesAtom, { Bob: true });
    renderFor(undefined);
    await choose(/^unblock$/i);
    await waitFor(() => expect(store.get(blockedNamesAtom)).toEqual({}));
    expect(Object.keys(store.get(blockedAddressesAtom))).toEqual(left);
  });
});
