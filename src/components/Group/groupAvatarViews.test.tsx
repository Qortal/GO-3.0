import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

vi.mock('../../App', async () => {
  const { createContext } = await import('react');
  return {
    getBaseApiReact: () => 'http://node',
    QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
  };
});
vi.mock('./groupApi', () => ({
  getNameInfo: vi.fn(async () => ''),
  // The details dialog's member list (not what its avatar is chosen from).
  getGroupAdmins: vi.fn(async () => ({ both: [] })),
  getGroupMembers: vi.fn(async () => ({ members: [] })),
}));
vi.mock('./reticulumGroupScore', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./reticulumGroupScore')>()),
  useReticulumGroupScore: () => null,
}));
vi.mock('../WrapperUserAction', () => ({
  WrapperUserAction: ({ children }: { children: ReactNode }) => <>{children}</>,
}));
// Each group avatar shows the name it is asked under.
vi.mock('../../lib/qdnAvatars', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../lib/qdnAvatars')>()),
  useQdnGroupAvatar: (name: string | null | undefined, groupId: unknown) => ({
    src: name ? `avatar:${name}/${groupId}` : undefined,
  }),
}));

import { groupsPropertiesAtom } from '../../atoms/global';
import { setQdnAvatarApiBaseResolver } from '../../lib/qdnAvatars/defaultCache';
import { lightTheme } from '../../styles/theme-light';
import { executeEvent } from '../../utils/events';
import {
  NULL_OWNER_ADDRESS,
  forgetGroupAvatarSearches,
} from './groupAvatarName';
import { ReticulumGroupAboutModal } from './ReticulumGroupAbout';
import { ReturningUserActivityDashboard } from './ReturningUserActivityDashboard';
import { ReticulumGroupInvitePreviews } from '../Chat/ReticulumGroupInvitePreview';
import { ChatShareChannelStep } from '../Chat/share/ChatShareChannelStep';
import { GroupDetailsDialog } from './GroupDetailsDialog';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const ADMIN_ONE = 'QAdminOne';
const ADMIN_TWO = 'QAdminTwo';
const OUTSIDER = 'QOutsider';
const OWNER = 'QNamedOwner';

type Node = {
  groups: Record<string, { owner: string; ownerPrimaryName?: string }>;
  pictures: { name: string; groupId: number; updated: number }[];
  admins: Record<string, { member: string; primaryName?: string }[]>;
  names: Record<string, string>;
};

let node: Node;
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
  node = { groups: {}, pictures: [], admins: {}, names: {} };
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const url = new URL(input);
      const group = url.pathname.match(/^\/groups\/(\d+)$/);
      if (group && node.groups[group[1]]) {
        return json({
          groupId: Number(group[1]),
          groupName: `Group ${group[1]}`,
          memberCount: 3,
          ...node.groups[group[1]],
        });
      }
      if (url.pathname === '/arbitrary/resources/search') {
        return json(
          node.pictures.map((picture) => ({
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
          members: (node.admins[members[1]] ?? []).map((admin) => ({
            ...admin,
            isAdmin: true,
          })),
        });
      }
      const name = url.pathname.match(/^\/names\/(.+)$/);
      if (name) {
        const owner = node.names[decodeURIComponent(name[1])];
        return owner ? json({ owner }) : json({}, 404);
      }
      return json({}, 404);
    })
  );
});

afterEach(() => {
  setQdnAvatarApiBaseResolver(null);
  vi.unstubAllGlobals();
});

const wrap = (children: ReactNode) => (
  <Provider store={store}>
    <ThemeProvider theme={lightTheme}>
      <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
    </ThemeProvider>
  </Provider>
);

/** The name the group's avatar shows the picture of, if any. */
const avatarNameOf = (container: ParentNode, groupId: number) => {
  const src = container
    .querySelector<HTMLImageElement>(`img[src$="/${groupId}"]`)
    ?.getAttribute('src');
  return src ? src.slice('avatar:'.length, -`/${groupId}`.length) : null;
};

const openAbout = async (groupId: number) => {
  render(wrap(<ReticulumGroupAboutModal />));
  await act(async () => {
    executeEvent('openReticulumGroupAbout', { group: { groupId } });
  });
};

describe("a group's About window", () => {
  it("shows the newest picture of a current admin for a group owned by the null account, not an outsider's newer one", async () => {
    node.groups['101'] = { owner: NULL_OWNER_ADDRESS };
    node.admins['101'] = [
      { member: NULL_OWNER_ADDRESS },
      { member: ADMIN_ONE, primaryName: 'Admin-One' },
      { member: ADMIN_TWO, primaryName: 'Admin-Two' },
    ];
    node.pictures = [
      { name: 'Admin-One', groupId: 101, updated: 1_000 },
      { name: 'Admin-Two', groupId: 101, updated: 2_000 },
      { name: 'Outsider', groupId: 101, updated: 3_000 },
    ];
    node.names.Outsider = OUTSIDER;

    await openAbout(101);

    await waitFor(() => expect(avatarNameOf(document, 101)).toBe('Admin-Two'));
  });

  it("keeps showing the owner's picture for a group whose owner has a name, whatever its admins publish", async () => {
    node.groups['102'] = { owner: OWNER, ownerPrimaryName: 'Owner-Name' };
    node.admins['102'] = [{ member: ADMIN_ONE, primaryName: 'Admin-One' }];
    node.pictures = [{ name: 'Admin-One', groupId: 102, updated: 9_000 }];

    await openAbout(102);

    await waitFor(() => expect(avatarNameOf(document, 102)).toBe('Owner-Name'));
  });

  it('shows no picture for a group owned by the null account when no current admin published one', async () => {
    node.groups['103'] = { owner: NULL_OWNER_ADDRESS };
    node.admins['103'] = [{ member: ADMIN_ONE, primaryName: 'Admin-One' }];
    node.pictures = [{ name: 'Former-Owner', groupId: 103, updated: 1_000 }];
    node.names['Former-Owner'] = OWNER;

    await openAbout(103);

    await waitFor(() =>
      expect(
        vi
          .mocked(fetch)
          .mock.calls.some(([input]) =>
            String(input).includes('/names/Former-Owner')
          )
      ).toBe(true)
    );
    await act(async () => {});
    expect(avatarNameOf(document, 103)).toBeNull();
  });
});

describe("the returning user's activity cards", () => {
  it("show an admin's picture for a group owned by the null account, from the group list's owner", async () => {
    node.admins['104'] = [{ member: ADMIN_ONE, primaryName: 'Admin-One' }];
    node.pictures = [{ name: 'Admin-One', groupId: 104, updated: 1_000 }];
    store.set(groupsPropertiesAtom, {
      '104': { groupId: 104, owner: NULL_OWNER_ADDRESS },
    });

    const { container } = render(
      wrap(
        <ReturningUserActivityDashboard
          displayName="Tester"
          groups={[
            {
              groupId: 104,
              groupName: 'Group 104',
              reticulumChatSummary: { unreadCount: 1, mentionCount: 1 },
            },
          ]}
          onBrowseCommunities={() => {}}
          onSelectGroup={() => {}}
        />
      )
    );

    await waitFor(() => expect(avatarNameOf(container, 104)).toBe('Admin-One'));
  });
});

describe('a chat invite card', () => {
  it("shows a current admin's picture for a group owned by the null account", async () => {
    node.groups['105'] = { owner: NULL_OWNER_ADDRESS };
    node.admins['105'] = [{ member: ADMIN_ONE, primaryName: 'Admin-One' }];
    node.pictures = [{ name: 'Admin-One', groupId: 105, updated: 1_000 }];

    const { container } = render(
      wrap(
        <ReticulumGroupInvitePreviews source="qortal://use-group/action-join/groupid-105" />
      )
    );

    await waitFor(() => expect(avatarNameOf(container, 105)).toBe('Admin-One'));
  });
});

describe("a group's details", () => {
  it("show a current admin's picture for a group owned by the null account", async () => {
    node.groups['106'] = { owner: NULL_OWNER_ADDRESS };
    node.admins['106'] = [{ member: ADMIN_ONE, primaryName: 'Admin-One' }];
    node.pictures = [{ name: 'Admin-One', groupId: 106, updated: 1_000 }];

    render(
      wrap(
        <GroupDetailsDialog
          open
          onClose={() => {}}
          groupId={106}
          groupName="Group 106"
          ownerName=""
          isPrivate={false}
        />
      )
    );

    await waitFor(() => expect(avatarNameOf(document, 106)).toBe('Admin-One'));
  });
});

describe('the channel step of a share', () => {
  afterEach(() => {
    delete (window as { reticulumChat?: unknown }).reticulumChat;
  });

  it("shows a current admin's picture for a group owned by the null account", async () => {
    node.admins['107'] = [{ member: ADMIN_ONE, primaryName: 'Admin-One' }];
    node.pictures = [{ name: 'Admin-One', groupId: 107, updated: 1_000 }];
    store.set(groupsPropertiesAtom, {
      '107': { groupId: 107, owner: NULL_OWNER_ADDRESS },
    });
    // Two channels to post in, so the step shows.
    const channel = (channelId: string) => ({
      archived: false,
      channelId,
      createdAt: 1,
      createdBy: 'tester',
      groupId: 107,
      name: channelId,
      position: 0,
      updatedAt: 1,
    });
    window.reticulumChat = {
      subscribeGroup: vi.fn(),
      getChannelMetadataBundle: vi.fn(() => ({
        channels: [channel('general'), channel('news')],
        categories: [],
        ready: true,
        snapshotVersion: 1,
      })),
    } as unknown as typeof window.reticulumChat;

    const { container } = render(
      wrap(
        <ChatShareChannelStep
          group={{ groupId: 107, groupName: 'Group 107' }}
          isAdmin={false}
          onBack={() => {}}
          onPick={() => {}}
        />
      )
    );

    await waitFor(() => expect(avatarNameOf(container, 107)).toBe('Admin-One'));
  });
});
