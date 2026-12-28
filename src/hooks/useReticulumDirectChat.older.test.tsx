import { createHash } from 'node:crypto';
import { act, renderHook, waitFor } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { Activity, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../components/Group/groupApi', () => ({
  getPrimaryNamesForAddresses: vi.fn(async () => ({})),
}));

import { reticulumDirectSummariesAtom } from '../atoms/global';
import { resetChatWarmCacheForTests } from '../reticulumChat/chatWarmCache';
import {
  useReticulumDirectChat,
  type ReticulumDmEvent,
} from './useReticulumDirectChat';

const ME = 'Qme';
const PEER = 'Qpeer';
const PAGE = 200;
const CONVERSATION = createHash('sha256')
  .update(`rchat-dm-v1:${ME}:${PEER}`)
  .digest('hex');

const event = (
  index: number,
  overrides: Partial<ReticulumDmEvent> = {}
): ReticulumDmEvent => {
  const eventId = `e${String(index).padStart(4, '0')}`;
  return {
    eventId,
    conversationId: CONVERSATION,
    senderAddress: PEER,
    recipientAddress: ME,
    senderPublicKey: 'public-key',
    senderSeq: index,
    timestamp: 1_000 + index,
    eventType: 'message',
    payload: JSON.stringify({ messageText: `<p>${eventId}</p>` }),
    payloadHash: `hash-${eventId}`,
    signature: `signature-${eventId}`,
    ...overrides,
  };
};

const events = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, index) => event(from + index));

const reaction = (index: number, target: number) =>
  event(index, {
    eventType: 'reaction_add',
    targetEventId: event(target).eventId,
    payload: JSON.stringify({ otherData: { content: '👍' } }),
  });

// The engine: its stored events, read as getDirectHistory(Before) read them.
let stored: ReticulumDmEvent[];
let hidden: string[];
let emitDirect: (payload: { event: ReticulumDmEvent }) => void;
let emitSilence: (payload: Record<string, unknown>) => void;
let emitSummary: (payload: Record<string, unknown>) => void;
const visibleEvents = () =>
  stored
    .filter((entry) => !hidden.includes(entry.senderAddress))
    .sort(
      (a, b) => a.timestamp - b.timestamp || (a.eventId < b.eventId ? -1 : 1)
    );
const getDirectHistory = vi.fn(async (_me: string, _peer: string, limit = 0) =>
  visibleEvents().slice(-limit)
);
const getDirectHistoryBefore = vi.fn(
  async (
    _me: string,
    _peer: string,
    timestamp: number,
    eventId: string,
    limit = 0
  ) =>
    visibleEvents()
      .filter(
        (entry) =>
          entry.timestamp < timestamp ||
          (entry.timestamp === timestamp && entry.eventId < eventId)
      )
      .slice(-limit)
);

// The phone's Chat section is parked in an <Activity> while Home shows.
let section: 'visible' | 'hidden' = 'visible';
const wrapper = ({ children }: { children: ReactNode }) => (
  <Activity mode={section}>{children}</Activity>
);
const mount = async (peer = PEER) => {
  const hook = renderHook(
    ({ peerAddress }) => useReticulumDirectChat(ME, peerAddress),
    { initialProps: { peerAddress: peer }, wrapper }
  );
  await waitFor(() =>
    expect(hook.result.current.initialHistoryReady).toBe(true)
  );
  return hook;
};
type Hook = Awaited<ReturnType<typeof mount>>;

const shown = (hook: Hook) =>
  hook.result.current.messages.map((message: any) => message.signature);
const ids = (list: ReticulumDmEvent[]) => list.map((entry) => entry.eventId);
const scrollUp = (hook: Hook) =>
  act(async () => {
    await hook.result.current.loadOlder();
  });
const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
const show = async (hook: Hook, next: typeof section) => {
  section = next;
  hook.rerender({ peerAddress: PEER });
  await settle();
};
/** An event the chat isn't there to hear; the chat list knows of it. */
const arriveUnheard = (entry: ReticulumDmEvent) => {
  stored.push(entry);
  getDefaultStore().set(reticulumDirectSummariesAtom, {
    [PEER]: { lastEvent: { timestamp: entry.timestamp } },
  } as any);
};

describe('useReticulumDirectChat: messages before the newest ones', () => {
  const original = window.reticulumChat;

  beforeEach(() => {
    resetChatWarmCacheForTests();
    getDefaultStore().set(reticulumDirectSummariesAtom, {});
    section = 'visible';
    stored = [];
    hidden = [];
    getDirectHistory.mockReset();
    getDirectHistoryBefore.mockReset();
    window.reticulumChat = {
      isEnabled: async () => true,
      setLocalDmAddresses: vi.fn(async () => undefined),
      getDirectHistory,
      getDirectHistoryBefore,
      onDirectEvent: (listener: typeof emitDirect) => {
        emitDirect = listener;
        return () => {};
      },
      onDirectTyping: () => () => {},
      onDirectSummaryChanged: (listener: typeof emitSummary) => {
        emitSummary = listener;
        return () => {};
      },
      onSilenceChanged: (listener: typeof emitSilence) => {
        emitSilence = listener;
        return () => {};
      },
    } as any;
  });

  afterEach(() => {
    window.reticulumChat = original;
    getDefaultStore().set(reticulumDirectSummariesAtom, {});
  });

  it('loads page after page up to the first message', async () => {
    stored = events(0, 2 * PAGE + 50);
    const hook = await mount();
    expect(shown(hook)).toHaveLength(PAGE);
    expect(hook.result.current.olderMessagesBefore).toBe(
      stored[PAGE + 50].timestamp
    );

    await scrollUp(hook);
    expect(shown(hook)).toEqual(ids(stored.slice(50)));
    expect(hook.result.current.olderMessagesBefore).toBe(stored[50].timestamp);

    await scrollUp(hook);
    expect(shown(hook)).toEqual(ids(stored));
    expect(hook.result.current.olderMessagesBefore).toBeNull();

    getDirectHistoryBefore.mockClear();
    await scrollUp(hook);
    expect(getDirectHistoryBefore).not.toHaveBeenCalled();
  });

  it('has nothing to load in a chat that fits, or without the engine call', async () => {
    stored = events(0, PAGE - 1);
    const fits = await mount();
    expect(fits.result.current.olderMessagesBefore).toBeNull();
    fits.unmount();

    resetChatWarmCacheForTests();
    stored = events(0, PAGE + 1);
    delete (window.reticulumChat as any).getDirectHistoryBefore;
    const older = await mount();
    expect(older.result.current.olderMessagesBefore).toBeNull();
  });

  it('reads on past a page of reactions and deleted messages', async () => {
    const latest = events(1_000, 1_000 + PAGE);
    stored = [
      ...events(0, 3),
      // One full page that shows nothing: reactions, a message and its delete.
      event(10),
      event(11, { eventType: 'delete', targetEventId: event(10).eventId }),
      ...Array.from({ length: PAGE - 2 }, (_, index) =>
        reaction(20 + index, 1_000)
      ),
      ...latest,
    ];
    const hook = await mount();

    await scrollUp(hook);

    expect(getDirectHistoryBefore).toHaveBeenCalledTimes(2);
    expect(shown(hook)).toEqual(ids([...events(0, 3), ...latest]));
    expect(hook.result.current.olderMessagesBefore).toBeNull();
  });

  it('goes on from what it read, not from an older message that came in live', async () => {
    stored = events(100, 100 + PAGE + 20);
    const hook = await mount();
    const late = event(1);
    stored.push(late);
    act(() => emitDirect({ event: late }));
    await waitFor(() => expect(shown(hook)[0]).toBe(late.eventId));

    await scrollUp(hook);

    expect(shown(hook)).toEqual(ids([late, ...events(100, 100 + PAGE + 20)]));
  });

  it('keeps the loaded pages when the newest messages are read again', async () => {
    stored = events(0, 2 * PAGE + 50);
    const hook = await mount();
    await scrollUp(hook);
    const reads = getDirectHistory.mock.calls.length;

    await act(async () => {
      emitSummary({ reason: 'expiry', conversationId: CONVERSATION });
    });
    await waitFor(() =>
      expect(getDirectHistory).toHaveBeenCalledTimes(reads + 1)
    );

    expect(shown(hook)).toEqual(ids(stored.slice(50)));
    expect(hook.result.current.olderMessagesBefore).toBe(stored[50].timestamp);
  });

  it('starts at the newest part again when the chat shows again', async () => {
    stored = events(0, 700);
    const hook = await mount();
    await scrollUp(hook);
    await scrollUp(hook);
    expect(shown(hook)).toEqual(ids(stored.slice(100)));

    await show(hook, 'hidden');
    arriveUnheard(event(700));
    await show(hook, 'visible');

    // What is loaded and how far back it goes belong together: the calls in
    // between show by it.
    expect(shown(hook)).toEqual(ids(stored.slice(-PAGE)));
    expect(hook.result.current.olderMessagesBefore).toBe(
      stored[701 - PAGE].timestamp
    );
    await scrollUp(hook);
    expect(shown(hook)).toEqual(ids(stored.slice(-2 * PAGE)));
  });

  it('leaves no gap where more than one page came in unheard', async () => {
    stored = events(0, 300);
    const hook = await mount();
    await show(hook, 'hidden');
    for (const entry of events(300, 600)) arriveUnheard(entry);
    await show(hook, 'visible');
    expect(shown(hook)).toEqual(ids(stored.slice(-PAGE)));

    await scrollUp(hook);
    expect(shown(hook)).toEqual(ids(stored.slice(-2 * PAGE)));
  });

  it('does the same for a chat that is opened again after another one', async () => {
    stored = events(0, 700);
    const hook = await mount();
    await scrollUp(hook);

    hook.rerender({ peerAddress: 'Qother' });
    await settle();
    arriveUnheard(event(700));
    hook.rerender({ peerAddress: PEER });
    await settle();

    expect(shown(hook)).toEqual(ids(stored.slice(-PAGE)));
    expect(hook.result.current.olderMessagesBefore).toBe(
      stored[701 - PAGE].timestamp
    );
  });

  it('keeps the messages on screen until the newest ones are read', async () => {
    stored = events(0, 50);
    const hook = await mount();
    await show(hook, 'hidden');
    arriveUnheard(event(50));
    let answer: () => void = () => {};
    getDirectHistory.mockImplementationOnce(
      () => new Promise((resolve) => (answer = () => resolve(visibleEvents())))
    );
    const before = hook.result.current.events;
    await show(hook, 'visible');
    expect(hook.result.current.events).toBe(before);

    await act(async () => answer());
    expect(shown(hook)).toEqual(ids(stored));
  });

  it('asks again when the newest part begins later than the page asked for', async () => {
    stored = events(0, 3 * PAGE);
    const hook = await mount();
    await show(hook, 'hidden');
    arriveUnheard(event(3 * PAGE));
    let answer: () => void = () => {};
    getDirectHistory.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(visibleEvents().slice(-PAGE));
        })
    );
    let answerPage: () => void = () => {};
    getDirectHistoryBefore.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answerPage = () => resolve(events(PAGE, 2 * PAGE));
        })
    );
    await show(hook, 'visible');
    let asked: Promise<unknown> = Promise.resolve();
    act(() => {
      asked = hook.result.current.loadOlder();
    });
    await act(async () => answer());
    await act(async () => {
      answerPage();
      await asked;
    });

    expect(shown(hook)).toEqual(ids(stored.slice(-2 * PAGE)));
    expect(hook.result.current.olderMessagesBefore).toBe(
      stored[PAGE + 1].timestamp
    );
  });

  it('keeps a search result that came in before the newest messages', async () => {
    stored = events(0, 1_000);
    (window.reticulumChat as any).getDirectHistoryFrom = vi.fn(async () =>
      stored.slice(480)
    );
    const hook = await mount();
    await show(hook, 'hidden');
    let answer: () => void = () => {};
    getDirectHistory.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = () => resolve(visibleEvents().slice(-PAGE));
        })
    );
    await show(hook, 'visible');
    await act(async () => {
      await hook.result.current.loadHistoryFrom(stored[500].eventId);
    });
    await act(async () => answer());

    expect(shown(hook)).toEqual(ids(stored.slice(480)));
    expect(hook.result.current.olderMessagesBefore).toBe(stored[480].timestamp);
  });

  it('goes on above a search result that was loaded further up', async () => {
    stored = events(0, 1_000);
    (window.reticulumChat as any).getDirectHistoryFrom = vi.fn(async () =>
      stored.slice(480, 1_000)
    );
    const hook = await mount();
    await act(async () => {
      await hook.result.current.loadHistoryFrom(stored[500].eventId);
    });

    await scrollUp(hook);

    expect(shown(hook)).toEqual(ids(stored.slice(480 - PAGE)));
  });

  it('reads the pages again once a hidden person shows again', async () => {
    stored = events(0, 2 * PAGE).map((entry, index) =>
      index % 2
        ? entry
        : { ...entry, senderAddress: ME, recipientAddress: PEER }
    );
    hidden = [PEER];
    const hook = await mount();
    expect(shown(hook)).toHaveLength(PAGE);
    expect(hook.result.current.olderMessagesBefore).toBe(stored[0].timestamp);

    hidden = [];
    await act(async () => {
      emitSilence({
        scopeType: 'dm',
        ownerAddress: ME,
        targetAddress: PEER,
        active: false,
      });
    });
    await waitFor(() => expect(shown(hook)).toEqual(ids(stored.slice(PAGE))));

    await scrollUp(hook);
    expect(shown(hook)).toEqual(ids(stored));
  });

  it('waits with the next page until the last one is on screen', async () => {
    stored = events(0, 3 * PAGE);
    const hook = await mount();
    await act(async () => {
      await hook.result.current.loadOlder();
      // Nothing is drawn yet within this act.
      await hook.result.current.loadOlder();
    });
    expect(getDirectHistoryBefore).toHaveBeenCalledTimes(1);

    await scrollUp(hook);
    expect(shown(hook)).toEqual(ids(stored));
  });

  it('asks once at a time, and drops a page that comes after the chat changed', async () => {
    stored = events(0, 2 * PAGE);
    const hook = await mount();
    let answer: (page: ReticulumDmEvent[]) => void = () => {};
    getDirectHistoryBefore.mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve))
    );
    let first: Promise<unknown> = Promise.resolve();
    act(() => {
      first = hook.result.current.loadOlder();
      void hook.result.current.loadOlder();
    });
    expect(getDirectHistoryBefore).toHaveBeenCalledTimes(1);

    stored = [];
    hook.rerender({ peerAddress: 'Qother' });
    await act(async () => {
      answer(events(0, PAGE));
      await first;
    });
    expect(shown(hook)).toEqual([]);
    expect(hook.result.current.olderMessagesBefore).toBeNull();
  });
});
