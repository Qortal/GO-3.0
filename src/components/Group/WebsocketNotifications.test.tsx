import { act, render } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  blockedAddressesAtom,
  dmFriendsByAddressAtom,
  paymentNotificationsAtom,
  userInfoAtom,
} from '../../atoms/global';
import i18n from '../../i18n/i18n';
import germanCore from '../../i18n/locales/de/core.json';
import {
  CHAT_ALERT_CATCH_UP_SETTLE_MS,
  readChatAlertLastRunMark,
  writeChatAlertLastRunMark,
} from '../../utils/reticulumChatAlerts';
import { WebSocketNotifications } from './WebsocketNotifications';

const mocks = vi.hoisted(() => ({
  fire: vi.fn(async (..._args: unknown[]) => undefined),
  dismiss: vi.fn(),
  pushDisabled: vi.fn(async (_args: { key: string }) => false),
  isCapacitor: vi.fn(() => true),
  hubViewed: vi.fn(() => false),
  senderName: vi.fn(async (_address: string) => ''),
  // The reader's Q-Chat notification settings for the group in each test.
  notif: {
    settings: {
      pushLevel: 'mentions',
      suppressEveryoneHere: false,
      notifyOnReplies: true,
      notifyOnReactions: true,
      notifyOnWelcomePosts: true,
    } as Record<string, unknown>,
    store: { channels: {} } as Record<string, unknown>,
  },
}));

vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://localhost:12391',
  getBaseApiReactSocket: () => 'ws://localhost:12391',
}));
vi.mock('../../background/background', () => ({
  fireOsNotificationPayment: mocks.fire,
  dismissOsNotificationByKey: mocks.dismiss,
  getUserSettings: mocks.pushDisabled,
}));
vi.mock('../../qortal/qortal-requests', () => ({
  getNotificationPermissionKey: (appName: string) => appName,
  getPermission: vi.fn(async () => false),
}));
vi.mock('../../assets/svgs/LogoSelected.svg', () => ({ default: 'logo' }));
vi.mock('../../utils/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/platform')>()),
  isCapacitor: mocks.isCapacitor,
}));
vi.mock('../../utils/reticulumDmNotifications', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../utils/reticulumDmNotifications')
  >()),
  isHubBeingViewed: mocks.hubViewed,
}));
vi.mock('../../utils/paymentNotifications', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../utils/paymentNotifications')
  >()),
  lookupPaymentSenderName: mocks.senderName,
}));
vi.mock('../../utils/qChatNotificationSettings', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../../utils/qChatNotificationSettings')
  >()),
  getEffectiveNotificationSettings: vi.fn(async () => mocks.notif.settings),
  getGroupNotificationStore: vi.fn(async () => mocks.notif.store),
}));

const ME = 'Qme';
const ALICE = 'Qalice';
const NOW = 1_800_000_000_000;
const HOUR = 60 * 60 * 1000;

let directListener: ((payload: { event: unknown }) => void) | null = null;
let summaryListener: ((payload: { peerAddress: string }) => void) | null = null;
let unreadCount = 1;
let unreadByPeer: Record<string, number> = {};
let readThroughByPeer: Record<string, number> = {};
let lastEventByPeer: Record<string, unknown> = {};
let eventSeq = 0;

const installChat = () => {
  window.reticulumChat = {
    onDirectEvent: vi.fn((listener) => {
      directListener = listener;
      return () => {
        directListener = null;
      };
    }),
    onDirectSummaryChanged: vi.fn((listener) => {
      summaryListener = listener;
      return () => {
        summaryListener = null;
      };
    }),
    onDirectCallHistory: vi.fn(() => () => undefined),
    getDirectCallHistory: vi.fn(async () => []),
    getDirectSummaries: vi.fn(async (_me: string, peer: string) => [
      {
        peerAddress: peer,
        unreadCount: unreadByPeer[peer] ?? unreadCount,
        unreadMissedCallCount: 0,
        lastEvent: lastEventByPeer[peer] ?? null,
        readThroughTimestamp: readThroughByPeer[peer] ?? 0,
      },
    ]),
    getDirectHistory: vi.fn(async () => []),
  } as unknown as typeof window.reticulumChat;
};

let jotaiStore: ReturnType<typeof createStore>;

const renderNotifications = () => {
  const store = createStore();
  jotaiStore = store;
  store.set(userInfoAtom, { address: ME });
  store.set(dmFriendsByAddressAtom, {
    [ALICE]: { name: 'Alice', publicKey: 'alice-key', addedAt: 1 },
  } as never);
  return render(
    <Provider store={store}>
      <WebSocketNotifications myAddress={ME} userName={undefined} />
    </Provider>
  );
};

const deliverDmFrom = (
  senderAddress: string,
  timestamp: number,
  extra: Record<string, unknown> = {}
) =>
  act(() => {
    eventSeq += 1;
    const event = {
      eventId: `evt-${eventSeq}`,
      eventType: 'message',
      senderAddress,
      recipientAddress: ME,
      timestamp,
      readByOwner: false,
      ...extra,
    };
    lastEventByPeer[senderAddress] = event;
    directListener?.({ event });
  });

const deliverDm = (timestamp: number, senderAddress = ALICE) =>
  deliverDmFrom(senderAddress, timestamp);

const advance = (ms: number) =>
  act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });

const deliverGroupEvent = async (
  name: string,
  detail: Record<string, unknown>
) => {
  await act(async () => {
    document.dispatchEvent(
      new CustomEvent(name, {
        detail: {
          groupId: 7,
          groupName: 'Lab',
          channelId: 'general',
          ...detail,
        },
      })
    );
    // The handlers await the settings and the channel list.
    for (let i = 0; i < 10; i += 1) await Promise.resolve();
  });
};

const deliverMention = async (
  timestamp: number,
  extra: Record<string, unknown> = {}
) => {
  eventSeq += 1;
  await deliverGroupEvent('q-chat-mention-notification', {
    eventId: `mention-${eventSeq}`,
    senderName: 'Alice',
    messageText: 'hi @me',
    timestamp,
    ...extra,
  });
};

describe('WebSocketNotifications catch-up alerts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    window.localStorage.clear();
    mocks.fire.mockClear();
    mocks.dismiss.mockClear();
    mocks.isCapacitor.mockReturnValue(true);
    mocks.hubViewed.mockReturnValue(false);
    mocks.notif.settings = {
      pushLevel: 'mentions',
      suppressEveryoneHere: false,
      notifyOnReplies: true,
      notifyOnReactions: true,
      notifyOnWelcomePosts: true,
    };
    mocks.notif.store = { channels: {} };
    unreadCount = 1;
    installChat();
  });

  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
    delete (window as { reticulumChat?: unknown }).reticulumChat;
  });

  it('alerts once, after the settle, for a catch-up DM sent after GO last ran', async () => {
    writeChatAlertLastRunMark(ME, NOW - HOUR);
    renderNotifications();
    deliverDm(NOW - 30 * 60 * 1000);
    // Catch-up never takes the leading edge.
    expect(mocks.fire).not.toHaveBeenCalled();
    await advance(CHAT_ALERT_CATCH_UP_SETTLE_MS);
    expect(mocks.fire).toHaveBeenCalledTimes(1);
    expect(mocks.fire.mock.calls[0][1]).toBe('New message from Alice');
  });

  it('tells friends without a name apart by their address', () => {
    renderNotifications();
    const NAMELESS = 'QLhKCGi5ZvnS9amYgdA353vzbdbWYBoxD8';
    act(() =>
      jotaiStore.set(dmFriendsByAddressAtom, {
        [NAMELESS]: { publicKey: '', addedAt: 1 },
      })
    );
    deliverDm(NOW, NAMELESS);
    expect(mocks.fire).toHaveBeenCalledTimes(1);
    expect(mocks.fire.mock.calls[0][1]).toBe('New message from QLhKCG…oxD8');
  });

  it('does not alert for a catch-up DM older than the last-run mark', async () => {
    writeChatAlertLastRunMark(ME, NOW - HOUR);
    renderNotifications();
    deliverDm(NOW - 2 * HOUR);
    await advance(120_000);
    expect(mocks.fire).not.toHaveBeenCalled();
  });

  it('does not alert when a read sync lands during the settle', async () => {
    writeChatAlertLastRunMark(ME, NOW - HOUR);
    renderNotifications();
    deliverDm(NOW - 30 * 60 * 1000);
    unreadCount = 0;
    act(() => summaryListener?.({ peerAddress: ALICE }));
    await advance(CHAT_ALERT_CATCH_UP_SETTLE_MS * 2);
    expect(mocks.fire).not.toHaveBeenCalled();
    // Cancelled by the dismiss check itself: the post never ran its own.
    expect(window.reticulumChat.getDirectSummaries).toHaveBeenCalledTimes(1);
  });

  it('does not alert when the chat was read before the settle ended', async () => {
    writeChatAlertLastRunMark(ME, NOW - HOUR);
    renderNotifications();
    deliverDm(NOW - 30 * 60 * 1000);
    // No summary event reached this device; the post-time check catches it.
    unreadCount = 0;
    await advance(CHAT_ALERT_CATCH_UP_SETTLE_MS);
    expect(mocks.fire).not.toHaveBeenCalled();
  });

  it('posts live DMs at once, each with its own alert', async () => {
    renderNotifications();
    deliverDm(NOW);
    vi.setSystemTime(NOW + 10_000);
    deliverDm(NOW + 10_000);
    expect(mocks.fire).toHaveBeenCalledTimes(2);
  });

  it('keeps the listening-time gate on desktop', async () => {
    mocks.isCapacitor.mockReturnValue(false);
    writeChatAlertLastRunMark(ME, NOW - HOUR);
    renderNotifications();
    deliverDm(NOW - 30 * 60 * 1000);
    await advance(120_000);
    expect(mocks.fire).not.toHaveBeenCalled();
    deliverDm(Date.now());
    expect(mocks.fire).toHaveBeenCalledTimes(1);
  });

  it('writes the last-run mark on hide and pagehide only, without timers', async () => {
    renderNotifications();
    // jsdom queues a 0 ms task per localStorage write (the storage event);
    // flush those so only timers armed by the component remain.
    vi.advanceTimersByTime(0);
    const timersWhileIdle = vi.getTimerCount();
    const setIntervalSpy = vi.spyOn(globalThis, 'setInterval');
    expect(readChatAlertLastRunMark(ME)).toBeNull();

    vi.setSystemTime(NOW + 5_000);
    const visibility = vi
      .spyOn(document, 'visibilityState', 'get')
      .mockReturnValue('hidden');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    visibility.mockRestore();
    expect(readChatAlertLastRunMark(ME)).toBe(NOW + 5_000);

    vi.setSystemTime(NOW + 9_000);
    act(() => {
      window.dispatchEvent(new Event('pagehide'));
    });
    expect(readChatAlertLastRunMark(ME)).toBe(NOW + 9_000);

    // A visible edge does not write.
    vi.setSystemTime(NOW + 20_000);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(readChatAlertLastRunMark(ME)).toBe(NOW + 9_000);

    vi.advanceTimersByTime(0);
    expect(vi.getTimerCount()).toBe(timersWhileIdle);
    expect(setIntervalSpy).not.toHaveBeenCalled();
    setIntervalSpy.mockRestore();
  });

  it('uses the mark read at session start, not one written by a later hide', async () => {
    writeChatAlertLastRunMark(ME, NOW - HOUR);
    renderNotifications();
    // A hide after start moves the stored mark forward...
    writeChatAlertLastRunMark(ME, NOW);
    vi.setSystemTime(NOW + 60 * 60 * 1000);
    // ...but this session still alerts for what arrived after the old mark.
    deliverDm(NOW - 30 * 60 * 1000);
    await advance(CHAT_ALERT_CATCH_UP_SETTLE_MS);
    expect(mocks.fire).toHaveBeenCalledTimes(1);
  });

  it('drops mentions older than the catch-up window', async () => {
    writeChatAlertLastRunMark(ME, NOW - HOUR);
    renderNotifications();
    await deliverMention(NOW - 2 * HOUR);
    await advance(120_000);
    expect(mocks.fire).not.toHaveBeenCalled();
  });

  it('does not post a deferred mention while GO is on screen', async () => {
    writeChatAlertLastRunMark(ME, NOW - HOUR);
    renderNotifications();
    await deliverMention(NOW - 30 * 60 * 1000);
    expect(mocks.fire).not.toHaveBeenCalled();
    mocks.hubViewed.mockReturnValue(true);
    await advance(CHAT_ALERT_CATCH_UP_SETTLE_MS);
    expect(mocks.fire).not.toHaveBeenCalled();
  });

  it('posts a catch-up mention after the settle when GO is off screen', async () => {
    writeChatAlertLastRunMark(ME, NOW - HOUR);
    renderNotifications();
    await deliverMention(NOW - 30 * 60 * 1000);
    await advance(CHAT_ALERT_CATCH_UP_SETTLE_MS);
    expect(mocks.fire).toHaveBeenCalledTimes(1);
    expect(mocks.fire.mock.calls[0][1]).toBe('Alice mentioned you in Lab');
    expect(mocks.fire.mock.calls[0][2]).toBe('#general\nhi @me');
  });
});

describe('WebSocketNotifications Q-Chat notification settings', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    window.localStorage.clear();
    mocks.fire.mockClear();
    mocks.dismiss.mockClear();
    // Desktop: no catch-up settle, alerts post at once.
    mocks.isCapacitor.mockReturnValue(false);
    mocks.hubViewed.mockReturnValue(false);
    mocks.notif.settings = {
      pushLevel: 'mentions',
      suppressEveryoneHere: false,
      notifyOnReplies: true,
      notifyOnReactions: true,
      notifyOnWelcomePosts: true,
    };
    mocks.notif.store = { channels: {} };
    installChat();
  });

  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
    delete (window as { reticulumChat?: unknown }).reticulumChat;
    delete (window as { sendMessage?: unknown }).sendMessage;
  });

  const titles = () => mocks.fire.mock.calls.map((call) => call[1]);

  /** GO 3.0's stored choices for this account. */
  const installOldSettings = (old: Record<string, unknown>) => {
    window.sendMessage = vi.fn(async (action: string, data?: unknown) =>
      action === 'getUserSettings'
        ? (old[(data as { key: string }).key] ?? null)
        : null
    );
  };

  it('keeps a group muted in GO 3.0 quiet until its settings have moved', async () => {
    installOldSettings({ mutedGroups: [7] });
    renderNotifications();
    await deliverMention(NOW);
    expect(mocks.fire).not.toHaveBeenCalled();

    // Another group is not affected.
    await deliverMention(NOW, { groupId: 8, groupName: 'Other' });
    expect(titles()).toEqual(['Alice mentioned you in Other']);

    // Once moved, the group's new settings decide.
    mocks.fire.mockClear();
    mocks.notif.store = { channels: {}, legacyMigratedAt: 1 };
    await deliverMention(NOW);
    expect(titles()).toEqual(['Alice mentioned you in Lab']);
  });

  it('keeps the old Mentions switch off until the settings have moved', async () => {
    installOldSettings({ 'q-chat-mention-notifications-disabled': true });
    renderNotifications();
    await deliverMention(NOW);
    expect(mocks.fire).not.toHaveBeenCalled();

    mocks.notif.store = { channels: {}, legacyMigratedAt: 1 };
    await deliverMention(NOW);
    expect(titles()).toEqual(['Alice mentioned you in Lab']);
  });

  it('keeps a mention in the bell but not in the tray at "None"', async () => {
    mocks.notif.settings.pushLevel = 'none';
    renderNotifications();
    await deliverMention(NOW);

    expect(mocks.fire).not.toHaveBeenCalled();
    expect(
      jotaiStore
        .get(paymentNotificationsAtom)
        .some((item: any) => item?.data?.qChatMention === true)
    ).toBe(true);
  });

  it('lets a mention through a muted channel, as a muted channel does', async () => {
    mocks.notif.store = { channels: { general: { mutedUntil: null } } };
    renderNotifications();
    await deliverMention(NOW);
    expect(titles()).toEqual(['Alice mentioned you in Lab']);
  });

  it('names @everyone in the title, and drops it when @everyone is muted', async () => {
    renderNotifications();
    await deliverMention(NOW, {
      broadcastScope: 'everyone',
      isEveryoneOrHere: true,
    });
    expect(titles()).toEqual(['Alice mentioned @everyone in Lab']);

    mocks.fire.mockClear();
    mocks.notif.settings.suppressEveryoneHere = true;
    await deliverMention(NOW, {
      broadcastScope: 'everyone',
      isEveryoneOrHere: true,
    });
    expect(mocks.fire).not.toHaveBeenCalled();
  });

  it('alerts a plain post only at "All Messages", and not while GO is on screen', async () => {
    renderNotifications();
    await deliverGroupEvent('q-chat-message-notification', {
      eventId: 'post-1',
      senderName: 'Bob',
      messageText: 'hello',
      timestamp: NOW,
    });
    expect(mocks.fire).not.toHaveBeenCalled();

    mocks.notif.settings.pushLevel = 'all';
    mocks.hubViewed.mockReturnValue(true);
    await deliverGroupEvent('q-chat-message-notification', {
      eventId: 'post-2',
      senderName: 'Bob',
      messageText: 'hello',
      timestamp: NOW,
    });
    expect(mocks.fire).not.toHaveBeenCalled();

    mocks.hubViewed.mockReturnValue(false);
    await deliverGroupEvent('q-chat-message-notification', {
      eventId: 'post-3',
      senderName: 'Bob',
      messageText: 'hello',
      timestamp: NOW,
    });
    expect(titles()).toEqual(['Bob posted in Lab']);
    expect(mocks.fire.mock.calls[0][6]).toMatchObject({
      alertKey: 'reticulum-post:7',
      notificationType: 'group',
    });
  });

  it('keeps a muted channel quiet for plain posts', async () => {
    mocks.notif.settings.pushLevel = 'all';
    mocks.notif.store = { channels: { general: { mutedUntil: null } } };
    renderNotifications();
    await deliverGroupEvent('q-chat-message-notification', {
      eventId: 'post-4',
      senderName: 'Bob',
      timestamp: NOW,
    });
    expect(mocks.fire).not.toHaveBeenCalled();
  });

  it('shows one alert for a post that is both a mention and a post', async () => {
    mocks.notif.settings.pushLevel = 'all';
    renderNotifications();
    await deliverMention(NOW, { eventId: 'both-1' });
    await deliverGroupEvent('q-chat-message-notification', {
      eventId: 'both-1',
      senderName: 'Alice',
      timestamp: NOW,
    });
    expect(titles()).toEqual(['Alice mentioned you in Lab']);
  });

  it('alerts replies, reactions and new members as the settings allow', async () => {
    renderNotifications();
    await deliverGroupEvent('q-chat-reply-notification', {
      eventId: 'reply-1',
      senderName: 'Bob',
      messageText: 'yes',
      timestamp: NOW,
    });
    await deliverGroupEvent('q-chat-reaction-notification', {
      eventId: 'mine-1',
      senderName: 'Bob',
      reactionEmoji: '👍',
      messageText: 'my post',
      timestamp: NOW,
    });
    await deliverGroupEvent('q-chat-welcome-notification', {
      eventId: 'welcome-1',
      joinedName: 'Carol',
      timestamp: NOW,
    });
    expect(titles()).toEqual([
      'Bob replied to you in Lab',
      'Bob reacted 👍 to your post in Lab',
      'Carol has joined the Lab group',
    ]);

    mocks.fire.mockClear();
    mocks.notif.settings = {
      ...mocks.notif.settings,
      notifyOnReplies: false,
      notifyOnReactions: false,
      notifyOnWelcomePosts: false,
    };
    await deliverGroupEvent('q-chat-reply-notification', {
      eventId: 'reply-2',
      senderName: 'Bob',
      timestamp: NOW,
    });
    await deliverGroupEvent('q-chat-reaction-notification', {
      eventId: 'mine-2',
      senderName: 'Bob',
      reactionEmoji: '👍',
      timestamp: NOW,
    });
    await deliverGroupEvent('q-chat-welcome-notification', {
      eventId: 'welcome-2',
      joinedName: 'Dan',
      timestamp: NOW,
    });
    expect(mocks.fire).not.toHaveBeenCalled();
  });

  it('takes the reply, reaction and post alerts away once the group is read', async () => {
    renderNotifications();
    await deliverGroupEvent('q-chat-mention-notification', {
      syncUnreadCount: true,
      mentionCount: 0,
      unreadCount: 0,
    });
    expect(mocks.dismiss).toHaveBeenCalledWith('reticulum-mention:7');
    expect(mocks.dismiss).toHaveBeenCalledWith('reticulum-reply:7');
    expect(mocks.dismiss).toHaveBeenCalledWith('reticulum-reaction:7');
    expect(mocks.dismiss).toHaveBeenCalledWith('reticulum-post:7');

    mocks.dismiss.mockClear();
    await deliverGroupEvent('q-chat-mention-notification', {
      syncUnreadCount: true,
      mentionCount: 0,
      unreadCount: 3,
    });
    expect(mocks.dismiss).not.toHaveBeenCalledWith('reticulum-reaction:7');
    expect(mocks.dismiss).not.toHaveBeenCalledWith('reticulum-post:7');
  });

  it('cancels a waiting catch-up reaction alert once the group is read', async () => {
    // Phone: a catch-up alert waits for the settle before it posts.
    mocks.isCapacitor.mockReturnValue(true);
    writeChatAlertLastRunMark(ME, NOW - HOUR);
    renderNotifications();
    const deliverReaction = (eventId: string) =>
      deliverGroupEvent('q-chat-reaction-notification', {
        eventId,
        reactionEmoji: '👍',
        senderName: 'Alice',
        messageText: 'my post',
        timestamp: NOW - 30 * 60 * 1000,
      });

    await deliverReaction('post-9');
    await deliverGroupEvent('q-chat-mention-notification', {
      syncUnreadCount: true,
      mentionCount: 0,
      unreadCount: 0,
    });
    await advance(CHAT_ALERT_CATCH_UP_SETTLE_MS + 1_000);
    expect(mocks.fire).not.toHaveBeenCalled();

    // Not read: the waiting alert posts after the settle.
    await deliverReaction('post-10');
    await advance(CHAT_ALERT_CATCH_UP_SETTLE_MS + 1_000);
    expect(titles()).toEqual(['Alice reacted 👍 to your post in Lab']);
  });
});

describe('WebSocketNotifications messages from people who are not friends', () => {
  const BOB = 'QbobAddress1234567890';
  const CAROL = 'QcarolAddress1234567890';
  const DAVE = 'QdaveAddress1234567890';
  const ERIN = 'QerinAddress1234567890';
  const MINUTE = 60_000;
  const NAMES: Record<string, string> = {
    [BOB]: 'Bob',
    [CAROL]: 'Carol',
    [DAVE]: 'Dave',
    [ERIN]: 'Erin',
  };

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    window.localStorage.clear();
    mocks.fire.mockClear();
    mocks.dismiss.mockClear();
    mocks.isCapacitor.mockReturnValue(true);
    mocks.hubViewed.mockReturnValue(false);
    mocks.senderName.mockReset();
    mocks.senderName.mockImplementation(
      async (address) => NAMES[address] ?? ''
    );
    mocks.pushDisabled.mockReset();
    mocks.pushDisabled.mockResolvedValue(false);
    unreadCount = 1;
    unreadByPeer = {};
    readThroughByPeer = {};
    lastEventByPeer = {};
    installChat();
  });

  afterEach(() => {
    vi.useRealTimers();
    window.localStorage.clear();
    unreadByPeer = {};
    readThroughByPeer = {};
    lastEventByPeer = {};
    delete (window as { reticulumChat?: unknown }).reticulumChat;
  });

  const titles = () => mocks.fire.mock.calls.map((call) => call[1]);

  /** The chat with `peer` was read, here or on another device. */
  const readChat = async (peer: string) => {
    unreadByPeer[peer] = 0;
    act(() => summaryListener?.({ peerAddress: peer }));
    await advance(1_000);
    delete unreadByPeer[peer];
  };

  /** Another device read the chat up to `messageAt`; newer ones are unread. */
  const readChatUpTo = (peer: string, messageAt: number, unread: number) => {
    readThroughByPeer[peer] = messageAt;
    unreadByPeer[peer] = unread;
    act(() => summaryListener?.({ peerAddress: peer }));
  };

  it('announces a person once, and again only after the chat was read', async () => {
    renderNotifications();
    deliverDmFrom(BOB, NOW);
    await advance(0);
    expect(mocks.fire).toHaveBeenCalledTimes(1);
    expect(mocks.fire.mock.calls[0].slice(1, 3)).toEqual([
      'Bob wrote to you',
      'Open Q-Chat to read it. You can hide this person there.',
    ]);
    expect(mocks.fire.mock.calls[0][6]).toEqual({
      alertKey: `reticulum-dm:${BOB}`,
      fromAddress: BOB,
      notificationType: 'direct',
    });

    for (let i = 0; i < 3; i += 1) {
      await advance(2 * HOUR);
      deliverDmFrom(BOB, Date.now());
      act(() => summaryListener?.({ peerAddress: BOB }));
      await advance(5 * MINUTE);
    }
    expect(mocks.fire).toHaveBeenCalledTimes(1);

    await readChat(BOB);
    expect(mocks.dismiss).toHaveBeenCalledWith(`reticulum-dm:${BOB}`);
    deliverDmFrom(BOB, Date.now());
    await advance(0);
    expect(mocks.fire).toHaveBeenCalledTimes(2);
  });

  it('alerts once for a burst, without reading the conversation', async () => {
    renderNotifications();
    for (let i = 0; i < 20; i += 1) deliverDmFrom(BOB, NOW);
    await advance(10 * MINUTE);
    expect(titles()).toEqual(['Bob wrote to you']);
    expect(window.reticulumChat.getDirectSummaries).toHaveBeenCalledTimes(1);
    expect(window.reticulumChat.getDirectHistory).not.toHaveBeenCalled();
  });

  it('announces a newer message once the announced one was read', async () => {
    renderNotifications();
    deliverDmFrom(BOB, NOW);
    await advance(2 * HOUR);
    // Bob's next message is here before the read mark for the first one.
    const second = Date.now();
    deliverDmFrom(BOB, second);
    unreadByPeer[BOB] = 2;
    act(() => summaryListener?.({ peerAddress: BOB }));
    await advance(MINUTE);
    expect(mocks.fire).toHaveBeenCalledTimes(1);

    readChatUpTo(BOB, NOW, 1);
    await advance(CHAT_ALERT_CATCH_UP_SETTLE_MS + 1_000);
    expect(titles()).toEqual(['Bob wrote to you', 'Bob wrote to you']);

    // That one is unread now, so a third stays silent until it is read.
    await advance(24 * HOUR);
    deliverDmFrom(BOB, Date.now());
    unreadByPeer[BOB] = 2;
    act(() => summaryListener?.({ peerAddress: BOB }));
    await advance(5 * MINUTE);
    expect(mocks.fire).toHaveBeenCalledTimes(2);
    readChatUpTo(BOB, second, 1);
    await advance(CHAT_ALERT_CATCH_UP_SETTLE_MS + 1_000);
    expect(mocks.fire).toHaveBeenCalledTimes(3);
  });

  it('announces a message that comes right behind the read mark', async () => {
    renderNotifications();
    deliverDmFrom(BOB, NOW);
    await advance(2 * HOUR);
    readChatUpTo(BOB, NOW, 1);
    await advance(100);
    deliverDmFrom(BOB, Date.now());
    await advance(CHAT_ALERT_CATCH_UP_SETTLE_MS + 1_000);
    expect(mocks.fire).toHaveBeenCalledTimes(2);
  });

  it('announces a newer message found at the start', async () => {
    const first = renderNotifications();
    deliverDmFrom(BOB, NOW);
    await advance(0);
    first.unmount();

    await advance(2 * HOUR);
    lastEventByPeer[BOB] = { senderAddress: BOB, timestamp: Date.now() };
    readThroughByPeer[BOB] = NOW;
    renderNotifications();
    await advance(CHAT_ALERT_CATCH_UP_SETTLE_MS + 1_000);
    expect(mocks.fire).toHaveBeenCalledTimes(2);
  });

  it('stays silent when the newer message is read as well', async () => {
    renderNotifications();
    deliverDmFrom(BOB, NOW);
    await advance(2 * HOUR);
    const second = Date.now();
    deliverDmFrom(BOB, second);
    readChatUpTo(BOB, NOW, 1);
    await advance(5_000);
    readChatUpTo(BOB, second, 0);
    await advance(5 * MINUTE);
    expect(mocks.fire).toHaveBeenCalledTimes(1);
    expect(mocks.dismiss).toHaveBeenCalledWith(`reticulum-dm:${BOB}`);
  });

  it('stays silent when only messages before the announced one were read', async () => {
    renderNotifications();
    deliverDmFrom(BOB, NOW);
    await advance(2 * HOUR);
    readChatUpTo(BOB, NOW - 1, 1);
    await advance(5 * MINUTE);
    deliverDmFrom(BOB, Date.now());
    await advance(5 * MINUTE);
    expect(mocks.fire).toHaveBeenCalledTimes(1);
  });

  it('does not announce it for an account that was left meanwhile', async () => {
    const view = renderNotifications();
    deliverDmFrom(BOB, NOW);
    await advance(2 * HOUR);
    const answer = [
      {
        peerAddress: BOB,
        unreadCount: 1,
        lastEvent: { senderAddress: BOB, timestamp: Date.now() },
        readThroughTimestamp: NOW,
      },
    ];
    let resolveSummaries: (summaries: unknown[]) => void = () => undefined;
    vi.mocked(window.reticulumChat.getDirectSummaries).mockReturnValueOnce(
      new Promise<unknown[]>((resolve) => {
        resolveSummaries = resolve;
      })
    );
    act(() => summaryListener?.({ peerAddress: BOB }));
    await advance(1_000);
    view.rerender(
      <Provider store={jotaiStore}>
        <WebSocketNotifications myAddress="Qother" userName={undefined} />
      </Provider>
    );
    resolveSummaries(answer);
    await advance(5 * MINUTE);
    expect(mocks.fire).toHaveBeenCalledTimes(1);
  });

  it('stays silent after a restart while the chat is unread', async () => {
    const first = renderNotifications();
    deliverDmFrom(BOB, NOW);
    await advance(0);
    expect(mocks.fire).toHaveBeenCalledTimes(1);
    first.unmount();

    await advance(2 * HOUR);
    renderNotifications();
    await advance(MINUTE);
    deliverDmFrom(BOB, Date.now());
    await advance(5 * MINUTE);
    expect(mocks.fire).toHaveBeenCalledTimes(1);
  });

  it('notices at the start that the chat was read before GO closed', async () => {
    const first = renderNotifications();
    deliverDmFrom(BOB, NOW);
    await advance(0);
    first.unmount();

    unreadByPeer[BOB] = 0;
    await advance(2 * HOUR);
    renderNotifications();
    await advance(1_000);
    delete unreadByPeer[BOB];
    deliverDmFrom(BOB, Date.now());
    await advance(0);
    expect(mocks.fire).toHaveBeenCalledTimes(2);
  });

  it('shows the short address when the name is unknown or slow', async () => {
    mocks.senderName.mockResolvedValueOnce('');
    renderNotifications();
    deliverDmFrom(BOB, NOW);
    await advance(0);
    expect(titles()).toEqual(['QbobAd…7890 wrote to you']);

    await advance(2 * MINUTE);
    mocks.senderName.mockReturnValueOnce(new Promise<string>(() => undefined));
    deliverDmFrom(CAROL, Date.now());
    await advance(1_999);
    expect(mocks.fire).toHaveBeenCalledTimes(1);
    await advance(1);
    expect(titles()[1]).toBe('Qcarol…7890 wrote to you');
  });

  it('never shows the text of the message or a name it carries', async () => {
    renderNotifications();
    deliverDmFrom(BOB, NOW, {
      actorName: 'Alice',
      senderName: 'Alice',
      payload: JSON.stringify({ text: 'win money', actorName: 'Alice' }),
    });
    await advance(0);
    expect(mocks.fire).toHaveBeenCalledTimes(1);
    const shown = JSON.stringify(mocks.fire.mock.calls[0]);
    expect(shown).not.toContain('win money');
    expect(shown).not.toContain('Alice');
  });

  it('never alerts for somebody who is blocked, friend or not', async () => {
    writeChatAlertLastRunMark(ME, NOW - HOUR);
    renderNotifications();
    // Waiting when they are blocked: that alert must not come either.
    deliverDm(NOW - 30 * MINUTE);
    deliverDmFrom(CAROL, NOW - 30 * MINUTE);
    act(() =>
      jotaiStore.set(blockedAddressesAtom, {
        [ALICE]: true,
        [BOB]: true,
        [CAROL]: true,
      })
    );
    deliverDm(NOW);
    deliverDmFrom(BOB, NOW);
    await advance(5 * MINUTE);
    expect(mocks.fire).not.toHaveBeenCalled();
  });

  it('treats a removed friend like anybody else', async () => {
    renderNotifications();
    deliverDm(NOW);
    act(() => jotaiStore.set(dmFriendsByAddressAtom, {} as never));
    await advance(2 * MINUTE);
    mocks.fire.mockClear();
    for (let i = 0; i < 4; i += 1) {
      deliverDm(Date.now());
      await advance(20 * MINUTE);
    }
    expect(mocks.fire).toHaveBeenCalledTimes(1);
  });

  it("does not push out a friend's or a mention's waiting alert", async () => {
    writeChatAlertLastRunMark(ME, NOW - HOUR);
    renderNotifications();
    deliverDm(NOW - 30 * MINUTE);
    deliverDmFrom(BOB, NOW - 5 * MINUTE);
    await advance(CHAT_ALERT_CATCH_UP_SETTLE_MS);
    expect(titles().sort()).toEqual([
      'Bob wrote to you',
      'New message from Alice',
    ]);

    mocks.fire.mockClear();
    await advance(5 * MINUTE);
    await deliverMention(Date.now() - 4 * MINUTE);
    deliverDmFrom(CAROL, Date.now() - 3 * MINUTE);
    await advance(CHAT_ALERT_CATCH_UP_SETTLE_MS);
    expect(titles().sort()).toEqual([
      'Alice mentioned you in Lab',
      'Carol wrote to you',
    ]);
  });

  it('does not alert for a catch-up message read on another device', async () => {
    writeChatAlertLastRunMark(ME, NOW - HOUR);
    renderNotifications();
    deliverDmFrom(BOB, NOW - 30 * MINUTE);
    await readChat(BOB);
    await advance(5 * MINUTE);
    expect(mocks.fire).not.toHaveBeenCalled();
    // It used none of the hour's alerts.
    for (const peer of [BOB, CAROL, DAVE]) {
      deliverDmFrom(peer, Date.now());
      await advance(2 * MINUTE);
    }
    expect(mocks.fire).toHaveBeenCalledTimes(3);
  });

  it('alerts about a second person once a minute has passed', async () => {
    renderNotifications();
    deliverDmFrom(BOB, NOW);
    await advance(10_000);
    deliverDmFrom(CAROL, Date.now());
    await advance(49_000);
    expect(titles()).toEqual(['Bob wrote to you']);
    await advance(1_000);
    expect(titles()).toEqual(['Bob wrote to you', 'Carol wrote to you']);
  });

  it('alerts about three people an hour, the fourth can alert later', async () => {
    renderNotifications();
    for (const peer of [BOB, CAROL, DAVE, ERIN]) {
      deliverDmFrom(peer, Date.now());
      await advance(2 * MINUTE);
    }
    expect(titles()).toEqual([
      'Bob wrote to you',
      'Carol wrote to you',
      'Dave wrote to you',
    ]);

    await advance(HOUR);
    deliverDmFrom(ERIN, Date.now());
    await advance(0);
    expect(titles()[3]).toBe('Erin wrote to you');
  });

  it('does not alert when GO is opened while the name is looked up', async () => {
    let resolveName: (name: string) => void = () => undefined;
    mocks.senderName.mockReturnValueOnce(
      new Promise<string>((resolve) => {
        resolveName = resolve;
      })
    );
    renderNotifications();
    deliverDmFrom(BOB, NOW);
    await advance(500);
    mocks.hubViewed.mockReturnValue(true);
    resolveName('Bob');
    await advance(MINUTE);
    expect(mocks.fire).not.toHaveBeenCalled();

    // Nothing was shown, so the next message may still alert.
    mocks.hubViewed.mockReturnValue(false);
    deliverDmFrom(BOB, Date.now());
    await advance(0);
    expect(titles()).toEqual(['Bob wrote to you']);
  });

  it('counts nobody as announced while notifications are turned off', async () => {
    mocks.pushDisabled.mockResolvedValue(true);
    renderNotifications();
    for (const peer of [BOB, CAROL, DAVE]) {
      deliverDmFrom(peer, Date.now());
      await advance(2 * MINUTE);
    }
    expect(mocks.fire).not.toHaveBeenCalled();
    expect(mocks.pushDisabled).toHaveBeenCalledWith({
      key: 'disable-push-notifications',
    });

    mocks.pushDisabled.mockResolvedValue(false);
    deliverDmFrom(BOB, Date.now());
    await advance(0);
    expect(titles()).toEqual(['Bob wrote to you']);
  });

  it('says so when somebody only added the user as a friend', async () => {
    const notice = {
      payload: JSON.stringify({
        messageText: 'Alice added you as a friend.',
        otherData: {
          type: 'dm_friend_added',
          dmFriendEvent: { actorAddress: BOB, actorName: 'Alice' },
        },
      }),
    };
    renderNotifications();
    deliverDmFrom(BOB, NOW, notice);
    await advance(0);
    expect(mocks.fire.mock.calls[0].slice(1, 3)).toEqual([
      'Bob added you as a friend.',
      'Open Q-Chat to view it.',
    ]);

    // With a message as well, that is what counts.
    await advance(2 * MINUTE);
    unreadByPeer[CAROL] = 2;
    deliverDmFrom(CAROL, Date.now(), notice);
    await advance(0);
    expect(titles()[1]).toBe('Carol wrote to you');
  });

  it('uses the friend alert for somebody added as a friend meanwhile', async () => {
    renderNotifications();
    deliverDmFrom(CAROL, NOW);
    await advance(10_000);
    deliverDmFrom(BOB, Date.now());
    act(() =>
      jotaiStore.set(dmFriendsByAddressAtom, {
        [BOB]: { name: 'Bob', publicKey: 'bob-key', addedAt: 1 },
      } as never)
    );
    await advance(MINUTE);
    expect(titles()).toEqual(['Carol wrote to you', 'New message from Bob']);
  });

  it('drops a waiting alert when the account changes', async () => {
    const view = renderNotifications();
    deliverDmFrom(CAROL, NOW);
    await advance(10_000);
    deliverDmFrom(BOB, Date.now());
    view.rerender(
      <Provider store={jotaiStore}>
        <WebSocketNotifications myAddress="Qother" userName={undefined} />
      </Provider>
    );
    await advance(5 * MINUTE);
    expect(titles()).toEqual(['Carol wrote to you']);
  });

  it('still alerts for friends only on desktop', async () => {
    mocks.isCapacitor.mockReturnValue(false);
    renderNotifications();
    deliverDmFrom(BOB, NOW);
    await advance(5 * MINUTE);
    expect(mocks.fire).not.toHaveBeenCalled();
    expect(mocks.senderName).not.toHaveBeenCalled();
    deliverDm(Date.now());
    expect(titles()).toEqual(['New message from Alice']);
  });
});

describe('WebSocketNotifications direct message alert texts', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    window.localStorage.clear();
    mocks.fire.mockClear();
    mocks.isCapacitor.mockReturnValue(false);
    mocks.hubViewed.mockReturnValue(false);
    installChat();
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
    vi.useRealTimers();
    window.localStorage.clear();
    delete (window as { reticulumChat?: unknown }).reticulumChat;
  });

  const shown = () => mocks.fire.mock.calls.map((call) => call.slice(1, 3));

  it("follows GO's language", async () => {
    i18n.addResourceBundle('de', 'core', germanCore);
    await i18n.changeLanguage('de');
    renderNotifications();
    deliverDm(NOW);
    expect(shown()).toEqual([
      ['Neue Nachricht von Alice', 'Öffne Q-Chat, um sie anzusehen.'],
    ]);
  });
});
