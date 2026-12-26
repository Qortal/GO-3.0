import type { ReactNode } from 'react';
import { act, renderHook, waitFor } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const node = vi.hoisted(() => ({ url: '' }));
vi.mock('../utils/chromeStorage', () => ({
  getData: async (key: string) =>
    key === 'apiKey' && node.url ? { url: node.url, apikey: 'key' } : null,
}));

import {
  BLOCKED_USERS_STORAGE_KEY,
  blockedAddressesAtom,
  blockedNamesAtom,
  blockedUsersAtom,
  rawWalletAtom,
  selectedNodeInfoAtom,
} from '../atoms/global';
import { EMPTY_BLOCKED_USERS } from '../lib/blocking/blockedUsers';
import { useAppReset } from './useAppReset';
import {
  useBlockedAddresses,
  useBlockedAddressesLoader,
} from './useBlockUsers';

const ME = `Q${'M'.repeat(33)}`;
const OTHER_ACCOUNT = `Q${'N'.repeat(33)}`;
const BOB = `Q${'B'.repeat(33)}`;
const CAROL = `Q${'C'.repeat(33)}`;
const PUBLIC_NODE = 'https://ext-node.qortal.link';
const OWN_NODE = 'http://192.168.1.5:12391';

type ListCall = { type: string; listName: string; items?: string[] };

let store: ReturnType<typeof createStore>;
let calls: ListCall[];
/** What the own node holds, and how it answers. */
let lists: Record<string, string[]>;
let answer: (call: ListCall) => Promise<unknown>;

const nodeAnswer = async (call: ListCall): Promise<unknown> => {
  const list = lists[call.listName];
  if (call.type === 'get') return [...list];
  lists[call.listName] =
    call.type === 'add'
      ? [...new Set([...list, ...call.items])]
      : list.filter((item) => !call.items.includes(item));
  return true;
};

const useNode = (url: string) => {
  node.url = url;
  store.set(selectedNodeInfoAtom, { url, apikey: '' });
};

const signIn = (address: string) =>
  store.set(rawWalletAtom, { address0: address } as never);

const wrapper = ({ children }: { children: ReactNode }) => (
  <Provider store={store}>{children}</Provider>
);

const renderBlocks = () =>
  renderHook(() => useBlockedAddresses(true), { wrapper }).result;

const renderLoader = () =>
  renderHook(({ on }) => useBlockedAddressesLoader(on), {
    initialProps: { on: true },
    wrapper,
  });

const blocked = () => Object.keys(store.get(blockedAddressesAtom)).sort();
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

beforeEach(() => {
  localStorage.clear();
  store = createStore();
  store.set(blockedUsersAtom, EMPTY_BLOCKED_USERS);
  calls = [];
  lists = { blockedAddresses: [], blockedNames: [] };
  answer = nodeAnswer;
  (window as unknown as { sendMessage: unknown }).sendMessage = vi.fn(
    async (_type: string, payload: ListCall) => {
      calls.push(payload);
      return answer(payload);
    }
  );
  useNode(PUBLIC_NODE);
  signIn(ME);
});

afterEach(() => {
  delete (window as unknown as { sendMessage?: unknown }).sendMessage;
  vi.restoreAllMocks();
});

describe('blocking on a public node', () => {
  it('works, and asks nothing of the node', async () => {
    const result = renderBlocks();
    await act(() => result.current.addToBlockList(BOB, 'Bob'));
    await settle();

    expect(result.current.isUserBlocked(BOB)).toBe(true);
    expect(store.get(blockedNamesAtom)).toEqual({ Bob: true });
    expect(
      JSON.parse(localStorage.getItem(BLOCKED_USERS_STORAGE_KEY)).accounts[ME]
        .addresses[BOB].name
    ).toBe('Bob');

    await act(() => result.current.refreshBlockedUsers());
    await act(() => result.current.removeBlockFromList(BOB));
    expect(blocked()).toEqual([]);
    expect(store.get(blockedNamesAtom)).toEqual({});
    expect(calls).toEqual([]);
  });

  it('counts every shared node as public, not only the default one', async () => {
    useNode('https://api.qortal.org');
    const result = renderBlocks();
    renderLoader();
    await act(() => result.current.addToBlockList(BOB, 'Bob'));
    await settle();
    expect(blocked()).toEqual([BOB]);
    expect(calls).toEqual([]);
  });

  it('keeps two people blocked right after each other', async () => {
    const result = renderBlocks();
    const { addToBlockList } = result.current;
    await act(async () => {
      await Promise.all([addToBlockList(BOB), addToBlockList(CAROL)]);
    });
    expect(blocked()).toEqual([BOB, CAROL]);
  });

  it('tells when the phone is full, and still blocks until GO is closed', async () => {
    const result = renderBlocks();
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('QuotaExceededError');
    });
    let failed = false;
    await act(async () => {
      await result.current.addToBlockList(BOB).catch(() => {
        failed = true;
      });
    });
    expect(failed).toBe(true);
    expect(blocked()).toEqual([BOB]);
  });
});

describe('the list at sign-in', () => {
  const storeBlock = () =>
    store.set(blockedUsersAtom, {
      accounts: { [ME]: { addresses: { [BOB]: { at: 1 } }, names: {} } },
      nodes: {},
    });

  it('is in place before the node answers, and stays when it refuses', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    storeBlock();
    useNode(OWN_NODE);
    answer = async () => ({ error: 'Failed to fetch' });
    const seen: string[][] = [];
    store.sub(blockedAddressesAtom, () => seen.push(blocked()));
    renderLoader();
    expect(blocked()).toEqual([BOB]);
    await settle();
    expect(calls.length).toBeGreaterThan(0);
    // Never emptied in between.
    expect(seen).toEqual([[BOB]]);
  });

  it('is per account, and back after a sign-out', async () => {
    const result = renderBlocks();
    const loader = renderLoader();
    await act(() => result.current.addToBlockList(BOB, 'Bob'));

    const reset = renderHook(() => useAppReset(), { wrapper });
    act(() => {
      loader.rerender({ on: false });
      store.set(rawWalletAtom, null as never);
      reset.result.current.resetAllRecoil();
    });
    expect(blocked()).toEqual([]);
    expect(store.get(blockedNamesAtom)).toEqual({});

    useNode(PUBLIC_NODE);
    act(() => {
      signIn(OTHER_ACCOUNT);
      loader.rerender({ on: true });
    });
    expect(blocked()).toEqual([]);

    act(() => signIn(ME));
    expect(blocked()).toEqual([BOB]);
  });
});

describe('an own node', () => {
  beforeEach(() => useNode(OWN_NODE));

  it('adds its list, and takes over what is blocked here', async () => {
    lists.blockedAddresses = [CAROL];
    const result = renderBlocks();
    renderLoader();
    await waitFor(() => expect(blocked()).toEqual([CAROL]));

    await act(() => result.current.addToBlockList(BOB, 'Bob'));
    expect(blocked()).toEqual([BOB, CAROL]);
    await waitFor(() =>
      expect(lists).toEqual({
        blockedAddresses: [CAROL, BOB],
        blockedNames: ['Bob'],
      })
    );

    // What only the node blocks is not blocked on a public node.
    act(() => useNode(PUBLIC_NODE));
    expect(blocked()).toEqual([BOB]);
  });

  it('does not lose blocks made here when it answers an empty list', async () => {
    const result = renderBlocks();
    await act(() => result.current.addToBlockList(BOB));
    await waitFor(() => expect(lists.blockedAddresses).toEqual([BOB]));
    lists.blockedAddresses = [];
    await act(() => result.current.refreshBlockedUsers());
    expect(blocked()).toEqual([BOB]);
  });

  it('is shared by its accounts: unblocking in one keeps the other’s block', async () => {
    const result = renderBlocks();
    await act(() => result.current.addToBlockList(BOB));
    act(() => {
      signIn(OTHER_ACCOUNT);
    });
    await act(() => result.current.addToBlockList(BOB));
    await waitFor(() => expect(lists.blockedAddresses).toEqual([BOB]));
    await act(() => result.current.removeBlockFromList(BOB));
    expect(blocked()).toEqual([]);
    expect(lists.blockedAddresses).toEqual([]);

    act(() => {
      signIn(ME);
    });
    await act(() => result.current.refreshBlockedUsers());
    renderLoader();
    expect(blocked()).toEqual([BOB]);
  });

  it('still blocks when it does not take over the block', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    answer = async () => ({ error: 'Failed to add to list' });
    const result = renderBlocks();
    await act(() => result.current.addToBlockList(BOB));
    await waitFor(() => expect(warn).toHaveBeenCalled());
    expect(blocked()).toEqual([BOB]);

    // Only this phone holds the block, so nothing of the node can fail it.
    await act(() => result.current.removeBlockFromList(BOB));
    expect(blocked()).toEqual([]);
  });

  it('blocks at once when it does not answer', async () => {
    answer = () => new Promise(() => undefined);
    const result = renderBlocks();
    await act(() => result.current.addToBlockList(BOB));
    expect(blocked()).toEqual([BOB]);
  });

  it('says so when it does not unblock, and the person stays blocked', async () => {
    lists.blockedAddresses = [BOB];
    const result = renderBlocks();
    await act(() => result.current.refreshBlockedUsers());
    answer = async () => ({ error: 'Failed to remove from list' });
    let failed = false;
    await act(async () => {
      await result.current.removeBlockFromList(BOB).catch(() => {
        failed = true;
      });
    });
    expect(failed).toBe(true);
    expect(blocked()).toEqual([BOB]);
  });

  it('does not bring back a block undone while it was taking it over', async () => {
    let release: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    answer = async (call) => {
      if (call.type === 'add') await held;
      return nodeAnswer(call);
    };
    const result = renderBlocks();
    await act(() => result.current.addToBlockList(BOB));
    await settle();
    await act(() => result.current.removeBlockFromList(BOB));
    release();
    await waitFor(() =>
      expect(calls.map((call) => call.type)).toEqual(['add', 'remove'])
    );
    await settle();
    expect(lists.blockedAddresses).toEqual([]);
    expect(blocked()).toEqual([]);
  });

  it.each([
    ['a block', [] as string[], 'add'],
    ['an unblock', [BOB], 'remove'],
  ])('ignores a list read before %s', async (_what, before, change) => {
    lists.blockedAddresses = before;
    const result = renderBlocks();
    await act(() => result.current.refreshBlockedUsers());

    let release: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    let holdNext = true;
    answer = async (call) => {
      const reply = await nodeAnswer(call);
      if (call.type === 'get' && holdNext) await held;
      return reply;
    };
    let reading: Promise<void>;
    act(() => {
      reading = result.current.refreshBlockedUsers();
    });
    await settle();
    holdNext = false;
    await act(() =>
      change === 'add'
        ? result.current.addToBlockList(BOB)
        : result.current.removeBlockFromList(BOB)
    );
    await settle();
    await act(async () => {
      release();
      await reading;
    });
    const wanted = change === 'add' ? [BOB] : [];
    expect(blocked()).toEqual(wanted);
    expect(store.get(blockedUsersAtom).nodes[OWN_NODE].addresses).toEqual(
      wanted
    );
  });

  it('keeps an answer that comes after a switch of node apart', async () => {
    lists.blockedAddresses = [CAROL];
    let release: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });
    answer = async (call) => {
      const reply = await nodeAnswer(call);
      await held;
      return reply;
    };
    renderLoader();
    await settle();
    act(() => useNode(PUBLIC_NODE));
    await act(async () => {
      release();
    });
    await settle();
    expect(blocked()).toEqual([]);
    expect(store.get(blockedUsersAtom).nodes).toEqual({});
  });
});
