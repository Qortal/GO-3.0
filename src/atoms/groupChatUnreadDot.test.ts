import { createStore } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  groupChatHasUnreadAtom,
  groupChatHasUnreadExcludingMutedAtom,
  groupChatTimestampsAtom,
  isUnreadChatAtomFamily,
  memberGroupsAtom,
  muteExpiryTickAtom,
  mutedGroupsAtom,
  notificationSettingsCacheAtom,
  reticulumChatEnabledAtom,
  reticulumChatSummariesAtom,
  timestampEnterDataAtom,
  userInfoAtom,
} from './global';

const ME = 'QmyAddressForTests';

type Counts = { unread?: number; mentions?: number; replies?: number };

const channel = (channelId: string, counts: Counts) => ({
  channelId,
  unreadCount: counts.unread ?? 0,
  mentionCount: counts.mentions ?? 0,
  replyCount: counts.replies ?? 0,
  mentionOrReplyCount: (counts.mentions ?? 0) + (counts.replies ?? 0),
  hasUnreadMention: (counts.mentions ?? 0) > 0,
});

const summary = (channels: Record<string, Counts>) => {
  const list = Object.entries(channels).map(([id, counts]) =>
    channel(id, counts)
  );
  const sum = (key: 'unreadCount' | 'mentionCount' | 'replyCount') =>
    list.reduce((total, entry) => total + entry[key], 0);
  return {
    channels: list,
    unreadCount: sum('unreadCount'),
    mentionCount: sum('mentionCount'),
    replyCount: sum('replyCount'),
    mentionOrReplyCount: sum('mentionCount') + sum('replyCount'),
    hasUnreadMention: sum('mentionCount') > 0,
    updatedAt: 1_000,
  };
};

const reticulumStore = (
  summaries: Record<string, ReturnType<typeof summary>>,
  mutes: Record<string, unknown> = {}
) => {
  const store = createStore();
  store.set(reticulumChatEnabledAtom, true);
  store.set(userInfoAtom, { address: ME } as never);
  store.set(
    memberGroupsAtom,
    Object.keys(summaries).map((groupId) => ({ groupId })) as never
  );
  store.set(reticulumChatSummariesAtom, summaries as never);
  store.set(notificationSettingsCacheAtom, mutes as never);
  return store;
};

const dot = (store: ReturnType<typeof createStore>) =>
  store.get(groupChatHasUnreadExcludingMutedAtom);

afterEach(() => {
  vi.useRealTimers();
});

describe("the groups' dot on the Chat button, with Reticulum chat", () => {
  it('stays off for plain unread messages', () => {
    expect(
      dot(reticulumStore({ '7': summary({ general: { unread: 12 } }) }))
    ).toBe(false);
  });

  it.each([
    ['a mention of the user', { unread: 1, mentions: 1 }],
    ['a reply to the user', { unread: 1, replies: 1 }],
  ])('shows for %s', (_case, counts) => {
    expect(dot(reticulumStore({ '7': summary({ general: counts }) }))).toBe(
      true
    );
  });

  it('shows without the settings of the group being loaded', () => {
    expect(
      dot(
        reticulumStore(
          { '7': summary({ general: { unread: 1, mentions: 1 } }) },
          { '8': { channels: {} } }
        )
      )
    ).toBe(true);
  });

  it('goes once everything is read', () => {
    const store = reticulumStore({
      '7': summary({ general: { unread: 1, mentions: 1 } }),
    });
    expect(dot(store)).toBe(true);
    store.set(reticulumChatSummariesAtom, {
      '7': summary({ general: {} }),
    } as never);
    expect(dot(store)).toBe(false);
  });

  it('leaves out muted channels, and only those', () => {
    const muted = { '7': { channels: { news: { mutedUntil: null } } } };
    expect(
      dot(
        reticulumStore(
          {
            '7': summary({
              general: { unread: 3 },
              news: { unread: 1, mentions: 1 },
            }),
          },
          muted
        )
      )
    ).toBe(false);
    expect(
      dot(
        reticulumStore(
          {
            '7': summary({
              general: { unread: 1, replies: 1 },
              news: { unread: 1, mentions: 1 },
            }),
          },
          muted
        )
      )
    ).toBe(true);
  });

  it('comes back when a timed mute has ended', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const mutedUntil = Date.now() + 60_000;
    const store = reticulumStore(
      { '7': summary({ general: { unread: 1, mentions: 1 } }) },
      { '7': { channels: { general: { mutedUntil } } } }
    );
    // Shown in the bar, as the button does.
    store.sub(groupChatHasUnreadExcludingMutedAtom, () => undefined);
    expect(dot(store)).toBe(false);

    vi.setSystemTime(mutedUntil + 1);
    store.set(muteExpiryTickAtom, (tick) => tick + 1);
    expect(dot(store)).toBe(true);
  });

  it('ignores the general group and stays off with nobody signed in', () => {
    const mention = summary({ general: { unread: 1, mentions: 1 } });
    expect(dot(reticulumStore({ '0': mention }))).toBe(false);
    const signedOut = reticulumStore({ '7': mention });
    signedOut.set(userInfoAtom, null as never);
    expect(dot(signedOut)).toBe(false);
  });
});

describe("the groups' dot on the Chat button, with legacy group chat", () => {
  const legacyStore = () => {
    const store = createStore();
    const timestamp = Date.now() - 1_000;
    store.set(reticulumChatEnabledAtom, false);
    store.set(userInfoAtom, { address: ME } as never);
    store.set(memberGroupsAtom, [
      { groupId: '7', data: 'chat-data', sender: 'Qother', timestamp },
    ] as never);
    store.set(groupChatTimestampsAtom, { '7': timestamp } as never);
    return store;
  };

  it('shows for any new message until the group is opened', () => {
    const store = legacyStore();
    expect(dot(store)).toBe(true);
    store.set(timestampEnterDataAtom, { '7': Date.now() } as never);
    expect(dot(store)).toBe(false);
  });

  it('stays off for a muted group', () => {
    const store = legacyStore();
    store.set(mutedGroupsAtom, ['7'] as never);
    expect(dot(store)).toBe(false);
  });
});

describe("the lists' unread dot, with Reticulum chat", () => {
  const news = { general: { unread: 3 }, news: { unread: 1, mentions: 1 } };
  const muted = (...channels: string[]) => ({
    '7': {
      channels: Object.fromEntries(
        channels.map((id) => [id, { mutedUntil: null }])
      ),
    },
  });
  const unread = (store: ReturnType<typeof createStore>) => ({
    list: store.get(groupChatHasUnreadAtom),
    chat: store.get(isUnreadChatAtomFamily('7')),
  });

  it('shows for any unread message in a channel that is not muted', () => {
    const summaries = { '7': summary(news) };
    expect(unread(reticulumStore(summaries))).toEqual({
      list: true,
      chat: true,
    });
    expect(unread(reticulumStore(summaries, muted('news')))).toEqual({
      list: true,
      chat: true,
    });
  });

  it('stays off while only muted channels are unread', () => {
    expect(
      unread(reticulumStore({ '7': summary(news) }, muted('general', 'news')))
    ).toEqual({ list: false, chat: false });
  });

  it('comes back when a timed mute has ended', () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const mutedUntil = Date.now() + 60_000;
    const store = reticulumStore(
      { '7': summary({ general: { unread: 1 } }) },
      { '7': { channels: { general: { mutedUntil } } } }
    );
    store.sub(groupChatHasUnreadAtom, () => undefined);
    store.sub(isUnreadChatAtomFamily('7'), () => undefined);
    expect(unread(store)).toEqual({ list: false, chat: false });

    vi.setSystemTime(mutedUntil + 1);
    store.set(muteExpiryTickAtom, (tick) => tick + 1);
    expect(unread(store)).toEqual({ list: true, chat: true });
  });
});
