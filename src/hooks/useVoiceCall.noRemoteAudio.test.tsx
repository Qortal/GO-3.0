/**
 * A 1:1 call whose media link is up but whose other side sends no sound (a
 * desktop Hub on a PC without a microphone, or a muted peer) used to read
 * "still setting up" forever. After DIRECT_VOICE_NO_REMOTE_AUDIO_MS it now
 * reads "connected, no sound from them yet"; the first decoded sound clears
 * it, and nothing ends the call for it.
 */
import { createHash } from 'node:crypto';
import React from 'react';
import { Provider, createStore } from 'jotai';
import { renderHook, act, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { userInfoAtom } from '../atoms/global';
import type { AudioSurfaceEvent } from '../lib/group-call/audioSurfaceBridge';
import { buildDirectVoiceCallChatId } from '../lib/call/directVoiceCallChatId';
import { buildDmVoiceRoomId } from '../lib/call/directVoiceReticulumMedia';
import { DIRECT_VOICE_NO_REMOTE_AUDIO_MS, useVoiceCall } from './useVoiceCall';

const platform = vi.hoisted(() => ({ go: true }));
vi.mock('../utils/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/platform')>()),
  isCapacitor: () => platform.go,
}));
vi.mock('../encryption/addressKeyCheck', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../encryption/addressKeyCheck')>()),
  publicKeyBelongsToAddress: () => true,
}));

const goodReadiness = () => ({
  status: 'good',
  reasons: [],
  cpuLoad: 0.1,
  memoryPressure: 'normal',
  eventLoopLagMs: 0,
});

type AudioSurfaceCommand = { type: string; ownerId?: string };

/** An outgoing relayed call the peer answers, with its media link up. */
async function answeredCallWithLinkUp() {
  let callEventHandler:
    | ((event: string, payload: unknown) => void | Promise<void>)
    | null = null;
  let audioSurfaceListener: ((event: AudioSurfaceEvent) => void) | null = null;
  const audioSurfaceCommands: AudioSurfaceCommand[] = [];
  const callApi = {
    onEvent: vi.fn(
      (cb: (event: string, payload: unknown) => void | Promise<void>) => {
        callEventHandler = cb;
        return vi.fn();
      }
    ),
    setLocalAddresses: vi.fn(async () => ({ success: true })),
    initiate: vi.fn(async () => ({ success: true })),
    hangup: vi.fn(async () => ({ success: true })),
  };
  Object.assign(window as any, {
    call: callApi,
    groupCall: {
      onEvent: vi.fn(() => vi.fn()),
      join: vi.fn(async () => ({
        success: true,
        callSessionId: 'dm-media-session',
        mediaSessionGeneration: 1,
      })),
      leave: vi.fn(async () => ({ success: true })),
      setLocalAddresses: vi.fn(async () => {}),
      requestPeerMediaRecovery: vi.fn(async () => ({ success: true })),
      // The Reticulum audio link to the peer is up.
      getRoomParticipants: vi.fn(async () => [
        { address: 'Qme' },
        { address: 'Qpeer' },
      ]),
      getLinkStats: vi.fn(async () => ({
        success: true,
        stats: { establishedLinks: 1, participants: 2 },
      })),
      sendKey: vi.fn(async () => ({ success: true })),
      sendAudio: vi.fn(async () => ({ success: true })),
    },
    audioSurface: {
      sendCommand: vi.fn(async (command: AudioSurfaceCommand) => {
        audioSurfaceCommands.push(command);
        return { ok: true };
      }),
      onEvent: vi.fn((cb: (event: AudioSurfaceEvent) => void) => {
        audioSurfaceListener = cb;
        return vi.fn();
      }),
    },
    hub: { getIceServers: vi.fn(async () => []) },
    electronAPI: {
      getSystemCallReadiness: vi.fn(async () => goodReadiness()),
      refreshSystemCallReadiness: vi.fn(async () => goodReadiness()),
      reticulumGetLocalDestinationHash: vi.fn(async () => ({
        destinationHash: 'a'.repeat(32),
      })),
      reticulumGetLocalIdentityPublicKeyBase64: vi.fn(async () => ({
        publicKeyBase64: 'cmV0aWN1bHVtLWlkZW50aXR5',
      })),
    },
    sendMessage: vi.fn(async () => ({ signature: 'sig', publicKey: 'pub' })),
  });
  const store = createStore();
  store.set(userInfoAtom, { address: 'Qme', publicKey: 'pub' });
  const wrapper = ({ children }: { children: React.ReactNode }) => (
    <Provider store={store}>{children}</Provider>
  );
  const hook = renderHook(
    () =>
      useVoiceCall({
        callApi,
        callApiSignsSignals: true,
        enableDirectVoiceWebRtc: false,
        createCallId: () => 'no-remote-audio-call',
        skipDirectFriendValidation: true,
        skipSystemReadiness: true,
      }),
    { wrapper }
  );
  const chatId = buildDirectVoiceCallChatId('Qme', 'Qpeer');
  await act(async () => {
    await hook.result.current.initiateCall('Qpeer', chatId, async () => ({
      signature: 'sig',
      publicKey: 'pub',
    }));
    await callEventHandler?.('call:accepted', {
      callId: 'no-remote-audio-call',
    });
  });
  const mediaStart = () =>
    audioSurfaceCommands.find(
      (command) => command.type === 'start-direct-voice-media'
    );
  await waitFor(() => expect(mediaStart()).toBeTruthy());
  const roomId = await buildDmVoiceRoomId(chatId);
  return {
    hook,
    /** The audio surface decoded the first frame from the other side. */
    remoteSoundArrives: () =>
      audioSurfaceListener?.({
        type: 'direct-voice-media-ready',
        ownerId: mediaStart()!.ownerId!,
        roomId,
        peerAddress: 'Qpeer',
      }),
  };
}

describe('1:1 call: link up, no sound from the other side', () => {
  beforeEach(() => {
    // WebCrypto digests finish on Node's thread pool, outside the fake
    // clock; the same SHA-256 from a microtask keeps them inside it.
    vi.spyOn(globalThis.crypto.subtle, 'digest').mockImplementation(
      async (_algorithm, data) => {
        const bytes = ArrayBuffer.isView(data)
          ? new Uint8Array(data.buffer, data.byteOffset, data.byteLength)
          : new Uint8Array(data as ArrayBuffer);
        return new Uint8Array(createHash('sha256').update(bytes).digest())
          .buffer;
      }
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.restoreAllMocks();
    platform.go = true;
  });

  it('waits about 5 s, says so, keeps the call, then clears on sound', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { hook, remoteSoundArrives } = await answeredCallWithLinkUp();
    const status = () => hook.result.current.startupStatus;

    // Link just came up: still the normal start, not "still setting up".
    await act(async () => {
      await vi.advanceTimersByTimeAsync(1_000);
    });
    expect(hook.result.current.callState).toBe('connected');
    expect(hook.result.current.callMediaReady).toBe(false);
    expect(status().stage).toBe('starting-audio');
    expect(status().delayed).toBe(false);

    // Nothing heard for the full wait.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(
        DIRECT_VOICE_NO_REMOTE_AUDIO_MS + 1_000
      );
    });
    expect(status().stage).toBe('no-remote-audio');
    expect(status().headline).toBe('Connected');
    expect(status().tone).toBe('warning');
    expect(status().showProgress).toBe(false);

    // It never ends the call by itself.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(120_000);
    });
    expect(hook.result.current.callState).toBe('connected');
    expect(status().stage).toBe('no-remote-audio');

    // The first decoded frame from the other side: back to normal.
    await act(async () => {
      remoteSoundArrives();
    });
    expect(hook.result.current.callMediaReady).toBe(true);
    expect(status().stage).toBe('connected');
    expect(hook.result.current.callState).toBe('connected');
    hook.unmount();
  });

  it('goes from the normal start straight to "no sound", never "still setting up"', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { hook } = await answeredCallWithLinkUp();
    const seen: string[] = [];
    // Every tick of the status clock, from the link coming up until the
    // "no sound" state is there.
    for (let ms = 0; ms < DIRECT_VOICE_NO_REMOTE_AUDIO_MS + 2_000; ms += 250) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(250);
      });
      const { stage, delayed } = hook.result.current.startupStatus;
      seen.push(`${stage}${delayed ? ':delayed' : ''}`);
    }
    expect(seen).not.toContain('starting-audio:delayed');
    expect(seen[0]).toBe('starting-audio');
    expect(seen[seen.length - 1]).toBe('no-remote-audio');
    hook.unmount();
  });

  it('sound within the wait never shows the state', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const { hook, remoteSoundArrives } = await answeredCallWithLinkUp();
    const stages: string[] = [];
    for (let i = 0; i < 4; i += 1) {
      await act(async () => {
        await vi.advanceTimersByTimeAsync(1_000);
      });
      stages.push(hook.result.current.startupStatus.stage);
    }
    await act(async () => {
      remoteSoundArrives();
    });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DIRECT_VOICE_NO_REMOTE_AUDIO_MS * 2);
    });
    stages.push(hook.result.current.startupStatus.stage);
    expect(stages).not.toContain('no-remote-audio');
    expect(stages[stages.length - 1]).toBe('connected');
    hook.unmount();
  });
});
