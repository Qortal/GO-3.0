/**
 * The caller encrypts the room key to the friend's public key. A friend may
 * have been saved without one (an account that never made a transaction: no
 * node knows its key) or, by an earlier build, with a wrong one. The friend's
 * own signed call frames carry the right key. Real keys and addresses here.
 */
import React from 'react';
import { Provider, createStore } from 'jotai';
import { renderHook, act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  blockedAddressesAtom,
  dmFriendsByAddressAtom,
  userInfoAtom,
} from '../atoms/global';

// src/test/setup.ts stubs asmcrypto out; address checks need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
vi.mock('../background/background.ts', () => ({ getPublicKey: vi.fn() }));
vi.mock('../lib/call/directVoiceReticulumMedia', async (importOriginal) => ({
  ...(await importOriginal<
    typeof import('../lib/call/directVoiceReticulumMedia')
  >()),
  sendDirectVoiceRoomKey: vi.fn(async () => true),
}));

import { getPublicKey } from '../background/background.ts';
import Base58Untyped from '../encryption/Base58';
import publicKeyToAddressUntyped from '../utils/generateWallet/publicKeyToAddress';
import { buildDirectVoiceCallChatId } from '../lib/call/directVoiceCallChatId';
import {
  buildDmVoiceRoomId,
  GCALL_KEY_MESSAGE_VERSION,
  sendDirectVoiceRoomKey,
} from '../lib/call/directVoiceReticulumMedia';
import { useVoiceCall } from './useVoiceCall';

const Base58 = Base58Untyped as any;
const publicKeyToAddress = publicKeyToAddressUntyped as any;
const account = (seed: number) => {
  const bytes = new Uint8Array(32).map((_, i) => (seed * 31 + i * 7) & 0xff);
  return {
    key: Base58.encode(bytes) as string,
    address: String(publicKeyToAddress(bytes)),
  };
};
const me = account(1);
const peer = account(2);
const other = account(3);

type EventHandler = (event: string, payload: unknown) => void | Promise<void>;
const CALL_ID = 'peer-key-call';
const CALL_SESSION = 'peer-key-session';
const askNode = vi.mocked(getPublicKey);
const sendRoomKey = vi.mocked(sendDirectVoiceRoomKey);
/** Each key once: a call sends its room key several times. */
const keysSentTo = () => [
  ...new Set(sendRoomKey.mock.calls.map(([sent]) => sent.recipientPublicKey)),
];
const settle = (ms = 50) =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, ms));
  });

function installCallApis() {
  const handlers: { call?: EventHandler; group?: EventHandler } = {};
  const readiness = async () => ({
    status: 'good',
    reasons: [],
    cpuLoad: 0.1,
    memoryPressure: 'normal',
    eventLoopLagMs: 0,
  });
  const ok = async () => ({ success: true });
  const callApi = {
    onEvent: (cb: EventHandler) => {
      handlers.call = cb;
      return () => undefined;
    },
    setLocalAddresses: ok,
    initiate: vi.fn(ok),
    hangup: vi.fn(ok),
    reject: vi.fn(ok),
  };
  Object.assign(window as any, {
    call: callApi,
    groupCall: {
      onEvent: (cb: EventHandler) => {
        handlers.group = cb;
        return () => undefined;
      },
      join: async () => ({
        success: true,
        callSessionId: CALL_SESSION,
        mediaSessionGeneration: 1,
      }),
      leave: ok,
      setLocalAddresses: async () => undefined,
      requestPeerMediaRecovery: ok,
      getRoomParticipants: async () => [
        { address: me.address },
        { address: peer.address },
      ],
      getLinkStats: async () => ({
        success: true,
        stats: { establishedLinks: 1, participants: 2 },
      }),
      sendAudio: ok,
    },
    audioSurface: {
      sendCommand: async () => ({ ok: true }),
      onEvent: () => () => undefined,
    },
    electronAPI: {
      getSystemCallReadiness: readiness,
      refreshSystemCallReadiness: readiness,
      reticulumGetLocalDestinationHash: async () => ({
        destinationHash: 'a'.repeat(32),
      }),
    },
    sendMessage: async () => ({ signature: 'sig', publicKey: me.key }),
  });
  return { callApi, handlers };
}

function accountStore(friend?: Record<string, unknown>) {
  const store = createStore();
  store.set(userInfoAtom, { address: me.address, publicKey: me.key });
  store.set(blockedAddressesAtom, {});
  store.set(
    dmFriendsByAddressAtom,
    (friend ? { [peer.address]: friend } : {}) as any
  );
  return store;
}

/** An outgoing call `peer` has accepted, with the media room joined. */
async function acceptedCall(friend?: Record<string, unknown>) {
  const { callApi, handlers } = installCallApis();
  const store = accountStore(friend);
  const chatId = buildDirectVoiceCallChatId(me.address, peer.address);
  const roomId = await buildDmVoiceRoomId(chatId);
  const hook = renderHook(
    () =>
      useVoiceCall({
        createCallId: () => CALL_ID,
        skipDirectFriendValidation: true,
        skipSystemReadiness: true,
      }),
    {
      wrapper: ({ children }: { children: React.ReactNode }) => (
        <Provider store={store}>{children}</Provider>
      ),
    }
  );
  await act(async () => {
    await hook.result.current.initiateCall(peer.address, chatId, async () => ({
      signature: 'sig',
      publicKey: me.key,
    }));
  });
  expect(callApi.initiate).toHaveBeenCalled();
  await act(async () => {
    await handlers.call?.('call:accepted', { callId: CALL_ID });
  });
  await waitFor(() => expect(hook.result.current.audioMode).toBe('reticulum'));
  const groupEvent = (event: string, payload: Record<string, unknown>) =>
    act(async () => {
      await handlers.group?.(event, { roomId, ...payload });
    });
  return {
    hook,
    savedFriend: () => store.get(dmFriendsByAddressAtom)[peer.address],
    keyRequest: (fromPublicKey?: string) =>
      groupEvent('gcall:key-request', {
        toAddress: me.address,
        fromAddress: peer.address,
        fromPublicKey,
        callSessionId: CALL_SESSION,
        mediaSessionGeneration: 1,
        keyMessageVersion: GCALL_KEY_MESSAGE_VERSION,
        verified: true,
      }),
    peerJoined: (publicKey?: string) =>
      groupEvent('gcall:participant-joined', {
        address: peer.address,
        publicKey,
      }),
  };
}

beforeEach(() => {
  localStorage.clear();
  sendRoomKey.mockClear();
  askNode
    .mockReset()
    .mockRejectedValue(new Error("Cannot fetch recipient's public key"));
});

afterEach(() => {
  for (const api of ['call', 'groupCall', 'audioSurface', 'reticulumChat']) {
    delete (window as any)[api];
  }
});

describe('the key a call’s room key is encrypted to', () => {
  const friend = { name: 'peer', addedAt: 5, eventId: 'add' };

  it('comes from the friend’s key request when no node knows it', async () => {
    const call = await acceptedCall({ ...friend, publicKey: '' });
    await settle();
    expect(keysSentTo()).toEqual([]);

    await call.keyRequest(peer.key);
    await waitFor(() => expect(keysSentTo()).toEqual([peer.key]));
    expect(call.savedFriend()).toEqual({ ...friend, publicKey: peer.key });
    call.hook.unmount();
  });

  it('comes from the friend joining, which also repairs a wrong key', async () => {
    const call = await acceptedCall({ ...friend, publicKey: other.key });
    await call.peerJoined();
    await settle();
    expect(keysSentTo()).toEqual([]);
    expect(call.savedFriend()?.publicKey).toBe(other.key);

    await call.peerJoined(peer.key);
    await waitFor(() => expect(keysSentTo()).toEqual([peer.key]));
    expect(call.savedFriend()).toEqual({ ...friend, publicKey: peer.key });
    call.hook.unmount();
  });

  it('is never one that belongs to another address', async () => {
    const call = await acceptedCall({ ...friend, publicKey: '' });
    await call.keyRequest(other.key);
    await call.peerJoined(other.key);
    await settle();
    expect(keysSentTo()).toEqual([]);
    expect(call.savedFriend()?.publicKey).toBe('');
    call.hook.unmount();
  });

  it('makes nobody a friend', async () => {
    const call = await acceptedCall();
    await call.keyRequest(peer.key);
    await waitFor(() => expect(keysSentTo()).toEqual([peer.key]));
    expect(call.savedFriend()).toBeUndefined();
    call.hook.unmount();
  });

  it('is looked up once at a time, also when the saved key is wrong', async () => {
    let answer: (key: string) => void = () => undefined;
    askNode.mockImplementation(
      () => new Promise((resolve) => (answer = resolve))
    );
    const call = await acceptedCall({ ...friend, publicKey: other.key });
    await waitFor(() => expect(askNode).toHaveBeenCalledTimes(1));
    await call.keyRequest();
    await call.keyRequest();
    await settle();
    expect(askNode).toHaveBeenCalledTimes(1);
    expect(keysSentTo()).toEqual([]);

    await act(async () => answer(peer.key));
    await waitFor(() => expect(keysSentTo()).toEqual([peer.key]));
    expect(call.savedFriend()).toEqual({ ...friend, publicKey: peer.key });
    call.hook.unmount();
  });

  it('is not used once the call has ended', async () => {
    let answer: (key: string) => void = () => undefined;
    askNode.mockImplementation(
      () => new Promise((resolve) => (answer = resolve))
    );
    const call = await acceptedCall({ ...friend, publicKey: '' });
    await waitFor(() => expect(askNode).toHaveBeenCalledTimes(1));
    await act(async () => {
      await call.hook.result.current.hangUp();
    });
    await act(async () => answer(peer.key));
    await settle();
    expect(keysSentTo()).toEqual([]);
    call.hook.unmount();
  });
});

it('rings for a friend restored from the history without asking for a key', async () => {
  const { callApi, handlers } = installCallApis();
  (window as any).reticulumChat = {
    getOwnDirectFriendEvents: async () => [
      {
        eventId: 'own-add',
        senderAddress: me.address,
        recipientAddress: peer.address,
        eventType: 'message',
        timestamp: 1_000,
        payload: JSON.stringify({
          otherData: {
            type: 'dm_friend_added',
            dmFriendEvent: {
              actorAddress: me.address,
              targetAddress: peer.address,
            },
          },
        }),
      },
    ],
  };
  const store = accountStore();
  const { result, unmount } = renderHook(() => useVoiceCall(), {
    wrapper: ({ children }: { children: React.ReactNode }) => (
      <Provider store={store}>{children}</Provider>
    ),
  });
  await act(async () => {
    await handlers.call?.('call:incoming', {
      callId: CALL_ID,
      fromAddress: peer.address,
      chatId: buildDirectVoiceCallChatId(me.address, peer.address),
    });
  });
  expect(callApi.reject).not.toHaveBeenCalled();
  expect(result.current.callState).toBe('ringing');
  expect(store.get(dmFriendsByAddressAtom)[peer.address]).toEqual({
    publicKey: '',
    addedAt: 1_000,
    eventId: 'own-add',
  });
  expect(askNode).not.toHaveBeenCalled();
  unmount();
});
