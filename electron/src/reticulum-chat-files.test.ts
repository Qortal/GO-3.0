import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ReticulumChatManager,
  type ReticulumChatEvent,
  type ReticulumDmEvent,
} from './reticulum-chat';
import { reticulumDmConversationId } from './reticulum-chat-db';
import {
  RETICULUM_CHAT_FILES_SCAN,
  reticulumChatFilesOptions,
} from './reticulum-chat-files';

const ME = 'QaU2XUB6iMgM9YUJnYRkxwVKJd322hJh91';
const PEER = 'QeLB8NZBjQkWYkRdw3renvRgB63DWR9E5E';
const OTHER = 'QTrMT7H8uJcELhkHrUeSH1L5svgGxK5rnW';
const GROUP_ID = 716;
const START = Date.now() - 60 * 60_000;

const file = (name: string, mimeType = 'application/pdf') => ({
  reticulumResource: true,
  fileHash: `hash-${name}`,
  fileName: name,
  mimeType,
  sizeBytes: 1000,
});

let clock = 0;
const at = () => START + ++clock * 1000;

function groupEvent(
  eventId: string,
  payload: unknown,
  overrides: Partial<ReticulumChatEvent> = {}
): ReticulumChatEvent {
  const timestamp = overrides.timestamp ?? at();
  const authorAddress = overrides.authorAddress ?? PEER;
  return {
    eventId,
    groupId: GROUP_ID,
    channelId: 'general',
    authorAddress,
    authorPublicKey: `public-key-${authorAddress}`,
    authorStreamId: 'b'.repeat(32),
    authorSeq: timestamp,
    timestamp,
    eventType: 'message',
    encryptedPayload:
      typeof payload === 'string' ? payload : JSON.stringify(payload),
    payloadHash: `hash-${eventId}`,
    mentionAddressHashes: [],
    signature: `signature-${eventId}`,
    ...overrides,
  };
}

function directEvent(
  eventId: string,
  payload: unknown,
  overrides: Partial<ReticulumDmEvent> = {}
): ReticulumDmEvent {
  const timestamp = overrides.timestamp ?? at();
  const senderAddress = overrides.senderAddress ?? PEER;
  return {
    eventId,
    conversationId: reticulumDmConversationId(ME, PEER),
    senderAddress,
    recipientAddress: senderAddress === ME ? PEER : ME,
    senderPublicKey: `public-key-${senderAddress}`,
    senderSeq: timestamp,
    timestamp,
    eventType: 'message',
    payload: JSON.stringify(payload),
    payloadHash: `hash-${eventId}`,
    signature: `signature-${eventId}`,
    ...overrides,
  };
}

const managers: ReticulumChatManager[] = [];
afterEach(() => {
  while (managers.length) managers.pop()?.close();
  vi.useRealTimers();
});

function makeManager({ admin = false }: { admin?: boolean } = {}) {
  const manager = new ReticulumChatManager({
    dbPath: path.join(
      fs.mkdtempSync(path.join(os.tmpdir(), 'rchat-files-test-')),
      'reticulum-chat.db'
    ),
    validateGroupMember: async () => true,
    validateGroupAdmin: async () => admin,
  });
  managers.push(manager);
  manager.setLocalDmAddresses([ME]);
  manager.setLocalGroupMemberships([
    { groupId: GROUP_ID, isAdmin: admin, localAddress: ME } as any,
  ]);
  return { manager, db: (manager as any).db };
}

const ids = (page: { entries: { eventId: string }[] }) =>
  page.entries.map((entry) => entry.eventId);

describe("the list of a group's files", () => {
  it('brings pictures, files and links newest first, and no other message', async () => {
    const { manager, db } = makeManager();
    db.insertEvent(
      groupEvent('picture', {
        messageText: '<p></p>',
        images: [file('picture.webp', 'image/webp')],
      }),
      false
    );
    db.insertEvent(groupEvent('talk', { messageText: '<p>hello</p>' }), false);
    db.insertEvent(
      groupEvent('document', {
        messageText: '<p>the plan</p>',
        attachments: [file('plan.pdf')],
      }),
      false
    );
    db.insertEvent(
      groupEvent('site', { messageText: '<p>see https://example.org</p>' }),
      false
    );
    db.insertEvent(
      groupEvent('app', { messageText: '<p>qortal://APP/Opened-App</p>' }),
      false
    );

    const page = await manager.listGroupFiles(GROUP_ID);
    expect(ids(page)).toEqual(['app', 'site', 'document', 'picture']);
    expect(page.entries[2]).toEqual({
      eventId: 'document',
      channelId: 'general',
      authorAddress: PEER,
      timestamp: expect.any(Number),
      expiresAt: expect.any(Number),
      adminsOnly: false,
      images: [],
      attachments: [file('plan.pdf')],
      text: null,
    });
    expect(page.entries[1].text).toBe('<p>see https://example.org</p>');
    expect(page.hasMore).toBe(false);
    expect(page.oldest).toEqual({
      eventId: 'picture',
      timestamp: page.entries[3].timestamp,
    });
  });

  it('goes back page by page until nothing is left, also over messages without files', async () => {
    const { manager, db } = makeManager();
    const count = RETICULUM_CHAT_FILES_SCAN + 20;
    for (let index = 0; index < count; index += 1) {
      db.insertEvent(
        groupEvent(
          `message-${index}`,
          index < 3
            ? { messageText: '', attachments: [file(`old-${index}.pdf`)] }
            : { messageText: `<p>${index}</p>` }
        ),
        false
      );
    }
    const first = await manager.listGroupFiles(GROUP_ID);
    expect(first.entries).toEqual([]);
    expect(first).toMatchObject({
      hasMore: true,
      oldest: { eventId: 'message-20' },
    });
    const second = await manager.listGroupFiles(GROUP_ID, {
      before: first.oldest,
    });
    expect(ids(second)).toEqual(['message-2', 'message-1', 'message-0']);
    expect(second.hasMore).toBe(false);
  });

  it('shows a message as it was edited, and none that was deleted', async () => {
    const { manager, db } = makeManager();
    db.insertEvent(
      groupEvent('edited', { messageText: '<p>www.example.org</p>' }),
      false
    );
    db.insertEvent(
      groupEvent('gone', { messageText: '', attachments: [file('gone.pdf')] }),
      false
    );
    db.insertEvent(
      groupEvent(
        'edit',
        { messageText: '<p>https://example.net</p>' },
        { eventType: 'edit', targetEventId: 'edited' }
      ),
      false
    );
    db.insertEvent(
      groupEvent('delete', '{}', {
        eventType: 'delete',
        targetEventId: 'gone',
      }),
      false
    );
    const page = await manager.listGroupFiles(GROUP_ID);
    expect(ids(page)).toEqual(['edited']);
    expect(page.entries[0].text).toBe('<p>https://example.net</p>');

    const asked = await manager.listGroupFiles(GROUP_ID, {
      eventIds: ['gone', 'edited', 'never-seen'],
    });
    expect(ids(asked)).toEqual(['edited']);
    expect(asked.hasMore).toBe(false);
  });

  it('leaves out what a hidden person sent, also when it is asked for by its number', async () => {
    const { manager, db } = makeManager();
    db.insertEvent(
      groupEvent('hidden', {
        messageText: '',
        attachments: [file('hidden.pdf')],
      }),
      false
    );
    db.insertEvent(
      groupEvent(
        'shown',
        { messageText: '', attachments: [file('shown.pdf')] },
        { authorAddress: OTHER }
      ),
      false
    );
    db.setSilence(ME, PEER, 'group', String(GROUP_ID), null, Date.now());
    expect(ids(await manager.listGroupFiles(GROUP_ID))).toEqual(['shown']);
    expect(
      ids(await manager.listGroupFiles(GROUP_ID, { eventIds: ['hidden'] }))
    ).toEqual([]);
  });

  it('keeps to one channel when asked, and to those one may read', async () => {
    const make = (admin: boolean) => {
      const { manager, db } = makeManager({ admin });
      db.insertEvent(
        groupEvent('in-general', {
          messageText: '',
          attachments: [file('general.pdf')],
        }),
        false
      );
      db.insertEvent(
        groupEvent(
          'in-seeds',
          { messageText: '', attachments: [file('seeds.pdf')] },
          { channelId: 'seeds' }
        ),
        false
      );
      vi.spyOn(manager as any, 'localChannelReadPredicate').mockReturnValue(
        (channelId: string) => admin || channelId !== 'seeds'
      );
      return manager;
    };
    const admins = make(true);
    expect(ids(await admins.listGroupFiles(GROUP_ID))).toEqual([
      'in-seeds',
      'in-general',
    ]);
    expect(
      ids(await admins.listGroupFiles(GROUP_ID, { channelId: 'seeds' }))
    ).toEqual(['in-seeds']);

    const members = make(false);
    expect(ids(await members.listGroupFiles(GROUP_ID))).toEqual(['in-general']);
    expect(
      ids(await members.listGroupFiles(GROUP_ID, { channelId: 'seeds' }))
    ).toEqual([]);
    expect(
      ids(await members.listGroupFiles(GROUP_ID, { eventIds: ['in-seeds'] }))
    ).toEqual([]);
  });

  it('goes by the same read check as the search', async () => {
    const { manager, db } = makeManager();
    db.insertEvent(
      groupEvent('one', { messageText: '', attachments: [file('one.pdf')] }),
      false
    );
    db.insertEvent(
      groupEvent('two', { messageText: '', attachments: [file('two.pdf')] }),
      false
    );
    const check = vi
      .spyOn(manager as any, 'filterEventsForRequesterReadAccess')
      .mockImplementation(async (...args: unknown[]) =>
        (args[1] as ReticulumChatEvent[]).filter(
          (event) => event.eventId === 'two'
        )
      );
    expect(ids(await manager.listGroupFiles(GROUP_ID))).toEqual(['two']);
    expect(check).toHaveBeenCalledWith(GROUP_ID, expect.anything(), ME);
  });

  it('brings only what belongs to a discussion', async () => {
    const { manager, db } = makeManager();
    db.insertEvent(
      groupEvent('root', { messageText: '', attachments: [file('root.pdf')] }),
      false
    );
    db.insertEvent(
      groupEvent('beside', {
        messageText: '',
        attachments: [file('beside.pdf')],
      }),
      false
    );
    db.insertEvent(
      groupEvent(
        'answer',
        { messageText: '', attachments: [file('answer.pdf')] },
        { replyToEventId: 'root' }
      ),
      false
    );
    vi.spyOn(db, 'getDiscussionMessages').mockImplementation(
      (...args: unknown[]) =>
        args[2] === 'answer'
          ? {
              messages: [db.getEvent('root'), db.getEvent('answer')],
              rootEventId: 'root',
            }
          : { messages: [], rootEventId: '' }
    );
    const page = await manager.listGroupFiles(GROUP_ID, {
      channelId: 'general',
      discussionOf: 'answer',
    });
    expect(ids(page)).toEqual(['answer', 'root']);
    expect(page.hasMore).toBe(false);
  });

  it('is only for members', async () => {
    const { manager } = makeManager();
    await expect(manager.listGroupFiles(999)).rejects.toThrow(
      'Local user is not a member of this group'
    );
  });
});

describe('looking further back', () => {
  it('asks for what is older than the oldest message here, and says when it came', async () => {
    vi.useFakeTimers({ now: Date.now() });
    const { manager, db } = makeManager();
    db.insertEvent(groupEvent('oldest', { messageText: 'one' }), false);
    db.insertEvent(groupEvent('newest', { messageText: 'two' }), false);
    const ask = vi
      .spyOn(manager as any, 'requestNetworkHistoryForRead')
      .mockImplementation(() => undefined);

    const found = manager.lookFurtherBackForFiles(GROUP_ID);
    expect(ask).toHaveBeenCalledTimes(1);
    const [groupId, channelId, held, options, , direction] = ask.mock.calls[0];
    expect([groupId, channelId, direction]).toEqual([GROUP_ID, null, 'before']);
    expect((held as ReticulumChatEvent[])[0].eventId).toBe('oldest');
    expect(options).toEqual({});
    await vi.advanceTimersByTimeAsync(1000);
    db.insertEvent(
      groupEvent('older', { messageText: '' }, { timestamp: START - 1000 }),
      false
    );
    await vi.advanceTimersByTimeAsync(600);
    db.insertEvent(
      groupEvent('oldest-now', {}, { timestamp: START - 2000 }),
      false
    );
    const told = vi.fn();
    void found.then(told);
    await vi.advanceTimersByTimeAsync(600);
    // More of them may still be on their way.
    expect(told).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(600);
    expect(told).toHaveBeenCalledWith(true);
  });

  it('doesn’t take the end of the oldest message for an older one', async () => {
    vi.useFakeTimers({ now: Date.now() });
    const { manager, db } = makeManager();
    const sentAt = at();
    const expiryDurationMs = Date.now() + 1000 - sentAt;
    db.insertEvent(
      groupEvent(
        'ends-soon',
        { expiryDurationMs, messageText: 'one' },
        { timestamp: sentAt }
      ),
      false
    );
    db.insertEvent(groupEvent('stays', { messageText: 'two' }), false);
    const found = manager.lookFurtherBackForFiles(GROUP_ID);
    await vi.advanceTimersByTimeAsync(9000);
    await expect(found).resolves.toBe(false);
    expect(
      db.getMessageEventsAfter(GROUP_ID, 0, 5).map(({ eventId }) => eventId)
    ).toEqual(['stays']);
  });

  it('gives up after a few seconds', async () => {
    vi.useFakeTimers({ now: Date.now() });
    const { manager, db } = makeManager();
    db.insertEvent(groupEvent('oldest', { messageText: 'one' }), false);
    const found = manager.lookFurtherBackForFiles(GROUP_ID);
    await vi.advanceTimersByTimeAsync(9000);
    await expect(found).resolves.toBe(false);
  });
});

describe("the list of a direct chat's files", () => {
  const attached = (name: string) => ({
    messageText: '<p></p>',
    otherData: { attachments: [file(name)] },
  });

  it('brings them with their edits, and leaves out what was deleted', () => {
    const { manager, db } = makeManager();
    db.insertDirectEvent(directEvent('plan', attached('plan.pdf')), false);
    db.insertDirectEvent(directEvent('gone', attached('gone.pdf')), false);
    db.insertDirectEvent(
      directEvent('mine', { messageText: 'qortal://APP/Opened-App' }),
      false
    );
    db.insertDirectEvent(directEvent('talk', { messageText: 'hi' }), false);
    db.insertDirectEvent(
      directEvent(
        'edit',
        { messageText: '<p>www.example.org</p>', otherData: {} },
        { eventType: 'edit', targetEventId: 'plan' }
      ),
      false
    );
    db.insertDirectEvent(
      directEvent(
        'not-theirs',
        {},
        { eventType: 'delete', targetEventId: 'mine', senderAddress: ME }
      ),
      false
    );
    db.insertDirectEvent(
      directEvent('delete', {}, { eventType: 'delete', targetEventId: 'gone' }),
      false
    );
    const page = manager.listDirectFiles(ME, PEER);
    expect(ids(page)).toEqual(['mine', 'plan']);
    expect(page.entries[1]).toMatchObject({
      authorAddress: PEER,
      attachments: [file('plan.pdf')],
      text: '<p>www.example.org</p>',
    });
    expect(
      ids(
        manager.listDirectFiles(ME, PEER, {
          eventIds: ['plan', 'gone', 'never-seen'],
        })
      )
    ).toEqual(['plan']);
  });

  it('brings all that was said when asked, for the search', () => {
    const { manager, db } = makeManager();
    db.insertDirectEvent(directEvent('plan', attached('plan.pdf')), false);
    db.insertDirectEvent(directEvent('talk', { messageText: 'hi' }), false);
    db.insertDirectEvent(directEvent('empty', { messageText: '' }), false);
    db.insertDirectEvent(directEvent('old', { messageText: 'one' }), false);
    db.insertDirectEvent(
      directEvent(
        'edit',
        { messageText: 'two' },
        { eventType: 'edit', targetEventId: 'old' }
      ),
      false
    );
    const { entries } = manager.listDirectFiles(ME, PEER, { everyText: true });
    expect(entries.map(({ eventId, text }) => [eventId, text])).toEqual([
      ['old', 'two'],
      ['talk', 'hi'],
      ['plan', '<p></p>'],
    ]);
    expect(entries[2].attachments).toEqual([file('plan.pdf')]);
    expect(ids(manager.listDirectFiles(ME, PEER))).toEqual(['plan']);
  });

  it('goes back page by page', () => {
    const { manager, db } = makeManager();
    for (let index = 0; index < RETICULUM_CHAT_FILES_SCAN + 2; index += 1) {
      db.insertDirectEvent(
        directEvent(`message-${index}`, attached(`${index}.pdf`)),
        false
      );
    }
    const first = manager.listDirectFiles(ME, PEER);
    expect(first.entries).toHaveLength(RETICULUM_CHAT_FILES_SCAN);
    const second = manager.listDirectFiles(ME, PEER, {
      before: first.oldest,
    });
    expect(ids(second)).toEqual(['message-1', 'message-0']);
    expect(second.hasMore).toBe(false);
  });

  it("is only for the account that is signed in, and without a hidden person's", () => {
    const { manager, db } = makeManager();
    db.insertDirectEvent(directEvent('plan', attached('plan.pdf')), false);
    expect(ids(manager.listDirectFiles(OTHER, PEER))).toEqual([]);
    expect(ids(manager.listDirectFiles(PEER, ME))).toEqual([]);
    db.setSilence(
      ME,
      PEER,
      'dm',
      reticulumDmConversationId(ME, PEER),
      null,
      Date.now()
    );
    expect(ids(manager.listDirectFiles(ME, PEER))).toEqual([]);
  });
});

describe("the window's wishes", () => {
  it('takes only what makes sense', () => {
    expect(reticulumChatFilesOptions(null)).toEqual({});
    expect(
      reticulumChatFilesOptions({
        channelId: ' seeds ',
        discussionOf: 5,
        before: { timestamp: 'soon', eventId: 'one' },
        eventIds: ['one', 2, '', 'two'],
        everyText: 'yes',
        limit: 1e9,
      })
    ).toEqual({
      channelId: 'seeds',
      discussionOf: undefined,
      before: null,
      eventIds: ['one', 'two'],
    });
    expect(reticulumChatFilesOptions({ everyText: true }).everyText).toBe(true);
  });
});
