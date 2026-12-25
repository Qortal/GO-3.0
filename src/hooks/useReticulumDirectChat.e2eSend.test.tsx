import { createHash } from 'node:crypto';
import { act, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  openPayload,
  parseE2eEnvelope,
} from '../../electron/src/reticulum-e2e';
import { forgetUnsentDirectMessages } from '../messaging/unsentDirectMessages';
import {
  useReticulumDirectChat,
  type ReticulumDmEvent,
} from './useReticulumDirectChat';

// Sending Reticulum DMs encrypted: a DM is sealed when the engine says the
// conversation encrypts or every peer stream is ready; a plain DM says
// "e2eReady" only once GO holds the conversation key; a plain DM the engine
// refuses (the conversation turned encrypted) is sent again sealed.

vi.mock('../constants/featureFlags', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  qchatE2eDmSend: 'when_ready',
}));

const dmKeys = vi.hoisted(() => ({
  getReticulumDmKey: vi.fn(),
  hasReticulumDmKey: vi.fn(),
  hasReticulumDmKeyInMain: vi.fn(),
  resendReticulumDmKeysToMain: vi.fn(),
  dropReticulumDmKeys: vi.fn(),
}));
vi.mock('../lib/reticulum/e2eDmKeys', () => dmKeys);
vi.mock('../components/Group/groupApi', () => ({
  getPrimaryNamesForAddresses: vi.fn(async () => ({})),
}));

const ME = 'QaU2XUB6iMgM9YUJnYRkxwVKJd322hJh91';
const PEER = 'QeLB8NZBjQkWYkRdw3renvRgB63DWR9E5E';
const PEER_KEY = 'peer-public-key';

const conversationOf = (a: string, b: string) =>
  createHash('sha256')
    .update(`rchat-dm-v1:${[a, b].sort().join(':')}`)
    .digest('hex');

const CONV_KEY = (() => {
  const key = new Uint8Array(32).fill(9);
  key[0] = 1;
  return key;
})();

type State = {
  success: true;
  conversationId: string;
  encrypted: boolean;
  streams: Array<{ streamId: string; lastSeenAt: number; ready: boolean }>;
  peerPublicKey: string | null;
};

let e2eState: State | { success: false };
let published: ReticulumDmEvent[];
let publishAnswers: Array<{ success: boolean; error?: string }>;
let handedKeys: Uint8Array[];

const stateWith = (overrides: Partial<State> = {}): State => ({
  success: true,
  conversationId: conversationOf(ME, PEER),
  encrypted: false,
  streams: [],
  peerPublicKey: null,
  ...overrides,
});

const readyStreams = () => [
  { streamId: 'b'.repeat(32), lastSeenAt: Date.now(), ready: true },
];

beforeEach(() => {
  e2eState = stateWith();
  published = [];
  publishAnswers = [];
  handedKeys = [];
  dmKeys.hasReticulumDmKey.mockReset();
  dmKeys.hasReticulumDmKey.mockReturnValue(false);
  dmKeys.hasReticulumDmKeyInMain.mockReset();
  dmKeys.hasReticulumDmKeyInMain.mockReturnValue(false);
  dmKeys.resendReticulumDmKeysToMain.mockReset();
  dmKeys.resendReticulumDmKeysToMain.mockResolvedValue(0);
  dmKeys.getReticulumDmKey.mockReset();
  dmKeys.getReticulumDmKey.mockImplementation(
    async ({ account, peerAddress, peerPublicKey }) => {
      if (peerPublicKey !== PEER_KEY) {
        return { ok: false, code: 'bad_peer_key' };
      }
      const key = new Uint8Array(CONV_KEY);
      handedKeys.push(key);
      return {
        ok: true,
        account,
        conversationId: conversationOf(account, peerAddress),
        key,
      };
    }
  );
  (window as any).reticulumChat = {
    isEnabled: vi.fn(async () => true),
    getDirectHistory: vi.fn(async () => []),
    onDirectEvent: vi.fn(() => () => undefined),
    onDirectTyping: vi.fn(() => () => undefined),
    onSilenceChanged: vi.fn(() => () => undefined),
    onDirectSummaryChanged: vi.fn(() => () => undefined),
    setLocalDmAddresses: vi.fn(async () => undefined),
    getDirectAuthorStreamId: vi.fn(async () => 'a'.repeat(32)),
    getDirectE2eState: vi.fn(async () => e2eState),
    publishDirectEvent: vi.fn(async (event: ReticulumDmEvent) => {
      published.push(event);
      return publishAnswers.shift() ?? { success: true };
    }),
  };
  (window as any).sendMessage = vi.fn(async (type: string) => {
    if (type !== 'signReticulumChatEvent') return {};
    return {
      authorAddress: ME,
      authorPublicKey: 'my-public-key',
      signature: `signature-${published.length}`,
    };
  });
});

afterEach(() => {
  delete (window as any).reticulumChat;
  delete (window as any).sendMessage;
});

const mountHook = async () => {
  const hook = renderHook(() => useReticulumDirectChat(ME, PEER));
  await waitFor(() => expect(hook.result.current.enabled).toBe(true));
  await waitFor(() => expect(hook.result.current.e2e.known).toBe(true));
  return hook;
};

const send = async (
  hook: Awaited<ReturnType<typeof mountHook>>,
  args: Partial<
    Parameters<ReturnType<typeof useReticulumDirectChat>['publish']>[0]
  > = {}
) => {
  let result: any;
  await act(async () => {
    result = await hook.result.current.publish({
      messageText: '<p>hello</p>',
      ...args,
    });
  });
  return result;
};

const sealed = (event?: ReticulumDmEvent) =>
  parseE2eEnvelope(event?.payload)?.s === 'd';

// The plaintext of a sent envelope, opened with the conversation key.
const openSent = (event: ReticulumDmEvent): string => {
  const opened = openPayload(event.payload, CONV_KEY, {
    conversationId: event.conversationId,
    eventId: event.eventId,
    senderAddress: ME,
    eventType: event.eventType,
  }) as { ok: boolean; plaintext?: string };
  if (!opened.ok || typeof opened.plaintext !== 'string')
    throw new Error('the sent envelope does not open');
  return opened.plaintext;
};

describe('plain DMs', () => {
  it('stay plain without e2eReady while GO holds no conversation key', async () => {
    const hook = await mountHook();
    const result = await send(hook);
    expect(result.success).toBe(true);
    expect(published).toHaveLength(1);
    expect(sealed(published[0])).toBe(false);
    const payload = JSON.parse(published[0].payload);
    expect(payload.messageText).toBe('<p>hello</p>');
    expect(payload.e2eReady).toBeUndefined();
  });

  it('carry e2eReady once GO holds the conversation key', async () => {
    dmKeys.hasReticulumDmKey.mockReturnValue(true);
    dmKeys.hasReticulumDmKeyInMain.mockReturnValue(true);
    const hook = await mountHook();
    await send(hook);
    expect(sealed(published[0])).toBe(false);
    expect(JSON.parse(published[0].payload).e2eReady).toBe(1);
    expect(dmKeys.resendReticulumDmKeysToMain).not.toHaveBeenCalled();
  });

  it("don't carry e2eReady while the chat engine hasn't taken the cached key back", async () => {
    // Cached here, but the engine started again (or refused it) and the
    // hand-over doesn't get through.
    dmKeys.hasReticulumDmKey.mockReturnValue(true);
    dmKeys.resendReticulumDmKeysToMain.mockResolvedValue(1);
    const hook = await mountHook();
    await send(hook, { peerPublicKey: PEER_KEY });
    expect(dmKeys.resendReticulumDmKeysToMain).toHaveBeenCalledWith(ME);
    expect(sealed(published[0])).toBe(false);
    expect(JSON.parse(published[0].payload).e2eReady).toBeUndefined();
  });

  it('carry e2eReady once the cached key is handed to the chat engine again', async () => {
    dmKeys.hasReticulumDmKey.mockReturnValue(true);
    dmKeys.resendReticulumDmKeysToMain.mockImplementation(async () => {
      dmKeys.hasReticulumDmKeyInMain.mockReturnValue(true);
      return 0;
    });
    const hook = await mountHook();
    await send(hook);
    expect(dmKeys.resendReticulumDmKeysToMain).toHaveBeenCalledWith(ME);
    expect(JSON.parse(published[0].payload).e2eReady).toBe(1);
  });

  it('carry e2eReady once the key is derived from a known peer key, and the copy is wiped', async () => {
    const hook = await mountHook();
    await send(hook, { peerPublicKey: PEER_KEY });
    expect(JSON.parse(published[0].payload).e2eReady).toBe(1);
    expect(handedKeys).toHaveLength(1);
    expect(handedKeys[0].every((byte) => byte === 0)).toBe(true);
  });

  it("never say e2eReady when the known key isn't the peer's", async () => {
    const hook = await mountHook();
    await send(hook, { peerPublicKey: 'someone-else' });
    expect(JSON.parse(published[0].payload).e2eReady).toBeUndefined();
  });

  it('never ask Core for a key only to say e2eReady', async () => {
    const resolvePeerPublicKey = vi.fn(async () => PEER_KEY);
    const hook = await mountHook();
    await send(hook, { resolvePeerPublicKey });
    expect(resolvePeerPublicKey).not.toHaveBeenCalled();
    expect(JSON.parse(published[0].payload).e2eReady).toBeUndefined();
  });

  it('stay plain while a peer stream is not ready', async () => {
    e2eState = stateWith({
      streams: [
        ...readyStreams(),
        { streamId: 'c'.repeat(32), lastSeenAt: Date.now(), ready: false },
      ],
    });
    const hook = await mountHook();
    await send(hook, { peerPublicKey: PEER_KEY });
    expect(sealed(published[0])).toBe(false);
  });

  it('go out plain, without e2eReady, on an engine that has no encrypted DMs', async () => {
    delete (window as any).reticulumChat.getDirectE2eState;
    dmKeys.hasReticulumDmKey.mockReturnValue(true);
    const hook = renderHook(() => useReticulumDirectChat(ME, PEER));
    await waitFor(() => expect(hook.result.current.enabled).toBe(true));
    await send(hook, { peerPublicKey: PEER_KEY });
    expect(published).toHaveLength(1);
    expect(sealed(published[0])).toBe(false);
    expect(JSON.parse(published[0].payload).e2eReady).toBeUndefined();
    expect(dmKeys.getReticulumDmKey).not.toHaveBeenCalled();
  });

  it("are not sent when the engine can't say whether the conversation encrypts", async () => {
    const hook = await mountHook();
    e2eState = { success: false };
    const result = await send(hook);
    expect(result).toMatchObject({
      success: false,
      code: 'e2e_state_unavailable',
    });
    expect(published).toHaveLength(0);
  });
});

describe('sealed DMs', () => {
  it('seal once every peer stream is ready, and the sent copy opens', async () => {
    e2eState = stateWith({ streams: readyStreams() });
    const hook = await mountHook();
    await waitFor(() => expect(hook.result.current.e2e.sealsNext).toBe(true));
    const result = await send(hook, { peerPublicKey: PEER_KEY });
    expect(result.success).toBe(true);
    expect(sealed(published[0])).toBe(true);
    const opened = JSON.parse(openSent(published[0]));
    expect(opened.messageText).toBe('<p>hello</p>');
    // The key used for sealing is wiped.
    expect(handedKeys[handedKeys.length - 1]?.every((byte) => byte === 0)).toBe(
      true
    );
    // The sender's own copy shows the text, not the envelope.
    await waitFor(() =>
      expect(
        hook.result.current.messages.some(
          (message: any) => message.messageText === '<p>hello</p>'
        )
      ).toBe(true)
    );
  });

  it('seal a conversation the engine says encrypts, with the stored peer key', async () => {
    e2eState = stateWith({ encrypted: true, peerPublicKey: PEER_KEY });
    const hook = await mountHook();
    await send(hook);
    expect(sealed(published[0])).toBe(true);
    expect(JSON.parse(openSent(published[0])).e2eReady).toBeUndefined();
  });

  it('seal edits, reactions and deletes with their own event type', async () => {
    e2eState = stateWith({ encrypted: true, peerPublicKey: PEER_KEY });
    const hook = await mountHook();
    await send(hook, {
      chatReference: 'target',
      otherData: { type: 'edit' },
    });
    await send(hook, {
      chatReference: 'target',
      messageText: '',
      otherData: { type: 'reaction', content: '👍', contentState: true },
    });
    await send(hook, {
      chatReference: 'target',
      messageText: '',
      otherData: { type: 'delete' },
    });
    expect(published.map((event) => event.eventType)).toEqual([
      'edit',
      'reaction_add',
      'delete',
    ]);
    for (const event of published) {
      expect(sealed(event)).toBe(true);
      expect(() => openSent(event)).not.toThrow();
    }
  });

  it('ask for the peer key when no known key fits', async () => {
    e2eState = stateWith({ encrypted: true });
    const resolvePeerPublicKey = vi.fn(async () => PEER_KEY);
    const hook = await mountHook();
    await send(hook, { peerPublicKey: 'someone-else', resolvePeerPublicKey });
    expect(resolvePeerPublicKey).toHaveBeenCalledTimes(1);
    expect(sealed(published[0])).toBe(true);
  });

  it('send nothing when the peer key is unknown: never plain', async () => {
    e2eState = stateWith({ encrypted: true });
    const hook = await mountHook();
    const result = await send(hook);
    expect(result).toMatchObject({ success: false, code: 'peer_key_unknown' });
    expect(published).toHaveLength(0);
  });

  it("send nothing when no key is the peer's", async () => {
    e2eState = stateWith({ encrypted: true });
    const hook = await mountHook();
    const result = await send(hook, {
      peerPublicKey: 'someone-else',
      resolvePeerPublicKey: async () => 'another-one',
    });
    expect(result).toMatchObject({ success: false, code: 'e2e_key_failed' });
    expect(published).toHaveLength(0);
  });

  it('send nothing while GO is locked', async () => {
    e2eState = stateWith({ encrypted: true, peerPublicKey: PEER_KEY });
    dmKeys.getReticulumDmKey.mockImplementation(async () => ({
      ok: false,
      code: 'locked',
    }));
    const hook = await mountHook();
    const result = await send(hook);
    expect(result).toMatchObject({
      success: false,
      code: 'e2e_key_failed',
      keyFailure: 'locked',
    });
    expect(published).toHaveLength(0);
  });
});

describe('when the engine says the conversation turned encrypted', () => {
  it('sends again sealed, never plain', async () => {
    const hook = await mountHook();
    publishAnswers = [{ success: false, error: 'e2e_required' }];
    const getState = (window as any).reticulumChat.getDirectE2eState;
    getState.mockImplementation(async () => {
      // The refused plain send turned the conversation encrypted.
      if (published.length > 0)
        e2eState = stateWith({ encrypted: true, peerPublicKey: PEER_KEY });
      return e2eState;
    });
    const result = await send(hook);
    expect(result.success).toBe(true);
    expect(published).toHaveLength(2);
    expect(sealed(published[0])).toBe(false);
    expect(sealed(published[1])).toBe(true);
    expect(JSON.parse(openSent(published[1])).messageText).toBe('<p>hello</p>');
  });

  it('gives up without sending plain when the engine refuses again', async () => {
    const hook = await mountHook();
    publishAnswers = [
      { success: false, error: 'e2e_required' },
      { success: false, error: 'e2e_required' },
    ];
    const result = await send(hook);
    expect(result).toMatchObject({
      success: false,
      code: 'e2e_state_unavailable',
    });
    expect(published).toHaveLength(2);
    expect(published.every((event) => !sealed(event))).toBe(true);
  });
});

describe('a DM whose send got no answer', () => {
  const TIMED_OUT = new Error('reticulumChat:publishDirectEvent timed out');
  /** The engine's answers in turn: it takes the event, then answers or not. */
  const answer = (...answers: Array<Error | { success: boolean }>) => {
    (window as any).reticulumChat.publishDirectEvent = vi.fn(
      async (event: ReticulumDmEvent) => {
        published.push(event);
        const next = answers.shift() ?? { success: true };
        if (next instanceof Error) throw next;
        return next;
      }
    );
  };
  const shownIds = (hook: Awaited<ReturnType<typeof mountHook>>) =>
    hook.result.current.messages.map((message: any) => message.signature);
  const fails = async (
    hook: Awaited<ReturnType<typeof mountHook>>,
    contentKey: string
  ) => {
    await expect(send(hook, { contentKey })).rejects.toThrow('timed out');
  };

  afterEach(() => forgetUnsentDirectMessages());

  it('goes again as the very same event, so nobody gets it twice', async () => {
    answer(TIMED_OUT);
    const hook = await mountHook();
    await fails(hook, 'hello');
    expect(shownIds(hook)).toEqual([]);

    const again = await send(hook, { contentKey: 'hello' });
    expect(again.success).toBe(true);
    expect(published).toHaveLength(2);
    expect(published[1]).toEqual(published[0]);
    expect(shownIds(hook)).toHaveLength(1);

    // It went: the same words are a new message from here on.
    await send(hook, { contentKey: 'hello' });
    expect(published[2].eventId).not.toBe(published[0].eventId);
  });

  it('is a new event once something else was sent, or a while later', async () => {
    answer(TIMED_OUT, { success: true }, { success: true }, TIMED_OUT);
    const hook = await mountHook();
    await fails(hook, 'ok');
    await send(hook, { contentKey: 'something else' });
    await send(hook, { contentKey: 'ok' });
    expect(new Set(published.map((event) => event.eventId)).size).toBe(3);

    await fails(hook, 'ok');
    const now = vi.spyOn(Date, 'now');
    now.mockReturnValue(new Date().getTime() + 11 * 60_000);
    await send(hook, { contentKey: 'ok' });
    now.mockRestore();
    expect(new Set(published.map((event) => event.eventId)).size).toBe(5);
  });

  it('is a new event when the engine refused it: nothing went out', async () => {
    answer({ success: false });
    const hook = await mountHook();
    expect((await send(hook, { contentKey: 'hello' })).success).toBe(false);
    await send(hook, { contentKey: 'hello' });
    expect(published[1].eventId).not.toBe(published[0].eventId);
  });

  it('counts as sent when the engine had already stored and shown it', async () => {
    const listeners = new Set<(shown: { event: unknown }) => void>();
    (window as any).reticulumChat.onDirectEvent = vi.fn((listener) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    });
    (window as any).reticulumChat.publishDirectEvent = vi.fn(
      async (event: ReticulumDmEvent) => {
        published.push(event);
        listeners.forEach((listener) => listener({ event }));
        throw TIMED_OUT;
      }
    );
    const hook = await mountHook();
    const listening = listeners.size;
    const result = await send(hook, { contentKey: 'hello' });
    expect(result).toMatchObject({
      success: true,
      eventId: published[0].eventId,
    });
    expect(shownIds(hook)).toHaveLength(1);
    expect(listeners.size).toBe(listening);
  });
});
