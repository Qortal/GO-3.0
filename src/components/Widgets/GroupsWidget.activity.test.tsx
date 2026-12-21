import { act, render, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { createStore, Provider } from 'jotai';
import { Activity } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import {
  GROUP_ACTIVITY_CACHE_TTL_MS,
  groupInvitesCacheAtom,
  myGroupsWhereIAmAdminAtom,
  userInfoAtom,
} from '../../atoms/global';
import { lightTheme } from '../../styles/theme-light';
import { GroupsWidget } from './GroupsWidget';

vi.mock('../../App', async () => {
  const { createContext } = await import('react');
  return {
    QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
    getArbitraryEndpointReact: () => '/arbitrary/resources/search',
    getBaseApiReact: () => 'http://node',
  };
});
vi.mock('../../background/background', () => ({
  getFee: vi.fn(async () => ({ fee: '0.01' })),
}));
vi.mock('../Group/CachedAvatars', () => ({ CachedGroupAvatar: () => null }));

const ME = 'QmeAddress000000000000000000000000';

describe("GroupsWidget in Home's parked <Activity>", () => {
  let fetchMock: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    localStorage.clear();
    // jsdom has no Web Animations (the caught-up illustration floats).
    Element.prototype.animate = vi.fn(
      () => ({ cancel: () => undefined }) as unknown as Animation
    );
    fetchMock = vi.fn(async () => ({ ok: true, json: async () => [] }));
    vi.stubGlobal('fetch', fetchMock);
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  const inviteReads = () =>
    fetchMock.mock.calls.filter(([url]) =>
      String(url).includes('/groups/invites/')
    ).length;

  const mount = async (refreshToken = 0) => {
    const store = createStore();
    store.set(userInfoAtom, { address: ME });
    store.set(myGroupsWhereIAmAdminAtom, []);
    const tree = (visible: boolean) => (
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <Activity mode={visible ? 'visible' : 'hidden'}>
            <GroupsWidget
              displayMode="expanded"
              myAddress={ME}
              refreshToken={refreshToken}
            />
          </Activity>
        </ThemeProvider>
      </Provider>
    );
    const view = render(tree(true));
    await waitFor(() => expect(inviteReads()).toBe(refreshToken ? 2 : 1));
    await waitFor(() =>
      expect(store.get(groupInvitesCacheAtom)).not.toBeNull()
    );
    const hideAndShow = async (whileHidden?: () => void) => {
      act(() => view.rerender(tree(false)));
      act(() => whileHidden?.());
      await act(async () => {
        view.rerender(tree(true));
      });
      await act(async () => {
        await new Promise((resolve) => setTimeout(resolve, 20));
      });
    };
    return { store, hideAndShow };
  };

  it('does not read the invites again on a show while they are fresh', async () => {
    const { hideAndShow } = await mount();
    await hideAndShow();
    expect(inviteReads()).toBe(1);
  });

  it('does not read them again on a show after the refresh button was used', async () => {
    // A refresh pressed earlier: its forced read ran once, not on each show.
    const { hideAndShow } = await mount(1);
    await hideAndShow();
    expect(inviteReads()).toBe(2);
  });

  it('reads them again on a show once the cache has gone stale', async () => {
    const { hideAndShow } = await mount();
    const realNow = Date.now.bind(Date);
    const later = vi
      .spyOn(Date, 'now')
      .mockImplementation(() => realNow() + GROUP_ACTIVITY_CACHE_TTL_MS + 1);
    try {
      await hideAndShow();
      await waitFor(() => expect(inviteReads()).toBe(2));
    } finally {
      later.mockRestore();
    }
  });
});
