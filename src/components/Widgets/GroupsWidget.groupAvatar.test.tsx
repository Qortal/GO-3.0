import { render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import {
  groupsOwnerNamesAtom,
  groupsPropertiesAtom,
  memberGroupsAtom,
  myGroupsWhereIAmAdminAtom,
  reticulumChatSummariesAtom,
  userInfoAtom,
} from '../../atoms/global';
import { setQdnAvatarApiBaseResolver } from '../../lib/qdnAvatars/defaultCache';
import { lightTheme } from '../../styles/theme-light';
import {
  forgetGroupAvatarSearches,
  NULL_OWNER_ADDRESS,
} from '../Group/groupAvatarName';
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
// Which name each group's avatar is asked under.
vi.mock('../Group/CachedAvatars', () => ({
  CachedGroupAvatar: ({
    groupId,
    ownerName,
  }: {
    groupId: string;
    ownerName?: string | null;
  }) => <span data-testid={`group-avatar-${groupId}`}>{ownerName ?? ''}</span>,
}));

const ME = 'QmeAddress000000000000000000000000';
const ADMIN = 'QAdminAddress';

const json = (body: unknown) =>
  ({ ok: true, status: 200, json: async () => body }) as Response;

beforeEach(() => {
  localStorage.clear();
  forgetGroupAvatarSearches();
  setQdnAvatarApiBaseResolver(() => 'http://node');
  // jsdom has no Web Animations (the caught-up illustration floats).
  Element.prototype.animate = vi.fn(
    () => ({ cancel: () => undefined }) as unknown as Animation
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === '/arbitrary/resources/search') {
        return json([
          {
            name: 'Admin-One',
            identifier: 'qortal_group_avatar_7',
            created: 2_000,
          },
          {
            name: 'Former-Owner',
            identifier: 'qortal_group_avatar_7',
            created: 1_000,
          },
        ]);
      }
      if (url.pathname === '/groups/members/7') {
        return json({ members: [{ member: ADMIN, primaryName: 'Admin-One' }] });
      }
      return json([]);
    })
  );
});

afterEach(() => {
  setQdnAvatarApiBaseResolver(null);
  vi.unstubAllGlobals();
});

describe("Home's groups, the avatar of a group owned by the null account", () => {
  it("is a current admin's picture, not the former owner's", async () => {
    const store = createStore();
    store.set(userInfoAtom, { address: ME });
    store.set(myGroupsWhereIAmAdminAtom, []);
    store.set(memberGroupsAtom, [{ groupId: 7, groupName: 'Admin Run' }]);
    store.set(reticulumChatSummariesAtom, {
      '7': { groupId: 7, unreadCount: 2, updatedAt: 1_000, channels: [] },
    } as never);
    // The list still holds the former owner's name with the null owner.
    store.set(groupsOwnerNamesAtom, { '7': 'Former-Owner' });
    store.set(groupsPropertiesAtom, {
      '7': { groupId: 7, owner: NULL_OWNER_ADDRESS },
    });

    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <GroupsWidget displayMode="expanded" myAddress={ME} />
        </ThemeProvider>
      </Provider>
    );

    await waitFor(() =>
      expect(
        screen.getAllByTestId('group-avatar-7').map((node) => node.textContent)
      ).toEqual(['Admin-One'])
    );
  });
});
