import { act, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ReactNode } from 'react';
import { beforeEach, describe, expect, it } from 'vitest';
import { dmFriendsByAddressAtom, userInfoAtom } from '../atoms/global';
import { useSavedFriendNames } from './useSavedFriendNames';

const ME = 'QaU2XUB6iMgM9YUJnYRkxwVKJd322hJh91';
const PEER = 'QeLB8NZBjQkWYkRdw3renvRgB63DWR9E5E';
const OTHER = 'QLhKCGi5ZvnS9amYgdA353vzbdbWYBoxD8';
const friend = { publicKey: 'key', addedAt: 5, eventId: 'add' };

let store: ReturnType<typeof createStore>;
const render = (names: Record<string, string>) =>
  renderHook((props: Record<string, string>) => useSavedFriendNames(props), {
    initialProps: names,
    wrapper: ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    ),
  });

beforeEach(() => {
  localStorage.clear();
  store = createStore();
  store.set(userInfoAtom, { address: ME });
});

describe('useSavedFriendNames', () => {
  it('names a friend saved without one, once the name is found', () => {
    store.set(dmFriendsByAddressAtom, { [PEER]: friend });
    const { rerender } = render({});
    expect(store.get(dmFriendsByAddressAtom)).toEqual({ [PEER]: friend });
    rerender({ [PEER]: 'peer', [OTHER]: 'no friend' });
    expect(store.get(dmFriendsByAddressAtom)).toEqual({
      [PEER]: { ...friend, name: 'peer' },
    });
  });

  it('names a friend who comes back after the name was found', () => {
    render({ [PEER]: 'peer' });
    act(() => store.set(dmFriendsByAddressAtom, { [PEER]: friend }));
    expect(store.get(dmFriendsByAddressAtom)[PEER].name).toBe('peer');
  });

  it('leaves a name that is saved already', () => {
    const saved = { [PEER]: { ...friend, name: 'chosen' } };
    store.set(dmFriendsByAddressAtom, saved);
    render({ [PEER]: 'other' });
    expect(store.get(dmFriendsByAddressAtom)).toEqual(saved);
  });
});
