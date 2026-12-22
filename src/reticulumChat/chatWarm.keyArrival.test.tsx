import { act, renderHook, waitFor } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { appLockedAtom } from '../atoms/presence';
import {
  reticulumChatSummariesAtom,
  reticulumDirectSummariesAtom,
} from '../atoms/global';
import {
  bytesToBase64,
  serializeE2eEnvelope,
} from '../../electron/src/reticulum-e2e';
import {
  clearChatWarmCache,
  readWarmGroupHistory,
  resetChatWarmCacheForTests,
} from './chatWarmCache';
import { useChatHistoryWarmUp } from './useChatHistoryWarmUp';
import { useReticulumGroupChat } from '../hooks/useReticulumGroupChat';

vi.mock('../components/Group/groupApi', () => ({
  getPrimaryNamesForAddresses: vi.fn(async () => ({})),
}));

// A private group's sealed messages, read by the phone's warm-up before the
// group key reached the chat engine, and by the chat itself after it did.
const ME = 'Qme';
const GROUP = 1228;
const store = getDefaultStore();

const envelope = (keyNumber: number, fill: number) =>
  serializeE2eEnvelope({
    e2e: 1,
    s: 'g',
    kn: keyNumber,
    kf: fill.toString(16).padStart(16, '0'),
    n: bytesToBase64(new Uint8Array(24).fill(fill)),
    c: bytesToBase64(new Uint8Array(48).fill(fill)),
  } as any);

const rows = [
  { eventId: 'm-key6', timestamp: 100, keyNumber: 6 },
  { eventId: 'note-key7', timestamp: 200, keyNumber: 7 },
  { eventId: 'note-key8', timestamp: 300, keyNumber: 8 },
];

/** The rows as the engine reads them: opened only while it holds the key. */
const engineRows = (keysInEngine: boolean) =>
  rows.map(({ eventId, timestamp, keyNumber }) => ({
    eventId,
    groupId: GROUP,
    channelId: 'general',
    timestamp,
    authorAddress: 'Qadmin',
    eventType: 'message',
    encryptedPayload: envelope(keyNumber, keyNumber),
    ...(keysInEngine
      ? {
          payloadState: 'opened',
          openedPayload: JSON.stringify({ messageText: `<p>${eventId}</p>` }),
        }
      : { payloadState: 'waiting_key' }),
  }));

const states = (events: unknown[]) =>
  events.map((event) => (event as { payloadState?: string }).payloadState);

const timing = {
  startDelayMs: 10,
  replanDelayMs: 10,
  gapMs: 0,
  rereadAfterMs: 0,
};

describe('a private group chat whose key reached the engine after the warm-up read it', () => {
  const original = window.reticulumChat;
  let keysInEngine: boolean;
  let listeners: Array<(payload: { event: unknown }) => void>;
  let getMessageHistoryPage: ReturnType<typeof vi.fn>;

  /** The chat's own reads (the warm-up's carry a fourth argument). */
  const chatReads = () =>
    getMessageHistoryPage.mock.calls.filter((call) => call.length === 3).length;

  beforeEach(() => {
    resetChatWarmCacheForTests();
    store.set(appLockedAtom, false);
    store.set(reticulumDirectSummariesAtom, {});
    store.set(reticulumChatSummariesAtom, {
      [String(GROUP)]: {
        groupId: GROUP,
        lastEvent: { timestamp: 300 },
        channels: [
          {
            groupId: GROUP,
            channelId: 'general',
            lastEvent: { timestamp: 300 },
          },
        ],
      },
    });
    keysInEngine = false;
    listeners = [];
    getMessageHistoryPage = vi.fn(async () => ({
      events: engineRows(keysInEngine),
      hasMore: false,
    }));
    window.reticulumChat = {
      isEnabled: vi.fn(async () => true),
      subscribeGroup: vi.fn(async () => ({ success: true })),
      subscribeChannel: vi.fn(async () => ({ success: true })),
      unsubscribeChannel: vi.fn(async () => ({ success: true })),
      getMessageHistoryPage,
      getDirectHistory: vi.fn(async () => []),
      getDirectCallHistory: vi.fn(async () => []),
      getDiscussionIndex: vi.fn(async () => ({
        replyCounts: {},
        rootByEventId: {},
      })),
      onEvent: vi.fn((listener: (payload: { event: unknown }) => void) => {
        listeners.push(listener);
        return () => {
          listeners = listeners.filter((other) => other !== listener);
        };
      }),
      onTyping: vi.fn(() => () => undefined),
      onSilenceChanged: vi.fn(() => () => undefined),
    } as any;
  });

  afterEach(() => {
    window.reticulumChat = original;
    resetChatWarmCacheForTests();
  });

  /**
   * First start after the update: the warm-up reads the group while the
   * engine has no key yet (the key files are still being fetched), then the
   * key arrives and the engine sends the opened rows again, with no chat
   * open to take them.
   */
  const warmUpThenKeyArrives = async () => {
    renderHook(() =>
      useChatHistoryWarmUp({ enabled: true, address: ME, timing })
    );
    await waitFor(() =>
      expect(readWarmGroupHistory(GROUP, 'general')?.events).toHaveLength(3)
    );
    expect(states(readWarmGroupHistory(GROUP, 'general')!.events)).toEqual([
      'waiting_key',
      'waiting_key',
      'waiting_key',
    ]);
    keysInEngine = true;
    act(() => {
      for (const row of engineRows(true))
        for (const listener of listeners) listener({ event: row });
    });
    expect(listeners).toHaveLength(0);
  };

  it('shows the messages opened when the chat is opened after the key arrived', async () => {
    await warmUpThenKeyArrives();

    // The chat opens: its own read now comes back opened.
    const { result } = renderHook(() =>
      useReticulumGroupChat(GROUP, 'general')
    );
    await waitFor(() => expect(chatReads()).toBe(1));
    const reads = getMessageHistoryPage.mock.results;
    const read = await reads[reads.length - 1].value;
    expect(states(read.events)).toEqual(['opened', 'opened', 'opened']);

    await waitFor(
      () =>
        expect(states(result.current.events)).toEqual([
          'opened',
          'opened',
          'opened',
        ]),
      { timeout: 2000 }
    );
  });

  it('shows them opened when the chat is opened again', async () => {
    await warmUpThenKeyArrives();

    const first = renderHook(() => useReticulumGroupChat(GROUP, 'general'));
    await waitFor(() => expect(chatReads()).toBe(1));
    await waitFor(() => expect(first.result.current.events).toHaveLength(3));
    first.unmount();

    const second = renderHook(() => useReticulumGroupChat(GROUP, 'general'));
    await waitFor(() => expect(chatReads()).toBe(2));
    await waitFor(
      () =>
        expect(states(second.result.current.events)).toEqual([
          'opened',
          'opened',
          'opened',
        ]),
      { timeout: 2000 }
    );
  });

  it('opens them after a restart (no copy kept)', async () => {
    await warmUpThenKeyArrives();
    // Force-stop and start again: the copy is memory only.
    clearChatWarmCache();

    const { result } = renderHook(() =>
      useReticulumGroupChat(GROUP, 'general')
    );
    await waitFor(
      () =>
        expect(states(result.current.events)).toEqual([
          'opened',
          'opened',
          'opened',
        ]),
      { timeout: 2000 }
    );
  });
});
