/**
 * A group call on a phone whose microphone does not open: the call runs on,
 * so the user has to see that nobody hears them (snapshot.microphoneProblem),
 * without Android's question coming up again with every change in the call.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GroupCallControllerSnapshot } from './audioEngineTypes';
import { GroupCallAudioEngineRuntime } from './groupCallAudioEngineRuntime';
import { buildGroupCallTopology } from './groupCallTopology';

const ME = 'QAaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa';
const PEER = 'QBbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbbb';
const ROOM = 'gcall-qortal-4242';

type RuntimeInternals = {
  snapshot: GroupCallControllerSnapshot;
  userInfo: { address: string; publicKey: string };
  roomKey: Uint8Array;
  topology: unknown;
  directVoiceRoomId: string;
  syncSenderState: () => Promise<void>;
  configureDirectVoiceSender: () => Promise<void>;
  stopDirectVoiceMedia: () => Promise<void>;
};

const refused = () => new DOMException('Permission denied', 'NotAllowedError');

let getUserMedia: ReturnType<typeof vi.fn>;
let runtime: GroupCallAudioEngineRuntime;
let internals: RuntimeInternals;
let shown: (string | null)[];

const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

function setVisibility(state: 'visible' | 'hidden') {
  Object.defineProperty(document, 'visibilityState', {
    configurable: true,
    get: () => state,
  });
  document.dispatchEvent(new Event('visibilitychange'));
}

beforeEach(async () => {
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  getUserMedia = vi.fn(async () => {
    throw refused();
  });
  vi.stubGlobal('navigator', { mediaDevices: { getUserMedia } });
  class FakeNode {
    port = { onmessage: null, postMessage: () => {} };
    gain = { value: 0 };
    connect() {}
    disconnect() {}
  }
  vi.stubGlobal(
    'AudioContext',
    class {
      state = 'running';
      sampleRate = 48_000;
      destination = {};
      audioWorklet = { addModule: async () => {} };
      createMediaStreamSource = () => new FakeNode();
      createGain = () => new FakeNode();
      close = async () => {};
    }
  );
  vi.stubGlobal('AudioWorkletNode', FakeNode);
  vi.stubGlobal('AudioData', class {});
  vi.stubGlobal(
    'AudioEncoder',
    class {
      state = 'configured';
      configure() {}
      async flush() {}
      close() {}
    }
  );

  runtime = new GroupCallAudioEngineRuntime();
  internals = runtime as unknown as RuntimeInternals;
  shown = [];
  runtime.onEvent((event) => {
    if (event.type !== 'snapshot') return;
    const problem = event.snapshot.microphoneProblem;
    if (shown[shown.length - 1] !== problem) shown.push(problem);
  });
  runtime.start();
  internals.userInfo = { address: ME, publicKey: 'pub-me' };
  internals.roomKey = new Uint8Array(32);
  internals.topology = buildGroupCallTopology([ME, PEER], 1);
  internals.snapshot = {
    ...internals.snapshot,
    roomId: ROOM,
    roomState: 'connected',
  };
  await internals.syncSenderState();
});

afterEach(() => {
  runtime.dispose();
  Reflect.deleteProperty(document, 'visibilityState');
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const allowed = () =>
  getUserMedia.mockImplementation(async () => {
    const track = { kind: 'audio', readyState: 'live', stop: () => {} };
    return { getTracks: () => [track], getAudioTracks: () => [track] };
  });

describe('a group call without a microphone', () => {
  it('says so, and changes in the call do not ask again', async () => {
    expect(shown[shown.length - 1]).toBe('microphone-denied');
    await internals.syncSenderState();
    await runtime.handleCommand({ type: 'set-muted', muted: true });
    await settle();
    expect(getUserMedia).toHaveBeenCalledTimes(1);
    expect(internals.snapshot.microphoneProblem).toBe('microphone-denied');
  });

  it('unmuting asks again, and the message goes once the microphone opens', async () => {
    allowed();
    await runtime.handleCommand({ type: 'set-muted', muted: false });
    await vi.waitFor(() =>
      expect(internals.snapshot.microphoneProblem).toBeNull()
    );
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(shown[shown.length - 1]).toBeNull();
  });

  it('tries again when the user comes back from the settings', async () => {
    allowed();
    setVisibility('hidden');
    setVisibility('visible');
    await vi.waitFor(() =>
      expect(internals.snapshot.microphoneProblem).toBeNull()
    );
  });

  it("does not ask twice when only the phone's question covered the page", async () => {
    getUserMedia.mockImplementation(async () => {
      setVisibility('hidden');
      await settle();
      throw refused();
    });
    await runtime.handleCommand({ type: 'set-muted', muted: false });
    await vi.waitFor(() => expect(getUserMedia).toHaveBeenCalledTimes(2));
    await settle();
    await settle();
    setVisibility('visible');
    await settle();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    expect(internals.snapshot.microphoneProblem).toBe('microphone-denied');
  });

  it('a 1:1 call that was refused does not keep the next one from asking', async () => {
    internals.directVoiceRoomId = 'dm-1';
    await internals.configureDirectVoiceSender();
    await internals.configureDirectVoiceSender();
    expect(getUserMedia).toHaveBeenCalledTimes(2);
    await internals.stopDirectVoiceMedia();
    internals.directVoiceRoomId = 'dm-2';
    await internals.configureDirectVoiceSender();
    expect(getUserMedia).toHaveBeenCalledTimes(3);
  });
});
