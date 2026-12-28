import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
// The pages a DM loads while its reader scrolls up, against the real SQL:
// under Vitest `better-sqlite3` resolves to a statement-shape mock, so these
// run the chat engine on Node's built-in SQLite (node:sqlite) through a
// minimal better-sqlite3 adapter (as in reticulum-chat-dm-unread-sql.test.ts).
// GO's phone runs the same SQL on sqlite-wasm.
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

import { ReticulumChatManager, type ReticulumDmEvent } from './reticulum-chat';
import {
  type ReticulumChatDatabase,
  reticulumDmConversationId,
} from './reticulum-chat-db';

const OWNER = 'QaU2XUB6iMgM9YUJnYRkxwVKJd322hJh91';
const PEER = 'QeLB8NZBjQkWYkRdw3renvRgB63DWR9E5E';
const OTHER = 'QTprZDjoHNAxJSUdnVPzYgjJfQF1Cy1dq4';

const roots: string[] = [];
const managers: ReticulumChatManager[] = [];

const openManager = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rchat-dm-older-'));
  roots.push(root);
  const manager = new ReticulumChatManager({
    dbPath: path.join(root, 'reticulum-chat.db'),
  });
  managers.push(manager);
  manager.setLocalDmAddresses([OWNER]);
  return {
    manager,
    db: (manager as unknown as { db: ReticulumChatDatabase }).db,
  };
};

let seq = 0;
const event = (
  overrides: Partial<ReticulumDmEvent> &
    Pick<ReticulumDmEvent, 'eventId' | 'timestamp'>
): ReticulumDmEvent => {
  seq += 1;
  const senderAddress = overrides.senderAddress || PEER;
  const recipientAddress = overrides.recipientAddress || OWNER;
  return {
    conversationId: reticulumDmConversationId(senderAddress, recipientAddress),
    senderAddress,
    recipientAddress,
    senderPublicKey: 'public-key',
    senderStreamId: 'a'.repeat(32),
    senderSeq: seq,
    eventType: 'message',
    payload: JSON.stringify({ messageText: 'hello' }),
    payloadHash: `hash-${seq}`,
    signature: `signature-${seq}`,
    ...overrides,
  };
};

afterEach(() => {
  while (managers.length) managers.pop()!.close();
  while (roots.length) {
    fs.rmSync(roots.pop()!, { recursive: true, force: true });
  }
});

describe('getDirectHistoryBefore (real SQL)', () => {
  it('goes back page by page to the first event, missing and repeating none', () => {
    const { manager, db } = openManager();
    const base = Date.now() - 100_000;
    const ids: string[] = [];
    // Several events share a time, and a page ends in the middle of them.
    for (let index = 0; index < 25; index += 1) {
      const eventId = `m${String(index).padStart(2, '0')}`;
      ids.push(eventId);
      db.insertDirectEvent(
        event({
          eventId,
          timestamp: base + Math.floor(index / 5) * 10,
          eventType: index % 4 === 3 ? 'reaction_add' : 'message',
        }),
        false
      );
    }
    db.insertDirectEvent(
      event({
        eventId: 'elsewhere',
        recipientAddress: OTHER,
        timestamp: base + 5,
      }),
      false
    );

    const latest = manager.getDirectHistory(OWNER, PEER, 7);
    const seen = [latest];
    for (let page = latest; page.length === 7; ) {
      page = manager.getDirectHistoryBefore(
        OWNER,
        PEER,
        page[0].timestamp,
        page[0].eventId,
        7
      );
      seen.unshift(page);
    }

    expect(seen.map((page) => page.length)).toEqual([4, 7, 7, 7]);
    expect(seen.flat().map((entry) => entry.eventId)).toEqual(ids);
  });

  it('leaves out expired messages and those of a hidden person', () => {
    const { manager, db } = openManager();
    const base = Date.now() - 100_000;
    db.insertDirectEvent(event({ eventId: 'theirs', timestamp: base }), false);
    db.insertDirectEvent(
      event({
        eventId: 'gone',
        timestamp: base + 1,
        payload: JSON.stringify({ messageText: 'x', expiryDurationMs: 60_000 }),
      }),
      false
    );
    db.insertDirectEvent(
      event({
        eventId: 'mine',
        senderAddress: OWNER,
        recipientAddress: PEER,
        timestamp: base + 2,
      }),
      true
    );
    const older = () =>
      manager
        .getDirectHistoryBefore(OWNER, PEER, base + 10, 'latest')
        .map((entry) => entry.eventId);

    expect(older()).toEqual(['theirs', 'mine']);
    manager.setSilence(OWNER, PEER, 'dm', null);
    expect(older()).toEqual(['mine']);
    manager.clearSilence(OWNER, PEER, 'dm');
    expect(older()).toEqual(['theirs', 'mine']);
  });
});
