import { act, cleanup, render, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import { createInstance } from 'i18next';
import { Provider, createStore } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { darkTheme } from '../../styles/theme-dark';

// The name each group row's avatar is asked under, by group id.
const { avatarNames } = vi.hoisted(() => ({
  avatarNames: {} as Record<string, unknown>,
}));

vi.mock('./useGroupRowAvatar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./useGroupRowAvatar')>();
  return {
    ...actual,
    useGroupRowAvatar: (
      ...args: Parameters<typeof actual.useGroupRowAvatar>
    ) => {
      avatarNames[String(args[1])] = args[0];
      return actual.useGroupRowAvatar(...args);
    },
  };
});
vi.mock('../ContextMenu', () => ({
  ContextMenu: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('./ReticulumGroupAbout', () => ({
  prefetchReticulumGroupAboutMetadata: vi.fn(),
}));
vi.mock('./QChatWhatsNewDialog', () => ({ QChatWhatsNewDialog: () => null }));
// No pins (the real module reads the encrypted store as it loads).
vi.mock('../../utils/pinnedGroups', () => ({
  applyPinnedGroupOrder: <T,>(groups: T[]) => groups,
  movePinnedGroup: vi.fn(),
  usePinnedGroupIds: () => [],
}));

import {
  groupsOwnerNamesAtom,
  groupsPropertiesAtom,
  memberGroupsAtom,
} from '../../atoms/global';
import { setQdnAvatarApiBaseResolver } from '../../lib/qdnAvatars/defaultCache';
import { GroupList } from './GroupList';
import {
  forgetGroupAvatarSearches,
  NULL_OWNER_ADDRESS,
} from './groupAvatarName';

const i18n = createInstance();
void i18n.init({ lng: 'en', resources: { en: {} } });

const ADMIN = 'QAdminAddress';

const props = {
  selectGroupFunc: () => undefined,
  setDesktopSideView: () => undefined,
  desktopSideView: 'groups',
  directChatHasUnread: false,
  directChatUnreadCount: 0,
  chatMode: 'groups',
  selectedGroup: null,
  getUserSettings: async () => null,
  setOpenAddGroup: () => undefined,
  setOpenFindGroup: () => undefined,
  setIsOpenBlockedUserModal: () => undefined,
  myAddress: 'QMe',
  reticulumChatEnabled: true,
};

const json = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body }) as Response;

describe('GroupList, the avatar of a group owned by the null account', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    for (const key of Object.keys(avatarNames)) delete avatarNames[key];
    forgetGroupAvatarSearches();
    setQdnAvatarApiBaseResolver(() => 'http://node');
    // A phone: the rail and the list panel.
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: !query.includes('orientation'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string) => {
        const url = new URL(input);
        if (url.pathname === '/arbitrary/resources/search') {
          return json([
            {
              name: 'Admin-One',
              identifier: 'qortal_group_avatar_11',
              created: 2_000,
            },
            {
              name: 'Former-Owner',
              identifier: 'qortal_group_avatar_11',
              created: 1_000,
            },
          ]);
        }
        if (url.pathname === '/groups/members/11') {
          return json({
            members: [{ member: ADMIN, primaryName: 'Admin-One' }],
          });
        }
        return json([]);
      })
    );
  });

  afterEach(() => {
    cleanup();
    window.matchMedia = originalMatchMedia;
    setQdnAvatarApiBaseResolver(null);
    vi.unstubAllGlobals();
  });

  const renderList = (owner: string, ownerName: string) => {
    const store = createStore();
    store.set(memberGroupsAtom, [
      { groupId: '11', groupName: 'Hikers', timestamp: Date.now() - 60_000 },
    ] as never);
    store.set(groupsPropertiesAtom, { '11': { groupId: 11, owner } });
    store.set(groupsOwnerNamesAtom, { '11': ownerName });
    render(
      <I18nextProvider i18n={i18n}>
        <Provider store={store}>
          <ThemeProvider theme={darkTheme}>
            <GroupList {...props} />
          </ThemeProvider>
        </Provider>
      </I18nextProvider>
    );
  };

  it("is a current admin's picture, not the former owner's", async () => {
    // The list still holds the former owner's name with the null owner.
    renderList(NULL_OWNER_ADDRESS, 'Former-Owner');

    await waitFor(() => expect(avatarNames['11']).toBe('Admin-One'));
  });

  it("stays the owner's picture for a group whose owner has a name", async () => {
    renderList('QOwnerAddress', 'Owner-Name');
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 20));
    });

    expect(avatarNames['11']).toBe('Owner-Name');
  });
});
