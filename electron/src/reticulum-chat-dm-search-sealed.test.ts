import fs from 'fs';
import os from 'os';
import path from 'path';
import nacl from 'tweetnacl';
import { afterEach, describe, expect, it, vi } from 'vitest';
// The DM search over end-to-end sealed DMs: the database can't match their
// text, so the manager opens the newest ones and matches the opened text.
// Runs ReticulumChatDatabase on Node's built-in SQLite (node:sqlite) through
// a minimal better-sqlite3 adapter (as in reticulum-chat-dm-unread-sql.test.ts):
// under Vitest `better-sqlite3` is otherwise a statement-shape mock. GO's
// phone runs the same SQL on sqlite-wasm.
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
  buildReticulumDmSignedFields,
  hashReticulumChatPayload,
  ReticulumChatManager,
  type ReticulumDmEvent,
} from './reticulum-chat';
import { reticulumDmConversationId } from './reticulum-chat-db';
import { sealPayload } from './reticulum-e2e';
import {
  base58Encode,
  canonicalizeForSigning,
  deriveAddressFromPublicKey,
} from './presence';

type Identity = { address: string; publicKey: string; secretKey: Uint8Array };

const roots: string[] = [];
const managers: ReticulumChatManager[] = [];

afterEach(() => {
  for (const manager of managers.splice(0)) manager.close();
  for (const root of roots.splice(0)) {
    fs.rmSync(root, { recursive: true, force: true });
  }
});

function identity(): Identity {
  const kp = nacl.sign.keyPair();
  const publicKey = base58Encode(kp.publicKey);
  return {
    address: deriveAddressFromPublicKey(publicKey),
    publicKey,
    secretKey: kp.secretKey,
  };
}

const convKey = (fill: number) => {
  const key = new Uint8Array(32).fill(fill);
  key[0] = 1;
  return key;
};

let seq = 0;
function dm(
  sender: Identity,
  recipient: Identity,
  eventId: string,
  text: string,
  options: {
    key?: Uint8Array;
    eventType?: 'message' | 'edit' | 'delete';
    targetEventId?: string;
  } = {}
): ReticulumDmEvent {
  seq += 1;
  const eventType = options.eventType ?? 'message';
  const conversationId = reticulumDmConversationId(
    sender.address,
    recipient.address
  );
  const plaintext = JSON.stringify({ messageText: text, expiryDurationMs: 0 });
  const payload = options.key
    ? sealPayload({
        plaintext,
        scope: 'd',
        key: options.key,
        info: {
          conversationId,
          eventId,
          senderAddress: sender.address,
          eventType,
        },
        expiryDurationMs: 0,
      })
    : plaintext;
  const event: ReticulumDmEvent = {
    eventId,
    conversationId,
    senderAddress: sender.address,
    recipientAddress: recipient.address,
    senderPublicKey: sender.publicKey,
    senderSeq: seq,
    timestamp: Date.now() - 60_000 + seq * 100,
    eventType,
    ...(options.targetEventId ? { targetEventId: options.targetEventId } : {}),
    payload,
    payloadHash: hashReticulumChatPayload(payload),
    signature: '',
  };
  event.signature = base58Encode(
    nacl.sign.detached(
      new Uint8Array(
        canonicalizeForSigning(buildReticulumDmSignedFields(event))
      ),
      sender.secretKey
    )
  );
  return event;
}

function makeManager(me: Identity) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rchat-dm-search-e2e-'));
  roots.push(root);
  const manager = new ReticulumChatManager({
    dbPath: path.join(root, 'reticulum-chat.db'),
  });
  managers.push(manager);
  manager.setLocalDmAddresses([me.address]);
  const store = (event: ReticulumDmEvent) =>
    expect((manager as any).acceptDirectEvent(event, false)).toBe(true);
  return { manager, store };
}

describe('DM search over sealed DMs', () => {
  it('finds a sealed DM by its opened text, with the plain ones, newest first', () => {
    const me = identity();
    const peer = identity();
    const key = convKey(4);
    const { manager, store } = makeManager(me);
    const conversationId = reticulumDmConversationId(me.address, peer.address);
    expect(manager.setE2eKeys({ dm: [{ conversationId, key }] }).ok).toBe(true);
    store(dm(peer, me, 'plain-old', 'Lunch at noon?'));
    store(dm(peer, me, 'sealed-hit', 'Lunch tomorrow then', { key }));
    store(dm(peer, me, 'sealed-miss', 'See you', { key }));

    const found = manager.searchDirectMessages(me.address, 'lunch', 60);
    expect(found.map((event) => event.eventId)).toEqual([
      'sealed-hit',
      'plain-old',
    ]);
    expect(found[0]).toMatchObject({
      payloadState: 'opened',
      openedPayload: JSON.stringify({
        messageText: 'Lunch tomorrow then',
        expiryDurationMs: 0,
      }),
    });
    expect(
      manager
        .searchDirectMessages(me.address, 'lunch', 1)
        .map((event) => event.eventId)
    ).toEqual(['sealed-hit']);
  });

  it('finds an edited sealed DM by its latest text only, and never a deleted one', () => {
    const me = identity();
    const peer = identity();
    const key = convKey(5);
    const { manager, store } = makeManager(me);
    manager.setE2eKeys({
      dm: [
        {
          conversationId: reticulumDmConversationId(me.address, peer.address),
          key,
        },
      ],
    });
    store(dm(peer, me, 'edited-message', 'first draft', { key }));
    store(
      dm(peer, me, 'edited-edit', 'final words', {
        key,
        eventType: 'edit',
        targetEventId: 'edited-message',
      })
    );
    store(dm(peer, me, 'gone-message', 'final answer', { key }));
    store(
      dm(peer, me, 'gone-delete', '', {
        key,
        eventType: 'delete',
        targetEventId: 'gone-message',
      })
    );
    expect(manager.searchDirectMessages(me.address, 'draft', 60)).toEqual([]);
    expect(
      manager
        .searchDirectMessages(me.address, 'final', 60)
        .map((event) => event.eventId)
    ).toEqual(['edited-edit']);
  });

  it('finds nothing sealed without the key or while locked, and notes nothing as waiting', () => {
    const me = identity();
    const peer = identity();
    const key = convKey(6);
    const other = identity();
    const { manager, store } = makeManager(me);
    // Keys are held for another conversation only.
    manager.setE2eKeys({
      dm: [
        {
          conversationId: reticulumDmConversationId(me.address, other.address),
          key: convKey(7),
        },
      ],
    });
    store(dm(peer, me, 'sealed-no-key', 'secret plan', { key }));
    expect(manager.searchDirectMessages(me.address, 'secret', 60)).toEqual([]);
    expect(
      (manager as any).e2eKeys.takeEnvelopeWaitingEvents({
        conversations: [reticulumDmConversationId(me.address, peer.address)],
        groupScopes: [],
        rejected: 0,
      })
    ).toEqual([
      // Stored without its key: noted when it was stored, not by the search.
      { kind: 'dm', eventId: 'sealed-no-key' },
    ]);
    manager.setE2eKeys({
      dm: [
        {
          conversationId: reticulumDmConversationId(me.address, peer.address),
          key,
        },
      ],
    });
    expect(manager.searchDirectMessages(me.address, 'secret', 60)).toHaveLength(
      1
    );
    manager.setLocked(true);
    expect(manager.searchDirectMessages(me.address, 'secret', 60)).toEqual([]);
  });
});
