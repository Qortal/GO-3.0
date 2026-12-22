import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';

// Under Vitest `better-sqlite3` resolves to a statement-shape mock. These
// tests run the real ReticulumChatDatabase SQL against Node's built-in SQLite
// (node:sqlite) through a minimal better-sqlite3 adapter, so the expiry
// writers, the reconcile, the one-time migration and the expired markers
// really run.
vi.mock('better-sqlite3', async () => {
  const { createRequire } = await import('node:module');
  const load = createRequire(import.meta.url);
  const { DatabaseSync } = load('node:sqlite') as {
    DatabaseSync: new (file: string) => any;
  };
  class Statement {
    constructor(private readonly statement: any) {}
    run(...args: unknown[]) {
      const result = this.statement.run(...args);
      return {
        changes: Number(result.changes),
        lastInsertRowid: result.lastInsertRowid,
      };
    }
    get(...args: unknown[]) {
      return this.statement.get(...args);
    }
    all(...args: unknown[]) {
      return this.statement.all(...args);
    }
  }
  class Database {
    private readonly db: any;
    private depth = 0;
    constructor(file: string) {
      this.db = new DatabaseSync(file);
    }
    prepare(sql: string) {
      return new Statement(this.db.prepare(sql));
    }
    exec(sql: string) {
      this.db.exec(sql);
      return this;
    }
    pragma(source: string, options?: { simple?: boolean }) {
      const rows = this.db.prepare(`PRAGMA ${source}`).all();
      if (options?.simple) {
        return rows[0] ? Object.values(rows[0])[0] : undefined;
      }
      return rows;
    }
    get inTransaction() {
      return this.db.isTransaction;
    }
    transaction(fn: (...args: any[]) => any) {
      const wrapped = (...args: any[]) => {
        const nested = this.db.isTransaction;
        const savepoint = `sp_${++this.depth}`;
        this.db.exec(nested ? `SAVEPOINT ${savepoint}` : 'BEGIN');
        try {
          const result = fn(...args);
          this.db.exec(nested ? `RELEASE ${savepoint}` : 'COMMIT');
          return result;
        } catch (err) {
          this.db.exec(
            nested
              ? `ROLLBACK TO ${savepoint}; RELEASE ${savepoint}`
              : 'ROLLBACK'
          );
          throw err;
        } finally {
          this.depth -= 1;
        }
      };
      (wrapped as any).immediate = wrapped;
      (wrapped as any).deferred = wrapped;
      (wrapped as any).exclusive = wrapped;
      return wrapped;
    }
    close() {
      if (this.db.isOpen) this.db.close();
    }
    get open() {
      return this.db.isOpen;
    }
  }
  return { default: Database };
});

import { ReticulumChatDatabase } from './reticulum-chat-db';
import type { ReticulumChatEvent } from './reticulum-chat';

const AUTHOR = 'QauthorAddress111111111111111111';
const GROUP_ID = 42;
const STREAM_ID = 'e'.repeat(32);
const DAY = 24 * 60 * 60_000;
const NO_EXPIRY_MIGRATION = 'no-expiry-message-reconcile-v1';

const open: ReticulumChatDatabase[] = [];
const roots: string[] = [];

afterEach(() => {
  for (const db of open.splice(0)) db.close();
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
  vi.restoreAllMocks();
});

function tempDbPath(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rchat-no-expiry-db-'));
  roots.push(root);
  return path.join(root, 'reticulum-chat.db');
}

function openDb(dbPath = tempDbPath()): ReticulumChatDatabase {
  const db = new ReticulumChatDatabase(dbPath);
  open.push(db);
  return db;
}

function closeDb(db: ReticulumChatDatabase): void {
  open.splice(open.indexOf(db), 1);
  db.close();
}

const raw = (db: ReticulumChatDatabase) => (db as any).db;

function addChannel(
  db: ReticulumChatDatabase,
  channelId: string,
  expiryDurationMs?: number,
  updatedAt = Date.now()
): void {
  db.upsertChannel({
    groupId: GROUP_ID,
    channelId,
    name: channelId,
    position: 2,
    archived: false,
    writeMode: 'members' as const,
    readMode: 'members' as const,
    ...(expiryDurationMs !== undefined ? { expiryDurationMs } : {}),
    createdBy: AUTHOR,
    createdAt: updatedAt,
    updatedAt,
  });
}

function post(
  eventId: string,
  seq: number,
  channelId: string,
  payload: Record<string, unknown>,
  timestamp = Date.now() - 60_000
): ReticulumChatEvent {
  return {
    eventId,
    groupId: GROUP_ID,
    channelId,
    authorAddress: AUTHOR,
    authorPublicKey: 'pk',
    authorStreamId: STREAM_ID,
    authorSeq: seq,
    timestamp,
    eventType: 'message',
    encryptedPayload: JSON.stringify(payload),
    payloadHash: `hash-${eventId}`,
    mentionAddressHashes: [],
    signature: `sig-${eventId}`,
  };
}

function edit(
  eventId: string,
  seq: number,
  target: ReticulumChatEvent,
  timestamp = target.timestamp + 1
): ReticulumChatEvent {
  return {
    ...post(eventId, seq, target.channelId, { messageText: 'edited' }),
    eventType: 'edit',
    targetEventId: target.eventId,
    timestamp,
  };
}

function storedExpiry(db: ReticulumChatDatabase, eventId: string) {
  const event = raw(db)
    .prepare(
      `SELECT expires_at, message_expiry_duration_ms
       FROM reticulum_chat_events WHERE event_id = ?`
    )
    .get(eventId);
  const header = raw(db)
    .prepare(
      `SELECT expires_at, message_expiry_duration_ms
       FROM rchat_event_headers WHERE event_id = ?`
    )
    .get(eventId);
  const projection = raw(db)
    .prepare(
      `SELECT expires_at FROM rchat_message_projection WHERE root_event_id = ?`
    )
    .get(eventId);
  return {
    eventExpiresAt: event?.expires_at ?? null,
    eventMessageExpiry: event?.message_expiry_duration_ms ?? null,
    headerExpiresAt: header?.expires_at ?? null,
    headerMessageExpiry: header?.message_expiry_duration_ms ?? null,
    projectionExpiresAt: projection?.expires_at ?? null,
  };
}

function hasMarker(db: ReticulumChatDatabase, eventId: string): boolean {
  return Boolean(
    raw(db)
      .prepare('SELECT 1 FROM rchat_expired_event_markers WHERE event_id = ?')
      .get(eventId)
  );
}

/** Rewrite a stored post the way GO before "No expiry" stored it. */
function storeAsBeforeNoExpiry(
  db: ReticulumChatDatabase,
  eventId: string,
  expiresAt: number
): void {
  for (const table of ['reticulum_chat_events', 'rchat_event_headers']) {
    raw(db)
      .prepare(
        `UPDATE ${table}
         SET expires_at = ?, message_expiry_duration_ms = NULL
         WHERE event_id = ?`
      )
      .run(expiresAt, eventId);
    raw(db)
      .prepare(`UPDATE ${table} SET expires_at = ? WHERE target_event_id = ?`)
      .run(expiresAt, eventId);
  }
  raw(db)
    .prepare(
      `UPDATE rchat_message_projection SET expires_at = ? WHERE root_event_id = ?`
    )
    .run(expiresAt, eventId);
}

function forgetNoExpiryMigration(db: ReticulumChatDatabase): void {
  raw(db)
    .prepare('DELETE FROM rchat_schema_migrations WHERE name = ?')
    .run(NO_EXPIRY_MIGRATION);
  raw(db).prepare('DELETE FROM rchat_channel_expiry_reconciliation').run();
}

function reconcileAll(db: ReticulumChatDatabase) {
  const resolutions: Array<{ eventId: string; expiresAt: number | null }> = [];
  for (const target of db.getChannelExpiryReconciliationTargets(GROUP_ID)) {
    for (let i = 0; i < 20; i++) {
      const batch = db.reconcileChannelMessageExpiries(
        target.groupId,
        target.channelId
      );
      resolutions.push(...batch.resolutions);
      if (!batch.hasMore) break;
    }
  }
  return resolutions;
}

describe('"No expiry" posts (expiryDurationMs 0)', () => {
  it('stores a "No expiry" post without an expiry in a channel that has one, as 0 in the event and header rows', () => {
    const db = openDb();
    addChannel(db, 'hour-channel', 60 * 60_000);
    const event = post('never', 1, 'hour-channel', {
      messageText: 'never expires',
      expiryDurationMs: 0,
    });

    expect(db.insertEvent(event, false)).toBe(true);
    expect(db.getEventExpiresAt(event.eventId)).toBeNull();
    expect(storedExpiry(db, event.eventId)).toEqual({
      eventExpiresAt: null,
      eventMessageExpiry: 0,
      headerExpiresAt: null,
      headerMessageExpiry: 0,
      projectionExpiresAt: null,
    });
    expect((db as any).memoryMeta.get(event.eventId)).toMatchObject({
      expiresAt: null,
      messageExpiryDurationMs: null,
    });
    expect(db.pruneExpiredMessages(Date.now() + 365 * DAY)).toBe(0);
    expect(db.getEvent(event.eventId)?.eventId).toBe(event.eventId);
  });

  it('overrides the built-in expiry of Q-Land (1 day) and General (30 days), whichever key carries the 0', () => {
    const db = openDb();
    const old = Date.now() - 31 * DAY;
    const qortalLand = post(
      'q-land-never',
      1,
      'qortal-land',
      { messageText: 'q-land', expiryDurationMs: 0 },
      Date.now() - 2 * DAY
    );
    const general = post(
      'general-never',
      2,
      'general',
      { messageText: 'general', expiresInMs: 0 },
      old
    );
    const legacyKey = post(
      'general-never-legacy-key',
      3,
      'general',
      { messageText: 'general', messageExpiryDurationMs: 0 },
      old
    );
    const inherits = post(
      'q-land-inherits',
      4,
      'qortal-land',
      { messageText: 'q-land' },
      Date.now() - 2 * DAY
    );

    expect(db.insertEvent(qortalLand, false)).toBe(true);
    expect(db.insertEvent(general, false)).toBe(true);
    expect(db.insertEvent(legacyKey, false)).toBe(true);
    expect(db.getEventExpiresAt(qortalLand.eventId)).toBeNull();
    expect(db.getEventExpiresAt(general.eventId)).toBeNull();
    expect(db.getEventExpiresAt(legacyKey.eventId)).toBeNull();
    // Without the 0 the built-in channel expiry still applies: a 2-day-old
    // Q-Land post arrives expired and only leaves a marker.
    expect(db.insertEvent(inherits, false)).toBe(false);
    expect(hasMarker(db, inherits.eventId)).toBe(true);
  });

  it('gives edits of a "No expiry" post no expiry either', () => {
    const db = openDb();
    addChannel(db, 'minute-channel', 60_000);
    const root = post(
      'never-root',
      1,
      'minute-channel',
      { messageText: 'root', expiryDurationMs: 0 },
      Date.now() - 10 * 60_000
    );
    const change = edit('never-edit', 2, root);

    expect(db.insertEvent(root, false)).toBe(true);
    expect(db.insertEvent(change, false)).toBe(true);
    expect(db.getEventExpiresAt(change.eventId)).toBeNull();
  });

  it('keeps a stored "No expiry" post without an expiry when the channel expiry changes', () => {
    const db = openDb();
    const timestamp = Date.now() - 60_000;
    addChannel(db, 'changing', 60 * 60_000, timestamp);
    const never = post('never', 1, 'changing', {
      messageText: 'never',
      expiryDurationMs: 0,
    });
    const normal = post('normal', 2, 'changing', { messageText: 'normal' });
    expect(db.insertEvent(never, false)).toBe(true);
    expect(db.insertEvent(normal, false)).toBe(true);

    addChannel(db, 'changing', 2 * 60 * 60_000, timestamp + 1);
    expect(reconcileAll(db)).toEqual([
      { eventId: never.eventId, expiresAt: null },
      {
        eventId: normal.eventId,
        expiresAt: normal.timestamp + 2 * 60 * 60_000,
      },
    ]);
    expect(storedExpiry(db, never.eventId)).toMatchObject({
      eventExpiresAt: null,
      eventMessageExpiry: 0,
      headerMessageExpiry: 0,
      projectionExpiresAt: null,
    });
    expect((db as any).memoryMeta.get(never.eventId)).toMatchObject({
      expiresAt: null,
      messageExpiryDurationMs: null,
    });
  });

  it('reads the stored 0, not the scrubbed payload, when it reconciles a deleted "No expiry" post', () => {
    const db = openDb();
    const timestamp = Date.now() - 60_000;
    addChannel(db, 'changing', 60 * 60_000, timestamp);
    const never = post('never', 1, 'changing', {
      messageText: 'never',
      expiryDurationMs: 0,
    });
    const removal: ReticulumChatEvent = {
      ...post('never-delete', 2, 'changing', {}),
      eventType: 'delete',
      targetEventId: never.eventId,
      timestamp: never.timestamp + 1,
    };
    expect(db.insertEvent(never, false)).toBe(true);
    expect(db.insertEvent(removal, false)).toBe(true);
    expect(
      raw(db)
        .prepare(
          'SELECT encrypted_payload FROM reticulum_chat_events WHERE event_id = ?'
        )
        .get(never.eventId).encrypted_payload
    ).not.toContain('expiryDurationMs');

    addChannel(db, 'changing', 2 * 60 * 60_000, timestamp + 1);
    expect(reconcileAll(db)).toEqual([
      { eventId: never.eventId, expiresAt: null },
    ]);
    expect(storedExpiry(db, never.eventId)).toMatchObject({
      eventExpiresAt: null,
      eventMessageExpiry: 0,
      headerMessageExpiry: 0,
    });
  });

  it('clears the channel expiry of "No expiry" posts stored by an earlier version, once, on the next open', () => {
    const dbPath = tempDbPath();
    const first = openDb(dbPath);
    const timestamp = Date.now() - 60_000;
    addChannel(first, 'hour-channel', 60 * 60_000, timestamp);
    addChannel(first, 'open-channel', undefined, timestamp);
    const never = post('never', 1, 'hour-channel', {
      messageText: 'never',
      expiryDurationMs: 0,
    });
    const neverEdit = edit('never-edit', 2, never);
    const normal = post('normal', 3, 'hour-channel', { messageText: 'normal' });
    const gone = post(
      'gone',
      4,
      'hour-channel',
      { messageText: 'gone', expiryDurationMs: 0 },
      Date.now() - 2 * 60 * 60_000
    );
    const neverInGeneral = post('never-general', 5, 'general', {
      messageText: 'never',
      expiryDurationMs: 0,
    });
    const openPost = post('open', 6, 'open-channel', { messageText: 'open' });
    // A channel with an expiry but no "No expiry" post, one payload of it not
    // JSON: not queued, and the migration does not fail on it.
    addChannel(first, 'quiet-channel', 60 * 60_000, timestamp);
    const quiet = post('quiet', 7, 'quiet-channel', { messageText: 'quiet' });
    const opaque: ReticulumChatEvent = {
      ...post('opaque', 8, 'quiet-channel', {}),
      encryptedPayload: 'ciphertext-opaque',
    };
    // A channel GO holds no settings for: its expiry is unknown here.
    const ghost = post('ghost', 9, 'ghost-channel', {
      messageText: 'ghost',
      expiryDurationMs: 0,
    });
    for (const event of [
      never,
      neverEdit,
      normal,
      gone,
      neverInGeneral,
      openPost,
      quiet,
      opaque,
      ghost,
    ]) {
      expect(first.insertEvent(event, false)).toBe(true);
    }
    // As GO without "No expiry" stored them: channel expiry, no message
    // expiry. "gone" already expired before the update.
    storeAsBeforeNoExpiry(first, never.eventId, never.timestamp + 60 * 60_000);
    storeAsBeforeNoExpiry(first, gone.eventId, Date.now() - 60_000);
    storeAsBeforeNoExpiry(
      first,
      neverInGeneral.eventId,
      neverInGeneral.timestamp + 30 * DAY
    );
    const ghostExpiresAt = ghost.timestamp + 60 * 60_000;
    storeAsBeforeNoExpiry(first, ghost.eventId, ghostExpiresAt);
    forgetNoExpiryMigration(first);
    closeDb(first);

    const second = openDb(dbPath);
    expect(
      second
        .getChannelExpiryReconciliationTargets(GROUP_ID)
        .map((target) => target.channelId)
    ).toEqual(['general', 'hour-channel']);
    const resolutions = reconcileAll(second);
    expect(resolutions).toEqual(
      expect.arrayContaining([
        { eventId: never.eventId, expiresAt: null },
        { eventId: neverInGeneral.eventId, expiresAt: null },
        { eventId: normal.eventId, expiresAt: normal.timestamp + 60 * 60_000 },
      ])
    );
    expect(storedExpiry(second, never.eventId)).toEqual({
      eventExpiresAt: null,
      eventMessageExpiry: 0,
      headerExpiresAt: null,
      headerMessageExpiry: 0,
      projectionExpiresAt: null,
    });
    expect(second.getEventExpiresAt(neverEdit.eventId)).toBeNull();
    expect(second.getEventExpiresAt(quiet.eventId)).toBe(
      quiet.timestamp + 60 * 60_000
    );
    expect(second.getEventExpiresAt(ghost.eventId)).toBe(ghostExpiresAt);
    expect(second.getEventExpiresAt(neverInGeneral.eventId)).toBeNull();
    expect(second.getEventExpiresAt(normal.eventId)).toBe(
      normal.timestamp + 60 * 60_000
    );
    // Expired before the update: stays expired (pruned on open, with a
    // marker); the reconcile does not bring it back.
    expect(second.getEvent(gone.eventId)).toBeFalsy();
    expect(hasMarker(second, gone.eventId)).toBe(true);
    expect(second.getChannelExpiryReconciliationTargets(GROUP_ID)).toEqual([]);
    closeDb(second);

    // One time only: a later open queues nothing again.
    const third = openDb(dbPath);
    expect(third.getChannelExpiryReconciliationTargets(GROUP_ID)).toEqual([]);
  });

  it('restarts a channel reconcile that was already past a "No expiry" post when the migration runs', () => {
    const dbPath = tempDbPath();
    const first = openDb(dbPath);
    const timestamp = Date.now() - 60_000;
    addChannel(first, 'hour-channel', 60 * 60_000, timestamp);
    const never = post('never', 1, 'hour-channel', {
      messageText: 'never',
      expiryDurationMs: 0,
    });
    const normal = post('normal', 2, 'hour-channel', { messageText: 'normal' });
    expect(first.insertEvent(never, false)).toBe(true);
    expect(first.insertEvent(normal, false)).toBe(true);
    // The channel expiry changed and an earlier version's reconcile had
    // already handled "never" its way when the app closed.
    addChannel(first, 'hour-channel', 2 * 60 * 60_000, timestamp + 1);
    storeAsBeforeNoExpiry(
      first,
      never.eventId,
      never.timestamp + 2 * 60 * 60_000
    );
    raw(first)
      .prepare(
        `UPDATE rchat_channel_expiry_reconciliation
         SET after_timestamp = ?, after_event_id = ?
         WHERE group_id = ? AND channel_id = ?`
      )
      .run(never.timestamp, never.eventId, GROUP_ID, 'hour-channel');
    const revisionBefore = raw(first)
      .prepare(
        `SELECT revision FROM rchat_channel_expiry_reconciliation
         WHERE group_id = ? AND channel_id = ?`
      )
      .get(GROUP_ID, 'hour-channel').revision;
    raw(first)
      .prepare('DELETE FROM rchat_schema_migrations WHERE name = ?')
      .run(NO_EXPIRY_MIGRATION);
    closeDb(first);

    const second = openDb(dbPath);
    const queued = raw(second)
      .prepare(
        `SELECT revision, expiry_duration_ms, after_timestamp, after_event_id
         FROM rchat_channel_expiry_reconciliation
         WHERE group_id = ? AND channel_id = ?`
      )
      .get(GROUP_ID, 'hour-channel');
    expect(queued).toEqual({
      revision: revisionBefore + 1,
      expiry_duration_ms: 2 * 60 * 60_000,
      after_timestamp: -1,
      after_event_id: '',
    });
    expect(reconcileAll(second)).toEqual([
      { eventId: never.eventId, expiresAt: null },
      {
        eventId: normal.eventId,
        expiresAt: normal.timestamp + 2 * 60 * 60_000,
      },
    ]);
    expect(second.getEventExpiresAt(never.eventId)).toBeNull();
  });

  it('keeps the 30-day expiry of ordinary General posts when a restart cuts off the migration reconcile', () => {
    const dbPath = tempDbPath();
    const first = openDb(dbPath);
    const base = Date.now() - 60 * 60_000;
    const never = post(
      'never-general',
      1,
      'general',
      { messageText: 'never', expiryDurationMs: 0 },
      base
    );
    const normals = Array.from({ length: 5 }, (_, i) =>
      post(
        `normal-${i}`,
        i + 2,
        'general',
        { messageText: 'normal' },
        base + i + 1
      )
    );
    for (const event of [never, ...normals]) {
      expect(first.insertEvent(event, false)).toBe(true);
    }
    const expiresBefore = normals.map((event) =>
      first.getEventExpiresAt(event.eventId)
    );
    expect(expiresBefore.every((value) => typeof value === 'number')).toBe(
      true
    );
    // No 'general' channel row: the usual case.
    expect(
      raw(first)
        .prepare(
          `SELECT 1 FROM reticulum_chat_channels
           WHERE group_id = ? AND channel_id = 'general'`
        )
        .get(GROUP_ID)
    ).toBeUndefined();
    storeAsBeforeNoExpiry(first, never.eventId, never.timestamp + 30 * DAY);
    forgetNoExpiryMigration(first);
    closeDb(first);

    // The first open after the update handles one batch, then GO is closed.
    const second = openDb(dbPath);
    expect(
      second.reconcileChannelMessageExpiries(GROUP_ID, 'general', 2).hasMore
    ).toBe(true);
    closeDb(second);

    const third = openDb(dbPath);
    expect(third.getChannelExpiryReconciliationTargets(GROUP_ID)).toEqual([
      expect.objectContaining({ channelId: 'general' }),
    ]);
    reconcileAll(third);
    expect(third.getEventExpiresAt(never.eventId)).toBeNull();
    expect(
      normals.map((event) => third.getEventExpiresAt(event.eventId))
    ).toEqual(expiresBefore);
    expect(storedExpiry(third, normals[4].eventId)).toMatchObject({
      eventExpiresAt: expiresBefore[4],
      headerExpiresAt: expiresBefore[4],
      projectionExpiresAt: expiresBefore[4],
    });
  });

  it('keeps the 30-day expiry of ordinary General posts when the migration restarts a General reconcile queued without an expiry', () => {
    const dbPath = tempDbPath();
    const first = openDb(dbPath);
    const base = Date.now() - 60 * 60_000;
    const never = post(
      'never-general',
      1,
      'general',
      { messageText: 'never', expiryDurationMs: 0 },
      base
    );
    const normals = Array.from({ length: 3 }, (_, i) =>
      post(
        `normal-${i}`,
        i + 2,
        'general',
        { messageText: 'normal' },
        base + i + 1
      )
    );
    for (const event of [never, ...normals]) {
      expect(first.insertEvent(event, false)).toBe(true);
    }
    const expiresBefore = normals.map((event) =>
      first.getEventExpiresAt(event.eventId)
    );
    storeAsBeforeNoExpiry(first, never.eventId, never.timestamp + 30 * DAY);
    forgetNoExpiryMigration(first);
    // A General reconcile an earlier version left pending, its expiry NULL.
    raw(first)
      .prepare(
        `INSERT INTO rchat_channel_expiry_reconciliation
           (group_id, channel_id, revision, expiry_duration_ms,
            after_timestamp, after_event_id, updated_at)
         VALUES (?, 'general', 1, NULL, ?, ?, ?)`
      )
      .run(GROUP_ID, normals[0].timestamp, normals[0].eventId, Date.now());
    closeDb(first);

    const second = openDb(dbPath);
    expect(
      raw(second)
        .prepare(
          `SELECT after_timestamp FROM rchat_channel_expiry_reconciliation
           WHERE group_id = ? AND channel_id = 'general'`
        )
        .get(GROUP_ID).after_timestamp
    ).toBe(-1);
    reconcileAll(second);
    expect(second.getEventExpiresAt(never.eventId)).toBeNull();
    expect(
      normals.map((event) => second.getEventExpiresAt(event.eventId))
    ).toEqual(expiresBefore);
  });

  it('stores a "No expiry" post again after an earlier version expired it, and drops its expired marker', () => {
    const db = openDb();
    addChannel(db, 'minute-channel', 60_000);
    const root = post(
      'never-root',
      1,
      'minute-channel',
      { messageText: 'root', expiryDurationMs: 0 },
      Date.now() - 10 * 60_000
    );
    const change = edit('never-edit', 2, root);
    const later = post(
      'later',
      4,
      'minute-channel',
      { messageText: 'later' },
      Date.now()
    );
    expect(db.insertEvent(root, false)).toBe(true);
    expect(db.insertEvent(change, false)).toBe(true);
    expect(db.insertEvent(later, false)).toBe(true);
    // An earlier version expired the post and its edit, leaving markers.
    storeAsBeforeNoExpiry(db, root.eventId, Date.now() - 1);
    expect(db.pruneExpiredMessages(Date.now())).toBe(1);
    expect(db.getEvent(root.eventId)).toBeFalsy();
    expect(hasMarker(db, root.eventId)).toBe(true);
    expect(hasMarker(db, change.eventId)).toBe(true);

    // A history page brings the post back.
    expect(db.insertEvent(root, false)).toBe(true);
    expect(db.insertEvent(change, false)).toBe(true);
    expect(db.getEventExpiresAt(root.eventId)).toBeNull();
    expect(hasMarker(db, root.eventId)).toBe(false);
    expect(hasMarker(db, change.eventId)).toBe(false);
    // Seq 3 never arrived: it is still a gap to repair; 1 and 2 are known.
    expect(db.getAuthorSequenceGaps(GROUP_ID, 10)).toEqual([
      expect.objectContaining({ fromSeq: 3, toSeq: 3 }),
    ]);
  });
});
