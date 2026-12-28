import { useEffect, useRef, useState } from 'react';
import { getBaseApiReact, getBaseApiReactSocket } from '../../App';
import { subscribeToEvent, unsubscribeFromEvent } from '../../utils/events';
import { coreWebsocketPingMs } from '../../utils/coreWebsocketPing';
import i18n, { supportedLanguages } from '../../i18n/i18n';
import { useAtomValue, useSetAtom } from 'jotai';
import {
  blockedAddressesAtom,
  extStateAtom,
  paymentNotificationsAtom,
  customWebsocketSubscriptionsAtom,
  dmFriendsByAddressAtom,
  notificationPanelDismissalsAtom,
  reticulumChatEnabledAtom,
  globalNotificationFormAtom,
  selectedNodeInfoAtom,
} from '../../atoms/global';
import {
  dismissOsNotificationByKey,
  fireOsNotificationPayment,
  getUserSettings,
} from '../../background/background';
import {
  CHAT_ALERT_CATCH_UP_SETTLE_MS,
  chatAlertFloor,
  createChatAlertCoalescer,
  directChatSummary,
  isChatAlertCatchUp,
  readChatAlertLastRunMark,
  rememberShownAlert,
  reticulumDmAlertKey,
  reticulumDmMissedCallAlertKey,
  reticulumGroupPostAlertKey,
  reticulumMentionAlertKey,
  reticulumReactionAlertKey,
  reticulumReplyAlertKey,
  unreadDirectMessageCount,
  wasAlertShown,
  writeChatAlertLastRunMark,
  type ChatAlertCoalescer,
} from '../../utils/reticulumChatAlerts';
import {
  claimNonFriendAlert,
  isNonFriendAlertWaiting,
  listWaitingNonFriends,
  releaseNonFriendAlert,
} from '../../utils/nonFriendAlerts';
import { isCapacitor } from '../../utils/platform';
import { isGlareCallId } from '../../lib/call/glareCallIds';
import { isDmFriendAddedNotice } from '../../lib/dm/dmFriendRestore';
import {
  getNotificationPermissionKey,
  getPermission,
} from '../../qortal/qortal-requests';
import LogoSelected from '../../assets/svgs/LogoSelected.svg';
import {
  QCHAT_MENTION_NOTIFICATION_APP_NAME,
  QCHAT_MENTION_NOTIFICATION_EVENT,
} from '../../utils/qChatMentionNotifications';
import {
  getEffectiveNotificationSettings,
  getGroupNotificationStore,
  isScopeMuted,
  shouldSuppressForMutedChannel,
  type EffectiveNotificationSettings,
} from '../../utils/qChatNotificationSettings';
import { withLegacyNotificationFallback } from '../../utils/qChatLegacyNotificationFallback';
import {
  OsNotificationClaims,
  type OsNotificationFacts,
  type OsNotificationKind,
} from './reticulumNotificationPrecedence';
import {
  mentionTitleKey,
  mentionTitleTarget,
  normalizeMentionBroadcastScope,
} from './reticulumMentionNotificationTitle';
import {
  isAlertableReticulumDm,
  isHubBeingViewed,
  shouldNotifyForReticulumDm,
} from '../../utils/reticulumDmNotifications';
import { getReticulumNotificationChannelLabel } from '../../utils/reticulumNotificationChannel';
import {
  getNotificationOwnerApp,
  getNotificationOwnerSpelling,
  pinNotificationToOwnerApp,
} from '../../utils/notificationOwnerApp';
import {
  applyKnownPaymentSenders,
  formatPaymentAmount,
  lookupPaymentSenderName,
  PAYMENT_ALERT_TYPE,
  PAYMENT_RECEIVED_EVENT,
  paymentAvatarPath,
  paymentSenderLabel,
  resolvePaymentSenders,
} from '../../utils/paymentNotifications';
import { sharePlainList } from './reticulumSummaryRefresh';
import { useMessageWake } from '../../hooks/useMessageWake';

const isQChatMentionNotification = (notification: any) =>
  notification?.appName === QCHAT_MENTION_NOTIFICATION_APP_NAME &&
  notification?.data?.qChatMention === true;

/** Which earlier notification an incoming one may be the same as. */
const notificationListKey = (notification: any) =>
  String(
    notification?.data?.signature ??
      notification?.data?.identifier ??
      notification?.notificationId ??
      ''
  );

const isReticulumCalendarNotification = (notification: any) =>
  notification?.data?.reticulumCalendarReminder === true;

/**
 * Asks the shared gate (reticulumNotificationPrecedence.ts) whether this kind
 * may show for this post: one tray alert per post, the most specific kind.
 */
const mayPresentQChatOsNotification = (
  claims: OsNotificationClaims,
  eventId: string,
  settings: EffectiveNotificationSettings | null | undefined,
  facts: OsNotificationFacts,
  kind: OsNotificationKind
): boolean => {
  if (!settings) return false;
  return claims.claimIfPermitted(eventId, settings, facts, kind);
};

/** Longest message text a Q-Chat tray alert shows. */
const QCHAT_OS_NOTIFICATION_PREVIEW_CHARS = 200;

const qChatPreview = (channelName: string, text: string): string => {
  const flat = String(text || '')
    .replace(/\s+/g, ' ')
    .trim();
  const preview =
    flat.length > QCHAT_OS_NOTIFICATION_PREVIEW_CHARS
      ? `${flat.slice(0, QCHAT_OS_NOTIFICATION_PREVIEW_CHARS - 1)}…`
      : flat;
  return preview ? `#${channelName}\n${preview}` : `#${channelName}`;
};

/**
 * What GO adds to the list itself (Q-Chat mentions, missed calls, calendar
 * reminders). The node's notification history does not hold these, so they
 * are kept when it arrives.
 */
const isAddedByGo = (notification: any) =>
  isQChatMentionNotification(notification) ||
  notification?.data?.reticulumDmMissedCall === true ||
  isReticulumCalendarNotification(notification);

const NOTIFICATION_AGE_MS = 3 * 24 * 60 * 60 * 1000;
const RETICULUM_DM_OS_NOTIFICATION_MAX_TRACKED = 500;
const RETICULUM_DM_ALERT_DISMISS_DEBOUNCE_MS = 250;
/** A missed call reported later than this after it ended stays in the bell only. */
const MISSED_CALL_OS_ALERT_MAX_AGE_MS = 2 * 60 * 1000;
/** Wait this long before a missed-call tray alert (answered elsewhere, seen). */
const MISSED_CALL_OS_ALERT_SETTLE_MS = 4_000;
/** How long an alert waits for the sender's name before it shows the address. */
const DM_SENDER_NAME_WAIT_MS = 2_000;

/**
 * Who a message from somebody outside the friends list is from: the registered
 * name of the address, else the shortened address. Never a name the message
 * itself carries, which its sender can choose freely.
 */
const nonFriendLabel = async (address: string): Promise<string> => {
  let timer: number | undefined;
  const senderName = await Promise.race([
    lookupPaymentSenderName(address),
    new Promise<string>((resolve) => {
      timer = window.setTimeout(() => resolve(''), DM_SENDER_NAME_WAIT_MS);
    }),
  ]);
  window.clearTimeout(timer);
  return paymentSenderLabel({ data: { sender: address, senderName } });
};

const getNotificationCreatorTimestamp = (notification: {
  data?: { created?: number; timestamp?: number };
  timestamp?: number;
}) =>
  notification?.data?.created ??
  notification?.data?.timestamp ??
  notification?.timestamp;

const trimNotificationsToLast3Days = <
  T extends {
    data?: { created?: number; timestamp?: number };
    timestamp?: number;
  },
>(
  notifications: T[]
): T[] => {
  const cutoff = Date.now() - NOTIFICATION_AGE_MS;
  return notifications.filter((notification) => {
    const timestamp = getNotificationCreatorTimestamp(notification);
    return timestamp == null || timestamp >= cutoff;
  });
};

/** Message object with "You got a new qmail" in all supported languages (for Q-Mail subscription). */
function getNewQmailMessage(): Record<string, string> {
  const message: Record<string, string> = {};
  for (const lng of Object.keys(supportedLanguages)) {
    message[lng] = i18n.t('core:message.generic.new_qmail', { lng });
  }
  return message;
}

function getCalendarReminderMessage(title: string): Record<string, string> {
  const message: Record<string, string> = {};
  for (const lng of Object.keys(supportedLanguages)) {
    message[lng] = `${i18n.t('core:calendar.reminder', { lng })}: ${title}`;
  }
  return message;
}

/** Picks message in current language, else en, else first available; not reactive. */
function getNotificationMessage(
  messageObj: Record<string, string> | undefined
): string {
  const fallback = 'New notification';
  if (!messageObj || typeof messageObj !== 'object') return fallback;
  const lang = (i18n.language || 'en').split('-')[0];
  const current = messageObj[lang];
  if (typeof current === 'string' && current.trim()) return current.trim();
  const en = messageObj.en;
  if (typeof en === 'string' && en.trim()) return en.trim();
  const first = Object.values(messageObj).find(
    (v) => typeof v === 'string' && (v as string).trim()
  );
  return typeof first === 'string' ? (first as string).trim() : fallback;
}

export const WebSocketNotifications = ({ myAddress, userName }) => {
  const extState = useAtomValue(extStateAtom);
  const extStateRef = useRef(extState);
  extStateRef.current = extState;
  const selectedNode = useAtomValue(selectedNodeInfoAtom);
  const dmFriendsByAddress = useAtomValue(dmFriendsByAddressAtom);
  const dmFriendsByAddressRef = useRef(dmFriendsByAddress);
  dmFriendsByAddressRef.current = dmFriendsByAddress;
  const blockedAddresses = useAtomValue(blockedAddressesAtom);
  const blockedAddressesRef = useRef(blockedAddresses);
  blockedAddressesRef.current = blockedAddresses;
  const reticulumChatEnabled = useAtomValue(reticulumChatEnabledAtom);
  const myAddressRef = useRef(myAddress);
  myAddressRef.current = myAddress;
  const setPaymentNotifications = useSetAtom(paymentNotificationsAtom);
  const updatePanelDismissals = useSetAtom(notificationPanelDismissalsAtom);
  const customSubscriptions = useAtomValue(customWebsocketSubscriptionsAtom);
  const setCustomSubscriptions = useSetAtom(customWebsocketSubscriptionsAtom);

  const [socketOpen, setSocketOpen] = useState(false);
  const socketRef = useRef<WebSocket | null>(null);
  const connectionIdRef = useRef(0);
  const timeoutIdRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pingTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const reconnectTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const historyRequestTimeoutRef = useRef<ReturnType<typeof setTimeout> | null>(
    null
  );
  const namesAbortControllerRef = useRef<AbortController | null>(null);
  const listOfMyNamesRef = useRef<string[]>([]);
  const initWebsocketRef = useRef<(() => Promise<void>) | null>(null);
  // One tray alert per Q-Chat post, whichever handler gets it (mention,
  // reply, welcome, reaction, post).
  const qChatOsNotificationClaimsRef = useRef(new OsNotificationClaims());
  const globalNotifForm = useAtomValue(globalNotificationFormAtom);
  const globalNotifFormRef = useRef(globalNotifForm);
  globalNotifFormRef.current = globalNotifForm;
  const reticulumDmOsNotifiedEventIdsRef = useRef<Set<string>>(new Set());
  const missedCallOsNotifiedRef = useRef<Set<string>>(new Set());
  // Catch-up DM and mention tray alerts (phone only) share one coalescer: at
  // most one sounding alert per 60 s, however many messages a catch-up
  // delivers at once. Live alerts post at once, as before.
  const chatAlertCoalescerRef = useRef<ChatAlertCoalescer | null>(null);
  if (!chatAlertCoalescerRef.current) {
    chatAlertCoalescerRef.current = createChatAlertCoalescer();
  }
  const chatAlertCoalescer = chatAlertCoalescerRef.current;
  // Messages from people who aren't friends have their own: the newest alert
  // takes the others' place, and a stranger must not push out a friend's.
  const nonFriendAlertCoalescerRef = useRef<ChatAlertCoalescer | null>(null);
  if (!nonFriendAlertCoalescerRef.current) {
    nonFriendAlertCoalescerRef.current = createChatAlertCoalescer();
  }
  const nonFriendAlertCoalescer = nonFriendAlertCoalescerRef.current;
  useMessageWake({
    myAddress,
    enabled: reticulumChatEnabled,
    friendsByAddress: dmFriendsByAddress,
    isAlertPending: (address) =>
      chatAlertCoalescer.isPending(reticulumDmAlertKey(address)),
  });
  // Catch-up gate for this account: when this session started listening and
  // when GO last ran before it (read once; see chatAlertFloor). Catch-up
  // alerts are for the phone, whose page is frozen or killed in the
  // background; desktop keeps the listening-time gate (lastRunMark null).
  const chatAlertWindowRef = useRef<{
    listeningSince: number;
    lastRunMark: number | null;
    catchUpAlerts: boolean;
  } | null>(null);

  useEffect(() => {
    if (!myAddress) return;
    const catchUpAlerts = isCapacitor();
    chatAlertWindowRef.current = {
      listeningSince: Date.now(),
      lastRunMark: catchUpAlerts ? readChatAlertLastRunMark(myAddress) : null,
      catchUpAlerts,
    };
    if (!catchUpAlerts) return;
    // Written only when GO leaves the screen or unloads, never on a timer.
    // On the phone document.hidden follows Android's foreground state.
    const markLastRun = () => writeChatAlertLastRunMark(myAddress);
    const onVisibilityChange = () => {
      if (document.visibilityState === 'hidden') markLastRun();
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    window.addEventListener('pagehide', markLastRun);
    return () => {
      document.removeEventListener('visibilitychange', onVisibilityChange);
      window.removeEventListener('pagehide', markLastRun);
      // Alerts still waiting belong to this account.
      chatAlertCoalescer.clear();
      nonFriendAlertCoalescer.clear();
    };
  }, [chatAlertCoalescer, myAddress, nonFriendAlertCoalescer]);

  useEffect(() => {
    if (!reticulumChatEnabled || !myAddress) return;
    const listeningSince = Date.now();
    // The mark read when this account's session started: a hide since then
    // must not narrow the catch-up window if chat is enabled late.
    const alertWindow = chatAlertWindowRef.current;
    const catchUpAlerts = alertWindow?.catchUpAlerts ?? isCapacitor();
    const lastRunMark = !catchUpAlerts
      ? null
      : alertWindow
        ? alertWindow.lastRunMark
        : readChatAlertLastRunMark(myAddress);
    reticulumDmOsNotifiedEventIdsRef.current.clear();
    // The one place that decides whose direct messages never alert.
    const isDmSenderBlocked = (address: string) =>
      Boolean(blockedAddressesRef.current[address]);
    // Desktop alerts for friends only. The phone also announces a message
    // from anybody else, once until that chat is read (nonFriendAlerts).
    const alertNonFriends = isCapacitor();
    let stopped = false;
    const readDirectSummaries = (peer: string) =>
      Promise.resolve(
        window.reticulumChat?.getDirectSummaries?.(myAddress, peer)
      ).catch(() => null);
    const postDmAlert = (
      peer: string,
      title: string,
      body: string,
      name?: string
    ) => {
      void fireOsNotificationPayment(
        {
          appName: 'Q-Chat',
          appService: 'INTERNAL',
          event: 'RETICULUM_DM_MESSAGE',
        },
        title,
        body,
        LogoSelected,
        undefined,
        {
          from: peer,
          name,
          reticulumDirectMessage: true,
        },
        {
          alertKey: reticulumDmAlertKey(peer),
          fromAddress: peer,
          notificationType: 'direct',
        }
      );
    };
    const postFriendAlert = (peer: string) => {
      const friend = dmFriendsByAddressRef.current[peer];
      postDmAlert(
        peer,
        i18n.t('core:dm_alerts.new_message', {
          name: paymentSenderLabel({
            data: { sender: peer, senderName: friend?.name },
          }),
        }),
        i18n.t('core:dm_alerts.open_chat'),
        friend?.name
      );
    };
    /** Announces `peer`, whose message of `messageAt` is unread. */
    const offerNonFriendAlert = (
      peer: string,
      messageAt: number,
      settleMs: number
    ) => {
      nonFriendAlertCoalescer.offer(
        reticulumDmAlertKey(peer),
        async (isCancelled) => {
          const isUnwanted = () =>
            isCancelled() || isHubBeingViewed() || isDmSenderBlocked(peer);
          // An earlier message of a burst has alerted by now.
          if (isUnwanted() || isNonFriendAlertWaiting(myAddress, peer)) {
            return false;
          }
          const summaries = await readDirectSummaries(peer);
          const unreadCount = unreadDirectMessageCount(summaries, peer);
          if (unreadCount <= 0 || isUnwanted()) return false;
          // Nothing would be shown, so nobody must count as announced.
          if (await getUserSettings({ key: 'disable-push-notifications' })) {
            return false;
          }
          const name = await nonFriendLabel(peer);
          if (isUnwanted()) return false;
          if (dmFriendsByAddressRef.current[peer]) {
            // Added as a friend meanwhile.
            postFriendAlert(peer);
            return true;
          }
          if (!claimNonFriendAlert(myAddress, peer, messageAt)) return false;
          const lastEvent = directChatSummary(summaries, peer)?.lastEvent;
          if (
            unreadCount === 1 &&
            lastEvent?.senderAddress === peer &&
            isDmFriendAddedNotice(lastEvent)
          ) {
            // They added the user as a friend and wrote nothing.
            postDmAlert(
              peer,
              i18n.t('core:dm_friend_events.they_added', { name }),
              i18n.t('core:dm_alerts.open_chat')
            );
            return true;
          }
          postDmAlert(
            peer,
            i18n.t('core:dm_alerts.first_contact', { name }),
            i18n.t('core:dm_alerts.first_contact_body')
          );
          return true;
        },
        { settleMs }
      );
    };
    const off = window.reticulumChat?.onDirectEvent?.(({ event }) => {
      if (!event || typeof event !== 'object') return;
      const directEvent = event as {
        eventId?: string;
        eventType?: string;
        senderAddress?: string;
        recipientAddress?: string;
        timestamp?: number;
        readByOwner?: boolean;
      };
      const eventId = String(directEvent.eventId || '');
      const sender = String(directEvent.senderAddress || '');
      if (
        !eventId ||
        reticulumDmOsNotifiedEventIdsRef.current.has(eventId) ||
        isDmSenderBlocked(sender)
      ) {
        return;
      }
      const alertArgs = {
        event: directEvent,
        listeningSince,
        lastRunMark,
        myAddress,
        hubIsBeingViewed: isHubBeingViewed(),
      };
      const fromFriend = shouldNotifyForReticulumDm({
        ...alertArgs,
        friendsByAddress: dmFriendsByAddressRef.current,
      });
      const fromNonFriend =
        !fromFriend &&
        alertNonFriends &&
        isAlertableReticulumDm(alertArgs) &&
        !isNonFriendAlertWaiting(myAddress, sender);
      if (!fromFriend && !fromNonFriend) return;

      reticulumDmOsNotifiedEventIdsRef.current.add(eventId);
      if (
        reticulumDmOsNotifiedEventIdsRef.current.size >
        RETICULUM_DM_OS_NOTIFICATION_MAX_TRACKED
      ) {
        const oldestEventId = reticulumDmOsNotifiedEventIdsRef.current
          .values()
          .next().value;
        if (oldestEventId) {
          reticulumDmOsNotifiedEventIdsRef.current.delete(oldestEventId);
        }
      }

      const messageAt = Number(directEvent.timestamp);
      const isCatchUp =
        catchUpAlerts && isChatAlertCatchUp({ timestamp: messageAt });
      if (fromNonFriend) {
        offerNonFriendAlert(
          sender,
          messageAt,
          isCatchUp ? CHAT_ALERT_CATCH_UP_SETTLE_MS : 0
        );
        return;
      }

      if (!isCatchUp) {
        postFriendAlert(sender);
        return;
      }
      // Catch-up: the message may have been read on another device, and
      // that read sync is a separate wire that can land after the events.
      // Wait a short settle (a read cancels the waiting alert through
      // scheduleDmAlertDismiss), then post only if the chat is still unread
      // and GO is not on screen.
      chatAlertCoalescer.offer(
        reticulumDmAlertKey(sender),
        async (isCancelled) => {
          if (isHubBeingViewed() || isDmSenderBlocked(sender)) return false;
          const summaries = await readDirectSummaries(sender);
          if (isCancelled() || isHubBeingViewed()) return false;
          if (unreadDirectMessageCount(summaries, sender) <= 0) return false;
          postFriendAlert(sender);
          return true;
        },
        { settleMs: CHAT_ALERT_CATCH_UP_SETTLE_MS }
      );
    });

    // When a DM conversation is read (locally or on another device via
    // read_sync) its summary changes; if the peer no longer has unread
    // messages, cancel the tray alert we showed for it. Debounced per peer
    // because a burst of events reports one summary change each.
    const dmAlertDismissTimers = new Map<string, number>();
    const scheduleDmAlertDismiss = (peer: string) => {
      const alertKey = reticulumDmAlertKey(peer);
      const alertWanted = () =>
        wasAlertShown(alertKey) ||
        chatAlertCoalescer.isPending(alertKey) ||
        nonFriendAlertCoalescer.isPending(alertKey) ||
        isNonFriendAlertWaiting(myAddress, peer);
      if (!alertWanted()) return;
      const pending = dmAlertDismissTimers.get(peer);
      if (pending) window.clearTimeout(pending);
      dmAlertDismissTimers.set(
        peer,
        window.setTimeout(() => {
          dmAlertDismissTimers.delete(peer);
          if (!alertWanted()) return;
          void window.reticulumChat
            ?.getDirectSummaries?.(myAddress, peer)
            .then((summaries) => {
              // Messages only: the missed-call alert is a separate one.
              if (unreadDirectMessageCount(summaries, peer) <= 0) {
                chatAlertCoalescer.cancel(alertKey);
                nonFriendAlertCoalescer.cancel(alertKey);
                releaseNonFriendAlert(myAddress, peer);
                dismissOsNotificationByKey(alertKey);
                return;
              }
              if (stopped) return;
              // Read as far as the announced message, but a newer one is
              // here already. It stayed silent because the chat was unread.
              const summary = directChatSummary(summaries, peer);
              if (
                releaseNonFriendAlert(
                  myAddress,
                  peer,
                  Number(summary?.readThroughTimestamp)
                ) &&
                !dmFriendsByAddressRef.current[peer]
              ) {
                offerNonFriendAlert(
                  peer,
                  Number(summary?.lastEvent?.timestamp),
                  CHAT_ALERT_CATCH_UP_SETTLE_MS
                );
              }
            })
            .catch(() => undefined);
        }, RETICULUM_DM_ALERT_DISMISS_DEBOUNCE_MS)
      );
    };
    // A chat may have been read just before GO last closed.
    listWaitingNonFriends(myAddress).forEach(scheduleDmAlertDismiss);

    const missedCallAlertTimers = new Set<number>();
    const postMissedCallAlert = async (callId: string, peerAddress: string) => {
      const unread = await Promise.resolve(
        window.reticulumChat?.getDirectCallHistory?.(
          myAddress,
          peerAddress,
          10,
          true
        )
      ).catch(() => null);
      const stillMissed =
        Array.isArray(unread) &&
        unread.some(
          (item: any) =>
            item?.callId === callId &&
            item?.outcome === 'missed' &&
            !(item?.readAt > 0)
        );
      if (!stillMissed || isHubBeingViewed()) return;
      const friend = dmFriendsByAddressRef.current[peerAddress];
      const senderName = friend?.name?.trim() || peerAddress;
      void fireOsNotificationPayment(
        {
          appName: 'Q-Chat',
          appService: 'INTERNAL',
          event: 'RETICULUM_DM_MISSED_CALL',
        },
        i18n.t('core:go_call.missed_call_title', { name: senderName }),
        i18n.t('core:go_call.missed_call_body'),
        LogoSelected,
        undefined,
        {
          from: peerAddress,
          name: friend?.name,
          reticulumDirectMessage: true,
        },
        {
          alertKey: reticulumDmMissedCallAlertKey(peerAddress),
          fromAddress: peerAddress,
          notificationType: 'direct',
        }
      );
    };

    const addMissedCallNotification = (record: any, live = false) => {
      if (
        record?.ownerAddress !== myAddress ||
        record?.direction !== 'incoming' ||
        record?.outcome !== 'missed' ||
        record?.readAt > 0
      )
        return;
      const callId = String(record.callId || '');
      const peerAddress = String(record.peerAddress || '');
      if (!callId || !peerAddress) return;
      const friend = dmFriendsByAddressRef.current[peerAddress];
      const senderName = friend?.name?.trim() || peerAddress;
      // GO: a call missed just now also goes to the phone's tray (once per
      // call), like a phone's missed call; tapping it opens the DM. Older
      // missed calls found at start only show in the bell.
      const endedAt = Number(record.endedAt || 0);
      if (
        live &&
        isCapacitor() &&
        !missedCallOsNotifiedRef.current.has(callId) &&
        endedAt > 0 &&
        Date.now() - endedAt <= MISSED_CALL_OS_ALERT_MAX_AGE_MS
      ) {
        missedCallOsNotifiedRef.current.add(callId);
        // Settle first: a call answered on another device of the account
        // (its history syncs here) or seen meanwhile is not missed.
        const timer = window.setTimeout(() => {
          missedCallAlertTimers.delete(timer);
          void postMissedCallAlert(callId, peerAddress);
        }, MISSED_CALL_OS_ALERT_SETTLE_MS);
        missedCallAlertTimers.add(timer);
      }
      setPaymentNotifications((previous) => [
        ...previous.filter((item) => item?.data?.reticulumDmCallId !== callId),
        {
          appName: 'Q-Chat',
          appService: 'INTERNAL',
          event: 'RETICULUM_DM_MISSED_CALL',
          notificationId: `reticulum-dm-call-${callId}`,
          image: LogoSelected,
          message: { en: `Missed voice call from ${senderName}` },
          timestamp: Number(record.endedAt || Date.now()),
          data: {
            created: Number(record.endedAt || Date.now()),
            from: peerAddress,
            name: friend?.name,
            reticulumDmMissedCall: true,
            reticulumDmCallId: callId,
          },
        },
      ]);
    };
    void window.reticulumChat
      ?.getDirectCallHistory(myAddress, undefined, 50, true)
      .then((records) =>
        records.forEach((record) => addMissedCallNotification(record))
      )
      .catch(() => undefined);
    const offCalls = window.reticulumChat?.onDirectCallHistory?.(
      ({ record }: any) => {
        if (record?.ownerAddress !== myAddress) return;
        if (record?.outcome === 'missed') {
          // Call glare: they cancelled theirs to answer ours; not missed.
          if (isGlareCallId(String(record?.callId || ''))) return;
          addMissedCallNotification(record, true);
          return;
        }
        const callId = String(record?.callId || '');
        if (!callId) return;
        setPaymentNotifications((previous) =>
          previous.filter((item) => item?.data?.reticulumDmCallId !== callId)
        );
      }
    );
    const offCallSummary = window.reticulumChat?.onDirectSummaryChanged?.(
      ({ peerAddress }: any) => {
        const peer = String(peerAddress || '');
        if (!peer) return;
        scheduleDmAlertDismiss(peer);
        void window.reticulumChat
          ?.getDirectCallHistory(myAddress, peer, 1, true)
          .then((records) => {
            if (records.length > 0) return;
            dismissOsNotificationByKey(reticulumDmMissedCallAlertKey(peer));
            setPaymentNotifications((previous) =>
              previous.filter(
                (item) =>
                  !(
                    item?.data?.reticulumDmMissedCall === true &&
                    item?.data?.from === peer
                  )
              )
            );
          })
          .catch(() => undefined);
      }
    );

    return () => {
      stopped = true;
      off?.();
      offCalls?.();
      offCallSummary?.();
      missedCallAlertTimers.forEach((timer) => window.clearTimeout(timer));
      missedCallAlertTimers.clear();
      dmAlertDismissTimers.forEach((timer) => window.clearTimeout(timer));
      dmAlertDismissTimers.clear();
      // Chat turned off or account changed: waiting alerts are stale.
      chatAlertCoalescer.clear();
      nonFriendAlertCoalescer.clear();
    };
  }, [
    chatAlertCoalescer,
    myAddress,
    nonFriendAlertCoalescer,
    reticulumChatEnabled,
    setPaymentNotifications,
  ]);

  useEffect(() => {
    if (!reticulumChatEnabled || !myAddress) return;
    const off = window.reticulumChat?.onCalendarReminderDue?.((payload) => {
      if (!payload || typeof payload !== 'object') return;
      const reminder = payload as {
        ownerAddress?: string;
        groupId?: number;
        eventId?: string;
        occurrence?: ReticulumCalendarOccurrence;
      };
      if (reminder.ownerAddress !== myAddress || !reminder.occurrence) return;
      const occurrence = reminder.occurrence;
      const notificationId = `reticulum-calendar-${occurrence.occurrenceId}`;
      setPaymentNotifications((previous) =>
        trimNotificationsToLast3Days([
          {
            appName: 'Q-Chat',
            appService: 'INTERNAL',
            event: 'RETICULUM_CALENDAR_REMINDER',
            notificationId,
            image: LogoSelected,
            message: getCalendarReminderMessage(occurrence.title),
            timestamp: Date.now(),
            data: {
              created: Date.now(),
              eventId: reminder.eventId,
              groupId: reminder.groupId,
              occurrenceStart: occurrence.occurrenceStart,
              timezone: occurrence.timezone,
              identifier: notificationId,
              reticulumCalendarReminder: true,
            },
          },
          ...previous.filter(
            (item) =>
              !(
                isReticulumCalendarNotification(item) &&
                item?.notificationId === notificationId
              )
          ),
        ])
      );
      if (!isHubBeingViewed()) {
        void fireOsNotificationPayment(
          {
            appName: 'Q-Chat',
            appService: 'INTERNAL',
            event: 'RETICULUM_CALENDAR_REMINDER',
          },
          occurrence.title,
          occurrence.allDay
            ? i18n.t('core:calendar.allDay')
            : `${i18n.t('core:calendar.starts')} ${new Date(
                occurrence.occurrenceStart
              ).toLocaleString()}`,
          LogoSelected,
          undefined,
          {
            from: reminder.groupId,
            eventId: reminder.eventId,
            occurrenceStart: occurrence.occurrenceStart,
            timezone: occurrence.timezone,
            openCalendar: true,
          }
        );
      }
    });
    return () => off?.();
  }, [myAddress, reticulumChatEnabled, setPaymentNotifications]);

  const forceCloseWebSocket = () => {
    connectionIdRef.current += 1;
    setSocketOpen(false);
    namesAbortControllerRef.current?.abort();
    namesAbortControllerRef.current = null;
    clearTimeout(historyRequestTimeoutRef.current);
    clearTimeout(reconnectTimeoutRef.current);
    clearTimeout(timeoutIdRef.current);
    clearTimeout(pingTimeoutRef.current);
    historyRequestTimeoutRef.current = null;
    reconnectTimeoutRef.current = null;
    timeoutIdRef.current = null;
    pingTimeoutRef.current = null;
    const socket = socketRef.current;
    socketRef.current = null;
    if (socket) {
      socket.close(1000, 'forced');
    }
  };

  const logoutEventFunc = () => {
    forceCloseWebSocket();
  };

  useEffect(() => {
    subscribeToEvent('logout-event', logoutEventFunc);

    return () => {
      unsubscribeFromEvent('logout-event', logoutEventFunc);
    };
  }, []);

  useEffect(() => {
    const handler = () => {
      forceCloseWebSocket();
      setSocketOpen(false);
      if (initWebsocketRef.current) {
        reconnectTimeoutRef.current = setTimeout(() => {
          reconnectTimeoutRef.current = null;
          void initWebsocketRef.current?.();
        }, 0);
      }
    };
    subscribeToEvent('notifications-websocket-reconnect', handler);
    return () =>
      unsubscribeFromEvent('notifications-websocket-reconnect', handler);
  }, []);

  useEffect(() => {
    const handler = (e) => setCustomSubscriptions(e.detail ?? []);
    subscribeToEvent('custom-ws-subscriptions-updated', handler);
    return () =>
      unsubscribeFromEvent('custom-ws-subscriptions-updated', handler);
  }, [setCustomSubscriptions]);

  useEffect(() => {
    qChatOsNotificationClaimsRef.current.reset();
  }, [myAddress]);

  useEffect(() => {
    type QChatAlertDetail = {
      channelId?: string;
      eventId?: string;
      groupId?: number;
      groupName?: string;
      messageText?: string;
      senderName?: string;
      timestamp?: number;
    };

    /** The channel's name for the alert body (its ID while metadata syncs). */
    const channelLabel = async (groupId: number, channelId: string) => {
      try {
        const channels = await window.reticulumChat?.getChannels?.(
          groupId,
          true
        );
        return getReticulumNotificationChannelLabel(channelId, channels);
      } catch {
        return getReticulumNotificationChannelLabel(channelId, null);
      }
    };

    const groupMuted = async (groupId: number, channelId: string) => {
      const store = await getGroupNotificationStore(groupId).catch(() => null);
      return store ? isScopeMuted(store, undefined, channelId) : false;
    };

    const effectiveSettings = async (groupId: number, channelId: string) => {
      const settings = await getEffectiveNotificationSettings(
        groupId,
        undefined,
        channelId,
        globalNotifFormRef.current
      ).catch(() => null);
      if (!settings) return null;
      // GO: a group whose GO 3.0 mute or Mentions switch has not moved to
      // these settings yet keeps it.
      const store = await getGroupNotificationStore(groupId).catch(() => null);
      return withLegacyNotificationFallback(groupId, settings, store);
    };

    const groupLabel = (detail: QChatAlertDetail, groupId: number) =>
      String(detail?.groupName || '').trim() ||
      i18n.t('group:activity_dashboard.group_fallback_name', { groupId });

    const someone = () =>
      i18n.t('reticulum:notification.someone', {
        postProcess: 'capitalizeFirstChar',
      });

    /**
     * Posts a Q-Chat tray alert. Live posts alert at once; on the phone a
     * catch-up (posts that came while GO was away) waits a short settle and
     * joins the shared coalescer, so a burst sounds once. A read sync can
     * cancel the waiting alert. `whileViewed: false` skips the alert while
     * GO is on screen: the chat itself shows the news.
     */
    const presentGroupAlert = ({
      alertKey,
      groupId,
      timestamp,
      title,
      body,
      payload,
      whileViewed,
    }: {
      alertKey: string;
      groupId: number;
      timestamp: number;
      title: string;
      body: string;
      payload: Record<string, unknown>;
      whileViewed: boolean;
    }) => {
      const alertWindow = chatAlertWindowRef.current;
      const catchUpAlerts = alertWindow?.catchUpAlerts === true;
      // On the phone, posts older than the catch-up window are history.
      if (catchUpAlerts && timestamp < chatAlertFloor(alertWindow)) return;
      const post = () => {
        void fireOsNotificationPayment(
          {
            appName: QCHAT_MENTION_NOTIFICATION_APP_NAME,
            appService: 'INTERNAL',
            event: QCHAT_MENTION_NOTIFICATION_EVENT,
          },
          title,
          body,
          LogoSelected,
          undefined,
          { ...payload, from: groupId },
          {
            alertKey,
            fromAddress: String(groupId),
            notificationType: 'group',
          }
        );
      };
      if (!catchUpAlerts || !isChatAlertCatchUp({ timestamp })) {
        if (!whileViewed && isHubBeingViewed()) return;
        post();
        return;
      }
      // The timer may fire on resume, so the screen is checked at post time.
      chatAlertCoalescer.offer(
        alertKey,
        (isCancelled) => {
          if (isCancelled() || isHubBeingViewed()) return false;
          post();
          return true;
        },
        { settleMs: CHAT_ALERT_CATCH_UP_SETTLE_MS }
      );
    };

    const handleQChatMention = async (
      event: CustomEvent<
        QChatAlertDetail & {
          broadcastScope?: 'here' | 'everyone' | null;
          isEveryoneOrHere?: boolean;
          mentionCount?: number;
          syncUnreadCount?: boolean;
          unreadCount?: number;
        }
      >
    ) => {
      const detail = event.detail;
      const eventId = String(detail?.eventId || '');
      const groupId = Number(detail?.groupId);
      const isUnreadCountSync = detail?.syncUnreadCount === true;
      if ((!eventId && !isUnreadCountSync) || !Number.isFinite(groupId)) {
        return;
      }
      const account = myAddressRef.current;
      // Mentions were read (here or on another device): drop the tray alert.
      if (
        isUnreadCountSync &&
        Math.max(0, Number(detail?.mentionCount) || 0) === 0
      ) {
        chatAlertCoalescer.cancel(reticulumMentionAlertKey(groupId));
        dismissOsNotificationByKey(reticulumMentionAlertKey(groupId));
      }
      // The whole group was read: its reply, reaction and post alerts go too.
      if (
        isUnreadCountSync &&
        detail?.unreadCount !== undefined &&
        Math.max(0, Number(detail.unreadCount) || 0) === 0
      ) {
        for (const alertKey of [
          reticulumReplyAlertKey(groupId),
          reticulumReactionAlertKey(groupId),
          reticulumGroupPostAlertKey(groupId),
        ]) {
          chatAlertCoalescer.cancel(alertKey);
          dismissOsNotificationByKey(alertKey);
        }
      }
      // A mention card swiped out of the bell panel stays hidden until the
      // group has more unread mentions than it had then; reads lower that bar.
      if (isUnreadCountSync) {
        updatePanelDismissals({
          type: 'mentionCount',
          groupId,
          mentionCount: Math.max(0, Number(detail?.mentionCount) || 0),
        });
      }

      const timestamp = Number(detail?.timestamp || Date.now());
      const groupName = groupLabel(detail, groupId);
      const channelId = String(detail?.channelId || 'general');
      let channelName = getReticulumNotificationChannelLabel(channelId, null);
      if (!isUnreadCountSync || Number(detail?.mentionCount || 0) > 0) {
        channelName = await channelLabel(groupId, channelId);
      }
      if (myAddressRef.current !== account) return;
      setPaymentNotifications((previous) => {
        const trimmed = trimNotificationsToLast3Days(previous);
        const existing = trimmed.find(
          (notification) =>
            isQChatMentionNotification(notification) &&
            Number(notification?.data?.groupId) === groupId
        );
        if (isUnreadCountSync) {
          const mentionCount = Math.max(0, Number(detail?.mentionCount) || 0);
          if (mentionCount === 0) {
            return trimmed.filter(
              (notification) =>
                !(
                  isQChatMentionNotification(notification) &&
                  Number(notification?.data?.groupId) === groupId
                )
            );
          }
          const syncedNotification = {
            appName: QCHAT_MENTION_NOTIFICATION_APP_NAME,
            appService: 'INTERNAL',
            data: {
              channelId,
              channelName,
              created: timestamp,
              eventId: existing?.data?.eventId || '',
              eventIds: existing?.data?.eventIds || [],
              groupId,
              groupName,
              identifier: `q-chat-mention-${groupId}`,
              mentionCount,
              qChatMention: true,
            },
            event: QCHAT_MENTION_NOTIFICATION_EVENT,
            image: '',
            message: {
              en: mentionCount === 1 ? '1 mention' : `${mentionCount} mentions`,
            },
            notificationId: `q-chat-mention-${groupId}`,
          };
          return [
            syncedNotification,
            ...trimmed.filter(
              (notification) =>
                !(
                  isQChatMentionNotification(notification) &&
                  Number(notification?.data?.groupId) === groupId
                )
            ),
          ];
        }
        const eventIds = Array.isArray(existing?.data?.eventIds)
          ? existing.data.eventIds
          : existing?.data?.eventId
            ? [existing.data.eventId]
            : [];
        if (eventIds.includes(eventId)) return trimmed;

        const nextEventIds = [...eventIds, eventId].slice(-100);
        const mentionCount = Math.max(
          nextEventIds.length,
          Number(existing?.data?.mentionCount) || 0
        );
        const nextNotification = {
          appName: QCHAT_MENTION_NOTIFICATION_APP_NAME,
          appService: 'INTERNAL',
          data: {
            channelId,
            channelName,
            created: timestamp,
            eventId,
            eventIds: nextEventIds,
            groupId,
            groupName,
            identifier: `q-chat-mention-${groupId}`,
            mentionCount,
            qChatMention: true,
          },
          event: QCHAT_MENTION_NOTIFICATION_EVENT,
          image: '',
          message: {
            en: mentionCount === 1 ? '1 mention' : `${mentionCount} mentions`,
          },
          notificationId: `q-chat-mention-${groupId}`,
        };
        return [
          nextNotification,
          ...trimmed.filter(
            (notification) =>
              !(
                isQChatMentionNotification(notification) &&
                Number(notification?.data?.groupId) === groupId
              )
          ),
        ];
      });

      // Unread-count synchronization rebuilds the bell and must not replay
      // old mentions as tray alerts.
      if (isUnreadCountSync) return;

      // The reader's levels and mutes decide whether a mention reaches the
      // tray; the bell keeps it either way.
      const channelMuted = await groupMuted(groupId, channelId);
      const settings = await effectiveSettings(groupId, channelId);
      if (myAddressRef.current !== account) return;
      const broadcastScope = normalizeMentionBroadcastScope(
        detail?.broadcastScope
      );
      if (
        !settings ||
        shouldSuppressForMutedChannel(channelMuted, settings.pushLevel, true) ||
        !mayPresentQChatOsNotification(
          qChatOsNotificationClaimsRef.current,
          eventId,
          settings,
          {
            isMentionOfMe: true,
            isEveryoneOrHere: detail?.isEveryoneOrHere === true,
          },
          'mention'
        )
      ) {
        return;
      }
      const sender = String(detail?.senderName || '').trim() || someone();
      presentGroupAlert({
        alertKey: reticulumMentionAlertKey(groupId),
        groupId,
        timestamp,
        title: i18n.t(mentionTitleKey(broadcastScope), {
          groupName,
          sender,
          target: mentionTitleTarget(broadcastScope),
        }),
        body: qChatPreview(channelName, String(detail?.messageText || '')),
        payload: { channelId, eventId, qChatMention: true },
        // As before: a mention alerts even while GO is open.
        whileViewed: true,
      });
    };

    const handleQChatReply = async (event: CustomEvent<QChatAlertDetail>) => {
      const detail = event.detail;
      const eventId = String(detail?.eventId || '');
      const groupId = Number(detail?.groupId);
      if (!eventId || !Number.isFinite(groupId)) return;
      const account = myAddressRef.current;
      const channelId = String(detail?.channelId || 'general');
      if (await groupMuted(groupId, channelId)) return;
      const settings = await effectiveSettings(groupId, channelId);
      if (myAddressRef.current !== account) return;
      if (
        !mayPresentQChatOsNotification(
          qChatOsNotificationClaimsRef.current,
          eventId,
          settings,
          { isReplyToMe: true },
          'reply'
        )
      ) {
        return;
      }
      const channelName = await channelLabel(groupId, channelId);
      if (myAddressRef.current !== account) return;
      presentGroupAlert({
        alertKey: reticulumReplyAlertKey(groupId),
        groupId,
        timestamp: Number(detail?.timestamp || Date.now()),
        title: i18n.t('reticulum:notification.reply_you_in_group', {
          groupName: groupLabel(detail, groupId),
          sender: String(detail?.senderName || '').trim() || someone(),
        }),
        body: qChatPreview(channelName, String(detail?.messageText || '')),
        payload: { channelId, eventId, qChatReply: true },
        whileViewed: false,
      });
    };

    const handleQChatWelcome = async (
      event: CustomEvent<QChatAlertDetail & { joinedName?: string }>
    ) => {
      const detail = event.detail;
      const eventId = String(detail?.eventId || '');
      const groupId = Number(detail?.groupId);
      if (!eventId || !Number.isFinite(groupId)) return;
      const account = myAddressRef.current;
      const channelId = String(detail?.channelId || 'general');
      if (await groupMuted(groupId, channelId)) return;
      const settings = await effectiveSettings(groupId, channelId);
      if (myAddressRef.current !== account) return;
      if (
        !mayPresentQChatOsNotification(
          qChatOsNotificationClaimsRef.current,
          eventId,
          settings,
          { isWelcomePost: true },
          'welcome'
        )
      ) {
        return;
      }
      presentGroupAlert({
        alertKey: reticulumGroupPostAlertKey(groupId),
        groupId,
        timestamp: Number(detail?.timestamp || Date.now()),
        // One sentence in the title (word order differs by language); the
        // body would only repeat it.
        title: i18n.t('reticulum:notification.welcome_joined', {
          groupName: groupLabel(detail, groupId),
          name:
            String(detail?.joinedName || detail?.senderName || '').trim() ||
            someone(),
        }),
        body: '',
        payload: { channelId, eventId, qChatWelcome: true },
        whileViewed: false,
      });
    };

    const handleQChatReaction = async (
      event: CustomEvent<QChatAlertDetail & { reactionEmoji?: string }>
    ) => {
      const detail = event.detail;
      const eventId = String(detail?.eventId || '');
      const groupId = Number(detail?.groupId);
      if (!eventId || !Number.isFinite(groupId)) return;
      const account = myAddressRef.current;
      const channelId = String(detail?.channelId || 'general');
      if (await groupMuted(groupId, channelId)) return;
      const settings = await effectiveSettings(groupId, channelId);
      if (myAddressRef.current !== account) return;
      if (
        !mayPresentQChatOsNotification(
          qChatOsNotificationClaimsRef.current,
          eventId,
          settings,
          { isReactionToMe: true },
          'reaction'
        )
      ) {
        return;
      }
      const channelName = await channelLabel(groupId, channelId);
      if (myAddressRef.current !== account) return;
      const messageText = String(detail?.messageText || '');
      presentGroupAlert({
        alertKey: reticulumReactionAlertKey(groupId),
        groupId,
        timestamp: Number(detail?.timestamp || Date.now()),
        title: i18n.t('reticulum:notification.reacted_in_group', {
          groupName: groupLabel(detail, groupId),
          reaction: String(detail?.reactionEmoji || '').trim(),
          sender: String(detail?.senderName || '').trim() || someone(),
        }),
        body: messageText ? qChatPreview(channelName, messageText) : '',
        payload: { channelId, eventId, qChatReaction: true },
        whileViewed: false,
      });
    };

    const handleQChatMessage = async (event: CustomEvent<QChatAlertDetail>) => {
      const detail = event.detail;
      const eventId = String(detail?.eventId || '');
      const groupId = Number(detail?.groupId);
      if (!eventId || !Number.isFinite(groupId)) return;
      const account = myAddressRef.current;
      const channelId = String(detail?.channelId || 'general');
      const channelMuted = await groupMuted(groupId, channelId);
      const settings = await effectiveSettings(groupId, channelId);
      if (myAddressRef.current !== account) return;
      if (
        !settings ||
        shouldSuppressForMutedChannel(channelMuted, settings.pushLevel, false)
      ) {
        return;
      }
      // The fallback kind: refused when the same post merits a reply or
      // mention alert.
      if (
        !mayPresentQChatOsNotification(
          qChatOsNotificationClaimsRef.current,
          eventId,
          settings,
          {},
          'message'
        )
      ) {
        return;
      }
      const channelName = await channelLabel(groupId, channelId);
      if (myAddressRef.current !== account) return;
      presentGroupAlert({
        alertKey: reticulumGroupPostAlertKey(groupId),
        groupId,
        timestamp: Number(detail?.timestamp || Date.now()),
        title: i18n.t('reticulum:notification.posted_in_group', {
          groupName: groupLabel(detail, groupId),
          sender: String(detail?.senderName || '').trim() || someone(),
        }),
        body: qChatPreview(channelName, String(detail?.messageText || '')),
        payload: { channelId, eventId, qChatMessage: true },
        whileViewed: false,
      });
    };

    const handlers: Array<[string, EventListener]> = [
      ['q-chat-mention-notification', handleQChatMention as EventListener],
      ['q-chat-reply-notification', handleQChatReply as EventListener],
      ['q-chat-welcome-notification', handleQChatWelcome as EventListener],
      ['q-chat-reaction-notification', handleQChatReaction as EventListener],
      ['q-chat-message-notification', handleQChatMessage as EventListener],
    ];
    handlers.forEach(([name, handler]) => subscribeToEvent(name, handler));
    return () => {
      handlers.forEach(([name, handler]) =>
        unsubscribeFromEvent(name, handler)
      );
    };
  }, [chatAlertCoalescer, setPaymentNotifications, updatePanelDismissals]);

  // Seen-in-app keys are not pruned against the subscription rules here. The
  // built-in Q-Mail subscription is not a custom rule, rules can still be
  // hydrating, and the setter can only add marks, so pruning re-wrote the
  // record forever and starved every startTransition in the app. Marks
  // expire after 3 days on their own, and a mark whose rule is gone hides
  // nothing new.

  useEffect(() => {
    const handler = (e) => {
      const notificationIds = e.detail;
      if (
        !notificationIds?.length ||
        !socketRef.current ||
        socketRef.current.readyState !== WebSocket.OPEN
      )
        return;
      socketRef.current.send(
        JSON.stringify({ action: 'unsubscribe', notificationIds })
      );
    };
    subscribeToEvent('custom-ws-unsubscribe', handler);
    return () => unsubscribeFromEvent('custom-ws-unsubscribe', handler);
  }, []);

  useEffect(() => {
    if (
      !socketOpen ||
      !socketRef.current ||
      socketRef.current.readyState !== WebSocket.OPEN
    )
      return;
    if (!customSubscriptions?.length) return;
    socketRef.current.send(
      JSON.stringify({
        action: 'subscribe',
        subscriptions: customSubscriptions,
      })
    );
  }, [socketOpen, customSubscriptions]);

  useEffect(() => {
    if (!myAddress || extState === 'not-authenticated' || !userName) return;

    /** Remove RESOURCE_PUBLISHED rules whose appName does not have qAPPNotification permission. */
    const filterSubscriptionsByNotificationPermission = async (
      subscriptions
    ) => {
      if (!Array.isArray(subscriptions)) return [];
      const result = [];
      for (const sub of subscriptions) {
        if (sub?.event !== 'RESOURCE_PUBLISHED') {
          result.push(sub);
          continue;
        }
        const appName = sub?.appName;
        if (!appName) continue;
        const allowed = await getPermission(
          getNotificationPermissionKey(appName)
        );
        if (allowed === true) result.push(sub);
      }
      return result;
    };

    let effectActive = true;

    const pingHeads = (
      socket: WebSocket,
      isCurrentConnection: (socket?: WebSocket | null) => boolean
    ) => {
      try {
        if (
          isCurrentConnection(socket) &&
          socket.readyState === WebSocket.OPEN
        ) {
          socket.send('ping');
          timeoutIdRef.current = setTimeout(() => {
            timeoutIdRef.current = null;
            if (isCurrentConnection(socket)) {
              socket.close();
              clearTimeout(pingTimeoutRef.current);
              pingTimeoutRef.current = null;
            }
          }, 5000);
        }
      } catch (error) {
        console.error('Error during ping (notifications):', error);
      }
    };

    const initWebsocketNotifications = async () => {
      forceCloseWebSocket();
      const connectionId = connectionIdRef.current;
      const isCurrentConnection = (socket?: WebSocket | null) => {
        if (!effectActive || connectionIdRef.current !== connectionId) {
          return false;
        }
        if (socket && socketRef.current !== socket) return false;
        return true;
      };
      const currentAddress = myAddress;
      if (extStateRef.current === 'not-authenticated') return;
      if (currentAddress !== myAddressRef.current) return;

      const retryLater = () => {
        reconnectTimeoutRef.current = setTimeout(() => {
          reconnectTimeoutRef.current = null;
          if (isCurrentConnection()) {
            void initWebsocketNotifications();
          }
        }, 10000);
      };

      const namesAbortController = new AbortController();
      namesAbortControllerRef.current = namesAbortController;
      try {
        const getNamesUrl = `${getBaseApiReact()}/names/address/${currentAddress}?limit=0`;
        const namesResponse = await fetch(getNamesUrl, {
          signal: namesAbortController.signal,
        });
        const namesData = await namesResponse.json();
        if (!isCurrentConnection()) return;
        listOfMyNamesRef.current = namesData.map(
          (n: { name: string }) => n.name
        );
        const query = `qortal_qmail_${userName.slice(0, 20)}_${currentAddress.slice(-6)}_mail_`;
        const socketLink = `${getBaseApiReactSocket()}/websockets/notifications`;
        const NOTIFICATION_AGE_MS = 3 * 24 * 60 * 60 * 1000;
        const getNotificationCreatorTimestamp = (n: {
          data?: { created?: number; timestamp?: number };
          timestamp?: number;
        }) => n?.data?.created ?? n?.data?.timestamp ?? n?.timestamp;
        const trimNotificationsToLast3Days = <
          T extends {
            data?: { created?: number; timestamp?: number };
            timestamp?: number;
          },
        >(
          list: T[]
        ): T[] => {
          const cutoff = Date.now() - NOTIFICATION_AGE_MS;
          const kept = list.filter((n) => {
            const ts = getNotificationCreatorTimestamp(n);
            return ts == null || ts >= cutoff;
          }) as T[];
          // Nothing too old: the same list, so a repeat changes nothing.
          return kept.length === list.length ? list : kept;
        };
        const socket = new WebSocket(socketLink);
        socketRef.current = socket;

        socket.onopen = () => {
          if (!isCurrentConnection(socket)) {
            socket.close(1000, 'superseded');
            return;
          }
          setSocketOpen(true);
          socket.send(
            JSON.stringify({
              action: 'subscribe',
              subscriptions: [
                {
                  event: 'PAYMENT_RECEIVED',
                  notificationId: 'payment-notification',

                  filters: {
                    recipient: currentAddress,
                  },
                },
                {
                  event: 'RESOURCE_PUBLISHED',
                  resourceFilter: {
                    service: 'MAIL_PRIVATE',
                    identifier: query, // same variable you're using in the fetch
                    excludeBlocked: true,
                    mode: 'ALL',
                  },
                  image: `/arbitrary/THUMBNAIL/Q-Mail/qortal_avatar?async=true`,
                  link: 'qortal://app/Q-Mail',
                  notificationId: 'q-mail-notification',
                  appName: 'Q-Mail',
                  appService: 'APP',
                  message: getNewQmailMessage(),
                },
              ],
            })
          );
          historyRequestTimeoutRef.current = setTimeout(() => {
            historyRequestTimeoutRef.current = null;
            if (
              !isCurrentConnection(socket) ||
              socket.readyState !== WebSocket.OPEN
            )
              return;
            const after = Date.now() - 3 * 24 * 60 * 60 * 1000; // 3 days ago (ms)
            socket.send(
              JSON.stringify({
                action: 'notification-history',
                paymentReceivedLimit: 5,
                after,
              })
            );
          }, 1000);
          pingTimeoutRef.current = setTimeout(
            () => pingHeads(socket, isCurrentConnection),
            50
          );
        };

        socket.onmessage = (e) => {
          if (!isCurrentConnection(socket)) return;
          try {
            if (e.data === 'pong') {
              clearTimeout(timeoutIdRef.current);
              timeoutIdRef.current = null;
              pingTimeoutRef.current = setTimeout(
                () => pingHeads(socket, isCurrentConnection),
                coreWebsocketPingMs()
              );
            } else {
              const data = JSON.parse(e.data);

              if (data?.type === 'history' && data?.results) {
                const filtered = data.results.filter(
                  (n) =>
                    !(
                      n?.event === 'RESOURCE_PUBLISHED' &&
                      listOfMyNamesRef.current.includes(n?.data?.name)
                    )
                );
                // Asked for again each time the socket opens: an answer with
                // nothing new keeps the list, so the bell and the top bar do
                // not redraw for it.
                setPaymentNotifications((previous) =>
                  sharePlainList(
                    previous,
                    applyKnownPaymentSenders([
                      ...previous.filter(isAddedByGo),
                      ...trimNotificationsToLast3Days(filtered),
                    ]),
                    notificationListKey
                  )
                );
                void resolvePaymentSenders(filtered).then((found) => {
                  if (found && isCurrentConnection(socket)) {
                    setPaymentNotifications(applyKnownPaymentSenders);
                  }
                });
              }
              if (data?.event === PAYMENT_RECEIVED_EVENT && data?.data) {
                const signature = data.data.signature;
                const sender = String(data.data.sender ?? '').trim();
                const alertKey = signature ? `payment-${signature}` : undefined;
                setPaymentNotifications((prev) => {
                  const trimmed = trimNotificationsToLast3Days(prev);
                  const alreadyExists = trimmed.some(
                    (n) =>
                      n?.event === PAYMENT_RECEIVED_EVENT &&
                      n?.data?.signature === signature
                  );
                  if (alreadyExists) return trimmed;
                  return applyKnownPaymentSenders([data, ...trimmed]);
                });
                // One tray alert per payment, however often Core sends it.
                const alertDue = !alertKey || !wasAlertShown(alertKey);
                if (alertKey) rememberShownAlert(alertKey);
                if (alertDue)
                  void (async () => {
                    // Who paid: name and avatar, when the node knows them in
                    // time; otherwise the short address and the Q-Wallets icon.
                    const senderName = sender
                      ? await lookupPaymentSenderName(sender)
                      : '';
                    if (!isCurrentConnection(socket)) return;
                    if (senderName) {
                      setPaymentNotifications(applyKnownPaymentSenders);
                    }
                    const tx = applyKnownPaymentSenders([data])[0];
                    const label = paymentSenderLabel(tx);
                    fireOsNotificationPayment(
                      tx,
                      label
                        ? i18n.t('core:message.generic.new_payment_from', {
                            name: label,
                          })
                        : i18n.t('core:message.generic.new_payment_received'),
                      i18n.t('core:message.generic.new_payment_body', {
                        amount: formatPaymentAmount(
                          tx?.data?.amount ?? 0,
                          i18n.language
                        ),
                      }),
                      `${getBaseApiReact()}${paymentAvatarPath(senderName)}`,
                      undefined,
                      { openWallets: true },
                      {
                        alertKey,
                        fromAddress: sender || 'Q-Wallets',
                        notificationType: PAYMENT_ALERT_TYPE,
                      }
                    );
                  })();
              }
              if (data?.event === 'RESOURCE_PUBLISHED' && data?.data) {
                const tx = { ...data };
                if (listOfMyNamesRef.current.includes(tx?.data?.name)) return;
                if (tx.data && tx.data.created == null) {
                  tx.data = { ...tx.data, created: Date.now() };
                }
                setPaymentNotifications((prev) => {
                  const trimmed = trimNotificationsToLast3Days(prev);
                  const alreadyExists = trimmed.some(
                    (n) =>
                      n?.event === 'RESOURCE_PUBLISHED' &&
                      n?.data?.identifier === tx.data?.identifier
                  );
                  if (alreadyExists) return trimmed;
                  return [tx, ...trimmed];
                });
                // The alert shows and opens the Q-App that asked for it,
                // under its registered name.
                void (async () => {
                  const owner = getNotificationOwnerApp(tx);
                  const spelling = owner
                    ? await getNotificationOwnerSpelling(owner.name)
                    : '';
                  if (!isCurrentConnection(socket)) return;
                  const owned = pinNotificationToOwnerApp(tx, spelling);
                  fireOsNotificationPayment(
                    owned,
                    i18n.t('core:message.generic.new_notification_from', {
                      appName: spelling || tx.appName || 'App',
                    }),
                    getNotificationMessage(owned.message),
                    `${getBaseApiReact()}${owned.image}`,
                    owned?.link
                  );
                })();
              }
            }
          } catch (error) {
            console.error('Error parsing notifications message:', error);
          }
        };

        socket.onclose = (event) => {
          if (!isCurrentConnection(socket)) return;
          socketRef.current = null;
          setSocketOpen(false);
          clearTimeout(historyRequestTimeoutRef.current);
          historyRequestTimeoutRef.current = null;
          clearTimeout(pingTimeoutRef.current);
          clearTimeout(timeoutIdRef.current);
          console.warn(
            `Notifications WebSocket closed: ${event.reason || 'unknown reason'}`
          );
          if (extStateRef.current === 'not-authenticated') return;
          if (event.reason !== 'forced' && event.code !== 1000) {
            retryLater();
          }
        };

        socket.onerror = (error) => {
          if (!isCurrentConnection(socket)) return;
          console.error('Notifications WebSocket error:', error);
          clearTimeout(pingTimeoutRef.current);
          clearTimeout(timeoutIdRef.current);
          socket.close();
        };
      } catch (error) {
        if (namesAbortController.signal.aborted) return;
        console.error('Error initializing notifications WebSocket:', error);
        // No socket yet, so no close event will bring the next try.
        if (isCurrentConnection()) retryLater();
      } finally {
        if (namesAbortControllerRef.current === namesAbortController) {
          namesAbortControllerRef.current = null;
        }
      }
    };

    initWebsocketRef.current = initWebsocketNotifications;

    (async () => {
      const filtered = await filterSubscriptionsByNotificationPermission(
        customSubscriptions ?? []
      );
      if (!effectActive) return;
      setCustomSubscriptions(filtered);
      void initWebsocketNotifications();
    })();

    return () => {
      effectActive = false;
      initWebsocketRef.current = null;
      forceCloseWebSocket();
    };
  }, [myAddress, extState, userName, selectedNode?.apikey, selectedNode?.url]);

  return null;
};
