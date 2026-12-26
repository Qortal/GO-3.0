import { createHash } from 'node:crypto';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createStore } from 'jotai';
import { afterEach, describe, expect, it, vi } from 'vitest';
import componentSource from './ChatGroup.tsx?raw';
import { groupsPropertiesAtom } from '../../atoms/global';
import { groupE2eKeyStatesAtom } from '../../atoms/groupE2eKeys';
import { qortalLandGroupIsPrivate } from '../QortalLand/useQortalLandGroupSend';
import {
  keyFingerprint,
  parseE2eEnvelope,
} from '../../../electron/src/reticulum-e2e';
import { ReticulumChatE2eKeyStore } from '../../../electron/src/reticulum-chat-e2e-keys';
import type { ReticulumChatEvent } from '../../../electron/src/reticulum-chat';
import {
  dropGroupSendingKeys,
  setGroupSendingKey,
  subscribeGroupSendingKeys,
} from '../../lib/reticulum/e2eGroupKeys';
import { describeSignerMismatch } from '../../utils/reticulumSignerMismatch';
import type { GroupKeyStateInfo } from '../Group/groupE2eKeyLoader';
import { decideGroupSend } from './groupE2eSendPolicy';
import {
  groupEnvelopeScopeOf,
  groupEventScope,
  isGroupSystemChannel,
} from './groupE2eScope';
import { groupPublishErrorMessage } from './groupE2eUi';
import {
  buildGroupEventPayload,
  groupEnvelopeExpiry,
  isGroupSendWaitError,
  payloadExpiryDurationMs,
  previewGroupSend,
  resolveGroupSendPlan,
  zeroGroupSendPlan,
} from './groupE2eSend';

// ChatGroup's own seal point, lifted out of the component with the TS AST (as
// ChatGroup.e2eRead.test.ts does), run with the real send policy, scope
// rules, key registry and sealing: a private group whose newest key lists its
// members seals every event; a public group stays plain.
const source = ts.createSourceFile(
  'ChatGroup.tsx',
  componentSource,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX
);

const declarationOf = (name: string) => {
  const found: ts.VariableDeclaration[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  expect(found).toHaveLength(1);
  return found[0];
};

const evaluate = (node: ts.Node, scope: Record<string, unknown>) =>
  runInNewContext(
    ts.transpileModule(`(${node.getText(source)})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2020 },
    }).outputText,
    scope
  );

/** A useCallback's function (or a plain arrow's), with `scope` as closure. */
const lift = (name: string, scope: Record<string, unknown>) => {
  const initializer = declarationOf(name).initializer as ts.Expression;
  const fn =
    ts.isCallExpression(initializer) &&
    initializer.expression.getText(source) === 'useCallback'
      ? initializer.arguments[0]
      : initializer;
  return evaluate(fn, scope);
};

const ME = 'QmeAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const MEMBER = 'QmemberBBBBBBBBBBBBBBBBBBBBBBBBBBB';
const GROUP = 1224;
const STREAM = 'a'.repeat(32);

const keyOf = (fill: number) => {
  const bytes = new Uint8Array(32).fill(fill);
  bytes[0] = 3;
  return bytes;
};
const GROUP_KEY = keyOf(11);
const ADMIN_KEY = keyOf(22);

const holdKey = (scope: 'g' | 'a', keyNumber: number, key: Uint8Array) =>
  setGroupSendingKey({
    account: ME,
    groupId: GROUP,
    scope,
    key: { keyNumber, fingerprint: keyFingerprint(key), key },
  });

const covered = (over: Partial<GroupKeyStateInfo> = {}): GroupKeyStateInfo => ({
  state: 'covered',
  marked: true,
  keyNumber: 3,
  ...over,
});

const sha256 = (text: string) =>
  createHash('sha256').update(text, 'utf8').digest('hex');

const normalizeReticulumChannelName = evaluate(
  declarationOf('normalizeReticulumChannelName').initializer,
  {}
);
const sha256Hex = evaluate(declarationOf('sha256Hex').initializer, {
  crypto: globalThis.crypto,
  TextEncoder,
  Uint8Array,
  Array,
});
const mentionAddressHash = evaluate(
  declarationOf('mentionAddressHash').initializer,
  { sha256Hex }
);

const CHANNELS = [
  { channelId: 'general', readMode: 'members', expiryDurationMs: 2592000000 },
  { channelId: 'ch-room', readMode: 'members' },
  { channelId: 'ch-admins', readMode: 'admins' },
];

type Setup = {
  keyState?: { g?: GroupKeyStateInfo; a?: GroupKeyStateInfo } | null;
  isPrivate?: boolean | null;
  locked?: boolean;
  selectedChannelId?: string;
};

function publisher(setup: Setup = {}) {
  const inputs = {
    account: ME,
    groupId: GROUP,
    isPrivate: setup.isPrivate === undefined ? true : setup.isPrivate,
    keyState: setup.keyState === undefined ? { g: covered() } : setup.keyState,
  };
  const decideGroupSendNow = lift('decideGroupSendNow', {
    decideGroupSend,
    groupE2eKeyStatesAtom,
    groupSendInputsRef: { current: inputs },
    groupsPropertiesAtom,
    isHubLocked: () => setup.locked === true,
    jotaiStore: createStore(),
    myAddress: ME,
    qchatE2eGroupSend: true,
    qortalLandGroupIsPrivate,
    Date,
    String,
  });
  const reserveAuthorSequence = vi.fn(async () => ({
    authorStreamId: STREAM,
    authorSeq: 7,
  }));
  const releaseAuthorSequence = vi.fn(async () => true);
  const sign = vi.fn(
    async (_kind: string, fields: Record<string, unknown>) => ({
      authorAddress: ME,
      authorPublicKey: 'public-key',
      signature: `sig:${String(fields.payloadHash).slice(0, 8)}`,
    })
  );
  const publishReticulumChatEvent = vi.fn(async (..._args: unknown[]) => ({
    success: true,
  }));
  let eventsMade = 0;
  const publish = lift('publishReticulumGroupChatEvent', {
    buildGroupEventPayload,
    console,
    crypto: { randomUUID: () => `event-uuid-${++eventsMade}` },
    Date,
    decideGroupSendNow,
    DEFAULT_RETICULUM_CHANNEL_ID: 'general',
    describeSignerMismatch,
    Error,
    groupEnvelopeExpiry,
    groupEnvelopeScopeOf,
    groupEventScope,
    groupPublishErrorMessage,
    isGroupSendWaitError,
    isGroupSystemChannel,
    mentionAddressHash,
    myAddress: ME,
    normalizeReticulumChannelName,
    Number,
    payloadExpiryDurationMs,
    previewGroupSend,
    publishReticulumChatEvent,
    resolveGroupSendPlan,
    reticulumAllChannelsForSelectedGroup: CHANNELS,
    reticulumChannelExpiryFor: (channelId: string) =>
      CHANNELS.find((channel) => channel.channelId === channelId)
        ?.expiryDurationMs,
    reticulumChatEnabled: true,
    selectedGroup: GROUP,
    selectedReticulumChannelId: setup.selectedChannelId ?? 'ch-room',
    sha256Hex,
    subscribeGroupSendingKeys,
    t: (key: string) => key,
    uid: { rnd: () => 'rnd' },
    window: {
      reticulumChat: { reserveAuthorSequence, releaseAuthorSequence },
      sendMessage: sign,
    },
    zeroGroupSendPlan,
  });
  return {
    publish,
    publishReticulumChatEvent,
    reserveAuthorSequence,
    releaseAuthorSequence,
    sign,
  };
}

const sentEvents = (mock: ReturnType<typeof publisher>) =>
  mock.publishReticulumChatEvent.mock.calls.map(
    (call) => call[0] as Record<string, any>
  );

/** A member's key store, as the chat engine opens events with it. */
const memberStore = (withAdminKey = false) => {
  const store = new ReticulumChatE2eKeyStore();
  store.addKeys(MEMBER, {
    group: [
      { groupId: GROUP, scope: 'g', keyNumber: 3, key: GROUP_KEY },
      ...(withAdminKey
        ? [
            {
              groupId: GROUP,
              scope: 'a' as const,
              keyNumber: 1,
              key: ADMIN_KEY,
            },
          ]
        : []),
    ],
  });
  return store;
};

afterEach(() => {
  dropGroupSendingKeys();
});

describe('sending in a private group whose newest key lists its members', () => {
  it('seals a message with the group key, and the sender keeps the text', async () => {
    holdKey('g', 3, GROUP_KEY);
    const mock = publisher();
    const plaintext = JSON.stringify({
      messageText: { type: 'doc' },
      mentionedAddresses: [MEMBER],
      version: 3,
    });
    const result = await mock.publish({
      payload: plaintext,
      eventType: 'message',
      mentionedAddresses: [MEMBER],
    });
    const [event] = sentEvents(mock);
    expect(event).not.toHaveProperty('openedPayload');
    expect(event.channelId).toBe('ch-room');
    expect(event.encryptedPayload).not.toContain('mentionedAddresses');
    expect(parseE2eEnvelope(event.encryptedPayload)).toMatchObject({
      s: 'g',
      kn: 3,
      kf: keyFingerprint(GROUP_KEY),
    });
    expect(event.payloadHash).toBe(sha256(event.encryptedPayload));
    expect(mock.sign.mock.calls[0][1].encryptedPayload).toBe(
      event.encryptedPayload
    );
    // A member's engine opens it, and finds its mention by the keyed hash.
    const store = memberStore();
    const signed = event as unknown as ReticulumChatEvent;
    expect(store.openGroupEvent(MEMBER, signed)).toEqual({
      state: 'opened',
      text: plaintext,
    });
    expect(event.mentionAddressHashes).toEqual([
      store.groupMentionHash(MEMBER, signed, MEMBER),
    ]);
    expect(mock.publishReticulumChatEvent.mock.calls[0][1]).toEqual({
      openedPayload: plaintext,
    });
    expect(result.localEvent).toMatchObject({
      openedPayload: plaintext,
      payloadState: 'opened',
    });
    expect(result.scope).toBe('g');
    // The member stream, not the admin one.
    expect(mock.reserveAuthorSequence).toHaveBeenCalledWith(GROUP, ME, null);
  });

  it('seals edits, reactions and deletes of a sealed message', async () => {
    holdKey('g', 3, GROUP_KEY);
    const mock = publisher();
    const changes = [
      {
        eventType: 'edit',
        payload: JSON.stringify({ messageText: 'edited', version: 3 }),
      },
      {
        eventType: 'reaction_add',
        payload: JSON.stringify({ type: 'reaction', content: '👍' }),
      },
      {
        eventType: 'reaction_remove',
        payload: JSON.stringify({ type: 'reaction', content: '👍' }),
      },
      {
        eventType: 'delete',
        payload: JSON.stringify({ type: 'delete' }),
      },
    ];
    for (const change of changes) {
      await mock.publish({
        ...change,
        targetEventId: 'target-event',
        targetScope: 'g',
      });
    }
    const store = memberStore();
    const events = sentEvents(mock);
    expect(events.map((event) => event.eventType)).toEqual(
      changes.map((change) => change.eventType)
    );
    events.forEach((event, index) => {
      expect(event.targetEventId).toBe('target-event');
      expect(parseE2eEnvelope(event.encryptedPayload)?.s).toBe('g');
      expect(
        store.openGroupEvent(MEMBER, event as unknown as ReticulumChatEvent)
      ).toEqual({ state: 'opened', text: changes[index].payload });
    });
  });

  it('seals what an admins-only channel holds with the admin key, on the admin stream', async () => {
    holdKey('g', 3, GROUP_KEY);
    holdKey('a', 1, ADMIN_KEY);
    const mock = publisher({
      keyState: { g: covered(), a: covered({ keyNumber: 1 }) },
      selectedChannelId: 'ch-admins',
    });
    const result = await mock.publish({
      payload: JSON.stringify({ messageText: 'admins', version: 3 }),
      eventType: 'message',
    });
    const [event] = sentEvents(mock);
    expect(parseE2eEnvelope(event.encryptedPayload)).toMatchObject({
      s: 'a',
      kf: keyFingerprint(ADMIN_KEY),
    });
    expect(result.scope).toBe('a');
    expect(mock.reserveAuthorSequence).toHaveBeenCalledWith(GROUP, ME, 'a');
    // A member without the admin key can't open it.
    expect(
      memberStore().openGroupEvent(
        MEMBER,
        event as unknown as ReticulumChatEvent
      ).state
    ).not.toBe('opened');
    expect(
      memberStore(true).openGroupEvent(
        MEMBER,
        event as unknown as ReticulumChatEvent
      ).state
    ).toBe('opened');
  });

  it('seals a channel made admins only with the admin key, and a category with the group key', async () => {
    holdKey('g', 3, GROUP_KEY);
    holdKey('a', 1, ADMIN_KEY);
    const mock = publisher({
      keyState: { g: covered(), a: covered({ keyNumber: 1 }) },
    });
    await mock.publish({
      payload: JSON.stringify({ channelId: 'ch-room', readMode: 'admins' }),
      eventType: 'channel_update',
      channelId: 'ch-room',
      nextReadMode: 'admins',
    });
    await mock.publish({
      payload: JSON.stringify({ categoryId: 'cat-1', name: 'Talk' }),
      eventType: 'category_create',
    });
    const [settings, category] = sentEvents(mock);
    expect(parseE2eEnvelope(settings.encryptedPayload)?.s).toBe('a');
    expect(parseE2eEnvelope(category.encryptedPayload)?.s).toBe('g');
  });

  it('sends nothing while GO is locked, and says why', async () => {
    holdKey('g', 3, GROUP_KEY);
    const mock = publisher({ locked: true });
    await expect(
      mock.publish({
        payload: JSON.stringify({ messageText: 'hi', version: 3 }),
        eventType: 'message',
      })
    ).rejects.toThrow('group:chat_e2e.send_wait.locked');
    expect(mock.publishReticulumChatEvent).not.toHaveBeenCalled();
    expect(mock.sign).not.toHaveBeenCalled();
  });

  it("never seals with a key the newest key file doesn't list this account in", async () => {
    holdKey('g', 3, GROUP_KEY);
    const mock = publisher({
      keyState: { g: covered({ state: 'not_covered' }) },
    });
    await expect(
      mock.publish({
        payload: JSON.stringify({ messageText: 'hi', version: 3 }),
        eventType: 'message',
      })
    ).rejects.toThrow(/^group:chat_e2e\.send_wait\./);
    expect(mock.publishReticulumChatEvent).not.toHaveBeenCalled();
  });
});

describe('sending in a public group', () => {
  it('stays plain, with plain mention hashes', async () => {
    const mock = publisher({ isPrivate: false, keyState: null });
    const plaintext = JSON.stringify({ messageText: 'hello', version: 3 });
    const result = await mock.publish({
      payload: plaintext,
      eventType: 'message',
      mentionedAddresses: [MEMBER],
    });
    const [event] = sentEvents(mock);
    expect(event.encryptedPayload).toBe(plaintext);
    expect(parseE2eEnvelope(event.encryptedPayload)).toBeNull();
    expect(event.mentionAddressHashes).toEqual([
      sha256(`reticulum-chat-mention:${MEMBER}`),
    ]);
    expect(mock.publishReticulumChatEvent.mock.calls[0][1]).toBeUndefined();
    expect(result.localEvent).toBe(event);
  });

  it('keeps reactions, edits and deletes of plain messages plain', async () => {
    const mock = publisher({ isPrivate: false, keyState: null });
    for (const eventType of ['edit', 'reaction_add', 'delete']) {
      await mock.publish({
        payload: JSON.stringify({ type: eventType }),
        eventType,
        targetEventId: 'target-event',
      });
    }
    for (const event of sentEvents(mock)) {
      expect(parseE2eEnvelope(event.encryptedPayload)).toBeNull();
    }
  });

  it('never sends a change to an encrypted message plain', async () => {
    const mock = publisher({ isPrivate: false, keyState: null });
    await expect(
      mock.publish({
        payload: JSON.stringify({ type: 'delete' }),
        eventType: 'delete',
        targetEventId: 'target-event',
        targetScope: 'g',
      })
    ).rejects.toThrow('group:chat_e2e.seal_failed');
    expect(mock.publishReticulumChatEvent).not.toHaveBeenCalled();
  });
});

describe('the "channel no longer available" answer', () => {
  it('is said in words, not as the engine code', async () => {
    holdKey('g', 3, GROUP_KEY);
    const mock = publisher();
    mock.publishReticulumChatEvent.mockResolvedValueOnce({
      success: false,
      error: 'channel_admins_only',
    } as any);
    await expect(
      mock.publish({
        payload: JSON.stringify({ messageText: 'hi', version: 3 }),
        eventType: 'message',
      })
    ).rejects.toThrow('group:chat_e2e.channel_unavailable');
    // Nothing went out: the reserved sequence is given back.
    expect(mock.releaseAuthorSequence).toHaveBeenCalled();
  });
});

describe('sending a group message again', () => {
  const message = { payload: '{"messageText":"hi"}', eventType: 'message' };

  it('signs a new event after a refusal: the old number may be taken', async () => {
    const mock = publisher({ isPrivate: false });
    const sendRef: { event?: Record<string, unknown> } = {};
    mock.publishReticulumChatEvent
      .mockResolvedValueOnce({ success: false })
      .mockResolvedValueOnce({ success: false });

    await expect(mock.publish({ ...message, sendRef })).rejects.toThrow();
    await expect(mock.publish({ ...message, sendRef })).rejects.toThrow();
    await mock.publish({ ...message, sendRef });

    expect(mock.reserveAuthorSequence).toHaveBeenCalledTimes(3);
    expect(sentEvents(mock).map((event) => event.eventId)).toEqual([
      'event-uuid-1',
      'event-uuid-2',
      'event-uuid-3',
    ]);
  });

  it('sends the same event again when only the answer was lost', async () => {
    const mock = publisher({ isPrivate: false });
    const sendRef: { event?: Record<string, unknown> } = {};
    mock.publishReticulumChatEvent.mockRejectedValueOnce(
      new Error('timed out')
    );

    await expect(mock.publish({ ...message, sendRef })).rejects.toThrow(
      'timed out'
    );
    await mock.publish({ ...message, sendRef });

    const [first, second] = sentEvents(mock);
    expect(second).toEqual(first);
  });

  it('keeps only new messages of a chat whose rows have a menu', () => {
    const found: ts.PropertyAssignment[] = [];
    const visit = (node: ts.Node) => {
      if (
        ts.isPropertyAssignment(node) &&
        node.name.getText(source) === 'canResend'
      ) {
        found.push(node);
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    expect(found).toHaveLength(1);
    const canResend = (reticulumChatEnabled: boolean, chatReference?: string) =>
      evaluate(found[0].initializer, { chatReference, reticulumChatEnabled });
    expect(canResend(true)).toBe(true);
    expect(canResend(true, 'edited-event')).toBe(false);
    expect(canResend(false)).toBe(false);
  });
});
