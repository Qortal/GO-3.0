import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Read marks left by a clock that was ahead, against the real SQL: under Vitest
// `better-sqlite3` resolves to a statement-shape mock, so these run
// ReticulumChatDatabase on Node's built-in SQLite (node:sqlite) through a
// minimal better-sqlite3 adapter (as in reticulum-chat-dm-unread-sql.test.ts).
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
  type ReticulumChatEvent,
} from './reticulum-chat-db';

const OWNER = 'QaU2XUB6iMgM9YUJnYRkxwVKJd322hJh91';
const PEER = 'QeLB8NZBjQkWYkRdw3renvRgB63DWR9E5E';
const CONVERSATION_ID = reticulumDmConversationId(OWNER, PEER);
const GROUP_ID = 7;
const CHANNEL = 'general';
const HOUR = 3_600_000;
const NOW = Date.UTC(2026, 11, 28, 12, 0, 0);

const post = (
  eventId: string,
  authorAddress: string,
  timestamp: number
): ReticulumChatEvent => ({
  eventId,
  groupId: GROUP_ID,
  channelId: CHANNEL,
  authorAddress,
  authorPublicKey: `public-key-${authorAddress}`,
  authorStreamId: (authorAddress === OWNER ? 'a' : 'b').repeat(32),
  authorSeq: 1,
  timestamp,
  eventType: 'message',
  encryptedPayload: 'ciphertext',
  payloadHash: `hash-${eventId}`,
  mentionAddressHashes: [],
  signature: `signature-${eventId}`,
});

const directMessage = (
  eventId: string,
  senderAddress: string,
  recipientAddress: string,
  timestamp: number
): ReticulumDmEvent => ({
  eventId,
  conversationId: CONVERSATION_ID,
  senderAddress,
  recipientAddress,
  senderPublicKey: `public-key-${senderAddress}`,
  senderSeq: timestamp,
  timestamp,
  eventType: 'message',
  payload: `payload-${eventId}`,
  payloadHash: `hash-${eventId}`,
  signature: `signature-${eventId}`,
});

describe('read marks from a clock that was ahead (real SQL)', () => {
  let dbPath: string;
  let db: ReticulumChatDatabase;
  const reopen = () => {
    db.close();
    db = new ReticulumChatDatabase(dbPath);
  };
  const readUpTo = (timestamp: number) =>
    db.markRead(GROUP_ID, CHANNEL, timestamp, OWNER);
  const unread = () => db.getChatSummaries(OWNER)[0].channels[0].unreadCount;

  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    dbPath = path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), 'rchat-future-read-marks-')),
      'reticulum-chat.db'
    );
    db = new ReticulumChatDatabase(dbPath);
  });
  afterEach(() => {
    db.close();
    fs.rmSync(path.dirname(dbPath), { recursive: true, force: true });
    vi.useRealTimers();
  });

  it('do not hide the messages that come once the clock is right', () => {
    vi.setSystemTime(NOW + HOUR);
    db.insertEvent(post('own', OWNER, NOW + HOUR), true);
    readUpTo(NOW + HOUR);
    db.insertDirectEvent(
      directMessage('own-dm', OWNER, PEER, NOW + HOUR),
      true
    );
    db.markDirectRead(CONVERSATION_ID, OWNER, NOW + HOUR);

    vi.setSystemTime(NOW);
    reopen();
    expect(db.getReadWatermark(GROUP_ID, CHANNEL, OWNER)).toBe(NOW);
    expect(db.getReadWatermarkLocalReadAt(GROUP_ID, CHANNEL, OWNER)).toBe(NOW);
    expect(db.getDirectReadWatermark(CONVERSATION_ID, OWNER)).toBe(NOW);

    vi.setSystemTime(NOW + 1_000);
    db.insertEvent(post('answer', PEER, NOW + 1_000), false);
    db.insertDirectEvent(
      directMessage('answer-dm', PEER, OWNER, NOW + 1_000),
      false
    );
    expect(unread()).toBe(1);
    expect(db.getDirectSummaries(OWNER)[0]?.unreadCount).toBe(1);
  });

  it('stay up to a message that was read, from a sender whose clock is fast', () => {
    const fast = NOW + 3 * 60_000;
    db.insertEvent(post('fast', PEER, fast), false);
    readUpTo(fast);
    expect(unread()).toBe(0);
    vi.setSystemTime(NOW + 30_000);
    reopen();
    expect(db.getReadWatermark(GROUP_ID, CHANNEL, OWNER)).toBe(fast);
    expect(unread()).toBe(0);
  });

  it('keep what was read when the clock is behind for one start', () => {
    db.insertEvent(post('one', PEER, NOW - 2 * 60_000), false);
    db.insertEvent({ ...post('two', PEER, NOW - 60_000), authorSeq: 2 }, false);
    readUpTo(NOW - 60_000);
    expect(unread()).toBe(0);

    vi.setSystemTime(NOW - 2 * HOUR);
    reopen();
    expect(unread()).toBe(0);
    vi.setSystemTime(NOW + 1_000);
    reopen();
    expect(unread()).toBe(0);

    db.insertEvent(
      { ...post('three', PEER, NOW + 1_000), authorSeq: 3 },
      false
    );
    expect(unread()).toBe(1);
  });
});
