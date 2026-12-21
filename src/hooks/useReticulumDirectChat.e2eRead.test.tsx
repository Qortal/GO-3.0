import { renderHook, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../components/Group/groupApi', () => ({
  getPrimaryNamesForAddresses: vi.fn(async () => ({})),
}));

import {
  useReticulumDirectChat,
  type ReticulumDmEvent,
} from './useReticulumDirectChat';

// Reading end-to-end encrypted DMs: the engine's payload states reach the
// chat, and plain messages in a conversation that encrypts are marked.

const ME = 'Qme';
const PEER = 'Qpeer';
const SEALED =
  '{"e2e":1,"s":"d","n":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","c":"AAAAAAAAAAAAAAAAAAAAAA==","expiryDurationMs":0}';

const dm = (
  eventId: string,
  timestamp: number,
  overrides: Partial<ReticulumDmEvent> = {}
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
  ...overrides,
});

const engine = (
  history: ReticulumDmEvent[],
  extra: Record<string, unknown> = {}
) =>
  ({
    isEnabled: async () => true,
    setLocalDmAddresses: vi.fn(async () => undefined),
    getDirectHistory: vi.fn(async () => history),
    onDirectEvent: () => () => {},
    onDirectTyping: () => () => {},
    onDirectSummaryChanged: () => () => {},
    onSilenceChanged: () => () => {},
    ...extra,
  }) as any;

describe('useReticulumDirectChat with end-to-end envelopes', () => {
  const original = window.reticulumChat;

  afterEach(() => {
    window.reticulumChat = original;
  });

  it('shows opened, waiting and unreadable DMs by their state', async () => {
    window.reticulumChat = engine([
      dm('opened', 100, {
        payload: SEALED,
        payloadState: 'opened',
        openedPayload: JSON.stringify({ messageText: '<p>secret</p>' }),
      }),
      dm('waiting', 200, { payload: SEALED, payloadState: 'waiting_key' }),
      dm('unreadable', 300, { payload: SEALED, payloadState: 'unreadable' }),
    ]);
    const { result } = renderHook(() => useReticulumDirectChat(ME, PEER));
    await waitFor(() => expect(result.current.messages).toHaveLength(3));
    const [opened, waiting, unreadable] = result.current.messages as any[];
    expect(opened).toMatchObject({
      messageText: '<p>secret</p>',
      reticulumPayloadState: 'opened',
    });
    expect(opened.reticulumPayloadPending).toBeUndefined();
    expect(waiting).toMatchObject({
      messageText: '',
      reticulumPayloadPending: 'waiting_key',
    });
    expect(unreadable).toMatchObject({
      messageText: '',
      reticulumPayloadPending: 'unreadable',
    });
    // Never the envelope as text.
    for (const message of result.current.messages as any[]) {
      expect(String(message.messageText)).not.toContain('"e2e"');
    }
  });

  it('marks plain messages "Not encrypted" once the conversation holds an envelope', async () => {
    window.reticulumChat = engine([
      dm('sealed', 100, {
        payload: SEALED,
        payloadState: 'opened',
        openedPayload: JSON.stringify({ messageText: '<p>secret</p>' }),
      }),
      dm('plain', 200, { senderAddress: ME, recipientAddress: PEER }),
    ]);
    const { result } = renderHook(() => useReticulumDirectChat(ME, PEER));
    await waitFor(() => expect(result.current.messages).toHaveLength(2));
    const [sealed, plain] = result.current.messages as any[];
    expect(sealed.reticulumNotEncrypted).toBe(false);
    expect(plain.reticulumNotEncrypted).toBe(true);
  });

  it('marks nothing in a conversation that never encrypted', async () => {
    window.reticulumChat = engine([dm('plain', 100)]);
    const { result } = renderHook(() => useReticulumDirectChat(ME, PEER));
    await waitFor(() => expect(result.current.messages).toHaveLength(1));
    expect((result.current.messages[0] as any).reticulumNotEncrypted).toBe(
      false
    );
  });

  it("takes the engine's word that a conversation encrypts", async () => {
    const getDirectE2eState = vi.fn(async () => ({
      success: true,
      conversationId: 'conversation',
      encrypted: true,
      streams: [],
      peerPublicKey: null,
    }));
    window.reticulumChat = engine([dm('plain', 100)], { getDirectE2eState });
    const { result } = renderHook(() => useReticulumDirectChat(ME, PEER));
    await waitFor(() =>
      expect((result.current.messages[0] as any)?.reticulumNotEncrypted).toBe(
        true
      )
    );
    expect(getDirectE2eState).toHaveBeenCalledWith(ME, PEER);
  });
});
