import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAtomValue, useStore } from 'jotai';
import { blockedAddressesAtom } from '../atoms/global';
import { appLockedAtom } from '../atoms/presence';
import { getPrimaryNamesForAddresses } from '../components/Group/groupApi';
import { mergeReticulumPayloadWithVerifiedEnvelope } from '../utils/reticulumEventEnvelope';
import {
  reticulumDirectPayloadText,
  reticulumPayloadState,
} from '../utils/reticulumOpenedPayload';
import {
  envelopeBytes,
  parseE2eEnvelope,
  sealPayload,
} from '../../electron/src/reticulum-e2e';
import { RETICULUM_DM_E2E_REQUIRED_ERROR } from '../../electron/src/reticulum-chat-shared';
import {
  qchatE2eDmSend,
  type QchatE2eDmSendMode,
} from '../constants/featureFlags';
import {
  getReticulumDmKey,
  hasReticulumDmKey,
  hasReticulumDmKeyInMain,
  resendReticulumDmKeysToMain,
} from '../lib/reticulum/e2eDmKeys';
import {
  RETICULUM_DM_PAYLOAD_MAX_BYTES,
  readReticulumDirectE2eState,
  shouldSealReticulumDirectEvent,
  utf8ByteLength,
  type ReticulumDirectE2eState,
} from '../lib/reticulum/dmE2eSend';
import { reticulumPostDeliveryItemFields } from '../components/Chat/reticulumPostDeliveryState';
import { mergeEditTimes } from '../components/Chat/editTimes';
import { describeSignerMismatch } from '../utils/reticulumSignerMismatch';
import {
  keepUnansweredDirectMessage,
  takeUnansweredDirectMessage,
} from '../messaging/unsentDirectMessages';
import { TIME_MONTHS_1_IN_MILLISECONDS } from '../constants/constants';
import { afterNextPaint } from '../utils/afterNextPaint';
import {
  dropWarmDirectEvent,
  getKnownReticulumChatEnabled,
  markWarmChatOpen,
  readWarmDirectHistory,
  warmDirectChatKey,
  readWarmName,
  setKnownReticulumChatEnabled,
  writeWarmDirectHistory,
  writeWarmName,
} from '../reticulumChat/chatWarmCache';
import {
  CATCH_UP_GATHER_MS,
  useCatchingUp,
} from '../reticulumChat/useCatchingUp';

const RETICULUM_DIRECT_EVENT_BATCH_MS = 250;
/** As many events as one history read brings (getDirectHistory). */
const RETICULUM_DIRECT_HISTORY_LIMIT = 200;

export type ReticulumDmEvent = {
  eventId: string;
  conversationId: string;
  senderAddress: string;
  recipientAddress: string;
  senderPublicKey: string;
  senderStreamId?: string;
  senderSeq: number;
  timestamp: number;
  eventType: 'message' | 'edit' | 'delete' | 'reaction_add' | 'reaction_remove';
  targetEventId?: string;
  replyToEventId?: string;
  payload: string;
  payloadHash: string;
  signature: string;
  legacySignature?: string;
  authorPrimaryName?: string;
  senderName?: string;
  localDeliveryStatus?: 'pending' | 'sent' | 'received';
  localDeliveryUpdatedAt?: number;
  /**
   * True when this device authored the event, false for a stored copy (also
   * of the account's own message written on another device). Only authored
   * events have a delivery this device can know about.
   */
  localOwnEvent?: boolean;
  /** An own device (the home Hub) pulled this pending own event. */
  localOwnDeviceCopiedAt?: number;
  /**
   * GO, Saved Messages written on this device: when it was published here,
   * and when another own device (like the home Hub) fetched it from here.
   */
  localPostDeliverySince?: number;
  localPostOwnDeviceAt?: number;
  localPostMemberAt?: number;
  expiresAt?: number | null;
  /** Set by the engine: the opened text of an end-to-end envelope. */
  openedPayload?: string;
  payloadState?: 'plain' | 'opened' | 'waiting_key' | 'unreadable';
};

/**
 * A DM as the chat shows it. `reticulumNotEncrypted` marks a plain DM in a
 * conversation that encrypts ("Not encrypted"); this hook sets it after the
 * payload's own fields, on messages and on the edits shown in their place.
 */
export type ReticulumDmChatMessage = ReturnType<
  typeof reticulumDmEventToChatMessage
> & {
  reticulumNotEncrypted?: boolean;
};

type ReticulumDmChatReference = {
  deleted?: boolean;
  edit?: ReticulumDmChatMessage;
  /** When it was edited, oldest first. */
  editTimes?: number[];
  reactions?: Record<
    string,
    Array<ReturnType<typeof reticulumDmEventToChatMessage>>
  >;
};

const sha256Hex = async (value: string): Promise<string> => {
  const bytes = new TextEncoder().encode(value);
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return Array.from(new Uint8Array(digest))
    .map((byte) => byte.toString(16).padStart(2, '0'))
    .join('');
};

const conversationIdFor = async (addressA: string, addressB: string) => {
  const [a, b] = [addressA, addressB].sort();
  return sha256Hex(`rchat-dm-v1:${a}:${b}`);
};

const isReticulumDmEventBetween = (
  event: Pick<ReticulumDmEvent, 'senderAddress' | 'recipientAddress'>,
  myAddress: string,
  peerAddress: string
): boolean =>
  (event.senderAddress === myAddress &&
    event.recipientAddress === peerAddress) ||
  (event.senderAddress === peerAddress && event.recipientAddress === myAddress);

export const isReticulumDmEventForConversation = (
  event: Pick<
    ReticulumDmEvent,
    'conversationId' | 'senderAddress' | 'recipientAddress'
  >,
  conversationId: string,
  myAddress: string,
  peerAddress: string
): boolean => {
  if (!conversationId || event.conversationId !== conversationId) return false;
  return isReticulumDmEventBetween(event, myAddress, peerAddress);
};

/** A DM event whose payload is an end-to-end envelope (scope `d`). */
const isReticulumDmEnvelopeEvent = (event: ReticulumDmEvent): boolean =>
  parseE2eEnvelope(event?.payload)?.s === 'd';

const parsePayload = (payload: string): any => {
  try {
    const parsed = JSON.parse(payload);
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return { messageText: payload };
  }
};

const hasPayloadData = (value: unknown): value is Record<string, unknown> =>
  Boolean(
    value &&
    typeof value === 'object' &&
    !Array.isArray(value) &&
    Object.keys(value as Record<string, unknown>).length > 0
  );

/** Drop composer-only fields so a short DM can fit a 383-byte Reticulum packet. */
const compactOtherData = (
  value: unknown
): Record<string, unknown> | undefined => {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    return undefined;
  }
  const out: Record<string, unknown> = {};
  for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
    if (key === 'specialId') continue;
    if (entry == null || entry === '') continue;
    out[key] = entry;
  }
  return Object.keys(out).length > 0 ? out : undefined;
};

const randomDirectEventId = () => {
  const bytes = new Uint8Array(8);
  const browserCrypto = globalThis.crypto;
  if (typeof browserCrypto?.getRandomValues === 'function') {
    browserCrypto.getRandomValues(bytes);
    return Array.from(bytes)
      .map((byte) => byte.toString(16).padStart(2, '0'))
      .join('');
  }
  return `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 10)}`;
};

type ReticulumDmEventType = ReticulumDmEvent['eventType'];

/**
 * A DM event's payload string. A plain payload carries `"e2eReady": 1` when
 * this device can read encrypted DMs in the conversation (it holds the
 * conversation key, and the chat engine does too): a peer's Hub then starts
 * sealing to it. A sealed payload is this same string, inside the envelope
 * (docs/qchat-encryption.md, "Encrypted DMs").
 */
export const buildReticulumDirectPayload = ({
  chatReference,
  messageText,
  otherData,
  eventType,
  expiryDurationMs,
  e2eReady,
}: {
  chatReference?: string;
  messageText: string;
  otherData?: Record<string, unknown>;
  eventType: ReticulumDmEventType;
  expiryDurationMs: number | null | undefined;
  e2eReady: boolean;
}): string => {
  const compactOther = compactOtherData(otherData);
  const hasOtherData = hasPayloadData(compactOther);
  const hasExpiry = eventType === 'message';
  if (!chatReference && !hasOtherData && !hasExpiry && !e2eReady) {
    return messageText;
  }
  return JSON.stringify({
    ...(chatReference ? { chatReference } : {}),
    messageText,
    ...(hasOtherData ? { otherData: compactOther } : {}),
    ...(hasExpiry ? { expiryDurationMs: expiryDurationMs ?? 0 } : {}),
    ...(e2eReady ? { e2eReady: 1 } : {}),
  });
};

export type ReticulumDirectPublishFailureCode =
  /** The message would be sealed but the peer's key isn't known yet. */
  | 'peer_key_unknown'
  /** Over the engine's 32 KiB, envelope included. */
  | 'too_large'
  /** Whether the conversation encrypts couldn't be read: nothing sent. */
  | 'e2e_state_unavailable'
  /** The conversation key couldn't be made: nothing sent. */
  | 'e2e_key_failed'
  /** The engine refused a plain event in a conversation that encrypts. */
  | 'e2e_required';

/** A signed message as the engine gets it, and this device's own copy. */
export type SignedDirectMessage = {
  event: ReticulumDmEvent;
  optimisticEvent: ReticulumDmEvent;
  sealed: boolean;
};

export type ReticulumDirectPublishResult = {
  success: boolean;
  error?: string;
  eventId?: string;
  code?: ReticulumDirectPublishFailureCode;
  /** getReticulumDmKey's code when `code` is e2e_key_failed. */
  keyFailure?: string;
};

const publishFailure = (
  code: ReticulumDirectPublishFailureCode,
  keyFailure?: string
): ReticulumDirectPublishResult => ({
  success: false,
  error: code,
  code,
  ...(keyFailure ? { keyFailure } : {}),
});

/**
 * The conversation key for sealing, from the peer keys to try in order
 * (the caller's, then the one on the peer's stored DMs, then
 * `resolvePeerPublicKey`). A key that doesn't belong to the peer's address is
 * skipped; any other failure stops.
 */
const conversationKeyForSealing = async (
  account: string,
  peerAddress: string,
  conversationId: string,
  peerPublicKeys: string[],
  resolvePeerPublicKey?: () => Promise<string | null | undefined>
): Promise<
  | { ok: true; key: Uint8Array }
  | { ok: false; code: 'peer_key_unknown' | 'e2e_key_failed'; reason?: string }
> => {
  const tried = new Set<string>();
  let reason = '';
  let resolved = false;
  for (let index = 0; ; index += 1) {
    let peerPublicKey = peerPublicKeys[index];
    if (peerPublicKey === undefined) {
      // Asked only when the known keys are used up (it may ask Core).
      if (resolved || typeof resolvePeerPublicKey !== 'function') break;
      resolved = true;
      try {
        peerPublicKey = String((await resolvePeerPublicKey()) || '').trim();
      } catch {
        peerPublicKey = '';
      }
    }
    if (!peerPublicKey || tried.has(peerPublicKey)) continue;
    tried.add(peerPublicKey);
    const result = await getReticulumDmKey({
      account,
      peerAddress,
      peerPublicKey,
    });
    if (result.ok === true) {
      if (
        result.account !== account ||
        result.conversationId !== conversationId
      ) {
        result.key.fill(0);
        return { ok: false, code: 'e2e_key_failed', reason: 'mismatch' };
      }
      return { ok: true, key: result.key };
    }
    reason = (result as { code?: string }).code || 'error';
    if (reason !== 'bad_peer_key') break;
  }
  // No key at all: nothing is sent. A key that isn't the peer's, or any
  // other failure, is an error: never plain instead.
  return reason
    ? { ok: false, code: 'e2e_key_failed', reason }
    : { ok: false, code: 'peer_key_unknown' };
};

/**
 * Whether a plain DM may say `"e2eReady": 1`: once it is sent, a peer's Hub
 * seals every later event of the conversation (for good, once one is
 * sealed), so it is said only while this device holds the conversation key
 * and has handed it to the chat engine, which opens what the peer seals.
 * The key is derived here from a peer key already known (the caller's, or
 * the one on the peer's stored DMs); Core isn't asked for a plain message.
 */
const reticulumDmE2eReady = async (
  account: string,
  peerAddress: string,
  conversationId: string,
  peerPublicKeys: string[]
): Promise<boolean> => {
  if (hasReticulumDmKeyInMain(account, conversationId)) return true;
  if (hasReticulumDmKey(account, conversationId)) {
    // Cached here, but the engine started again or refused it: only once
    // it holds the key again.
    await resendReticulumDmKeysToMain(account);
    return hasReticulumDmKeyInMain(account, conversationId);
  }
  for (const peerPublicKey of peerPublicKeys) {
    const result = await getReticulumDmKey({
      account,
      peerAddress,
      peerPublicKey,
    });
    if (result.ok === true) {
      result.key.fill(0);
      return (
        result.account === account && result.conversationId === conversationId
      );
    }
    if ((result as { code?: string }).code !== 'bad_peer_key') return false;
  }
  return false;
};

/**
 * The bytes the engine counts for a DM payload (envelope included when
 * sealed), against RETICULUM_DM_PAYLOAD_MAX_BYTES.
 */
export const reticulumDirectWireBytes = ({
  chatReference,
  messageText,
  otherData,
  eventType,
  expiryDurationMs,
  sealed,
}: {
  chatReference?: string;
  messageText: string;
  otherData?: Record<string, unknown>;
  eventType: ReticulumDmEventType;
  expiryDurationMs: number | null | undefined;
  sealed: boolean;
}): number => {
  const plainBytes = utf8ByteLength(
    buildReticulumDirectPayload({
      chatReference,
      messageText,
      otherData,
      eventType,
      expiryDurationMs,
      e2eReady: !sealed,
    })
  );
  return sealed
    ? envelopeBytes(plainBytes, {
        scope: 'd',
        ...(eventType === 'message'
          ? { expiryDurationMs: expiryDurationMs ?? 0 }
          : {}),
      })
    : plainBytes;
};

export const reticulumDmEventToChatMessage = (event: ReticulumDmEvent) => {
  // The engine opens end-to-end envelopes; one that isn't open shows no text.
  const payloadText = reticulumDirectPayloadText(event);
  const payload = payloadText === null ? {} : parsePayload(payloadText);
  const payloadState = reticulumPayloadState(event, event.payload);
  const otherData =
    payload.otherData && typeof payload.otherData === 'object'
      ? payload.otherData
      : {};
  const senderName =
    event.senderName?.trim() ||
    event.authorPrimaryName?.trim() ||
    event.senderAddress;
  return mergeReticulumPayloadWithVerifiedEnvelope(otherData, {
    id: event.eventId,
    eventId: event.eventId,
    signature: event.eventId,
    conversationId: event.conversationId,
    eventType: event.eventType,
    chatReference: event.targetEventId || payload.chatReference,
    repliedTo: event.replyToEventId || otherData.repliedTo,
    targetEventId: event.targetEventId,
    replyToEventId: event.replyToEventId,
    timestamp: event.timestamp,
    sender: event.senderAddress,
    senderAddress: event.senderAddress,
    senderName,
    authorPrimaryName: event.authorPrimaryName,
    recipientAddress: event.recipientAddress,
    senderPublicKey: event.senderPublicKey,
    senderStreamId: event.senderStreamId,
    senderSeq: event.senderSeq,
    text: payload.messageText || '',
    message: payload.messageText || '',
    messageText: payload.messageText || '',
    unread: false,
    reticulumChat: true,
    reticulumDirect: true,
    // A copy of our own message written on another device has no delivery
    // this device knows about. Older builds marked such copies 'sent' when
    // serving them, which showed a delivered tick here; show nothing.
    reticulumDeliveryStatus:
      event.localOwnEvent === false && event.localDeliveryStatus === 'sent'
        ? 'received'
        : event.localDeliveryStatus,
    reticulumDeliveryUpdatedAt: event.localDeliveryUpdatedAt,
    reticulumOwnDeviceCopiedAt: event.localOwnDeviceCopiedAt,
    ...reticulumPostDeliveryItemFields(event),
    reticulumPayloadState: payloadState,
    reticulumPayloadPending:
      payloadState === 'waiting_key' || payloadState === 'unreadable'
        ? payloadState
        : undefined,
    expiresAt:
      event.expiresAt == null || !Number.isFinite(Number(event.expiresAt))
        ? null
        : Number(event.expiresAt),
  });
};

export const projectReticulumDmEvents = (events: ReticulumDmEvent[]) => {
  const ordered = [...events].sort(
    (a, b) => a.timestamp - b.timestamp || a.eventId.localeCompare(b.eventId)
  );
  const originalMessages = new Map(
    ordered
      .filter((event) => event.eventType === 'message')
      .map((event) => [event.eventId, event])
  );
  const chatReferences: Record<string, ReticulumDmChatReference> = {};

  for (const event of ordered) {
    if (event.eventType === 'message' || !event.targetEventId) continue;
    const target = originalMessages.get(event.targetEventId);
    if (!target || target.conversationId !== event.conversationId) continue;
    const reference = (chatReferences[event.targetEventId] ||= {});

    if (event.eventType === 'edit' || event.eventType === 'delete') {
      if (target.senderAddress !== event.senderAddress) continue;
      if (event.eventType === 'delete') {
        reference.deleted = true;
        continue;
      }
      // An edit still sealed for its key leaves the message as it was.
      if (reticulumDirectPayloadText(event) === null) continue;
      reference.edit = reticulumDmEventToChatMessage(event);
      reference.editTimes = mergeEditTimes(
        reference.editTimes,
        event.timestamp
      );
      continue;
    }

    if (
      event.eventType !== 'reaction_add' &&
      event.eventType !== 'reaction_remove'
    ) {
      continue;
    }
    const reactionEvent = reticulumDmEventToChatMessage(event);
    const reaction = String(reactionEvent?.content || '').trim();
    if (!reaction) continue;
    const reactions = (reference.reactions ||= {});
    const current = reactions[reaction] || [];
    const withoutSender = current.filter(
      (item) => item.sender !== event.senderAddress
    );
    if (event.eventType === 'reaction_add') {
      withoutSender.push(reactionEvent);
    }
    if (withoutSender.length > 0) reactions[reaction] = withoutSender;
    else delete reactions[reaction];
  }

  // Each message shows its own stored delivery state. A later 'sent' event
  // says nothing about an earlier pending one: the engine marks every event
  // a delivered page carried, so one left pending was not on that page (it
  // was older than the window a page re-serves, or past the page's cap), or
  // only the newer one was proven (the recipient's notify names its newest).
  const messages: Array<ReturnType<typeof reticulumDmEventToChatMessage>> = [];
  ordered.forEach((event) => {
    if (
      event.eventType !== 'message' ||
      chatReferences[event.eventId]?.deleted === true
    ) {
      return;
    }
    messages.push(reticulumDmEventToChatMessage(event));
  });
  return { messages, chatReferences };
};

/** Names seen in an earlier chat need no new lookup. */
const rememberKnownNames = (
  addresses: readonly string[],
  primaryNameCache: Map<string, string>
) => {
  for (const address of addresses) {
    if (primaryNameCache.has(address)) continue;
    const known = readWarmName(address);
    if (known) primaryNameCache.set(address, known);
  }
};

/**
 * The names already known, put on at once (no lookup), and whether any
 * sender still needs one looked up.
 */
const withKnownDirectNames = (
  events: ReticulumDmEvent[],
  primaryNameCache: Map<string, string>
): { events: ReticulumDmEvent[]; missing: boolean } => {
  const addresses = Array.from(
    new Set(
      events
        .map((event) => event.senderAddress)
        .filter(
          (address): address is string =>
            typeof address === 'string' && !!address
        )
    )
  );
  rememberKnownNames(addresses, primaryNameCache);
  return {
    events: events.map((event) => {
      const primaryName =
        primaryNameCache.get(event.senderAddress)?.trim() || '';
      if (!primaryName || event.authorPrimaryName === primaryName) {
        return event;
      }
      return {
        ...event,
        authorPrimaryName: primaryName,
        senderName: event.senderName?.trim() || primaryName,
      };
    }),
    missing: addresses.some((address) => !primaryNameCache.has(address)),
  };
};

const addPrimaryNamesToDirectEvents = async (
  events: ReticulumDmEvent[],
  primaryNameCache: Map<string, string>
): Promise<ReticulumDmEvent[]> => {
  const addresses = Array.from(
    new Set(
      events
        .map((event) => event.senderAddress)
        .filter(
          (address): address is string =>
            typeof address === 'string' && !!address
        )
    )
  );
  if (addresses.length === 0) return events;

  rememberKnownNames(addresses, primaryNameCache);
  const missingAddresses = addresses.filter(
    (address) => !primaryNameCache.has(address)
  );

  if (missingAddresses.length > 0) {
    try {
      const primaryNames = await getPrimaryNamesForAddresses(missingAddresses);
      for (const address of missingAddresses) {
        const primaryName = primaryNames[address]?.trim() || '';
        primaryNameCache.set(address, primaryName);
        if (primaryName) writeWarmName(address, primaryName);
      }
    } catch (error) {
      console.error(
        '[useReticulumDirectChat] Failed to resolve primary names:',
        error
      );
    }
  }

  return events.map((event) => {
    const primaryName = primaryNameCache.get(event.senderAddress)?.trim() || '';
    if (!primaryName) return event;
    return {
      ...event,
      authorPrimaryName: primaryName,
      senderName: event.senderName?.trim() || primaryName,
    };
  });
};

/**
 * Delivery only moves forward (pending -> sent, then an own-device copy
 * stays recorded). A stale copy of an event (an older emit, a cached history
 * page, the optimistic row) must not walk the UI state back.
 */
const keepDeliveryProgress = (
  existing: ReticulumDmEvent | undefined,
  incoming: ReticulumDmEvent
): ReticulumDmEvent => {
  if (!existing) return incoming;
  let next = incoming;
  if (
    existing.localDeliveryStatus === 'sent' &&
    incoming.localDeliveryStatus === 'pending'
  ) {
    next = {
      ...next,
      localDeliveryStatus: 'sent',
      localDeliveryUpdatedAt: existing.localDeliveryUpdatedAt,
    };
  }
  if (existing.localOwnDeviceCopiedAt && !incoming.localOwnDeviceCopiedAt) {
    next = { ...next, localOwnDeviceCopiedAt: existing.localOwnDeviceCopiedAt };
  }
  // Saved Messages delivery (GO): the optimistic row has none of it, and a
  // cached or older copy may lack the own-device fetch seen since.
  for (const field of [
    'localPostDeliverySince',
    'localPostOwnDeviceAt',
    'localPostMemberAt',
  ] as const) {
    if (existing[field] && !incoming[field]) {
      next = { ...next, [field]: existing[field] };
    }
  }
  if (
    existing.localOwnEvent !== undefined &&
    incoming.localOwnEvent === undefined
  ) {
    next = { ...next, localOwnEvent: existing.localOwnEvent };
  }
  return next;
};

const sameFields = (left: object, right: object) => {
  if (left === right) return true;
  const leftKeys = Object.keys(left);
  if (leftKeys.length !== Object.keys(right).length) return false;
  return leftKeys.every(
    (key) =>
      Object.prototype.hasOwnProperty.call(right, key) &&
      Object.is(
        (left as Record<string, unknown>)[key],
        (right as Record<string, unknown>)[key]
      )
  );
};

/**
 * `previous` itself when `next` holds the same events with the same fields:
 * a re-read that changed nothing does not draw the whole conversation again.
 */
export const keepIfSame = (
  previous: ReticulumDmEvent[],
  next: ReticulumDmEvent[]
) =>
  previous.length === next.length &&
  previous.every((event, index) => sameFields(event, next[index]))
    ? previous
    : next;

export const mergeEvents = (
  prev: ReticulumDmEvent[],
  incoming: ReticulumDmEvent[]
) => {
  const byId = new Map(prev.map((event) => [event.eventId, event]));
  for (const event of incoming) {
    byId.set(
      event.eventId,
      keepDeliveryProgress(byId.get(event.eventId), event)
    );
  }
  return [...byId.values()].sort(
    (a, b) => a.timestamp - b.timestamp || a.eventId.localeCompare(b.eventId)
  );
};

/**
 * The chats on screen, each told when a message did not go out after all: a
 * DM left and opened again while it was being sent shows it from the copy.
 */
const unsentListeners = new Set<(eventId: string) => void>();

/**
 * How far back the history of one DM (`key`) has been read: the oldest event
 * read so far, and whether the engine may hold older ones.
 */
type DirectHistoryStart = {
  key: string;
  timestamp: number;
  eventId: string;
  hasOlder: boolean;
};

/** Where a read of the newest events begins (they come oldest first). */
const startOfLatestHistory = (
  key: string,
  events: readonly ReticulumDmEvent[]
): DirectHistoryStart | null =>
  events.length > 0
    ? {
        key,
        timestamp: events[0].timestamp,
        eventId: events[0].eventId,
        hasOlder:
          events.length >= RETICULUM_DIRECT_HISTORY_LIMIT &&
          typeof window.reticulumChat?.getDirectHistoryBefore === 'function',
      }
    : null;

/** The engine's order: event ids by their characters, not by language. */
const isBeforeDirectEvent = (
  left: Pick<ReticulumDmEvent, 'timestamp' | 'eventId'>,
  right: Pick<ReticulumDmEvent, 'timestamp' | 'eventId'>
) =>
  left.timestamp < right.timestamp ||
  (left.timestamp === right.timestamp && left.eventId < right.eventId);

/**
 * Without what is older than the newest part, which is read again when the
 * reader gets there. A history that fits in one read has nothing older.
 */
const fromLatestHistory = (
  events: ReticulumDmEvent[],
  start: DirectHistoryStart | null
) =>
  start?.hasOlder
    ? events.filter((event) => !isBeforeDirectEvent(event, start))
    : events;

/** Whether `older` adds a message to `loaded` that will show. */
const bringsDirectMessage = (
  older: readonly ReticulumDmEvent[],
  loaded: readonly ReticulumDmEvent[]
) => {
  const loadedIds = new Set(loaded.map((event) => event.eventId));
  const deletedIds = new Set(
    [...loaded, ...older]
      .filter((event) => event.eventType === 'delete')
      .map((event) => event.targetEventId)
  );
  return older.some(
    (event) =>
      event.eventType === 'message' &&
      !loadedIds.has(event.eventId) &&
      !deletedIds.has(event.eventId)
  );
};

export function useReticulumDirectChat(
  myAddress?: string,
  peerAddress?: string
) {
  // Reticulum chat known to be on: no wait for the settings, and a copy of
  // this chat from earlier (or the warm-up) shows on the first render.
  const [enabled, setEnabled] = useState(
    () => getKnownReticulumChatEnabled() === true
  );
  const [warmStart] = useState(() =>
    getKnownReticulumChatEnabled() === true && myAddress && peerAddress
      ? readWarmDirectHistory<ReticulumDmEvent>(myAddress, peerAddress)
      : null
  );
  const [events, setEvents] = useState<ReticulumDmEvent[]>(
    () => warmStart ?? []
  );
  const eventsRef = useRef(events);
  eventsRef.current = events;
  /** The chat the subscription below last ran for (refs outlive a parked <Activity>). */
  const lastRunKeyRef = useRef<string | null>(null);
  const [loadedInitialHistoryKey, setLoadedInitialHistoryKey] = useState(() =>
    warmStart ? `${myAddress}:${peerAddress}` : ''
  );
  // The DM whose history is on screen, for the copy kept when a message is
  // sent (a DM whose history never loaded must not get a partial copy).
  const loadedInitialHistoryKeyRef = useRef(loadedInitialHistoryKey);
  loadedInitialHistoryKeyRef.current = loadedInitialHistoryKey;
  // Only reads move it: an event that comes in live can be older than stored
  // ones that were not read yet.
  const [historyStart, setHistoryStartState] = useState(() =>
    warmStart
      ? startOfLatestHistory(`${myAddress}:${peerAddress}`, warmStart)
      : null
  );
  const historyStartRef = useRef(historyStart);
  const setHistoryStart = useCallback((next: DirectHistoryStart | null) => {
    const current = historyStartRef.current;
    if (current === next || (current && next && sameFields(current, next))) {
      return;
    }
    historyStartRef.current = next;
    setHistoryStartState(next);
  }, []);
  // Whether this showing of the chat has read its history (not just a copy).
  const historyReadRef = useRef(false);
  const loadingOlderGenerationRef = useRef(-1);
  // Until a page is on screen the reader is still at the old top, where every
  // move of the finger asks for the next one.
  const olderPageDrawnRef = useRef(true);
  useEffect(() => {
    olderPageDrawnRef.current = true;
  }, [events]);
  const [typingUsers, setTypingUsers] = useState<Set<string>>(new Set());
  const pendingRef = useRef<ReticulumDmEvent[]>([]);
  const batchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastSenderSeqRef = useRef(0);
  const senderStreamIdRef = useRef('');
  const primaryNameCacheRef = useRef<Map<string, string>>(new Map());
  const activeConversationGenerationRef = useRef(0);
  const visibilityRevisionRef = useRef(0);

  const dropUnsentEvent = useCallback((eventId: string) => {
    setEvents((prev) =>
      prev.some((existing) => existing.eventId === eventId)
        ? prev.filter((existing) => existing.eventId !== eventId)
        : prev
    );
  }, []);
  useEffect(() => {
    unsentListeners.add(dropUnsentEvent);
    return () => {
      unsentListeners.delete(dropUnsentEvent);
    };
  }, [dropUnsentEvent]);

  const valid = Boolean(myAddress && peerAddress);
  const activeHistoryKey = valid ? `${myAddress}:${peerAddress}` : '';
  // `events` can hold another DM's events: GO merges a DM's history into
  // what the list already held (only a warm copy replaces it), so the DM open
  // before, a message sent there that finished sending after the switch, or
  // a live message of a DM that was left before its history came in can
  // stay in it. Show and count only this DM's.
  const conversationEvents = useMemo(
    () =>
      valid
        ? events.filter((event) =>
            isReticulumDmEventBetween(event, myAddress, peerAddress)
          )
        : [],
    [events, myAddress, peerAddress, valid]
  );
  const projection = useMemo(
    () => projectReticulumDmEvents(conversationEvents),
    [conversationEvents]
  );
  // Whether this conversation encrypts: it held a DM envelope (then it
  // always does), here or as the engine knows it.
  const conversationHoldsEnvelope = useMemo(
    () => conversationEvents.some(isReticulumDmEnvelopeEvent),
    [conversationEvents]
  );
  const [e2eState, setE2eState] = useState<ReticulumDirectE2eState | null>(
    null
  );
  const e2eStateKeyRef = useRef('');
  // The engine's answer for this conversation, read again as its events
  // change (a peer's newer DM can make it ready, an envelope makes it
  // encrypt).
  const conversationEventCount = conversationEvents.length;
  const lastConversationEventId =
    conversationEvents[conversationEventCount - 1]?.eventId || '';
  useEffect(() => {
    if (!enabled || !valid || !myAddress || !peerAddress) {
      e2eStateKeyRef.current = '';
      setE2eState(null);
      return;
    }
    const key = `${myAddress}:${peerAddress}`;
    if (e2eStateKeyRef.current !== key) {
      e2eStateKeyRef.current = key;
      setE2eState(null);
    }
    let cancelled = false;
    void readReticulumDirectE2eState(myAddress, peerAddress).then((state) => {
      if (cancelled || e2eStateKeyRef.current !== key || !state) return;
      setE2eState((current) =>
        // Encrypted is for good: an older answer never takes it back.
        current?.encrypted && current.conversationId === state.conversationId
          ? { ...state, encrypted: true }
          : state
      );
    });
    return () => {
      cancelled = true;
    };
  }, [
    enabled,
    valid,
    myAddress,
    peerAddress,
    conversationEventCount,
    lastConversationEventId,
  ]);
  // An encrypted conversation gets its key when it is opened, so the engine
  // can open its envelopes (the DM list derives keys only for the
  // conversations whose peer key it finds). Asked again only when the lock,
  // the account, the conversation or the engine's peer key changes: keys are
  // dropped on lock and account change. The peer key is the engine's, from
  // the peer's stored events: the node is asked nothing.
  const locked = useAtomValue(appLockedAtom);
  const jotaiStore = useStore();
  const e2eEncrypted = e2eState?.encrypted === true;
  const e2eConversationId = e2eState?.conversationId || '';
  const e2ePeerPublicKey = e2eState?.peerPublicKey?.trim() || '';
  useEffect(() => {
    if (locked || !enabled || !valid || !myAddress || !peerAddress) return;
    if (!e2eEncrypted || !e2eConversationId || !e2ePeerPublicKey) return;
    let cancelled = false;
    void (async () => {
      const conversationId = await conversationIdFor(myAddress, peerAddress);
      // Closed, locked or another conversation meanwhile: not asked for.
      if (cancelled || conversationId !== e2eConversationId) return;
      const result = await getReticulumDmKey({
        account: myAddress,
        peerAddress,
        peerPublicKey: e2ePeerPublicKey,
      });
      // Only the engine needs it; a failure shows nothing (sending handles
      // its own).
      if (result.ok === true) result.key.fill(0);
    })();
    return () => {
      cancelled = true;
    };
  }, [
    locked,
    enabled,
    valid,
    myAddress,
    peerAddress,
    e2eEncrypted,
    e2eConversationId,
    e2ePeerPublicKey,
  ]);
  /**
   * The next event here is sealed. Worked out when the state changes, not on
   * every render; publish decides from the state it reads at that moment.
   */
  const e2eSealsNext = useMemo(
    () =>
      e2eState
        ? shouldSealReticulumDirectEvent(
            qchatE2eDmSend as QchatE2eDmSendMode,
            e2eState,
            Date.now()
          )
        : false,
    [e2eState]
  );
  // Plain messages get the "Not encrypted" mark where the conversation
  // encrypts.
  const conversationEncrypts =
    valid && (conversationHoldsEnvelope || e2eSealsNext);
  const messages = useMemo(
    () =>
      projection.messages.map(
        (message): ReticulumDmChatMessage => ({
          ...message,
          // A plain message in a conversation that encrypts gets the
          // "Not encrypted" mark; set here, after the payload's own fields.
          reticulumNotEncrypted:
            conversationEncrypts && message.reticulumPayloadState === 'plain',
        })
      ),
    [projection.messages, conversationEncrypts]
  );
  // An edit that is shown in place of its message carries its own mark: a
  // plain edit of a sealed message is marked, a sealed edit of a plain one
  // isn't.
  const chatReferences = useMemo(() => {
    const references: typeof projection.chatReferences = {};
    for (const [id, reference] of Object.entries(projection.chatReferences)) {
      references[id] = reference.edit
        ? {
            ...reference,
            edit: {
              ...reference.edit,
              reticulumNotEncrypted:
                conversationEncrypts &&
                reference.edit.reticulumPayloadState === 'plain',
            },
          }
        : reference;
    }
    return references;
  }, [projection.chatReferences, conversationEncrypts]);

  const flushPending = useCallback(() => {
    const pending = pendingRef.current;
    pendingRef.current = [];
    if (batchTimerRef.current) {
      clearTimeout(batchTimerRef.current);
      batchTimerRef.current = null;
    }
    if (pending.length === 0) return;
    const generation = activeConversationGenerationRef.current;
    const visibilityRevision = visibilityRevisionRef.current;
    void addPrimaryNamesToDirectEvents(
      pending,
      primaryNameCacheRef.current
    ).then((enriched) => {
      if (
        activeConversationGenerationRef.current !== generation ||
        visibilityRevisionRef.current !== visibilityRevision
      ) {
        return;
      }
      setEvents((prev) => mergeEvents(prev, enriched));
    });
  }, []);

  const { catchingUp, noteArrival, stopCatchingUp } = useCatchingUp();
  const enqueue = useCallback(
    (event: ReticulumDmEvent) => {
      // One that is here already comes again when it was delivered or opened.
      const isCatchingUp = noteArrival(
        event.timestamp,
        event.senderAddress,
        () =>
          !(event.timestamp < eventsRef.current[0]?.timestamp) &&
          ![...eventsRef.current, ...pendingRef.current].some(
            (known) => known.eventId === event.eventId
          )
      );
      pendingRef.current.push(event);
      if (batchTimerRef.current) return;
      batchTimerRef.current = setTimeout(
        flushPending,
        isCatchingUp ? CATCH_UP_GATHER_MS : RETICULUM_DIRECT_EVENT_BATCH_MS
      );
    },
    [flushPending, noteArrival]
  );

  useEffect(() => {
    let cancelled = false;
    void (async () => {
      const value = await window.reticulumChat?.isEnabled?.();
      setKnownReticulumChatEnabled(value === true);
      if (cancelled) return;
      const nextEnabled = value === true;
      setEnabled(nextEnabled);
      if (nextEnabled && myAddress) {
        void window.reticulumChat?.setLocalDmAddresses?.([myAddress]);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [myAddress]);

  useEffect(() => {
    if (!enabled || !valid || !myAddress || !peerAddress) {
      lastRunKeyRef.current = null;
      if (!valid) {
        activeConversationGenerationRef.current += 1;
        setEvents([]);
        setLoadedInitialHistoryKey('');
        setTypingUsers(new Set());
      }
      return;
    }
    const cacheKey = `${myAddress}:${peerAddress}`;
    // On screen: the warm-up waits (see markWarmChatOpen).
    const closeWarmChat = markWarmChatOpen(warmDirectChatKey(peerAddress));
    // A current copy shows at once (on mount the first render has it).
    const cached = readWarmDirectHistory<ReticulumDmEvent>(
      myAddress,
      peerAddress
    );
    // Newer events than in the copy: what the list still holds of this chat
    // stays until they are read. Either way only the newest part, a page
    // further up is loaded again when the reader gets there.
    const kept =
      cached ??
      eventsRef.current
        .filter((event) =>
          isReticulumDmEventBetween(event, myAddress, peerAddress)
        )
        .slice(-RETICULUM_DIRECT_HISTORY_LIMIT);
    // Shown again by the <Activity> it is parked in: these are the very
    // events still on screen, and publishing them again drew the whole
    // conversation anew.
    const reshown =
      lastRunKeyRef.current === cacheKey &&
      kept.length > 0 &&
      kept.length === eventsRef.current.length &&
      kept.every((event, index) => event === eventsRef.current[index]);
    lastRunKeyRef.current = cacheKey;
    let historyShown = false;
    if (!reshown) {
      setHistoryStart(startOfLatestHistory(cacheKey, kept));
      if (kept.length > 0) setEvents(kept);
    }
    if (cached?.length) {
      setLoadedInitialHistoryKey(cacheKey);
      historyShown = true;
    }
    // Blocked while this chat was parked, where it doesn't hear of it: their
    // messages go, as they do from an open chat.
    if (jotaiStore.get(blockedAddressesAtom)[peerAddress]) {
      setEvents((previous) =>
        previous.some((event) => event.senderAddress === peerAddress)
          ? previous.filter((event) => event.senderAddress !== peerAddress)
          : previous
      );
    }
    const generation = activeConversationGenerationRef.current + 1;
    activeConversationGenerationRef.current = generation;
    let cancelled = false;
    let currentConversationId = '';
    const currentConversationIdPromise = conversationIdFor(
      myAddress,
      peerAddress
    ).then((conversationId) => {
      if (!cancelled) currentConversationId = conversationId;
      return conversationId;
    });
    // The first read counts, whatever was kept: what is older than it goes, so
    // that nothing is missing in between. A later one leaves the pages loaded
    // further up as they are.
    historyReadRef.current = false;
    const mergeLatestHistory = (
      history: ReticulumDmEvent[],
      merge: (previous: ReticulumDmEvent[]) => ReticulumDmEvent[]
    ) => {
      const start = startOfLatestHistory(cacheKey, history);
      const current = historyStartRef.current;
      const first = !historyReadRef.current;
      historyReadRef.current = true;
      if (
        first ||
        !start?.hasOlder ||
        current?.key !== cacheKey ||
        !isBeforeDirectEvent(current, start)
      ) {
        setHistoryStart(start);
      }
      setEvents((previous) =>
        keepIfSame(
          previous,
          merge(first ? fromLatestHistory(previous, start) : previous)
        )
      );
    };
    const refreshHistory = (reconcileExpiry = false, attempt = 0) => {
      const expectedVisibilityRevision = visibilityRevisionRef.current;
      const stillCurrent = () =>
        !cancelled &&
        activeConversationGenerationRef.current === generation &&
        visibilityRevisionRef.current === expectedVisibilityRevision;
      return window.reticulumChat
        ?.getDirectHistory?.(
          myAddress,
          peerAddress,
          RETICULUM_DIRECT_HISTORY_LIMIT
        )
        ?.then((history) => {
          if (cancelled || !Array.isArray(history)) return;
          if (!stillCurrent()) return;
          // The messages show now, with the names already known; names
          // still to look up (the Qortal node) follow without holding
          // them back.
          const named = withKnownDirectNames(
            history as ReticulumDmEvent[],
            primaryNameCacheRef.current
          );
          const ownStream = named.events.find(
            (event) => event.senderAddress === myAddress && event.senderStreamId
          )?.senderStreamId;
          if (ownStream) senderStreamIdRef.current = ownStream;
          if (reconcileExpiry) {
            const now = Date.now();
            mergeLatestHistory(named.events, (previous) =>
              mergeEvents(
                named.events,
                previous.filter(
                  (event) => event.expiresAt == null || event.expiresAt > now
                )
              )
            );
          } else {
            mergeLatestHistory(named.events, (previous) =>
              mergeEvents(previous, named.events)
            );
          }
          writeWarmDirectHistory(myAddress, peerAddress, named.events);
          setLoadedInitialHistoryKey(`${myAddress}:${peerAddress}`);
          historyShown = true;
          if (!named.missing) return;
          void addPrimaryNamesToDirectEvents(
            named.events,
            primaryNameCacheRef.current
          ).then((enriched) => {
            if (!stillCurrent()) return;
            setEvents((previous) =>
              keepIfSame(previous, mergeEvents(previous, enriched))
            );
          });
        })
        .catch((error) => {
          const timedOut = String(error?.message || error).includes(
            'timed out'
          );
          if (
            timedOut &&
            attempt < 2 &&
            !cancelled &&
            activeConversationGenerationRef.current === generation &&
            visibilityRevisionRef.current === expectedVisibilityRevision
          ) {
            return refreshHistory(reconcileExpiry, attempt + 1);
          }
          if (
            !cancelled &&
            !timedOut &&
            activeConversationGenerationRef.current === generation &&
            visibilityRevisionRef.current === expectedVisibilityRevision
          ) {
            setLoadedInitialHistoryKey('');
          }
        });
    };
    void refreshHistory();
    // Coming back re-reads the history, and its answer re-renders the open
    // chat: after the first frame back, and not at all if GO left again.
    let resumeRefreshCancel: (() => void) | null = null;
    const onVisible = () => {
      resumeRefreshCancel?.();
      resumeRefreshCancel = null;
      if (document.visibilityState !== 'visible' || cancelled) return;
      resumeRefreshCancel = afterNextPaint(
        () => {
          resumeRefreshCancel = null;
          if (!cancelled) void refreshHistory(true);
        },
        { onlyIfVisible: true }
      );
    };
    document.addEventListener('visibilitychange', onVisible);
    const off = window.reticulumChat?.onDirectEvent?.(({ event }) => {
      const candidate = event as ReticulumDmEvent;
      if (!candidate) return;
      const applyEvent = (conversationId: string) => {
        if (
          cancelled ||
          activeConversationGenerationRef.current !== generation ||
          !isReticulumDmEventForConversation(
            candidate,
            conversationId,
            myAddress,
            peerAddress
          )
        ) {
          return;
        }
        enqueue(candidate);
      };
      if (currentConversationId) {
        applyEvent(currentConversationId);
        return;
      }
      void currentConversationIdPromise.then(applyEvent);
    });
    const offTyping = window.reticulumChat?.onDirectTyping?.((payload) => {
      if (!payload || typeof payload !== 'object') return;
      const applyTyping = (conversationId: string) => {
        if (cancelled) return;
        if (payload.conversationId !== conversationId) return;
        if (payload.authorAddress === myAddress) return;
        if (payload.authorAddress !== peerAddress) return;
        setTypingUsers((prev) => {
          const next = new Set(prev);
          if (payload.active) next.add(payload.authorAddress);
          else next.delete(payload.authorAddress);
          return next;
        });
      };
      if (currentConversationId) {
        applyTyping(currentConversationId);
        return;
      }
      void currentConversationIdPromise.then((conversationId) => {
        applyTyping(conversationId);
      });
    });
    const offSilence = window.reticulumChat?.onSilenceChanged?.((payload) => {
      if (
        payload.scopeType !== 'dm' ||
        payload.ownerAddress !== myAddress ||
        payload.targetAddress !== peerAddress
      ) {
        return;
      }
      const silenceVisibilityRevision = visibilityRevisionRef.current + 1;
      visibilityRevisionRef.current = silenceVisibilityRevision;
      if (payload.active) {
        pendingRef.current = pendingRef.current.filter(
          (event) => event.senderAddress !== peerAddress
        );
        setEvents((previous) =>
          previous.filter((event) => event.senderAddress !== peerAddress)
        );
        setTypingUsers((prev) => {
          if (!prev.has(peerAddress)) return prev;
          const next = new Set(prev);
          next.delete(peerAddress);
          return next;
        });
      }
      void window.reticulumChat
        ?.getDirectHistory?.(myAddress, peerAddress, 200)
        ?.then((history) => {
          if (
            cancelled ||
            activeConversationGenerationRef.current !== generation ||
            visibilityRevisionRef.current !== silenceVisibilityRevision ||
            !Array.isArray(history)
          ) {
            return;
          }
          void addPrimaryNamesToDirectEvents(
            history as ReticulumDmEvent[],
            primaryNameCacheRef.current
          ).then((enriched) => {
            if (
              !cancelled &&
              activeConversationGenerationRef.current === generation &&
              visibilityRevisionRef.current === silenceVisibilityRevision
            ) {
              // The pages further up were read before the change: they are
              // read again when the reader gets there.
              const start = startOfLatestHistory(cacheKey, enriched);
              historyReadRef.current = true;
              setHistoryStart(start);
              setEvents((previous) =>
                mergeEvents(fromLatestHistory(previous, start), enriched)
              );
            }
          });
        })
        .catch((error) => {
          console.warn(
            '[useReticulumDirectChat] Failed to refresh after silence change:',
            error
          );
        });
    });
    const offSummary = window.reticulumChat?.onDirectSummaryChanged?.(
      (payload) => {
        if (payload.reason !== 'expiry') return;
        const applyExpiry = (conversationId: string) => {
          if (!cancelled && payload.conversationId === conversationId) {
            void refreshHistory(true);
          }
        };
        if (currentConversationId) applyExpiry(currentConversationId);
        else void currentConversationIdPromise.then(applyExpiry);
      }
    );
    return () => {
      cancelled = true;
      stopCatchingUp();
      closeWarmChat();
      // Kept for the next time this chat opens, with what came in live (only
      // this chat's: the list can still hold another DM's late events).
      if (historyShown) {
        writeWarmDirectHistory(
          myAddress,
          peerAddress,
          eventsRef.current
            .filter((event) =>
              isReticulumDmEventBetween(event, myAddress, peerAddress)
            )
            .slice(-RETICULUM_DIRECT_HISTORY_LIMIT)
        );
      }
      document.removeEventListener('visibilitychange', onVisible);
      resumeRefreshCancel?.();
      resumeRefreshCancel = null;
      activeConversationGenerationRef.current += 1;
      off?.();
      offTyping?.();
      offSilence?.();
      offSummary?.();
      setTypingUsers(new Set());
      if (batchTimerRef.current) {
        clearTimeout(batchTimerRef.current);
        batchTimerRef.current = null;
      }
      pendingRef.current = [];
      primaryNameCacheRef.current.clear();
    };
  }, [
    enabled,
    enqueue,
    jotaiStore,
    myAddress,
    peerAddress,
    setHistoryStart,
    stopCatchingUp,
    valid,
  ]);

  const publishSigned = useCallback(
    async (
      signed: SignedDirectMessage,
      contentKey?: string
    ): Promise<ReticulumDirectPublishResult> => {
      const { event, optimisticEvent, sealed } = signed;
      const { eventId, recipientAddress: peer } = event;
      // Show the message before the publish round-trip: fanning it out over
      // Reticulum can take a while, and the sender should not be left watching
      // their own text disappear into nothing. Merging is keyed on eventId, so
      // the confirmed copy replaces this one rather than duplicating it.
      let optimisticApplied = true;
      setEvents((prev) => {
        const next = mergeEvents(prev, [optimisticEvent]);
        // Kept as this DM's copy only when its history is the one on screen:
        // a copy holding just the sent message would read as current (its
        // newest event is the DM's latest), and opening the DM again would
        // then mark older unread messages read before they show.
        if (
          myAddress &&
          peer &&
          loadedInitialHistoryKeyRef.current === `${myAddress}:${peer}`
        ) {
          writeWarmDirectHistory(
            myAddress,
            peer,
            next.filter((existing) =>
              isReticulumDmEventBetween(existing, myAddress, peer)
            )
          );
        }
        return next;
      });
      const rollbackOptimistic = () => {
        optimisticApplied = false;
        dropWarmDirectEvent(peer, eventId);
        dropUnsentEvent(eventId);
        unsentListeners.forEach((drop) => drop(eventId));
      };
      void addPrimaryNamesToDirectEvents(
        [optimisticEvent],
        primaryNameCacheRef.current
      )
        .then((enriched) => {
          if (!optimisticApplied) return;
          setEvents((prev) => mergeEvents(prev, enriched));
        })
        .catch(() => {});

      // The engine stores a message, and shows it, before it sends it out.
      let stored = false;
      const offStored = window.reticulumChat?.onDirectEvent?.((shown) => {
        const shownEvent = shown?.event as ReticulumDmEvent | undefined;
        if (shownEvent?.eventId === eventId) stored = true;
      });
      let result;
      try {
        result = await window.reticulumChat?.publishDirectEvent?.(event);
      } catch (error) {
        if (!stored) {
          if (contentKey) keepUnansweredDirectMessage(peer, contentKey, signed);
          rollbackOptimistic();
          throw error;
        }
        // Only the answer was late: the message is on its way.
        result = { success: true };
      } finally {
        offStored?.();
      }
      if (!result?.success) rollbackOptimistic();
      if (result?.success) {
        if (sealed) {
          setE2eState((current) =>
            current && current.conversationId === event.conversationId
              ? { ...current, encrypted: true }
              : current
          );
        }
        return { ...result, eventId };
      }
      // The engine refused a plain event: the conversation turned encrypted
      // after the state was read. Nothing went out.
      if (!sealed && result?.error === RETICULUM_DM_E2E_REQUIRED_ERROR) {
        return publishFailure('e2e_required');
      }
      return { success: false, error: result?.error };
    },
    [dropUnsentEvent, myAddress]
  );

  const publishOnce = useCallback(
    async ({
      chatReference,
      messageText,
      otherData,
      peerAddressOverride,
      expiryDurationMs,
      peerPublicKey,
      resolvePeerPublicKey,
      contentKey,
    }: {
      chatReference?: string;
      messageText: string;
      otherData?: Record<string, unknown>;
      peerAddressOverride?: string;
      expiryDurationMs?: number | null;
      /** The peer's public key (base58), for sealing; checked against the address. */
      peerPublicKey?: string;
      /** Asked for the peer's key only when sealing and no known key fits. */
      resolvePeerPublicKey?: () => Promise<string | null | undefined>;
      /**
       * Everything the message says. Sent again after an answer that never
       * came, the same content is the same event, so nobody gets it twice.
       */
      contentKey?: string;
    }): Promise<ReticulumDirectPublishResult> => {
      const actualPeerAddress = String(
        peerAddressOverride || peerAddress || ''
      ).trim();
      if (!enabled || !myAddress || !actualPeerAddress) {
        return { success: false, error: 'Reticulum chat is disabled' };
      }
      const unanswered = contentKey
        ? takeUnansweredDirectMessage(myAddress, actualPeerAddress, contentKey)
        : null;
      if (unanswered) return publishSigned(unanswered, contentKey);
      const conversationId = await conversationIdFor(
        myAddress,
        actualPeerAddress
      );
      const timestamp = Date.now();
      const eventId = randomDirectEventId();
      const type = String(otherData?.type || '');
      const eventType =
        type === 'edit'
          ? 'edit'
          : type === 'reaction' && otherData?.contentState === false
            ? 'reaction_remove'
            : type === 'reaction'
              ? 'reaction_add'
              : type === 'delete'
                ? 'delete'
                : 'message';
      const effectiveExpiryDurationMs =
        eventType === 'message'
          ? expiryDurationMs === null
            ? null
            : (expiryDurationMs ?? TIME_MONTHS_1_IN_MILLISECONDS)
          : undefined;
      // Whether this conversation encrypts. A failed read is never "plain":
      // a conversation that already encrypts must never get a plain event.
      // An engine without the call (an older build) has no encrypted
      // conversations: plain, as before.
      const e2eState =
        typeof window.reticulumChat?.getDirectE2eState === 'function'
          ? await readReticulumDirectE2eState(myAddress, actualPeerAddress)
          : undefined;
      if (
        e2eState === null ||
        (e2eState && e2eState.conversationId !== conversationId)
      ) {
        return publishFailure('e2e_state_unavailable');
      }
      const seal = e2eState
        ? shouldSealReticulumDirectEvent(
            qchatE2eDmSend as QchatE2eDmSendMode,
            e2eState,
            timestamp
          )
        : false;
      const knownPeerPublicKeys = Array.from(
        new Set(
          [peerPublicKey, e2eState?.peerPublicKey]
            .map((key) => String(key || '').trim())
            .filter(Boolean)
        )
      );
      const plainPayload = buildReticulumDirectPayload({
        chatReference,
        messageText,
        otherData,
        eventType,
        expiryDurationMs: effectiveExpiryDurationMs,
        e2eReady:
          !seal &&
          !!e2eState &&
          (await reticulumDmE2eReady(
            myAddress,
            actualPeerAddress,
            conversationId,
            knownPeerPublicKeys
          )),
      });
      let payload = plainPayload;
      if (seal) {
        const conversationKey = await conversationKeyForSealing(
          myAddress,
          actualPeerAddress,
          conversationId,
          knownPeerPublicKeys,
          resolvePeerPublicKey
        );
        if (conversationKey.ok === false) {
          return publishFailure(conversationKey.code, conversationKey.reason);
        }
        try {
          payload = sealPayload({
            plaintext: plainPayload,
            scope: 'd',
            key: conversationKey.key,
            info: {
              conversationId,
              eventId,
              senderAddress: myAddress,
              eventType,
            },
            // The DM's expiry stays readable, exactly as in a plain payload.
            ...(eventType === 'message'
              ? { expiryDurationMs: effectiveExpiryDurationMs ?? 0 }
              : {}),
          });
        } catch {
          return publishFailure('e2e_key_failed', 'seal');
        } finally {
          conversationKey.key.fill(0);
        }
      }
      if (utf8ByteLength(payload) > RETICULUM_DM_PAYLOAD_MAX_BYTES) {
        return publishFailure('too_large');
      }
      const payloadHash = await sha256Hex(payload);
      let senderStreamId = senderStreamIdRef.current;
      if (!senderStreamId) {
        senderStreamId =
          (await window.reticulumChat?.getDirectAuthorStreamId?.(myAddress)) ||
          '';
      }
      if (!senderStreamId) {
        throw new Error('DM author stream is unavailable');
      }
      senderStreamIdRef.current = senderStreamId;
      const existingSeqs = events
        .filter((event) => event.senderAddress === myAddress)
        .map((event) => Number(event.senderSeq || 0));
      const senderSeq = Math.max(
        lastSenderSeqRef.current + 1,
        timestamp * 1000,
        ...existingSeqs.map((seq) => seq + 1)
      );
      lastSenderSeqRef.current = senderSeq;
      const baseFields = {
        conversationId,
        eventId,
        eventType,
        payload,
        payloadHash,
        recipientAddress: actualPeerAddress,
        replyToEventId: (otherData?.repliedTo as string) || null,
        senderStreamId,
        senderSeq,
        targetEventId: chatReference || null,
        timestamp,
      };
      const signed = await window.sendMessage(
        'signReticulumChatEvent',
        baseFields
      );
      if (signed?.error) throw new Error(signed.error);
      if (signed?.authorAddress !== myAddress) {
        throw new Error(describeSignerMismatch(signed, myAddress, 'DM'));
      }
      const { senderStreamId: _senderStreamId, ...legacyBaseFields } =
        baseFields;
      const legacySigned = await window.sendMessage(
        'signReticulumChatEvent',
        legacyBaseFields
      );
      if (
        legacySigned?.error ||
        legacySigned?.authorAddress !== myAddress ||
        legacySigned?.authorPublicKey !== signed.authorPublicKey ||
        typeof legacySigned?.signature !== 'string'
      ) {
        throw new Error(
          legacySigned?.error || 'Legacy DM compatibility signature failed'
        );
      }
      const event: ReticulumDmEvent = {
        ...baseFields,
        replyToEventId: baseFields.replyToEventId || undefined,
        targetEventId: baseFields.targetEventId || undefined,
        senderAddress: signed.authorAddress,
        senderPublicKey: signed.authorPublicKey,
        signature: signed.signature,
        legacySignature: legacySigned.signature,
        localDeliveryStatus:
          actualPeerAddress === myAddress ? 'sent' : 'pending',
        localDeliveryUpdatedAt: Date.now(),
      };
      void window.reticulumChat?.setLocalDmAddresses?.([myAddress]);

      const optimisticEvent: ReticulumDmEvent = {
        ...event,
        localOwnEvent: true,
        expiresAt:
          eventType === 'message' && effectiveExpiryDurationMs != null
            ? timestamp + effectiveExpiryDurationMs
            : null,
        // Only this device's own copy carries the text it sealed.
        ...(seal
          ? { openedPayload: plainPayload, payloadState: 'opened' as const }
          : { payloadState: 'plain' as const }),
      };
      return publishSigned(
        { event, optimisticEvent, sealed: seal },
        contentKey
      );
    },
    [enabled, events, myAddress, peerAddress, publishSigned]
  );

  const publish = useCallback(
    async (
      args: Parameters<typeof publishOnce>[0]
    ): Promise<ReticulumDirectPublishResult> => {
      const first = await publishOnce(args);
      if (first.code !== 'e2e_required') return first;
      // Once more, now sealed; never plain.
      const second = await publishOnce(args);
      return second.code === 'e2e_required'
        ? publishFailure('e2e_state_unavailable')
        : second;
    },
    [publishOnce]
  );

  const markRead = useCallback(
    async (upToTimestamp: number) => {
      if (!enabled || !myAddress || !peerAddress) return;
      await window.reticulumChat?.markDirectRead?.(
        myAddress,
        peerAddress,
        upToTimestamp
      );
    },
    [enabled, myAddress, peerAddress]
  );

  const sendTyping = useCallback(
    async (active: boolean) => {
      if (!enabled || !myAddress || !peerAddress) {
        return { success: false, error: 'Reticulum chat is disabled' };
      }
      if (myAddress === peerAddress) return { success: true };
      return (
        window.reticulumChat?.sendDirectTyping?.(
          myAddress,
          peerAddress,
          active
        ) ?? { success: false, error: 'Reticulum chat is unavailable' }
      );
    },
    [enabled, myAddress, peerAddress]
  );

  /**
   * Adds the conversation from the message `fromEventId` on to what is
   * loaded (a search result older than the latest history). Resolves
   * whether it did.
   */
  const loadHistoryFrom = useCallback(
    async (fromEventId: string): Promise<boolean> => {
      if (!enabled || !myAddress || !peerAddress || !fromEventId) return false;
      const generation = activeConversationGenerationRef.current;
      const visibilityRevision = visibilityRevisionRef.current;
      const stillCurrent = () =>
        activeConversationGenerationRef.current === generation &&
        visibilityRevisionRef.current === visibilityRevision;
      try {
        const history = await window.reticulumChat?.getDirectHistoryFrom?.(
          myAddress,
          peerAddress,
          fromEventId
        );
        if (!Array.isArray(history) || !stillCurrent()) return false;
        const enriched = await addPrimaryNamesToDirectEvents(
          history as ReticulumDmEvent[],
          primaryNameCacheRef.current
        );
        if (!stillCurrent()) return false;
        setEvents((previous) => mergeEvents(previous, enriched));
        const start = historyStartRef.current;
        const oldest = enriched[0];
        if (start && oldest && isBeforeDirectEvent(oldest, start)) {
          // Stays, also when the read of the newest part comes in after it.
          historyReadRef.current = true;
          setHistoryStart({
            ...start,
            timestamp: oldest.timestamp,
            eventId: oldest.eventId,
          });
        }
        return true;
      } catch {
        return false;
      }
    },
    [enabled, myAddress, peerAddress, setHistoryStart]
  );

  /** Adds the page of older events before what has been read (scrolling up). */
  const loadOlder = useCallback(async (): Promise<{ added: number }> => {
    const nothing = { added: 0 };
    const chat = window.reticulumChat;
    let from = historyStartRef.current;
    const generation = activeConversationGenerationRef.current;
    if (
      !enabled ||
      !myAddress ||
      !peerAddress ||
      from?.key !== `${myAddress}:${peerAddress}` ||
      !from.hasOlder ||
      !olderPageDrawnRef.current ||
      loadingOlderGenerationRef.current === generation
    ) {
      return nothing;
    }
    const visibilityRevision = visibilityRevisionRef.current;
    const stillCurrent = () =>
      activeConversationGenerationRef.current === generation &&
      visibilityRevisionRef.current === visibilityRevision;
    loadingOlderGenerationRef.current = generation;
    try {
      let older: ReticulumDmEvent[] = [];
      let start = from;
      // A page can hold only reactions, edits and deletes. Nothing would
      // show, and nothing would ask for the next one: read on.
      while (start.hasOlder && !bringsDirectMessage(older, eventsRef.current)) {
        const page = (await chat?.getDirectHistoryBefore?.(
          myAddress,
          peerAddress,
          start.timestamp,
          start.eventId,
          RETICULUM_DIRECT_HISTORY_LIMIT
        )) as ReticulumDmEvent[] | undefined;
        if (!Array.isArray(page) || !stillCurrent()) return nothing;
        const current = historyStartRef.current;
        if (current && isBeforeDirectEvent(from, current)) {
          // The first read came in meanwhile, and the newest part begins
          // later than in the copy: go on from there, or a gap would stay.
          older = [];
          start = from = current;
          continue;
        }
        older.unshift(...page);
        start = {
          key: start.key,
          timestamp: page[0]?.timestamp ?? start.timestamp,
          eventId: page[0]?.eventId ?? start.eventId,
          hasOlder: page.length >= RETICULUM_DIRECT_HISTORY_LIMIT,
        };
      }
      const named = withKnownDirectNames(older, primaryNameCacheRef.current);
      olderPageDrawnRef.current = false;
      setEvents((previous) => mergeEvents(previous, named.events));
      // A search result opened meanwhile can have read further back.
      const current = historyStartRef.current;
      if (!current || !isBeforeDirectEvent(current, start)) {
        setHistoryStart(start);
      }
      if (named.missing) {
        void addPrimaryNamesToDirectEvents(
          named.events,
          primaryNameCacheRef.current
        ).then((enriched) => {
          if (!stillCurrent()) return;
          setEvents((previous) =>
            keepIfSame(previous, mergeEvents(previous, enriched))
          );
        });
      }
      return { added: older.length };
    } catch (error) {
      console.warn(
        '[useReticulumDirectChat] Failed to load older messages:',
        error
      );
      return nothing;
    } finally {
      if (loadingOlderGenerationRef.current === generation) {
        loadingOlderGenerationRef.current = -1;
      }
    }
  }, [enabled, myAddress, peerAddress, setHistoryStart]);

  return {
    enabled,
    events: conversationEvents,
    catchingUp,
    loadHistoryFrom,
    loadOlder,
    /**
     * How far back what is loaded goes, while the engine may hold older
     * messages; null once it is all here.
     */
    olderMessagesBefore:
      activeHistoryKey !== '' &&
      historyStart?.key === activeHistoryKey &&
      historyStart.hasOlder
        ? historyStart.timestamp
        : null,
    initialHistoryReady:
      activeHistoryKey !== '' && loadedInitialHistoryKey === activeHistoryKey,
    messages,
    chatReferences,
    typingUsers,
    /** Whether this conversation encrypts, once the engine has answered. */
    e2e: {
      known: e2eState !== null,
      sealsNext: e2eSealsNext,
    },
    publish,
    markRead,
    sendTyping,
  };
}
