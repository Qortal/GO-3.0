import { act, cleanup, render, screen, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import type { ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { darkTheme } from '../../styles/theme-dark';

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
  memberGroupsAtom,
  memberGroupsWithReticulumChatAtom,
  muteExpiryTickAtom,
  notificationSettingsCacheAtom,
  reticulumChatSummariesAtom,
  userInfoAtom,
} from '../../atoms/global';
import { GroupsWidget } from '../Widgets/GroupsWidget';
import { GroupList } from './GroupList';
import { ReturningUserActivityDashboard } from './ReturningUserActivityDashboard';

const ME = 'QmyAddressForTests';

type Counts = { unread: number; mentions?: number; replies?: number };

const counts = ({ unread, mentions = 0, replies = 0 }: Counts) => ({
  unreadCount: unread,
  mentionCount: mentions,
  replyCount: replies,
  mentionOrReplyCount: mentions + replies,
  hasUnreadMention: mentions > 0,
  updatedAt: 1_000,
});

/** Kilo, group 301, with these unread messages in #general and in #news. */
const seedStore = (
  general: Counts,
  news: Counts,
  mutes: Record<string, unknown> = {}
) => {
  const store = createStore();
  store.set(userInfoAtom, { address: ME } as never);
  store.set(memberGroupsAtom, [{ groupId: 301, groupName: 'Kilo' }] as never);
  store.set(reticulumChatSummariesAtom, {
    '301': {
      groupId: 301,
      ...counts({
        unread: general.unread + news.unread,
        mentions: (general.mentions ?? 0) + (news.mentions ?? 0),
        replies: (general.replies ?? 0) + (news.replies ?? 0),
      }),
      channels: [
        { channelId: 'general', ...counts(general) },
        { channelId: 'news', ...counts(news) },
      ],
    },
  } as never);
  store.set(notificationSettingsCacheAtom, { '301': { channels: mutes } });
  return store;
};

/** The lists that name the group: Chat's rail and list, the overview, Home. */
const renderLists = (store: ReturnType<typeof createStore>) => {
  const { container } = render(
    <ThemeProvider theme={darkTheme}>
      <Provider store={store}>
        <div data-testid="chat">
          <GroupList
            selectGroupFunc={() => undefined}
            setDesktopSideView={() => undefined}
            desktopSideView="groups"
            directChatHasUnread={false}
            directChatUnreadCount={0}
            chatMode="groups"
            selectedGroup={null}
            getUserSettings={async () => null}
            setOpenAddGroup={() => undefined}
            setOpenFindGroup={() => undefined}
            setIsOpenBlockedUserModal={() => undefined}
            myAddress={ME}
            reticulumChatEnabled
          />
        </div>
        <div data-testid="overview">
          <ReturningUserActivityDashboard
            groups={store.get(memberGroupsWithReticulumChatAtom) as never}
            onBrowseCommunities={() => undefined}
            onSelectGroup={() => undefined}
          />
        </div>
        <div data-testid="home">
          <GroupsWidget displayMode="expanded" myAddress={ME} />
        </div>
      </Provider>
    </ThemeProvider>
  );
  const part = (testId: string) => within(container).getByTestId(testId);
  // The rail's icon carries no name next to it, the list row does.
  const chatRow = (named: boolean) => {
    const row = Array.from(
      part('chat').querySelectorAll<HTMLElement>('li')
    ).find(
      (li) =>
        li.querySelector('.MuiAvatar-root')?.textContent === 'K' &&
        (li.textContent ?? '').includes('Kilo') === named
    );
    if (!row) throw new Error(`no ${named ? 'list' : 'rail'} row for Kilo`);
    return row;
  };
  const has = (row: HTMLElement, icon: string) =>
    row.querySelector(`[data-testid="${icon}"]`) !== null;
  const text = (testId: string) => part(testId).textContent ?? '';
  return () => ({
    // The badge is the rail icon's only plain span; the avatar holds none.
    railBadge:
      chatRow(false).querySelector('span[aria-hidden="true"]')?.textContent ??
      null,
    railMention: has(chatRow(false), 'AlternateEmailIcon'),
    listUnread: has(chatRow(true), 'MarkChatUnreadIcon'),
    listMention: has(chatRow(true), 'AlternateEmailIcon'),
    overview: text('overview').includes('Kilo'),
    home: text('home').includes('Kilo'),
    mentionInOverview: text('overview').includes('@ 1'),
    mentionOnHome: text('home').includes('@ 1'),
  });
};

const NOTHING = {
  railBadge: null,
  railMention: false,
  listUnread: false,
  listMention: false,
  overview: false,
  home: false,
  mentionInOverview: false,
  mentionOnHome: false,
};

const FOREVER = { mutedUntil: null };

describe('a muted group in the lists', () => {
  const originalMatchMedia = window.matchMedia;
  const jsdomAnimate = Element.prototype.animate;

  beforeEach(() => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => [] }))
    );
    // jsdom has no Web Animations (the caught-up illustration floats).
    Element.prototype.animate = (() => ({
      cancel: () => undefined,
    })) as never;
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
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    window.matchMedia = originalMatchMedia;
    Element.prototype.animate = jsdomAnimate;
  });

  it('has its unread marks while nothing is muted', () => {
    const shown = renderLists(
      seedStore({ unread: 2 }, { unread: 1, mentions: 1 })
    );
    expect(shown()).toEqual({
      railBadge: '1',
      railMention: true,
      listUnread: true,
      listMention: true,
      overview: true,
      home: true,
      mentionInOverview: true,
      mentionOnHome: true,
    });
  });

  it('has none once all of it is muted, at once', () => {
    const store = seedStore({ unread: 2 }, { unread: 1, mentions: 1 });
    const shown = renderLists(store);
    act(() =>
      store.set(notificationSettingsCacheAtom, {
        '301': { channels: { general: FOREVER, news: FOREVER } },
      })
    );
    expect(shown()).toEqual(NOTHING);
  });

  it('leaves the way to other communities in the overview', () => {
    const browse = { name: 'Browse Communities' };
    const store = seedStore({ unread: 2 }, { unread: 1 });
    renderLists(store);
    const overview = within(screen.getByTestId('overview'));
    expect(overview.getAllByRole('button', browse)).toHaveLength(1);

    act(() =>
      store.set(notificationSettingsCacheAtom, {
        '301': { channels: { general: FOREVER, news: FOREVER } },
      })
    );
    expect(overview.queryByText('Kilo')).toBeNull();
    expect(overview.getAllByRole('button', browse)).toHaveLength(1);
  });

  it('still has them for the channels that are not muted', () => {
    const shown = renderLists(
      seedStore({ unread: 2 }, { unread: 1, mentions: 1 }, { news: FOREVER })
    );
    expect(shown()).toEqual({
      ...NOTHING,
      // A dot: the mention the number would count is in the muted channel.
      railBadge: '',
      listUnread: true,
      overview: true,
      home: true,
    });
  });

  it('counts mentions and replies outside the muted channels on the rail', () => {
    const shown = renderLists(
      seedStore(
        { unread: 5, mentions: 1, replies: 2 },
        { unread: 4, replies: 4 },
        { news: FOREVER }
      )
    );
    expect(shown().railBadge).toBe('3');
  });

  it('gets them back when a timed mute ends', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const mutedUntil = Date.now() + 60_000;
    const store = seedStore(
      { unread: 0 },
      { unread: 1, mentions: 1 },
      { news: { mutedUntil } }
    );
    const shown = renderLists(store);
    expect(shown()).toEqual(NOTHING);

    vi.setSystemTime(mutedUntil + 1);
    act(() => store.set(muteExpiryTickAtom, (tick) => tick + 1));
    expect(shown()).toEqual({
      railBadge: '1',
      railMention: true,
      listUnread: true,
      listMention: true,
      overview: true,
      home: true,
      mentionInOverview: true,
      mentionOnHome: true,
    });
  });
});
