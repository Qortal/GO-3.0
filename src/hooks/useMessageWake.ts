import { useEffect, useRef } from 'react';
import { useAtomValue, useSetAtom } from 'jotai';
import {
  blockedAddressesAtom,
  dmFriendsByAddressAtom,
  type DmFriendStored,
} from '../atoms/global';
import {
  dismissOsNotificationByKey,
  getUserSettings,
} from '../background/background';
import { publicKeyBelongsToAddress } from '../encryption/addressKeyCheck';
import { findPeerPublicKey, withPeerPublicKey } from '../lib/dm/peerPublicKey';
import {
  QortalBackground,
  type MessageAlertFriend,
  type MessageAlertShown,
  type MessageWakeEvent,
  type MessageWakeResult,
} from '../plugins/QortalBackground';
import { isAndroidApp } from '../utils/androidApp';
import { dmNotifyCursor } from '../utils/dmNotifyCursor';
import {
  forgetShownAlert,
  rememberShownAlert,
  reticulumDmAlertKey,
  unreadDirectMessageCount,
  wasAlertShown,
} from '../utils/reticulumChatAlerts';

/** Give up on a message that did not arrive; native ends the wake at 45 s. */
export const MESSAGE_WAKE_GIVE_UP_MS = 35_000;
/** Native lets a wake go on for an alert that waits its turn until 75 s. */
const MESSAGE_WAKE_LONGEST_MS = 75_000;
/** A burst of chat events is one look at the chat. */
const CHECK_SETTLE_MS = 250;
const ALERT_CHECK_MS = 1_000;
/** Messages looked through for the announced one. */
const HISTORY_ROWS = 30;
const MAX_FRIENDS = 500;
const MAX_NAME_CHARS = 80;

type DirectEvent = {
  eventId?: string;
  timestamp?: number;
  senderAddress?: string;
  recipientAddress?: string;
  senderPublicKey?: string;
};

type DirectSummary = {
  peerAddress?: string;
  silenced?: boolean;
  lastEvent?: DirectEvent | null;
};

type Wake = MessageWakeEvent & {
  startedAt: number;
  /** Something from this friend arrived since. */
  heard: boolean;
  held: boolean;
  waiting: boolean;
  checking: boolean;
  timer: ReturnType<typeof setTimeout> | null;
  giveUpTimer: ReturnType<typeof setTimeout> | null;
};

const isNamed = (event: DirectEvent | null | undefined, cursor: string) =>
  Boolean(event && cursor) && dmNotifyCursor(event as DirectEvent) === cursor;

/** The friend's key, from the friend list or else from their own last message. */
const friendPublicKey = (
  address: string,
  friend: DmFriendStored,
  lastEvent: DirectEvent | null | undefined
): string => {
  const candidates = [
    friend.publicKey,
    lastEvent?.senderAddress === address ? lastEvent.senderPublicKey : '',
  ];
  return (
    candidates.find((key) => publicKeyBelongsToAddress(key, address))?.trim() ??
    ''
  );
};

/**
 * Off screen on battery Android freezes the page, and the chat engine with
 * it. Native code then wakes the page for a friend's new message
 * (MessageWake.java): this tells it whose messages count and what this phone
 * already has, and after a wake it reports when the message is there and its
 * alert is out, so the page can sleep again. For a message that did not come
 * in time native code posts a plain alert; it is taken back here once the
 * chat turns out to be read.
 *
 * `isAlertPending`: the friend's tray alert still waits its turn.
 */
export function useMessageWake({
  myAddress,
  enabled,
  friendsByAddress,
  isAlertPending,
}: {
  myAddress: string | undefined;
  enabled: boolean;
  friendsByAddress: Record<string, DmFriendStored>;
  isAlertPending: (address: string) => boolean;
}): void {
  const blockedAddresses = useAtomValue(blockedAddressesAtom);
  const setFriends = useSetAtom(dmFriendsByAddressAtom);
  const latest = useRef({ friendsByAddress, blockedAddresses, isAlertPending });
  latest.current = { friendsByAddress, blockedAddresses, isAlertPending };
  const reportFriendsRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    if (!enabled || !myAddress || !isAndroidApp()) return undefined;
    let stopped = false;
    const wakes = new Map<string, Wake>();
    // Friends whose messages came in during the running wakes: their alerts
    // need the page awake as well.
    const heardFrom = new Set<string>();
    // Alerts in the tray this page did not post, by friend, with the event
    // they are about ('' when unknown): from native code, or a page before.
    const otherAlerts = new Map<string, string>();
    // Friends whose key was looked for since GO left the screen.
    const keysLookedFor = new Set<string>();

    const report = (
      { from, cursor }: MessageWakeEvent,
      result: MessageWakeResult
    ) => {
      void QortalBackground.reportMessageWake({ from, cursor, result }).catch(
        () => {}
      );
    };

    /**
     * Saves the key of a friend added before it was known: `known` if it is
     * theirs, else from wherever this phone can get it. Native code tells
     * friends apart by their key alone.
     */
    const learnKey = async (address: string, known?: string) => {
      const friend = latest.current.friendsByAddress[address];
      if (!friend || publicKeyBelongsToAddress(friend.publicKey, address)) {
        return;
      }
      const key = await findPeerPublicKey(myAddress, address, {
        known: [known],
      });
      if (key) setFriends((prev) => withPeerPublicKey(prev, address, key));
    };

    const reportFriends = async () => {
      const [alertsOff, summaries] = await Promise.all([
        Promise.resolve()
          .then(() => getUserSettings({ key: 'disable-push-notifications' }))
          .catch(() => null),
        Promise.resolve(window.reticulumChat?.getDirectSummaries?.(myAddress))
          .then((rows) => (rows ?? []) as DirectSummary[])
          .catch((): DirectSummary[] => []),
      ]);
      if (stopped || !document.hidden) return;
      const chats = new Map(summaries.map((row) => [row.peerAddress, row]));
      const friends: MessageAlertFriend[] = [];
      const unsavedKeys = new Map<string, string>();
      for (const [address, friend] of Object.entries(
        latest.current.friendsByAddress
      )) {
        const chat = chats.get(address);
        if (chat?.silenced || latest.current.blockedAddresses[address]) {
          continue;
        }
        const publicKey = friendPublicKey(address, friend, chat?.lastEvent);
        if (!publicKey || publicKey !== friend.publicKey) {
          unsavedKeys.set(address, publicKey);
        }
        if (!publicKey) continue;
        friends.push({
          address,
          name: (friend.name ?? '').trim().slice(0, MAX_NAME_CHARS),
          publicKey,
          cursor: chat?.lastEvent ? dmNotifyCursor(chat.lastEvent) : '',
        });
        if (friends.length >= MAX_FRIENDS) break;
      }
      await QortalBackground.setMessageAlertContext({
        address: myAddress,
        alertsOn: !alertsOff,
        friends,
      }).catch(() => {});
      // A key found now changes the friend list, which is then reported again.
      for (const [address, known] of unsavedKeys) {
        if (keysLookedFor.has(address)) continue;
        keysLookedFor.add(address);
        void learnKey(address, known);
      }
    };

    const forget = (wake: Wake) => {
      if (wake.timer) clearTimeout(wake.timer);
      if (wake.giveUpTimer) clearTimeout(wake.giveUpTimer);
      wake.timer = null;
      wake.giveUpTimer = null;
      if (wakes.get(wake.from) === wake) wakes.delete(wake.from);
      if (wakes.size === 0) heardFrom.clear();
    };

    const readChat = async (address: string): Promise<DirectSummary[]> =>
      ((await window.reticulumChat?.getDirectSummaries?.(myAddress, address)) ??
        []) as DirectSummary[];

    /** The chat holds the event, whoever wrote it. */
    const isHere = async (
      address: string,
      cursor: string,
      summaries: DirectSummary[]
    ): Promise<boolean> => {
      if (summaries.some((row) => isNamed(row?.lastEvent, cursor))) return true;
      const events = (await window.reticulumChat?.getDirectHistory?.(
        myAddress,
        address,
        HISTORY_ROWS
      )) as DirectEvent[] | undefined;
      return Boolean(events?.some((event) => isNamed(event, cursor)));
    };

    /**
     * From here on an alert of somebody else is treated like our own: gone
     * once nothing in the chat is unread. Not before its event is here, or
     * "nothing unread" would take back the alert for a message still to come.
     */
    const adoptAlert = async (address: string) => {
      const cursor = otherAlerts.get(address);
      if (cursor === undefined) return;
      const summaries = await readChat(address);
      if (!summaries.some((row) => row?.peerAddress === address)) return;
      if (cursor && !(await isHere(address, cursor, summaries))) return;
      if (stopped || otherAlerts.get(address) !== cursor) return;
      otherAlerts.delete(address);
      const alertKey = reticulumDmAlertKey(address);
      rememberShownAlert(alertKey);
      if (unreadDirectMessageCount(summaries, address) <= 0) {
        dismissOsNotificationByKey(alertKey);
      }
    };
    const onOtherAlert = ({ from, cursor }: MessageAlertShown) => {
      otherAlerts.set(from, cursor);
      forgetShownAlert(reticulumDmAlertKey(from));
      void adoptAlert(from).catch(() => {});
    };
    const findOtherAlerts = async () => {
      const { alerts } = await QortalBackground.getMessageAlerts();
      if (stopped) return;
      for (const alert of alerts) {
        if (!wasAlertShown(reticulumDmAlertKey(alert.from))) {
          onOtherAlert(alert);
        }
      }
    };

    const check = async (wake: Wake) => {
      if (wake.checking) {
        // Something changed during a slow look: look again after it.
        checkIn(wake, CHECK_SETTLE_MS);
        return;
      }
      wake.checking = true;
      const held =
        wake.held ||
        (wake.cursor
          ? await readChat(wake.from)
              .then((summaries) => isHere(wake.from, wake.cursor, summaries))
              .catch(() => false)
          : wake.heard);
      wake.checking = false;
      if (stopped || wakes.get(wake.from) !== wake) return;
      wake.held = held;
      const awakeFor = Date.now() - wake.startedAt;
      if (!held && awakeFor < MESSAGE_WAKE_GIVE_UP_MS) return;
      const alertsWaiting = [wake.from, ...heardFrom].some((address) =>
        latest.current.isAlertPending(address)
      );
      if (alertsWaiting && awakeFor < MESSAGE_WAKE_LONGEST_MS) {
        if (!wake.waiting) report(wake, 'waiting');
        wake.waiting = true;
        checkIn(wake, ALERT_CHECK_MS);
        return;
      }
      forget(wake);
      report(wake, held ? 'held' : 'missing');
    };

    const checkIn = (wake: Wake, ms: number) => {
      if (wake.timer) return;
      wake.timer = setTimeout(() => {
        wake.timer = null;
        void check(wake);
      }, ms);
    };

    const onWake = ({ from, cursor }: MessageWakeEvent) => {
      if (!document.hidden) return;
      const before = wakes.get(from);
      if (before) forget(before);
      const wake: Wake = {
        from,
        cursor,
        startedAt: Date.now(),
        heard: false,
        held: false,
        waiting: false,
        checking: false,
        timer: null,
        giveUpTimer: null,
      };
      wakes.set(from, wake);
      wake.giveUpTimer = setTimeout(
        () => void check(wake),
        MESSAGE_WAKE_GIVE_UP_MS
      );
      void check(wake);
    };

    const offEvent = window.reticulumChat?.onDirectEvent?.(({ event }) => {
      const row = (event ?? {}) as DirectEvent;
      const { senderAddress, recipientAddress } = row;
      if (!senderAddress || !recipientAddress) return;
      if (otherAlerts.has(senderAddress)) {
        void adoptAlert(senderAddress).catch(() => {});
      }
      const incoming = recipientAddress === myAddress;
      const friend = latest.current.friendsByAddress[senderAddress];
      if (incoming && friend && friend.publicKey !== row.senderPublicKey) {
        void learnKey(senderAddress, row.senderPublicKey);
      }
      if (!document.hidden) return;
      const wake = wakes.get(incoming ? senderAddress : recipientAddress);
      if (incoming && wakes.size > 0) heardFrom.add(senderAddress);
      if (wake) {
        wake.heard ||= incoming;
        checkIn(wake, CHECK_SETTLE_MS);
      }
      // The friend's Hub announces it again every 15 minutes: no wake for that.
      const cursor = dmNotifyCursor(row);
      if (incoming && cursor !== wake?.cursor && friend) {
        report({ from: senderAddress, cursor }, 'held');
      }
    });
    // Events a page of history brought in without an event of their own.
    const offSummary = window.reticulumChat?.onDirectSummaryChanged?.(
      ({ peerAddress }) => {
        const address = String(peerAddress || '');
        const wake = wakes.get(address);
        if (wake) checkIn(wake, CHECK_SETTLE_MS);
        if (otherAlerts.has(address)) void adoptAlert(address).catch(() => {});
      }
    );
    // The online status carries the key too, but only while they are online.
    const offPresence = window.presence?.onUpdateBatch?.((updates) => {
      for (const { address, online } of updates) {
        if (online) void learnKey(address);
      }
    });
    const listeners = [
      QortalBackground.addListener('messageWake', onWake),
      QortalBackground.addListener('plainMessageAlert', onOtherAlert),
    ];
    for (const listener of listeners) listener.catch(() => {});
    void findOtherAlerts().catch(() => {});

    const onVisibilityChange = () => {
      if (document.hidden) {
        keysLookedFor.clear();
        void reportFriends();
        return;
      }
      // On screen: native let go of the wake already.
      for (const wake of [...wakes.values()]) forget(wake);
      void findOtherAlerts().catch(() => {});
    };
    document.addEventListener('visibilitychange', onVisibilityChange);
    reportFriendsRef.current = () => {
      if (document.hidden) void reportFriends();
    };

    return () => {
      stopped = true;
      reportFriendsRef.current = null;
      for (const wake of [...wakes.values()]) forget(wake);
      document.removeEventListener('visibilitychange', onVisibilityChange);
      offEvent?.();
      offSummary?.();
      offPresence?.();
      for (const listener of listeners) {
        void listener.then((handle) => handle.remove()).catch(() => {});
      }
      void QortalBackground.setMessageAlertContext({
        address: '',
        alertsOn: false,
        friends: [],
      }).catch(() => {});
    };
  }, [enabled, myAddress, setFriends]);

  useEffect(() => {
    reportFriendsRef.current?.();
  }, [blockedAddresses, enabled, friendsByAddress, myAddress]);
}
