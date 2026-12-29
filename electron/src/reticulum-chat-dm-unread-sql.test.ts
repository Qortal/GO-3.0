import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
// The DM unread count of reticulum-chat-dm-unread.test.ts, against the real
// SQL: under Vitest `better-sqlite3` resolves to a statement-shape mock, so
// these run ReticulumChatDatabase on Node's built-in SQLite (node:sqlite)
// through a minimal better-sqlite3 adapter (as in
// reticulum-chat-db-own-friend-events.test.ts). GO's phone runs the same SQL
// on sqlite-wasm.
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

import type { ReticulumDmEvent } from './reticulum-chat';
import {
  ReticulumChatDatabase,
  reticulumDmConversationId,
} from './reticulum-chat-db';

const OWNER = 'QaU2XUB6iMgM9YUJnYRkxwVKJd322hJh91';
const PEER = 'QeLB8NZBjQkWYkRdw3renvRgB63DWR9E5E';
const CONVERSATION_ID = reticulumDmConversationId(OWNER, PEER);

function tempDbPath(): string {
  const root = fs.mkdtempSync(
    path.join(os.tmpdir(), 'rchat-dm-unread-sql-test-')
  );
  return path.join(root, 'reticulum-chat.db');
}

function directEvent(
  eventId: string,
  senderAddress: string,
  recipientAddress: string,
  timestamp: number,
  eventType: ReticulumDmEvent['eventType'] = 'message',
  targetEventId?: string
): ReticulumDmEvent {
  return {
    eventId,
    conversationId: CONVERSATION_ID,
    senderAddress,
    recipientAddress,
    senderPublicKey: `public-key-${senderAddress}`,
    senderSeq: timestamp,
    timestamp,
    eventType,
    targetEventId,
    payload: `payload-${eventId}`,
    payloadHash: `hash-${eventId}`,
    signature: `signature-${eventId}`,
  };
}

describe('Reticulum DM unread count and deleted messages (real SQL)', () => {
  const databases: ReticulumChatDatabase[] = [];

  afterEach(() => {
    while (databases.length) databases.pop()?.close();
  });

  const openDb = () => {
    const db = new ReticulumChatDatabase(tempDbPath());
    databases.push(db);
    return db;
  };

  it('does not count a message its sender deleted before it was read', () => {
    const db = openDb();
    const base = Date.now() - 10_000;
    expect(
      db.insertDirectEvent(directEvent('sent', PEER, OWNER, base + 1), false)
    ).toBe(true);
    expect(db.getDirectSummaries(OWNER)[0]?.unreadCount).toBe(1);

    expect(
      db.insertDirectEvent(
        directEvent('deletion', PEER, OWNER, base + 2, 'delete', 'sent'),
        false
      )
    ).toBe(true);

    expect(db.getDirectSummaries(OWNER)[0]?.unreadCount).toBe(0);
    expect(db.getDirectSummaries(OWNER, PEER)[0]?.unreadCount).toBe(0);
  });

  it('stays read after the chat is read up to the newest message it shows', () => {
    // The chat shows the older message only, so it is read up to that one:
    // the deleted message, newer than it, must not keep the chat unread.
    const db = openDb();
    const base = Date.now() - 10_000;
    db.insertDirectEvent(directEvent('shown', PEER, OWNER, base + 1), false);
    db.insertDirectEvent(directEvent('sent', PEER, OWNER, base + 3), false);
    db.insertDirectEvent(
      directEvent('deletion', PEER, OWNER, base + 4, 'delete', 'sent'),
      false
    );

    db.markDirectRead(CONVERSATION_ID, OWNER, base + 1);

    expect(db.getDirectSummaries(OWNER)[0]?.unreadCount).toBe(0);
  });

  it('still counts the other unread messages of that chat', () => {
    const db = openDb();
    const base = Date.now() - 10_000;
    db.insertDirectEvent(directEvent('kept', PEER, OWNER, base + 1), false);
    db.insertDirectEvent(directEvent('sent', PEER, OWNER, base + 2), false);
    db.insertDirectEvent(directEvent('later', PEER, OWNER, base + 3), false);
    db.insertDirectEvent(
      directEvent('deletion', PEER, OWNER, base + 4, 'delete', 'sent'),
      false
    );

    expect(db.getDirectSummaries(OWNER)[0]?.unreadCount).toBe(2);
  });

  it('counts a message that only an edit replaced', () => {
    const db = openDb();
    const base = Date.now() - 10_000;
    db.insertDirectEvent(directEvent('sent', PEER, OWNER, base + 1), false);
    db.insertDirectEvent(
      directEvent('edited', PEER, OWNER, base + 2, 'edit', 'sent'),
      false
    );

    expect(db.getDirectSummaries(OWNER)[0]?.unreadCount).toBe(1);
  });

  it('says up to which message the chat was read', () => {
    const db = openDb();
    const base = Date.now() - 10_000;
    db.insertDirectEvent(directEvent('first', PEER, OWNER, base + 1), false);
    db.insertDirectEvent(directEvent('second', PEER, OWNER, base + 2), false);
    expect(db.getDirectSummaries(OWNER, PEER)[0]).toMatchObject({
      unreadCount: 2,
      readThroughTimestamp: 0,
    });

    db.markDirectRead(CONVERSATION_ID, OWNER, base + 1);

    expect(db.getDirectSummaries(OWNER, PEER)[0]).toMatchObject({
      unreadCount: 1,
      readThroughTimestamp: base + 1,
    });
    // The other side's reading is its own.
    expect(db.getDirectSummaries(PEER, OWNER)[0]?.readThroughTimestamp).toBe(0);
  });
});

describe('A page of older direct messages (real SQL)', () => {
  it('brings what changed in them, without reading every change of the chat', () => {
    const db = new ReticulumChatDatabase(tempDbPath());
    try {
      const base = Date.now() - 10_000;
      for (let at = 0; at < 6; at += 1) {
        db.insertDirectEvent(
          directEvent(`message-${at}`, PEER, OWNER, base + at),
          false
        );
        db.insertDirectEvent(
          directEvent(
            `change-${at}`,
            PEER,
            OWNER,
            base + 100 + at,
            at === 3 ? 'delete' : 'edit',
            `message-${at}`
          ),
          false
        );
      }
      const sqlite = (db as any).db;
      const prepare = vi.spyOn(sqlite, 'prepare');
      const page = db.getDirectMessagesBefore(CONVERSATION_ID, {
        before: { eventId: 'message-5', timestamp: base + 5 },
        limit: 3,
      });
      const asked = prepare.mock.calls
        .map(([sql]) => String(sql))
        .find((sql) => sql.includes('direct_changes'))!;
      prepare.mockRestore();

      expect(
        page.messages.map(({ edit, event }) => [event.eventId, edit?.eventId])
      ).toEqual([
        ['message-4', 'change-4'],
        ['message-2', 'change-2'],
      ]);
      const places = asked.split('?').length - 1;
      const steps = sqlite
        .prepare(`EXPLAIN QUERY PLAN ${asked}`)
        .all(...Array(places).fill('x'));
      expect(steps.map(({ detail }: any) => detail).join('; ')).toContain(
        '(target_event_id=?)'
      );
    } finally {
      db.close();
    }
  });
});
