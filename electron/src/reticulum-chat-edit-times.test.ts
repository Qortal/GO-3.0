import fs from 'fs';
import os from 'os';
import path from 'path';
import nacl from 'tweetnacl';
import { afterEach, describe, expect, it, vi } from 'vitest';
// Under Vitest `better-sqlite3` resolves to a statement-shape mock. These
// tests run the engine's real SQL against Node's built-in SQLite
// (node:sqlite) through a minimal better-sqlite3 adapter.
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

import {
  buildReticulumChatSignedFields,
  hashReticulumChatPayload,
  ReticulumChatManager,
  type ReticulumChatEvent,
} from './reticulum-chat';
import type { ReticulumChatDatabase } from './reticulum-chat-db';
import {
  base58Encode,
  canonicalizeForSigning,
  deriveAddressFromPublicKey,
} from './presence';

const GROUP_ID = 77;
const START = Date.now() - 60 * 60_000;
const roots: string[] = [];
const managers: ReticulumChatManager[] = [];

afterEach(() => {
  for (const manager of managers.splice(0)) manager.close();
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

/** Somebody who posts in the group: one signed event after the other. */
const author = () => {
  const keys = nacl.sign.keyPair();
  const publicKey = base58Encode(keys.publicKey);
  let seq = 0;
  return (
    eventId: string,
    minute: number,
    more: Partial<ReticulumChatEvent> = {}
  ): ReticulumChatEvent => {
    const encryptedPayload = JSON.stringify({ messageText: eventId });
    const event: ReticulumChatEvent = {
      eventId,
      groupId: GROUP_ID,
      channelId: 'general',
      authorAddress: deriveAddressFromPublicKey(publicKey),
      authorPublicKey: publicKey,
      authorStreamId: 'd'.repeat(32),
      authorSeq: ++seq,
      timestamp: START + minute * 60_000,
      eventType: 'message',
      encryptedPayload,
      payloadHash: hashReticulumChatPayload(encryptedPayload),
      mentionAddressHashes: [],
      signature: '',
      ...more,
    };
    event.signature = base58Encode(
      nacl.sign.detached(
        new Uint8Array(
          canonicalizeForSigning(buildReticulumChatSignedFields(event))
        ),
        keys.secretKey
      )
    );
    return event;
  };
};

const edit = (targetEventId: string) =>
  ({ eventType: 'edit', targetEventId }) as const;

const open = (events: ReticulumChatEvent[]) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rchat-edit-times-'));
  roots.push(root);
  const manager = new ReticulumChatManager({
    dbPath: path.join(root, 'reticulum-chat.db'),
  });
  managers.push(manager);
  manager.setLocalGroupMemberships([GROUP_ID]);
  const db = (manager as unknown as { db: ReticulumChatDatabase }).db;
  for (const event of events) expect(db.insertEvent(event, false)).toBe(true);
  return { db, manager };
};

/** What the chat gets: each message's text and when it was edited. */
const shown = (events: Array<Record<string, any>>) =>
  Object.fromEntries(
    events.map((event) => [
      event.eventId,
      {
        text: JSON.parse(event.encryptedPayload).messageText,
        edited: event.editTimestamps?.map(
          (time: number) => (time - START) / 60_000
        ),
      },
    ])
  );

describe('when a message was edited', () => {
  it('comes with the messages of a channel that is opened again', () => {
    const anna = author();
    const { manager } = open([
      anna('never', 1),
      anna('once', 2),
      anna('twice', 3),
      anna('once-new', 4, edit('once')),
      anna('twice-new', 5, edit('twice')),
      anna('twice-newer', 6, edit('twice')),
    ]);
    const expected = {
      never: { text: 'never', edited: undefined },
      once: { text: 'once-new', edited: [4] },
      twice: { text: 'twice-newer', edited: [5, 6] },
    };
    expect(shown(manager.getMessageHistory(GROUP_ID, 'general', 50))).toEqual(
      expected
    );
    expect(
      shown(manager.getMessageHistoryPage(GROUP_ID, 'general', 50).events)
    ).toEqual(expected);
  });

  it('comes with a conversation, and with the messages around one', async () => {
    const anna = author();
    const { manager } = open([
      anna('first', 1),
      anna('reply', 2, { replyToEventId: 'first' }),
      anna('reply-new', 3, edit('reply')),
    ]);
    const expected = {
      first: { text: 'first', edited: undefined },
      reply: { text: 'reply-new', edited: [3] },
    };
    expect(
      shown(manager.getDiscussionMessages(GROUP_ID, 'general', 'first'))
    ).toEqual(expected);
    const around = await manager.getMessageWindowPageAroundEvent(
      GROUP_ID,
      'general',
      'first'
    );
    expect(shown(around.events)).toEqual(expected);
  });

  it("isn't changed by somebody else's edit of the message", () => {
    const anna = author();
    const bob = author();
    const { db, manager } = open([anna('message', 1)]);
    db.insertEvent(bob('not-his', 2, edit('message')), false);
    expect(shown(manager.getMessageHistory(GROUP_ID, 'general', 50))).toEqual({
      message: { text: 'message', edited: undefined },
    });
  });

  it('is the newest one when the edits themselves are gone', () => {
    const anna = author();
    const { db, manager } = open([
      anna('message', 1),
      anna('new', 2, edit('message')),
      anna('newer', 3, edit('message')),
    ]);
    (db as any).db.exec(
      "DELETE FROM reticulum_chat_events WHERE event_type = 'edit'"
    );
    (db as any).memoryEvents.clear();
    expect(shown(manager.getMessageHistory(GROUP_ID, 'general', 50))).toEqual({
      message: { text: 'newer', edited: [3] },
    });
  });
});

const conversation = (
  manager: ReturnType<typeof open>['manager'],
  from: string
) => {
  const events = manager.getDiscussionMessages(GROUP_ID, 'general', from);
  return {
    first: [...new Set(events.map((event: any) => event.discussionRootId))],
    messages: events.map((event) => event.eventId),
  };
};

describe('a conversation', () => {
  it('comes with the reactions to its messages, after them', () => {
    const anna = author();
    const bob = author();
    const react = (targetEventId: string) => ({
      eventType: 'reaction_add' as const,
      targetEventId,
    });
    const { manager } = open([
      anna('elsewhere', 1),
      anna('first', 2),
      bob('to-first', 3, react('first')),
      bob('to-elsewhere', 4, react('elsewhere')),
      anna('reply', 5, { replyToEventId: 'first' }),
      bob('to-reply', 6, react('reply')),
    ]);
    expect(
      manager
        .getDiscussionMessages(GROUP_ID, 'general', 'reply')
        .map((event) => event.eventId)
    ).toEqual(['first', 'reply', 'to-first', 'to-reply']);
  });

  it('is whole without its first message, which expired or never came', () => {
    const anna = author();
    const { manager } = open([
      anna('other-first', 1),
      anna('other-reply', 2, { replyToEventId: 'other-first' }),
      anna('reply', 3, { replyToEventId: 'gone' }),
      anna('deeper', 4, { replyToEventId: 'reply' }),
      anna('beside', 5, { replyToEventId: 'gone' }),
    ]);
    // From any message in it, and by the missing one, as it is read again.
    for (const from of ['reply', 'deeper', 'beside', 'gone']) {
      expect(conversation(manager, from)).toEqual({
        first: ['gone'],
        messages: ['reply', 'deeper', 'beside'],
      });
    }
    expect(manager.getDiscussionMessages(GROUP_ID, 'general', 'none')).toEqual(
      []
    );
    // A new answer changes the count, which is what lets a window read again.
    expect(manager.getDiscussionIndex(GROUP_ID, 'general')).toEqual({
      replyCounts: { gone: 3, 'other-first': 1 },
      rootByEventId: { gone: 'gone', 'other-first': 'other-first' },
    });
  });

  it('has the same first message when a clock is wrong or an author hidden', () => {
    const anna = author();
    const bob = author();
    const { db, manager } = open([
      anna('early', 1, { replyToEventId: 'reply' }),
      bob('reply', 2, { replyToEventId: 'gone' }),
      anna('late', 3, { replyToEventId: 'gone' }),
    ]);
    expect(conversation(manager, 'early')).toEqual({
      first: ['gone'],
      messages: ['early', 'reply', 'late'],
    });
    const hidden = bob('unused', 4).authorAddress;
    expect(
      db.getDiscussionMessages(GROUP_ID, 'general', 'early', [hidden])
    ).toMatchObject({
      rootEventId: 'gone',
      messages: [{ eventId: 'early' }, { eventId: 'late' }],
    });
  });

  it('that goes round in a circle begins with the message it was opened from', () => {
    const anna = author();
    const names = ['a', 'b', 'c', 'd'];
    const { manager } = open(
      names.map((name, index) =>
        anna(name, index + 1, { replyToEventId: names[(index + 1) % 4] })
      )
    );
    for (const from of names) {
      expect(conversation(manager, from)).toEqual({
        first: [from],
        messages: [from, ...names.filter((name) => name !== from)],
      });
    }
  });

  it('is looked up by what each message answers, never in the whole channel', () => {
    const { db } = open([]);
    const sqlite = (db as any).db;
    const plans: string[] = [];
    const prepare = sqlite.prepare.bind(sqlite);
    sqlite.prepare = (sql: string) => {
      const statement = prepare(sql);
      if (!sql.includes('RECURSIVE')) return statement;
      const plan = prepare(`EXPLAIN QUERY PLAN ${sql}`);
      const noted = (values: unknown[]) =>
        plans.push(
          plan
            .all(...values)
            .map((row: any) => row.detail)
            .join('\n')
        );
      return {
        all: (...values: unknown[]) => (
          noted(values),
          statement.all(...values)
        ),
        get: (...values: unknown[]) => (
          noted(values),
          statement.get(...values)
        ),
      };
    };
    db.getDiscussionMessages(GROUP_ID, 'general', 'first');
    db.getDiscussionIndex(GROUP_ID, 'general');
    expect(plans).toHaveLength(3);
    expect(plans[0]).toMatch(/SEARCH parent .*root_event_id=\?/);
    for (const plan of plans.slice(1)) {
      expect(plan).toMatch(/SEARCH child .*reply_to_event_id=\?/);
    }
  });
});
