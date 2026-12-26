import { act, renderHook, waitFor } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { Activity, type ReactNode } from 'react';
import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';

vi.mock('../components/Group/groupApi', () => ({
  getPrimaryNamesForAddresses: vi.fn(async () => ({})),
}));

import { blockedAddressesAtom } from '../atoms/global';
import {
  clearChatWarmCache,
  resetChatWarmCacheForTests,
} from '../reticulumChat/chatWarmCache';
import {
  keepIfSame,
  useReticulumDirectChat,
  type ReticulumDmEvent,
} from './useReticulumDirectChat';

const ME = 'QparkedMe';
const PEER = 'QparkedPeer';

const message = (
  eventId: string,
  timestamp: number,
  extra: Partial<ReticulumDmEvent> = {}
): ReticulumDmEvent => ({
  eventId,
  conversationId: 'conversation',
  senderAddress: PEER,
  recipientAddress: ME,
  senderPublicKey: 'public-key',
  senderSeq: timestamp,
  timestamp,
  eventType: 'message',
  payload: JSON.stringify({ messageText: `<p>${eventId}</p>` }),
  payloadHash: `hash-${eventId}`,
  signature: `signature-${eventId}`,
  ...extra,
});

describe('keepIfSame', () => {
  it('keeps the previous array when every event has the same fields', () => {
    const previous = [message('a', 1), message('b', 2)];
    const next = [message('a', 1), message('b', 2)];
    expect(keepIfSame(previous, next)).toBe(previous);
  });

  it('takes the new array when a field changed', () => {
    const previous = [message('a', 1, { localDeliveryStatus: 'pending' })];
    const next = [message('a', 1, { localDeliveryStatus: 'sent' })];
    expect(keepIfSame(previous, next)).toBe(next);
  });

  it('takes the new array when a field was added or an event came in', () => {
    const previous = [message('a', 1)];
    expect(
      keepIfSame(previous, [message('a', 1, { senderName: 'alice' })])
    ).not.toBe(previous);
    expect(keepIfSame(previous, [message('a', 1), message('b', 2)])).not.toBe(
      previous
    );
  });
});

describe("useReticulumDirectChat in the phone's parked Chat <Activity>", () => {
  const original = window.reticulumChat;
  let mode: 'visible' | 'hidden' = 'visible';
  const wrapper = ({ children }: { children: ReactNode }) => (
    <Activity mode={mode}>{children}</Activity>
  );
  const setMode = async (
    rerender: (props?: unknown) => void,
    next: 'visible' | 'hidden'
  ) => {
    mode = next;
    await act(async () => {
      rerender();
    });
  };
  const settle = () =>
    act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

  beforeEach(() => {
    mode = 'visible';
    resetChatWarmCacheForTests();
  });

  afterEach(() => {
    window.reticulumChat = original;
    resetChatWarmCacheForTests();
  });

  const mount = async (history: () => ReticulumDmEvent[]) => {
    const getDirectHistory = vi.fn(async () => history());
    window.reticulumChat = {
      isEnabled: async () => true,
      setLocalDmAddresses: vi.fn(async () => undefined),
      getDirectHistory,
      onDirectEvent: () => () => {},
      onDirectTyping: () => () => {},
      onDirectSummaryChanged: () => () => {},
      onSilenceChanged: () => () => {},
    } as any;
    const hook = renderHook(() => useReticulumDirectChat(ME, PEER), {
      wrapper,
    });
    await waitFor(() =>
      expect(hook.result.current.initialHistoryReady).toBe(true)
    );
    await settle();
    return { ...hook, getDirectHistory };
  };

  it('keeps the conversation on screen across a hide and show when nothing changed', async () => {
    const { result, rerender, getDirectHistory } = await mount(() => [
      message('first', 1_000),
      message('second', 2_000),
    ]);
    const events = result.current.events;
    const messages = result.current.messages;
    const reads = getDirectHistory.mock.calls.length;

    await setMode(rerender, 'hidden');
    await setMode(rerender, 'visible');
    await waitFor(() =>
      expect(getDirectHistory).toHaveBeenCalledTimes(reads + 1)
    );
    await settle();

    expect(result.current.events).toBe(events);
    expect(result.current.messages).toBe(messages);
    expect(result.current.initialHistoryReady).toBe(true);
  });

  it('drops the messages of someone blocked while it was parked', async () => {
    const mine = message('mine', 2_000, {
      senderAddress: ME,
      recipientAddress: PEER,
    });
    const stored = [message('theirs', 1_000), mine];
    let blocked = false;
    const { result, rerender } = await mount(() => (blocked ? [mine] : stored));
    const shown = () => result.current.events.map((event) => event.eventId);
    expect(shown()).toEqual(['theirs', 'mine']);
    onTestFinished(() => getDefaultStore().set(blockedAddressesAtom, {}));

    await setMode(rerender, 'hidden');
    blocked = true;
    clearChatWarmCache();
    getDefaultStore().set(blockedAddressesAtom, { [PEER]: true });
    await setMode(rerender, 'visible');
    await settle();
    expect(shown()).toEqual(['mine']);

    await setMode(rerender, 'hidden');
    blocked = false;
    clearChatWarmCache();
    getDefaultStore().set(blockedAddressesAtom, {});
    await setMode(rerender, 'visible');
    await waitFor(() => expect(shown()).toEqual(['theirs', 'mine']));
  });

  it('still shows a delivery change read on the show', async () => {
    let status: ReticulumDmEvent['localDeliveryStatus'] = 'pending';
    const { result, rerender } = await mount(() => [
      message('mine', 1_000, {
        senderAddress: ME,
        recipientAddress: PEER,
        localOwnEvent: true,
        localDeliveryStatus: status,
      }),
    ]);
    const events = result.current.events;

    await setMode(rerender, 'hidden');
    status = 'received';
    await setMode(rerender, 'visible');

    await waitFor(() =>
      expect(result.current.events[0]?.localDeliveryStatus).toBe('received')
    );
    expect(result.current.events).not.toBe(events);
  });
});
