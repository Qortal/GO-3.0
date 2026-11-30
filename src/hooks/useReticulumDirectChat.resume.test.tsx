import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../components/Group/groupApi', () => ({
  getPrimaryNamesForAddresses: vi.fn(async () => ({})),
}));

import {
  useReticulumDirectChat,
  type ReticulumDmEvent,
} from './useReticulumDirectChat';

const ME = 'QresumeMe';
const PEER = 'QresumePeer';

const message = (eventId: string, timestamp: number): ReticulumDmEvent => ({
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
});

const setVisibility = (state: 'visible' | 'hidden') => {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => state === 'hidden',
  });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('useReticulumDirectChat on coming back', () => {
  const original = window.reticulumChat;

  afterEach(() => {
    window.reticulumChat = original;
    delete (document as { visibilityState?: string }).visibilityState;
    delete (document as { hidden?: boolean }).hidden;
  });

  const mount = async () => {
    const getDirectHistory = vi.fn(async () => [message('latest', 9_000)]);
    window.reticulumChat = {
      isEnabled: async () => true,
      setLocalDmAddresses: vi.fn(async () => undefined),
      getDirectHistory,
      onDirectEvent: () => () => {},
      onDirectTyping: () => () => {},
      onDirectSummaryChanged: () => () => {},
      onSilenceChanged: () => () => {},
    } as any;
    const hook = renderHook(() => useReticulumDirectChat(ME, PEER));
    await waitFor(() =>
      expect(hook.result.current.initialHistoryReady).toBe(true)
    );
    return { ...hook, getDirectHistory };
  };

  it('re-reads the history after the first frame back, not in the resume task', async () => {
    const { getDirectHistory, unmount } = await mount();
    const before = getDirectHistory.mock.calls.length;
    act(() => setVisibility('visible'));
    expect(getDirectHistory).toHaveBeenCalledTimes(before);
    await waitFor(() =>
      expect(getDirectHistory).toHaveBeenCalledTimes(before + 1)
    );
    unmount();
  });

  it('drops the re-read when GO leaves again before it ran', async () => {
    const { getDirectHistory, unmount } = await mount();
    const before = getDirectHistory.mock.calls.length;
    act(() => {
      setVisibility('visible');
      setVisibility('hidden');
    });
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(getDirectHistory).toHaveBeenCalledTimes(before);
    unmount();
  });

  it('drops the re-read when the chat closes before it ran', async () => {
    const { getDirectHistory, unmount } = await mount();
    const before = getDirectHistory.mock.calls.length;
    act(() => setVisibility('visible'));
    unmount();
    await new Promise((resolve) => setTimeout(resolve, 700));
    expect(getDirectHistory).toHaveBeenCalledTimes(before);
  });
});
