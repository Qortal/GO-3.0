import { act, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../subscriptions/useInitializeMySubscriptions', () => ({
  clearMemberGroupsPolling: vi.fn(),
}));

import { groupAvatarAdminNamesAtom } from '../atoms/global';
import {
  forgetGroupAvatarSearches,
  resolveAdminGroupAvatarName,
} from '../components/Group/groupAvatarName';
import { useAppReset } from './useAppReset';

const json = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body }) as Response;

afterEach(() => {
  forgetGroupAvatarSearches();
  vi.unstubAllGlobals();
});

describe('sign-out and the avatars of groups owned by the null account', () => {
  it('forgets the names found for them and the avatar search kept for them', async () => {
    const searches: string[] = [];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === '/arbitrary/resources/search') {
          searches.push(url.pathname);
          return json([
            { name: 'Admin-One', identifier: 'qortal_group_avatar_7' },
          ]);
        }
        return json({
          members: [{ member: 'QAdmin', primaryName: 'Admin-One' }],
        });
      })
    );
    await resolveAdminGroupAvatarName(7, 'http://node');
    expect(searches).toHaveLength(1);

    const store = createStore();
    store.set(groupAvatarAdminNamesAtom, {
      '7': { name: 'Admin-One', base: 'http://node', at: 1 },
    });
    const wrapper = ({ children }: { children: ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    );
    const { result } = renderHook(() => useAppReset(), { wrapper });

    act(() => {
      result.current.resetAllRecoil();
    });

    expect(store.get(groupAvatarAdminNamesAtom)).toEqual({});
    // The next account searches the node afresh.
    await resolveAdminGroupAvatarName(7, 'http://node');
    expect(searches).toHaveLength(2);
  });
});
