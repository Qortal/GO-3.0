import { createHash } from 'node:crypto';
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../components/Group/groupApi', () => ({
  getPrimaryNamesForAddresses: vi.fn(async () => ({})),
}));

import { resetChatWarmCacheForTests } from '../reticulumChat/chatWarmCache';
import { useReticulumDirectChat } from './useReticulumDirectChat';
import { useReticulumGroupChat } from './useReticulumGroupChat';

// Messages missed while the device was away come in piece by piece.

const HOUR = 60 * 60_000;
const CONVERSATION = createHash('sha256')
  .update('rchat-dm-v1:Qme:Qpeer')
  .digest('hex');

type ChatEvent = Record<string, unknown> & { eventId: string };
let emitGroup: (payload: { event: ChatEvent }) => void;
let emitDirect: (payload: { event: ChatEvent }) => void;
let count = 0;
let digest: { mockRestore: () => void };

const event = (age: number, more: Record<string, unknown> = {}): ChatEvent => {
  count += 1;
  const eventId = `e${count}`;
  const payload = JSON.stringify({ messageText: `<p>${eventId}</p>` });
  return {
    eventId,
    eventType: 'message',
    timestamp: Date.now() - age,
    // A group's message, and a direct one.
    authorAddress: 'Qauthor',
    channelId: 'general',
    encryptedPayload: payload,
    groupId: 42,
    conversationId: CONVERSATION,
    payload,
    payloadHash: `hash-${eventId}`,
    recipientAddress: 'Qme',
    senderAddress: 'Qpeer',
    senderPublicKey: 'public-key',
    senderSeq: count,
    signature: `signature-${eventId}`,
    ...more,
  };
};

const wait = (ms: number) => act(() => vi.advanceTimersByTimeAsync(ms));

type Chat = {
  catchingUp: boolean;
  initialHistoryReady: boolean;
  events: unknown[];
};
const chats: Array<
  [string, () => Chat, (event: ChatEvent) => void, number, string]
> = [
  [
    'a group',
    () => useReticulumGroupChat(42, 'general') as unknown as Chat,
    (item) => emitGroup({ event: item }),
    400,
    'general',
  ],
  [
    'a direct chat',
    () => useReticulumDirectChat('Qme', 'Qpeer') as unknown as Chat,
    (item) => emitDirect({ event: item }),
    250,
    'Qpeer',
  ],
];

beforeEach(() => {
  vi.useFakeTimers({
    toFake: [
      'setTimeout',
      'clearTimeout',
      'setInterval',
      'clearInterval',
      'Date',
    ],
  });
  // The id of a direct chat is a hash, else made outside of the fake time.
  digest = vi.spyOn(crypto.subtle, 'digest').mockImplementation(
    async (_algorithm, data) =>
      new Uint8Array(
        createHash('sha256')
          .update(Buffer.from(data as Uint8Array))
          .digest()
      ).buffer
  );
  resetChatWarmCacheForTests();
  const nothing = () => () => undefined;
  Object.defineProperty(window, 'reticulumChat', {
    configurable: true,
    value: {
      isEnabled: vi.fn(async () => true),
      subscribeGroup: vi.fn(async () => ({ success: true })),
      subscribeChannel: vi.fn(async () => ({ success: true })),
      unsubscribeChannel: vi.fn(async () => ({ success: true })),
      setLocalDmAddresses: vi.fn(async () => undefined),
      getMessageHistory: vi.fn(async () => []),
      getDirectHistory: vi.fn(async () => []),
      onEvent: (listener: typeof emitGroup) => {
        emitGroup = listener;
        return () => undefined;
      },
      onDirectEvent: (listener: typeof emitDirect) => {
        emitDirect = listener;
        return () => undefined;
      },
      onTyping: nothing,
      onDirectTyping: nothing,
      onSilenceChanged: nothing,
      onDirectSummaryChanged: nothing,
    },
  });
});

afterEach(() => {
  vi.useRealTimers();
  digest.mockRestore();
  delete (window as any).reticulumChat;
});

describe.each(chats)('missed messages in %s', (_name, useChat, emit, quick) => {
  const open = async () => {
    const sizes: number[] = [];
    const hook = renderHook(() => {
      const chat = useChat();
      if (sizes[sizes.length - 1] !== chat.events.length) {
        sizes.push(chat.events.length);
      }
      return chat;
    });
    await wait(50);
    expect(hook.result.current.initialHistoryReady).toBe(true);
    sizes.length = 0;
    return { hook, sizes };
  };
  const arrive = (item: ChatEvent) => act(() => emit(item));

  it('shows a new message as fast as before', async () => {
    const { hook } = await open();
    arrive(event(500));
    await wait(quick);
    expect(hook.result.current.events).toHaveLength(1);
    // By somebody whose clock is behind.
    arrive(event(90_000));
    arrive(event(90_000));
    await wait(quick);
    expect(hook.result.current.events).toHaveLength(3);
    expect(hook.result.current.catchingUp).toBe(false);
  });

  it('does not take one late message, or two far apart, for a gap', async () => {
    const { hook } = await open();
    arrive(event(HOUR));
    await wait(quick);
    expect(hook.result.current.events).toHaveLength(1);
    expect(hook.result.current.catchingUp).toBe(false);
    await wait(6_000);
    arrive(event(HOUR / 2));
    await wait(quick);
    expect(hook.result.current.events).toHaveLength(2);
    expect(hook.result.current.catchingUp).toBe(false);
  });

  it('does not take a clock that is behind for a gap', async () => {
    const { hook } = await open();
    // Written now, by somebody whose clock is ten minutes behind.
    for (let index = 0; index < 4; index += 1) {
      arrive(event(10 * 60_000 + index * 200));
      await wait(1_000);
    }
    expect(hook.result.current.events).toHaveLength(4);
    expect(hook.result.current.catchingUp).toBe(false);
  });

  it('does not take what is older than all it shows for missed', async () => {
    const { hook } = await open();
    arrive(event(HOUR));
    await wait(6_000);
    arrive(event(3 * HOUR));
    arrive(event(2 * HOUR));
    arrive(event(4 * HOUR));
    await wait(quick);
    expect(hook.result.current.events).toHaveLength(4);
    expect(hook.result.current.catchingUp).toBe(false);
  });

  it('puts the missed ones in by the second, and ends when they do', async () => {
    const { hook, sizes } = await open();
    arrive(event(2 * HOUR));
    arrive(event(HOUR));
    expect(hook.result.current.catchingUp).toBe(true);
    await wait(quick);
    sizes.length = 0;
    // One every tenth of a second, for five seconds.
    for (let index = 0; index < 50; index += 1) {
      arrive(event(HOUR - index * 60_000));
      await wait(100);
    }
    await wait(1_000);
    expect(hook.result.current.events).toHaveLength(52);
    expect(sizes.length).toBeLessThanOrEqual(6);

    expect(hook.result.current.catchingUp).toBe(true);
    await wait(3_800);
    expect(hook.result.current.catchingUp).toBe(true);
    await wait(400);
    expect(hook.result.current.catchingUp).toBe(false);

    arrive(event(100));
    await wait(quick);
    expect(hook.result.current.events).toHaveLength(53);
  });

  it('waits for what a busy phone has not looked at yet', async () => {
    const { hook } = await open();
    arrive(event(2 * HOUR));
    arrive(event(HOUR));
    await wait(quick);
    // Eight seconds of drawing: the timer runs before what came in meanwhile.
    vi.setSystemTime(Date.now() + 8_000);
    await wait(5_000);
    expect(hook.result.current.catchingUp).toBe(true);
    arrive(event(HOUR / 2));
    await wait(1_500);
    expect(hook.result.current.catchingUp).toBe(true);
    await wait(4_000);
    expect(hook.result.current.catchingUp).toBe(false);
  });

  it('does not count a message it has that comes again', async () => {
    const { hook } = await open();
    const known = [event(3 * HOUR), event(2 * HOUR), event(HOUR)];
    arrive(known[0]);
    await wait(6_000);
    arrive(known[1]);
    await wait(6_000);
    expect(hook.result.current.events).toHaveLength(2);
    // Their keys have come, or the other side has them now.
    arrive({ ...known[0] });
    arrive({ ...known[1] });
    arrive({ ...known[0] });
    arrive(known[2]);
    expect(hook.result.current.catchingUp).toBe(false);
  });
});

describe('missed messages in a group', () => {
  it('are not what an old change of a channel is', async () => {
    const { result } = renderHook(() => useReticulumGroupChat(42, 'general'));
    await wait(50);
    act(() => {
      emitGroup({ event: event(HOUR, { eventType: 'channel_update' }) });
      emitGroup({ event: event(2 * HOUR, { eventType: 'category_update' }) });
      emitGroup({ event: event(3 * HOUR, { eventType: 'channel_update' }) });
    });
    expect(result.current.catchingUp).toBe(false);
  });
});
