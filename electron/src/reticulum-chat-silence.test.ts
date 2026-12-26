import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import nacl from 'tweetnacl';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  base58Encode,
  canonicalizeForSigning,
  deriveAddressFromPublicKey,
} from './presence';
import {
  ReticulumChatManager,
  type ReticulumChatEvent,
  type ReticulumDmEvent,
} from './reticulum-chat';
import {
  ReticulumChatDatabase,
  reticulumDmConversationId,
} from './reticulum-chat-db';

const OWNER = 'QaU2XUB6iMgM9YUJnYRkxwVKJd322hJh91';
const PEER = 'QeLB8NZBjQkWYkRdw3renvRgB63DWR9E5E';
const GROUP_ID = 716;

function tempDbPath(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rchat-silence-test-'));
  return path.join(root, 'reticulum-chat.db');
}

function groupEvent(
  eventId: string,
  authorAddress: string,
  timestamp: number,
  eventType: ReticulumChatEvent['eventType'] = 'message'
): ReticulumChatEvent {
  const payload = `payload-${eventId}`;
  return {
    eventId,
    groupId: GROUP_ID,
    channelId: 'general',
    authorAddress,
    authorPublicKey: `public-key-${authorAddress}`,
    authorStreamId: authorAddress === OWNER ? 'a'.repeat(32) : 'b'.repeat(32),
    authorSeq: timestamp,
    timestamp,
    eventType,
    encryptedPayload: payload,
    payloadHash: `hash-${eventId}`,
    mentionAddressHashes: [],
    signature: `signature-${eventId}`,
  };
}

function directEvent(
  eventId: string,
  senderAddress: string,
  recipientAddress: string,
  timestamp: number,
  eventType: ReticulumDmEvent['eventType'] = 'message',
  targetEventId?: string
): ReticulumDmEvent {
  const payload = `payload-${eventId}`;
  return {
    eventId,
    conversationId: reticulumDmConversationId(OWNER, PEER),
    senderAddress,
    recipientAddress,
    senderPublicKey: `public-key-${senderAddress}`,
    senderSeq: timestamp,
    timestamp,
    eventType,
    targetEventId,
    payload,
    payloadHash: `hash-${eventId}`,
    signature: `signature-${eventId}`,
  };
}

describe('Reticulum chat silence', () => {
  const databases: ReticulumChatDatabase[] = [];
  const managers: ReticulumChatManager[] = [];

  afterEach(() => {
    while (managers.length) managers.pop()?.close();
    while (databases.length) databases.pop()?.close();
    vi.useRealTimers();
  });

  it('filters silenced group messages before limits without losing stored events', () => {
    const db = new ReticulumChatDatabase(tempDbPath());
    databases.push(db);
    const base = Date.now() - 10_000;
    const ownEvents = [
      groupEvent('own-1', OWNER, base + 1),
      groupEvent('own-2', OWNER, base + 2),
    ];
    const peerEvents = [
      groupEvent('peer-1', PEER, base + 3),
      groupEvent('peer-2', PEER, base + 4),
      groupEvent('peer-3', PEER, base + 5),
    ];
    for (const event of [...ownEvents, ...peerEvents]) {
      expect(db.insertEvent(event, event.authorAddress === OWNER)).toBe(true);
    }

    db.setSilence(OWNER, PEER, 'group', String(GROUP_ID), null, base + 6);

    expect(
      db
        .getRecentMessageEvents(GROUP_ID, 2, 'general', [PEER])
        .map((event) => event.eventId)
    ).toEqual(['own-1', 'own-2']);
    expect(db.hasEvent('peer-3')).toBe(true);
  });

  it('does not resurrect group unread state after unsilencing', () => {
    const db = new ReticulumChatDatabase(tempDbPath());
    databases.push(db);
    const base = Date.now() - 10_000;
    db.insertEvent(groupEvent('own', OWNER, base + 1), true);
    db.setSilence(OWNER, PEER, 'group', String(GROUP_ID), null, base + 2);
    db.insertEvent(groupEvent('hidden-peer', PEER, base + 3), false);

    let summary = db.getChatSummaries(OWNER)[0];
    expect(summary.lastEvent?.eventId).toBe('own');
    expect(summary.unreadCount).toBe(0);

    db.clearSilence(OWNER, PEER, 'group', String(GROUP_ID), base + 4);
    summary = db.getChatSummaries(OWNER)[0];
    expect(summary.lastEvent?.eventId).toBe('hidden-peer');
    expect(summary.unreadCount).toBe(0);

    db.insertEvent(groupEvent('new-peer', PEER, base + 5), false);
    summary = db.getChatSummaries(OWNER)[0];
    expect(summary.unreadCount).toBe(1);
  });

  it('counts only incoming DM messages as unread', () => {
    const db = new ReticulumChatDatabase(tempDbPath());
    databases.push(db);
    const base = Date.now() - 10_000;
    const incomingMessage = directEvent(
      'incoming-message',
      PEER,
      OWNER,
      base + 1
    );
    expect(db.insertDirectEvent(incomingMessage, false)).toBe(true);
    expect(db.getDirectSummaries(OWNER)[0]?.unreadCount).toBe(1);
    expect(
      db.insertDirectEvent(
        directEvent(
          'incoming-reaction',
          PEER,
          OWNER,
          base + 2,
          'reaction_add',
          incomingMessage.eventId
        ),
        false
      )
    ).toBe(true);
    expect(db.getDirectSummaries(OWNER)[0]?.unreadCount).toBe(1);
    expect(
      db.insertDirectEvent(
        directEvent(
          'incoming-edit',
          PEER,
          OWNER,
          base + 3,
          'edit',
          incomingMessage.eventId
        ),
        false
      )
    ).toBe(true);

    expect(db.getDirectSummaries(OWNER)[0]?.unreadCount).toBe(1);

    db.markDirectRead(
      incomingMessage.conversationId,
      OWNER,
      incomingMessage.timestamp
    );
    expect(db.getDirectSummaries(OWNER)[0]?.unreadCount).toBe(0);

    expect(
      db.insertDirectEvent(
        directEvent(
          'incoming-reaction-remove',
          PEER,
          OWNER,
          base + 4,
          'reaction_remove',
          incomingMessage.eventId
        ),
        false
      )
    ).toBe(true);
    expect(db.getDirectSummaries(OWNER)[0]?.unreadCount).toBe(0);

    expect(
      db.insertDirectEvent(
        directEvent(
          'incoming-delete',
          PEER,
          OWNER,
          base + 5,
          'delete',
          incomingMessage.eventId
        ),
        false
      )
    ).toBe(true);
    expect(db.getDirectSummaries(OWNER)[0]?.unreadCount).toBe(0);
  });

  it('uses the actual clear time when a timed silence is ended early', () => {
    const db = new ReticulumChatDatabase(tempDbPath());
    databases.push(db);
    const base = Date.now() - 10_000;
    db.insertEvent(groupEvent('before-silence', OWNER, base + 1), true);
    db.setSilence(
      OWNER,
      PEER,
      'group',
      String(GROUP_ID),
      24 * 60 * 60 * 1000,
      base + 2
    );
    db.insertEvent(groupEvent('hidden-peer', PEER, base + 3), false);
    db.clearSilence(OWNER, PEER, 'group', String(GROUP_ID), base + 4);
    db.insertEvent(groupEvent('visible-peer', PEER, base + 5), false);

    const summary = db.getChatSummaries(OWNER)[0];
    expect(summary.lastEvent?.eventId).toBe('visible-peer');
    expect(summary.unreadCount).toBe(1);
  });

  it('suppresses semantic mentions from an actively silenced author', () => {
    const db = new ReticulumChatDatabase(tempDbPath());
    databases.push(db);
    const base = Date.now() - 10_000;
    const mention = groupEvent('everyone-mention', PEER, base + 2);
    mention.mentionTargets = [{ type: 'everyone', groupId: GROUP_ID }];
    db.insertEvent(groupEvent('own-visible', OWNER, base), true);
    db.setSilence(OWNER, PEER, 'group', String(GROUP_ID), null, base + 1);
    db.insertEvent(mention, false);

    const summary = db.getChatSummaries(OWNER)[0];
    expect(summary.unreadCount).toBe(0);
    expect(summary.mentionCount).toBe(0);
  });

  it('filters generic history before applying its requested limit', () => {
    const manager = new ReticulumChatManager({ dbPath: tempDbPath() });
    managers.push(manager);
    manager.setLocalGroupMemberships([
      { groupId: GROUP_ID, localAddress: OWNER },
    ]);
    const db = (manager as unknown as { db: ReticulumChatDatabase }).db;
    const base = Date.now() - 10_000;
    db.insertEvent(groupEvent('own-visible', OWNER, base + 1), true);
    db.insertEvent(groupEvent('peer-hidden-1', PEER, base + 2), false);
    db.insertEvent(groupEvent('peer-hidden-2', PEER, base + 3), false);
    manager.setSilence(OWNER, PEER, 'group', null, GROUP_ID);

    expect(
      manager
        .getHistory(GROUP_ID, 'general', 1, { repairNetwork: false })
        .map((event) => event.eventId)
    ).toEqual(['own-visible']);
  });

  it('lists only active silences for the requested local group', () => {
    const manager = new ReticulumChatManager({ dbPath: tempDbPath() });
    managers.push(manager);
    manager.setLocalGroupMemberships([
      { groupId: GROUP_ID, localAddress: OWNER },
    ]);
    manager.setSilence(OWNER, PEER, 'group', null, GROUP_ID);

    expect(
      manager
        .listSilences(OWNER, 'group', GROUP_ID)
        .map((silence) => silence.targetAddress)
    ).toEqual([PEER]);

    manager.clearSilence(OWNER, PEER, 'group', GROUP_ID);
    expect(manager.listSilences(OWNER, 'group', GROUP_ID)).toEqual([]);
  });

  it('uses the authoritative group owner when renderer context is stale', () => {
    const manager = new ReticulumChatManager({ dbPath: tempDbPath() });
    managers.push(manager);
    manager.setLocalGroupMemberships([
      { groupId: GROUP_ID, localAddress: OWNER },
    ]);
    const staleOwner = 'Qstale-renderer-owner';
    const changes: Array<{ ownerAddress: string; active: boolean }> = [];
    manager.on('silenceChanged', ({ ownerAddress, active }) => {
      changes.push({ ownerAddress, active });
    });

    const hidden = manager.setSilence(
      staleOwner,
      PEER,
      'group',
      null,
      GROUP_ID
    );

    expect(hidden.ownerAddress).toBe(OWNER);
    expect(
      manager.getSilence(staleOwner, PEER, 'group', GROUP_ID)?.active
    ).toBe(true);
    expect(
      manager
        .listSilences(staleOwner, 'group', GROUP_ID)
        .map((silence) => silence.targetAddress)
    ).toEqual([PEER]);

    const cleared = manager.clearSilence(staleOwner, PEER, 'group', GROUP_ID);
    expect(cleared?.ownerAddress).toBe(OWNER);
    expect(changes).toEqual([
      { ownerAddress: OWNER, active: true },
      { ownerAddress: OWNER, active: false },
    ]);
  });

  it('uses the registered local identity while group address hydration catches up', () => {
    const manager = new ReticulumChatManager({ dbPath: tempDbPath() });
    managers.push(manager);
    manager.setLocalGroupMemberships([GROUP_ID]);
    manager.setLocalDmAddresses([OWNER]);

    const hidden = manager.setSilence(OWNER, PEER, 'group', null, GROUP_ID);

    expect(hidden.ownerAddress).toBe(OWNER);
    expect(manager.getSilence(OWNER, PEER, 'group', GROUP_ID)?.active).toBe(
      true
    );
  });

  it('keeps DM traffic stored while hiding it from history and summaries', () => {
    const manager = new ReticulumChatManager({ dbPath: tempDbPath() });
    managers.push(manager);
    manager.setLocalDmAddresses([OWNER]);
    const db = (manager as unknown as { db: ReticulumChatDatabase }).db;
    const base = Date.now() - 10_000;
    db.insertDirectEvent(directEvent('own', OWNER, PEER, base + 1), true);
    manager.setSilence(OWNER, PEER, 'dm', null);
    db.insertDirectEvent(
      directEvent('hidden-peer', PEER, OWNER, base + 2),
      false
    );

    expect(
      manager.getDirectHistory(OWNER, PEER, 20).map((event) => event.eventId)
    ).toEqual(['own']);
    let summary = manager.getDirectSummaries(OWNER)[0];
    expect(summary.lastEvent?.eventId).toBe('own');
    expect(summary.updatedAt).toBe(base + 1);
    expect(summary.unreadCount).toBe(0);

    manager.clearSilence(OWNER, PEER, 'dm');
    summary = manager.getDirectSummaries(OWNER)[0];
    expect(summary.lastEvent?.eventId).toBe('hidden-peer');
    expect(summary.unreadCount).toBe(0);
    expect(db.hasDirectEvent('hidden-peer')).toBe(true);
  });

  it('keeps metadata visible while suppressing silenced message events', () => {
    const manager = new ReticulumChatManager({ dbPath: tempDbPath() });
    managers.push(manager);
    manager.setLocalGroupMemberships([
      { groupId: GROUP_ID, localAddress: OWNER },
    ]);
    manager.setSilence(OWNER, PEER, 'group', null, GROUP_ID);
    const emitted: string[] = [];
    manager.on('event', ({ event }) => emitted.push(event.eventId));
    const base = Date.now() - 1000;

    (
      manager as unknown as {
        emitGroupEventIfVisible: (event: ReticulumChatEvent) => void;
      }
    ).emitGroupEventIfVisible(
      groupEvent('metadata', PEER, base + 1, 'channel_update')
    );
    (
      manager as unknown as {
        emitGroupEventIfVisible: (event: ReticulumChatEvent) => void;
      }
    ).emitGroupEventIfVisible(groupEvent('message', PEER, base + 2));

    expect(emitted).toEqual(['metadata']);
  });

  it('automatically refreshes silence state when a timed silence expires', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-07-17T12:00:00Z'));
    const manager = new ReticulumChatManager({ dbPath: tempDbPath() });
    managers.push(manager);
    manager.setLocalGroupMemberships([
      { groupId: GROUP_ID, localAddress: OWNER },
    ]);
    const changes: boolean[] = [];
    manager.on('silenceChanged', ({ active }) => changes.push(active));

    manager.setSilence(OWNER, PEER, 'group', 60_000, GROUP_ID);
    expect(manager.getSilence(OWNER, PEER, 'group', GROUP_ID)?.active).toBe(
      true
    );

    await vi.advanceTimersByTimeAsync(60_000);

    expect(manager.getSilence(OWNER, PEER, 'group', GROUP_ID)?.active).toBe(
      false
    );
    expect(changes).toEqual([true, false]);
  });
});

describe('Reticulum chat with blocked people', () => {
  const managers: ReticulumChatManager[] = [];
  const DM_ID = reticulumDmConversationId(OWNER, PEER);

  type Internals = {
    db: ReticulumChatDatabase;
    emitGroupEventIfVisible: (event: ReticulumChatEvent) => void;
    emitDirectEventIfVisible: (event: ReticulumDmEvent) => void;
  };
  const internals = (manager: ReticulumChatManager) =>
    manager as unknown as Internals;

  let base: number;
  beforeEach(() => {
    base = Date.now() - 10_000;
  });
  afterEach(() => {
    while (managers.length) managers.pop()?.close();
    vi.restoreAllMocks();
  });

  /** A manager signed in as OWNER with GROUP_ID, and what it emits. */
  const setup = (
    options: ConstructorParameters<typeof ReticulumChatManager>[0] = {}
  ) => {
    const manager = new ReticulumChatManager({
      dbPath: tempDbPath(),
      ...options,
    });
    managers.push(manager);
    manager.setLocalDmAddresses([OWNER]);
    manager.setLocalGroupMemberships([
      { groupId: GROUP_ID, localAddress: OWNER },
    ]);
    const emitted: Array<[string, any]> = [];
    for (const name of [
      'event',
      'directEvent',
      'directCallHistory',
      'silenceChanged',
      'summaryChanged',
      'directSummaryChanged',
    ]) {
      manager.on(name, (payload) => emitted.push([name, payload]));
    }
    const { db } = internals(manager);
    const ids = (events: Array<{ eventId: string }>) =>
      events.map((event) => event.eventId);
    return {
      manager,
      db,
      emitted,
      groupHistory: () =>
        ids(
          manager.getHistory(GROUP_ID, 'general', 20, { repairNetwork: false })
        ),
      directHistory: () => ids(manager.getDirectHistory(OWNER, PEER, 20)),
    };
  };

  it('hides them in groups and in the DM, and still stores what they write', () => {
    const { manager, db, emitted, groupHistory, directHistory } = setup();
    db.insertEvent(groupEvent('own', OWNER, base + 1), true);
    db.insertEvent(groupEvent('peer', PEER, base + 2), false);
    db.insertDirectEvent(directEvent('dm-own', OWNER, PEER, base + 1), true);
    db.insertDirectEvent(directEvent('dm-peer', PEER, OWNER, base + 2), false);
    expect(groupHistory()).toEqual(['own', 'peer']);
    expect(directHistory()).toEqual(['dm-own', 'dm-peer']);
    manager.setBlockedAddresses(OWNER, [PEER]);

    const mention = groupEvent('mention', PEER, base + 3);
    mention.mentionTargets = [{ type: 'everyone', groupId: GROUP_ID }];
    db.insertEvent(mention, false);
    db.insertDirectEvent(directEvent('dm-new', PEER, OWNER, base + 3), false);
    emitted.length = 0;
    internals(manager).emitGroupEventIfVisible(mention);
    internals(manager).emitDirectEventIfVisible(
      directEvent('dm-new', PEER, OWNER, base + 3)
    );

    expect(emitted).toEqual([]);
    expect(groupHistory()).toEqual(['own']);
    expect(directHistory()).toEqual(['dm-own']);
    expect(manager.searchDirectMessages(OWNER, 'payload')).toHaveLength(1);
    const [group] = manager.getChatSummaries(OWNER);
    expect(group.lastEvent?.eventId).toBe('own');
    expect(group).toMatchObject({ unreadCount: 0, mentionCount: 0 });
    expect(manager.getDirectSummaries(OWNER)[0]).toMatchObject({
      lastEvent: { eventId: 'dm-own' },
      unreadCount: 0,
      updatedAt: base + 1,
    });
    expect(db.hasEvent('mention')).toBe(true);
    expect(db.hasDirectEvent('dm-new')).toBe(true);
  });

  it('still takes over their changes to channels', () => {
    const { manager, emitted } = setup();
    manager.setBlockedAddresses(OWNER, [PEER]);
    internals(manager).emitGroupEventIfVisible(
      groupEvent('metadata', PEER, base, 'channel_update')
    );
    expect(emitted.map(([name]) => name)).toContain('event');
  });

  it('shows everything again after an unblock, but not as unread', () => {
    const { manager, db, groupHistory, directHistory } = setup();
    manager.setBlockedAddresses(OWNER, [PEER]);
    db.insertEvent(groupEvent('own', OWNER, base + 1), true);
    db.insertEvent(groupEvent('while-blocked', PEER, base + 2), false);
    db.insertDirectEvent(
      directEvent('dm-while-blocked', PEER, OWNER, base + 2),
      false
    );
    expect(manager.getChatSummaries(OWNER)[0].unreadCount).toBe(0);

    manager.setBlockedAddresses(OWNER, []);
    expect(groupHistory()).toEqual(['own', 'while-blocked']);
    expect(directHistory()).toEqual(['dm-while-blocked']);
    expect(manager.getChatSummaries(OWNER)[0].unreadCount).toBe(0);
    expect(manager.getDirectSummaries(OWNER)[0].unreadCount).toBe(0);

    const later = Date.now() + 5;
    db.insertEvent(groupEvent('new', PEER, later), false);
    db.insertDirectEvent(directEvent('dm-new', PEER, OWNER, later), false);
    expect(manager.getChatSummaries(OWNER)[0].unreadCount).toBe(1);
    expect(manager.getDirectSummaries(OWNER)[0].unreadCount).toBe(1);
  });

  it('ends a block also in a group that is registered after the unblock', () => {
    const manager = new ReticulumChatManager({
      dbPath: tempDbPath(),
      now: () => Date.now(),
    });
    managers.push(manager);
    const { db } = internals(manager);
    const groups = [{ groupId: GROUP_ID, localAddress: OWNER }];
    const unread = () => ({
      group: manager.getChatSummaries(OWNER)[0].unreadCount,
      direct: manager.getDirectSummaries(OWNER)[0].unreadCount,
    });
    db.insertEvent(groupEvent('own', OWNER, base + 1), true);
    db.insertEvent(groupEvent('while-blocked', PEER, base + 2), false);
    db.insertDirectEvent(
      directEvent('dm-while-blocked', PEER, OWNER, base + 2),
      false
    );

    // GO starts, and the page knows of the unblock before it knows the groups.
    manager.setBlockedAddresses(OWNER, [PEER]);
    manager.setBlockedAddresses(OWNER, []);
    manager.setLocalDmAddresses([OWNER]);
    manager.setLocalGroupMemberships(groups);
    expect(unread()).toEqual({ group: 0, direct: 0 });

    const later = Date.now() + 5_000;
    db.insertEvent(groupEvent('new', PEER, later), false);
    db.insertDirectEvent(directEvent('dm-new', PEER, OWNER, later), false);
    expect(unread()).toEqual({ group: 1, direct: 1 });

    // The groups registered again: what "Hide user" hid later stays read.
    vi.spyOn(Date, 'now').mockReturnValue(later + 5);
    manager.setSilence(OWNER, PEER, 'group', null, GROUP_ID);
    manager.clearSilence(OWNER, PEER, 'group', GROUP_ID);
    manager.setLocalGroupMemberships([]);
    manager.setLocalGroupMemberships(groups);
    expect(unread()).toEqual({ group: 0, direct: 1 });
  });

  it('keeps "Hide user" as it was, and never lists a block there', () => {
    const { manager, db, groupHistory } = setup();
    db.insertEvent(groupEvent('peer', PEER, base + 1), false);
    manager.setBlockedAddresses(OWNER, [PEER]);
    expect(manager.getSilence(OWNER, PEER, 'group', GROUP_ID)).toBeNull();
    expect(manager.listSilences(OWNER, 'group', GROUP_ID)).toEqual([]);
    expect(manager.listSilences(OWNER, 'dm')).toEqual([]);

    manager.setSilence(OWNER, PEER, 'group', null, GROUP_ID);
    manager.setBlockedAddresses(OWNER, []);
    expect(manager.getSilence(OWNER, PEER, 'group', GROUP_ID)?.active).toBe(
      true
    );
    expect(groupHistory()).toEqual([]);
    expect(manager.getSilence(OWNER, PEER, 'dm')?.active).toBe(false);
  });

  it('tells open chats of a change, and only the chat lists at sign-in', () => {
    const { manager, db, emitted } = setup();
    db.insertDirectEvent(directEvent('dm-peer', PEER, OWNER, base), false);
    const stranger = deriveAddressFromPublicKey(
      base58Encode(nacl.sign.keyPair().publicKey)
    );
    const listChange = (peerAddress: string) => [
      'directSummaryChanged',
      {
        conversationId: reticulumDmConversationId(OWNER, peerAddress),
        peerAddress,
        silenceChanged: true,
      },
    ];
    const groupsChanged = ['summaryChanged', { silenceChanged: true }];

    // The stranger has no row that would have to go.
    manager.setBlockedAddresses(OWNER, [PEER, stranger, OWNER, 'nonsense']);
    expect(emitted).toEqual([groupsChanged, listChange(PEER)]);

    emitted.length = 0;
    manager.setBlockedAddresses(OWNER, [stranger, PEER]);
    expect(emitted).toEqual([]);

    const change = (scopeType: string, scopeId: string, active: boolean) => [
      'silenceChanged',
      {
        ownerAddress: OWNER,
        targetAddress: PEER,
        scopeType,
        scopeId,
        expiresAt: active ? null : 0,
        active,
        blocked: true,
      },
    ];
    manager.setBlockedAddresses(OWNER, [stranger]);
    expect(emitted).toEqual([
      change('dm', DM_ID, false),
      change('group', String(GROUP_ID), false),
      groupsChanged,
      listChange(PEER),
    ]);
    emitted.length = 0;
    manager.setBlockedAddresses(OWNER, [stranger, PEER]);
    expect(emitted).toEqual([
      change('dm', DM_ID, true),
      change('group', String(GROUP_ID), true),
      groupsChanged,
      listChange(PEER),
    ]);
  });

  it('says nothing for an account without blocks', () => {
    const { manager, emitted } = setup();
    manager.setBlockedAddresses(OWNER, []);
    manager.setBlockedAddresses('nonsense', [PEER]);
    expect(emitted).toEqual([]);
  });

  it('is per account, and kept when a sign-out does not go through', async () => {
    const { manager, db, directHistory } = setup();
    db.insertDirectEvent(directEvent('dm-peer', PEER, OWNER, base), false);
    manager.setBlockedAddresses(OWNER, [PEER]);
    await manager.clearLocalAccountState();
    manager.setLocalDmAddresses([OWNER]);
    expect(directHistory()).toEqual([]);

    const other = deriveAddressFromPublicKey(
      base58Encode(nacl.sign.keyPair().publicKey)
    );
    manager.setBlockedAddresses(other, []);
    expect(directHistory()).toEqual([]);
  });

  describe('calls', () => {
    const keys = nacl.sign.keyPair();
    const publicKey = base58Encode(keys.publicKey);
    const me = deriveAddressFromPublicKey(publicKey);

    const setupCalls = () => {
      const context = setup({
        signLocalFields: async (fields) => ({
          authorAddress: me,
          authorPublicKey: publicKey,
          signature: base58Encode(
            nacl.sign.detached(
              new Uint8Array(
                canonicalizeForSigning({
                  ...fields,
                  authorAddress: me,
                  authorPublicKey: publicKey,
                } as never)
              ),
              keys.secretKey
            )
          ),
        }),
      });
      context.manager.setLocalDmAddresses([me]);
      const wires: any[] = [];
      Object.assign(context.manager, {
        directCallHistoryPeerHashes: () => ['f'.repeat(32)],
        isVerifiedDirectCallHistoryPeer: () => true,
        sendToPeer: async (_peer: string, wire: unknown) => {
          wires.push(wire);
          return { ok: true };
        },
      });
      return {
        ...context,
        wires,
        missedCall: (callId: string) =>
          context.manager.recordDirectCallHistory({
            callId,
            localAddress: me,
            remoteAddress: PEER,
            direction: 'inbound',
            outcome: 'missed',
            startedAt: Date.now() - 2_000,
            endedAt: Date.now() - 1_000,
          }),
      };
    };

    const missed = (manager: ReticulumChatManager) => ({
      unread: manager.getDirectCallHistory(me, undefined, 50, true).length,
      badge: manager.getDirectSummaries(me)[0]?.unreadMissedCallCount ?? 0,
    });

    it('leaves out their calls, and the account still keeps them', async () => {
      const { manager, db, emitted, missedCall, wires } = setupCalls();
      await missedCall('call_before_1');
      expect(missed(manager)).toEqual({ unread: 1, badge: 1 });
      manager.setBlockedAddresses(me, [PEER]);
      expect(missed(manager)).toEqual({ unread: 0, badge: 0 });

      emitted.length = 0;
      await missedCall('call_blocked_1');
      expect(emitted).toEqual([]);
      expect(manager.getDirectCallHistory(me, PEER)).toEqual([]);
      expect(manager.getDirectSummaries(me)).toEqual([]);
      expect(db.getDirectCallHistory(me, PEER)).toHaveLength(2);
      // The account's other devices get the record as before.
      expect(wires).toHaveLength(2);
      expect(JSON.stringify(wires[1])).not.toContain('readAt');
    });

    it('does not bring up a call missed meanwhile after an unblock', async () => {
      const { manager, missedCall } = setupCalls();
      manager.setBlockedAddresses(me, [PEER]);
      await missedCall('call_blocked_1');
      manager.setBlockedAddresses(me, []);
      expect(manager.getDirectCallHistory(me, PEER)).toHaveLength(1);
      expect(missed(manager)).toEqual({ unread: 0, badge: 0 });

      await missedCall('call_after_1');
      expect(missed(manager)).toEqual({ unread: 1, badge: 1 });
    });

    it('also not one that another device of the account reported', async () => {
      const elsewhere = setupCalls();
      await elsewhere.missedCall('call_blocked_1');
      const { manager, emitted } = setupCalls();
      manager.setBlockedAddresses(me, [PEER]);
      emitted.length = 0;
      (manager as any).handleDirectCallHistory(
        elsewhere.wires[0],
        'f'.repeat(32)
      );
      expect(emitted).toEqual([]);
      manager.setBlockedAddresses(me, []);
      expect(manager.getDirectCallHistory(me, PEER)).toHaveLength(1);
      expect(missed(manager)).toEqual({ unread: 0, badge: 0 });
    });
  });
});
