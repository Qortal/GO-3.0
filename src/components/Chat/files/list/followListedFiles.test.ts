import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  type ReticulumChatFilesEntry,
  type ReticulumChatFilesOptions,
} from '../../../../../electron/src/reticulum-chat-files';
import {
  FILES_AND_LINKS,
  followListedFiles,
  type ListedFilesState,
} from './followListedFiles';

const GROUP = { groupId: 7, type: 'group' } as const;
const DIRECT = {
  myAddress: 'Q-me',
  peerAddress: 'Q-maple',
  type: 'direct',
} as const;

/** A Hub's main process, as far as the list asks it. */
const makeHub = (count: number, pageSize = 2) => {
  const entries = new Map<string, ReticulumChatFilesEntry>();
  const add = (number: number, authorAddress = 'Q-maple') =>
    entries.set(`message-${number}`, {
      adminsOnly: false,
      attachments: [
        {
          fileHash: `hash-${number}`,
          fileName: `${number}.pdf`,
          mimeType: 'application/pdf',
          reticulumResource: true,
          sizeBytes: 1,
        },
      ],
      authorAddress,
      channelId: 'general',
      eventId: `message-${number}`,
      expiresAt: null,
      images: [],
      text: null,
      timestamp: 1_000_000 + number,
    });
  for (let number = 1; number <= count; number += 1) add(number);
  const told = {
    direct: [] as any[],
    event: [] as any[],
    silence: [] as any[],
  };
  const on = (kind: keyof typeof told) => (tell: any) => {
    told[kind].push(tell);
    return () => {
      told[kind] = told[kind].filter((each) => each !== tell);
    };
  };
  const list = async (options: ReticulumChatFilesOptions) => {
    const all = [...entries.values()].sort(
      (left, right) => right.timestamp - left.timestamp
    );
    if (options.eventIds) {
      return {
        entries: all.filter(({ eventId }) =>
          options.eventIds?.includes(eventId)
        ),
        hasMore: false,
        oldest: null,
      };
    }
    const before = options.before?.timestamp ?? Infinity;
    const page = all
      .filter(({ timestamp }) => timestamp < before)
      .slice(0, pageSize);
    const last = page[page.length - 1];
    return {
      entries: page,
      hasMore: page.length === pageSize,
      oldest: last && { eventId: last.eventId, timestamp: last.timestamp },
    };
  };
  const bridge = {
    listDirectFiles: vi.fn(
      (_me: string, _peer: string, options: ReticulumChatFilesOptions) =>
        list(options)
    ),
    listGroupFiles: vi.fn(
      (_group: number, options: ReticulumChatFilesOptions) => list(options)
    ),
    lookFurtherBackForFiles: vi.fn(async () => false),
    onDirectEvent: on('direct'),
    onEvent: on('event'),
    onSilenceChanged: on('silence'),
  };
  return { add, bridge, entries, told };
};

let hub = makeHub(0);
let states: ListedFilesState[] = [];
let stop = () => {};
const useHub = (made: typeof hub) => {
  hub = made;
  (window as any).reticulumChat = made.bridge;
};
const follow = (place: any = GROUP) => {
  states = [];
  const followed = followListedFiles(
    place,
    'Q-me',
    (state) => states.push(state),
    FILES_AND_LINKS
  );
  stop = followed.stop;
  return followed;
};
const last = () => states[states.length - 1];
const shown = () => last().items.map(({ eventId }) => eventId.slice(8));

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  stop();
  vi.useRealTimers();
  vi.restoreAllMocks();
  delete (window as any).reticulumChat;
});

describe('reading the files of a chat', () => {
  it('shows the newest at once and goes on to the oldest by itself', async () => {
    useHub(makeHub(5));
    follow();
    await vi.advanceTimersByTimeAsync(1);
    expect(shown()).toEqual(['5', '4']);
    expect(last().status).toBe('loading');
    await vi.advanceTimersByTimeAsync(200);
    expect(shown()).toEqual(['5', '4', '3', '2', '1']);
    expect(last()).toMatchObject({ reachedAt: 1_000_001, status: 'ready' });
    const calls = hub.bridge.listGroupFiles.mock.calls.length;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(hub.bridge.listGroupFiles).toHaveBeenCalledTimes(calls);
  });

  it('is not drawn again for each page of a long chat', async () => {
    useHub(makeHub(2000));
    follow();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(last().items).toHaveLength(2000);
    expect(hub.bridge.listGroupFiles.mock.calls.length).toBeGreaterThan(900);
    expect(states.length).toBeLessThan(90);
  });

  it('takes up what is sent, changed and deleted meanwhile, a burst at once', async () => {
    useHub(makeHub(3, 10));
    follow();
    await vi.advanceTimersByTimeAsync(100);
    hub.bridge.listGroupFiles.mockClear();
    hub.add(4);
    hub.add(5);
    hub.entries.delete('message-2');
    const tell = (event: any) =>
      hub.told.event.forEach((each) =>
        each({ event: { channelId: 'general', groupId: 7, ...event } })
      );
    tell({ eventId: 'message-4', eventType: 'message' });
    tell({ eventId: 'message-5', eventType: 'message' });
    tell({
      eventId: 'deletion',
      eventType: 'delete',
      targetEventId: 'message-2',
    });
    tell({ eventId: 'a-reaction', eventType: 'reaction_add' });
    tell({ eventId: 'elsewhere', eventType: 'message', groupId: 8 });
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown()).toEqual(['5', '4', '3', '1']);
    expect(
      hub.bridge.listGroupFiles.mock.calls.map(([, each]) => each)
    ).toEqual([
      expect.objectContaining({
        eventIds: ['message-4', 'message-5', 'message-2'],
      }),
    ]);
  });

  it('takes a hidden person out at once, and brings them back when they are shown again', async () => {
    useHub(makeHub(2, 10));
    hub.add(3, 'Q-otter');
    follow();
    await vi.advanceTimersByTimeAsync(100);
    const kept = hub.entries.get('message-3')!;
    hub.entries.delete('message-3');
    const silence = (active: boolean) =>
      hub.told.silence.forEach((each) =>
        each({
          active,
          scopeId: '7',
          scopeType: 'group',
          targetAddress: 'Q-otter',
        })
      );
    silence(true);
    expect(shown()).toEqual(['2', '1']);
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown()).toEqual(['2', '1']);
    hub.entries.set('message-3', kept);
    silence(false);
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown()).toEqual(['3', '2', '1']);
  });

  it('reads anew when the channels change, and shows the old list until it is whole', async () => {
    useHub(makeHub(6));
    follow();
    await vi.advanceTimersByTimeAsync(1000);
    hub.entries.delete('message-6');
    states = [];
    hub.told.event.forEach((each) =>
      each({ event: { eventType: 'channel_updated', groupId: 7 } })
    );
    await vi.advanceTimersByTimeAsync(5000);
    expect(shown()).toEqual(['5', '4', '3', '2', '1']);
    expect(Math.min(...states.map(({ items }) => items.length))).toBe(5);
  });

  it('says when it could not be read, and reads it again when asked', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    useHub(makeHub(3));
    hub.bridge.listGroupFiles.mockRejectedValueOnce(new Error('not now'));
    const { retry } = follow();
    await vi.advanceTimersByTimeAsync(100);
    expect(last()).toMatchObject({ items: [], status: 'failed' });
    retry();
    expect(last().status).toBe('loading');
    await vi.advanceTimersByTimeAsync(500);
    expect(last().status).toBe('ready');
    expect(shown()).toEqual(['3', '2', '1']);
  });

  it('asks the others for older messages only when told to', async () => {
    useHub(makeHub(3));
    const { lookFurtherBack } = follow();
    await vi.advanceTimersByTimeAsync(1000);
    expect(hub.bridge.lookFurtherBackForFiles).not.toHaveBeenCalled();
    void lookFurtherBack();
    expect(last().further).toBe('looking');
    void lookFurtherBack();
    await vi.advanceTimersByTimeAsync(100);
    expect(hub.bridge.lookFurtherBackForFiles).toHaveBeenCalledTimes(1);
    expect(last().further).toBe('nothing');

    hub.bridge.lookFurtherBackForFiles.mockImplementationOnce(async () => {
      hub.add(-1);
      hub.add(0);
      return true;
    });
    void lookFurtherBack();
    await vi.advanceTimersByTimeAsync(1000);
    expect(shown()).toEqual(['3', '2', '1', '0', '-1']);
    expect(last()).toMatchObject({ further: 'idle', status: 'ready' });
  });

  it('is told nothing any more once it is stopped', async () => {
    useHub(makeHub(6));
    follow();
    await vi.advanceTimersByTimeAsync(1);
    stop();
    const count = states.length;
    await vi.advanceTimersByTimeAsync(5000);
    expect(states).toHaveLength(count);
    expect(hub.told).toEqual({ direct: [], event: [], silence: [] });
  });

  it('reads a direct chat, and only its own messages', async () => {
    useHub(makeHub(1, 10));
    follow(DIRECT);
    await vi.advanceTimersByTimeAsync(100);
    expect(hub.bridge.listDirectFiles).toHaveBeenCalledWith('Q-me', 'Q-maple', {
      before: null,
    });
    hub.bridge.listDirectFiles.mockClear();
    const tell = (recipientAddress: string) =>
      hub.told.direct.forEach((each) =>
        each({
          event: {
            eventId: 'message-1',
            eventType: 'message',
            recipientAddress,
            senderAddress: 'Q-me',
          },
        })
      );
    tell('Q-otter');
    await vi.advanceTimersByTimeAsync(1000);
    expect(hub.bridge.listDirectFiles).not.toHaveBeenCalled();
    tell('Q-maple');
    await vi.advanceTimersByTimeAsync(1000);
    expect(hub.bridge.listDirectFiles).toHaveBeenCalledTimes(1);
  });
});
