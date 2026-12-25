import { useEffect, type ReactNode } from 'react';
import { act, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({ blocked: vi.fn() }));
vi.mock('../bridge/nativeCallSession', () => ({
  setNativeBlockedCallers: native.blocked,
}));

import {
  blockedAddressesAtom,
  blockedUsersAtom,
  rawWalletAtom,
  selectedNodeInfoAtom,
} from '../atoms/global';
import {
  EMPTY_BLOCKED_USERS,
  withBlocked,
  withNodeList,
  withUnblocked,
} from '../lib/blocking/blockedUsers';
import {
  readWarmDirectHistory,
  resetChatWarmCacheForTests,
  writeWarmDirectHistory,
} from '../reticulumChat/chatWarmCache';
import { useBlockedUsersSync } from './useBlockedUsersSync';

const ME = `Q${'M'.repeat(33)}`;
const BOB = `Q${'B'.repeat(33)}`;
const CAROL = `Q${'C'.repeat(33)}`;
const OWN_NODE = 'http://192.168.1.5:12391';

let store: ReturnType<typeof createStore>;
const engine = vi.fn(async () => ({ success: true }));
const original = window.reticulumChat;

const wrapper = ({ children }: { children: ReactNode }) => (
  <Provider store={store}>{children}</Provider>
);
const start = (signedIn = true) =>
  renderHook(({ on }) => useBlockedUsersSync(on), {
    initialProps: { on: signedIn },
    wrapper,
  });
const block = (address: string) =>
  act(() =>
    store.set(
      blockedUsersAtom,
      withBlocked(store.get(blockedUsersAtom), ME, { address }, 1)
    )
  );

beforeEach(() => {
  localStorage.clear();
  engine.mockClear();
  native.blocked.mockClear();
  store = createStore();
  store.set(blockedUsersAtom, EMPTY_BLOCKED_USERS);
  store.set(rawWalletAtom, { address0: ME } as never);
  window.reticulumChat = {
    setBlockedAddresses: engine,
  } as unknown as Window['reticulumChat'];
});

afterEach(() => {
  window.reticulumChat = original;
  resetChatWarmCacheForTests();
});

describe('useBlockedUsersSync', () => {
  it('hands the list over at sign-in and on every change', () => {
    block(CAROL);
    const { rerender } = start(false);
    expect(engine).not.toHaveBeenCalled();
    rerender({ on: true });
    block(BOB);
    act(() =>
      store.set(
        blockedUsersAtom,
        withUnblocked(store.get(blockedUsersAtom), ME, { address: CAROL })
      )
    );
    const lists = [[CAROL], [BOB, CAROL], [BOB]];
    expect(engine.mock.calls).toEqual(lists.map((list) => [ME, list]));
    expect(native.blocked.mock.calls).toEqual(lists.map((list) => [list]));
  });

  it('knows the list before a child runs its effects', () => {
    block(BOB);
    const known: number[] = [];
    const Chat = () => {
      useEffect(() => {
        known.push(engine.mock.calls.length, native.blocked.mock.calls.length);
      }, []);
      return null;
    };
    renderHook(() => useBlockedUsersSync(true), {
      wrapper: ({ children }) => (
        <Provider store={store}>
          <Chat />
          {children}
        </Provider>
      ),
    });
    expect(known).toEqual([1, 1]);
  });

  it('never tells an empty list on a sign-out', () => {
    block(BOB);
    act(() => store.set(blockedAddressesAtom, { [BOB]: true }));
    const { rerender } = start();
    engine.mockClear();
    native.blocked.mockClear();
    act(() => {
      store.set(blockedAddressesAtom, {});
      store.set(rawWalletAtom, null);
    });
    rerender({ on: false });
    expect(engine).not.toHaveBeenCalled();
    expect(native.blocked).not.toHaveBeenCalled();
  });

  it('adds the list of an own node while it is the one in use', () => {
    store.set(
      blockedUsersAtom,
      withNodeList(store.get(blockedUsersAtom), OWN_NODE, {
        addresses: [CAROL],
        names: [],
      })
    );
    start();
    expect(engine).toHaveBeenLastCalledWith(ME, []);
    act(() =>
      store.set(selectedNodeInfoAtom, { url: OWN_NODE, apikey: '' } as never)
    );
    expect(engine).toHaveBeenLastCalledWith(ME, [CAROL]);
  });

  it('drops the kept copies of recent chats on a change only', () => {
    start();
    const event = { eventId: 'e', timestamp: 1, senderAddress: BOB };
    writeWarmDirectHistory(ME, BOB, [event]);
    act(() => store.set(blockedUsersAtom, { ...store.get(blockedUsersAtom) }));
    expect(readWarmDirectHistory(ME, BOB)).toEqual([event]);
    block(BOB);
    expect(readWarmDirectHistory(ME, BOB)).toBeNull();
  });
});
