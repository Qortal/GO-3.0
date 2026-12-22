import { createContext, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

vi.mock('../../App', () => ({
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
  getBaseApiReact: () => 'http://node',
}));
vi.mock('../../background/background.ts', () => ({
  getFee: vi.fn(async () => ({ fee: '0.01' })),
}));
vi.mock('./reticulumGroupScore', () => ({
  ensureReticulumGroupScore: () => undefined,
  useReticulumGroupScoreSnapshot: () => ({ groups: {}, holdings: {} }),
}));
vi.mock('./ReticulumGroupLevel', () => ({ GroupScoreBadge: () => null }));
// Which name each group's avatar is asked under.
vi.mock('./CachedAvatars', () => ({
  CachedGroupAvatar: ({
    groupId,
    ownerName,
  }: {
    groupId: number;
    ownerName?: string | null;
  }) => <span data-testid={`group-avatar-${groupId}`}>{ownerName ?? ''}</span>,
  CachedUserAvatar: () => null,
}));
// jsdom lays nothing out, so the virtual list gets a size of its own.
vi.mock('react-virtualized', () => ({
  AutoSizer: ({
    children,
  }: {
    children: (size: { height: number; width: number }) => ReactNode;
  }) => children({ height: 800, width: 600 }),
  List: ({
    rowCount,
    rowRenderer,
  }: {
    rowCount: number;
    rowRenderer: (row: {
      index: number;
      key: string;
      parent: unknown;
      style: object;
    }) => ReactNode;
  }) => (
    <div>
      {Array.from({ length: rowCount }, (_, index) =>
        rowRenderer({ index, key: String(index), parent: null, style: {} })
      )}
    </div>
  ),
}));

import { memberGroupsAtom } from '../../atoms/global';
import { setQdnAvatarApiBaseResolver } from '../../lib/qdnAvatars/defaultCache';
import { lightTheme } from '../../styles/theme-light';
import { AddGroupList } from './AddGroupList';
import {
  NULL_OWNER_ADDRESS,
  forgetGroupAvatarSearches,
} from './groupAvatarName';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const FORMER_OWNER = 'QFormerOwner';
const ADMIN_ONE = 'QAdminOne';

type Group = {
  groupId: number;
  groupName: string;
  owner: string;
  ownerPrimaryName?: string | null;
  memberCount: number;
  isOpen: boolean;
};

let groups: Group[];
let pictures: { name: string; groupId: number; updated: number }[];
let admins: Record<string, { member: string; primaryName?: string }[]>;
let store: ReturnType<typeof createStore>;

const json = (body: unknown, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }) as Response;

beforeEach(() => {
  forgetGroupAvatarSearches();
  setQdnAvatarApiBaseResolver(() => 'http://node');
  store = createStore();
  groups = [];
  pictures = [];
  admins = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(input);
      if (url.pathname === '/groups/') return json(groups);
      const group = url.pathname.match(/^\/groups\/(\d+)$/);
      if (group) {
        const found = groups.find((item) => String(item.groupId) === group[1]);
        return found ? json(found) : json({}, 404);
      }
      if (url.pathname === '/arbitrary/resources/search') {
        return json(
          pictures.map((picture) => ({
            name: picture.name,
            service: 'THUMBNAIL',
            identifier: `qortal_group_avatar_${picture.groupId}`,
            created: picture.updated,
            updated: picture.updated,
          }))
        );
      }
      const members = url.pathname.match(/^\/groups\/members\/(\d+)$/);
      if (members) {
        return json({
          members: (admins[members[1]] ?? []).map((admin) => ({
            ...admin,
            isAdmin: true,
          })),
        });
      }
      return json({}, 404);
    })
  );
});

afterEach(() => {
  cleanup();
  setQdnAvatarApiBaseResolver(null);
  vi.unstubAllGlobals();
});

const renderList = () =>
  render(
    <Provider store={store}>
      <ThemeProvider theme={lightTheme}>
        <I18nextProvider i18n={i18n}>
          <AddGroupList
            onJoinedGroupOpen={vi.fn()}
            onOverviewClose={vi.fn()}
            setInfoSnack={vi.fn()}
            setOpenSnack={vi.fn()}
          />
        </I18nextProvider>
      </ThemeProvider>
    </Provider>
  );

const avatarNameOf = (groupId: number) =>
  screen.queryByTestId(`group-avatar-${groupId}`)?.textContent;

describe('Find groups, the avatar of a group owned by the null account', () => {
  it('is the picture a current admin published', async () => {
    groups = [
      {
        groupId: 7,
        groupName: 'Admin Run',
        owner: NULL_OWNER_ADDRESS,
        ownerPrimaryName: null,
        memberCount: 50,
        isOpen: true,
      },
    ];
    pictures = [{ name: 'Admin-One', groupId: 7, updated: 2_000 }];
    admins['7'] = [{ member: ADMIN_ONE, primaryName: 'Admin-One' }];

    renderList();

    await waitFor(() => expect(avatarNameOf(7)).toBe('Admin-One'));
  });

  it("is no longer the former owner's once the list reads the group as handed to the null account", async () => {
    groups = [
      {
        groupId: 7,
        groupName: 'Handed Over',
        owner: FORMER_OWNER,
        ownerPrimaryName: 'Former-Owner',
        memberCount: 50,
        isOpen: true,
      },
    ];
    pictures = [{ name: 'Former-Owner', groupId: 7, updated: 2_000 }];
    admins['7'] = [{ member: ADMIN_ONE, primaryName: 'Admin-One' }];

    renderList();
    await waitFor(() => expect(avatarNameOf(7)).toBe('Former-Owner'));

    // Handed over; the list reads the groups again after a join.
    groups = [
      { ...groups[0], owner: NULL_OWNER_ADDRESS, ownerPrimaryName: null },
    ];
    await act(async () => {
      store.set(memberGroupsAtom, [{ groupId: 99 }] as never);
    });

    await waitFor(() => expect(avatarNameOf(7)).toBe(''));
  });
});

describe('Find groups, a search for a private group owned by the null account', () => {
  beforeEach(() => {
    groups = [
      {
        groupId: 80,
        groupName: 'minters',
        owner: FORMER_OWNER,
        ownerPrimaryName: 'Former-Owner',
        memberCount: 185,
        isOpen: true,
      },
      {
        groupId: 694,
        groupName: 'MINTER',
        owner: NULL_OWNER_ADDRESS,
        ownerPrimaryName: null,
        memberCount: 631,
        isOpen: false,
      },
    ];
    pictures = [{ name: 'Admin-One', groupId: 694, updated: 2_000 }];
    admins['694'] = [{ member: ADMIN_ONE, primaryName: 'Admin-One' }];
  });

  it.each(['top', 'active', 'newest', 'largest', 'holdings'])(
    'lists it with its avatar when sorted by %s',
    async (sort) => {
      renderList();
      await waitFor(() => expect(screen.getByText('minters')).toBeVisible());
      fireEvent.change(screen.getByRole('textbox', { name: /search_aria/ }), {
        target: { value: 'MINTER' },
      });
      fireEvent.click(
        screen.getByRole('button', { name: new RegExp(`sort_${sort}$`) })
      );

      expect(screen.getByText('MINTER')).toBeVisible();
      await waitFor(() => expect(avatarNameOf(694)).toBe('Admin-One'));
    }
  );

  it('is what the Private filter keeps, under every sort', async () => {
    renderList();
    await waitFor(() => expect(screen.getByText('minters')).toBeVisible());
    fireEvent.change(screen.getByRole('textbox', { name: /search_aria/ }), {
      target: { value: 'MINTER' },
    });
    const privateFilter = screen.getByRole('button', {
      name: /filter_private$/,
    });
    for (const sort of ['top', 'active', 'largest']) {
      fireEvent.click(
        screen.getByRole('button', { name: new RegExp(`sort_${sort}$`) })
      );
      if (privateFilter.getAttribute('aria-pressed') !== 'true') {
        fireEvent.click(privateFilter);
      }
      expect(privateFilter).toHaveAttribute('aria-pressed', 'true');
      expect(screen.getByText('MINTER')).toBeVisible();
      expect(screen.queryByText('minters')).toBeNull();
    }
  });
});
