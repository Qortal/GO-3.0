/**
 * Why a group call could not be joined: the engine's own reason (shown by
 * GroupCallJoinErrorNotifier) stays; only a failure without one gets the
 * general sentence, in the user's language.
 */
import type { ReactNode } from 'react';
import { render, waitFor } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { infoSnackGlobalAtom, openSnackGlobalAtom } from '../atoms/global';
import {
  GroupCallContext,
  GroupCallJoinErrorNotifier,
} from '../contexts/groupCallContextShared';
import type { GroupCallControllerApi } from '../lib/group-call/audioEngineTypes';
import {
  buildDefaultGroupCallControllerSnapshot,
  type AudioSurfaceCommand,
  type AudioSurfaceEvent,
  type AudioSurfaceResponse,
} from '../lib/group-call/audioSurfaceBridge';
import i18n, { ensureLanguageLoaded } from '../i18n/i18n';
import { useAudioSurfaceGroupCallController } from './useAudioSurfaceGroupCallController';

let store: ReturnType<typeof createStore>;
let api: GroupCallControllerApi;
let emit: (event: AudioSurfaceEvent) => void;
let joinAnswer: () => Promise<AudioSurfaceResponse>;

const snapshot = (gcallJoinError: string | null): AudioSurfaceEvent => ({
  type: 'snapshot',
  snapshot: { ...buildDefaultGroupCallControllerSnapshot(), gcallJoinError },
});

function Controller({ children }: { children: ReactNode }) {
  api = useAudioSurfaceGroupCallController();
  return (
    <GroupCallContext.Provider value={api}>
      {children}
    </GroupCallContext.Provider>
  );
}

beforeEach(async () => {
  store = createStore();
  (window as { audioSurface?: unknown }).audioSurface = {
    ensureReady: async () => ({ success: true }),
    onEvent: (cb: (event: AudioSurfaceEvent) => void) => {
      emit = cb;
      return () => undefined;
    },
    sendCommand: async (command: AudioSurfaceCommand) => {
      if (command.type === 'join-group-call') return joinAnswer();
      if (command.type === 'clear-join-error') emit(snapshot(null));
      return { ok: true };
    },
  };
  await ensureLanguageLoaded('de');
  await i18n.changeLanguage('de');
});

afterEach(async () => {
  delete (window as { audioSurface?: unknown }).audioSurface;
  vi.restoreAllMocks();
  await i18n.changeLanguage('en');
});

async function join(): Promise<string> {
  render(
    <Provider store={store}>
      <Controller>
        <GroupCallJoinErrorNotifier />
      </Controller>
    </Provider>
  );
  const joined = api.joinGroupCall('gcall-qortal-7', 'group:7');
  await waitFor(() => joined);
  await waitFor(() => expect(store.get(openSnackGlobalAtom)).toBe(true));
  return store.get(infoSnackGlobalAtom)?.message ?? '';
}

describe('a group call that could not be joined', () => {
  it("keeps the engine's reason on screen", async () => {
    joinAnswer = async () => {
      emit(snapshot('presence_offline'));
      // The answer comes later: the phone's call audio is let go first.
      await vi.waitFor(() => expect(store.get(openSnackGlobalAtom)).toBe(true));
      return { ok: false, error: 'presence_offline' };
    };
    expect(await join()).toBe(
      i18n.t('core:group_call_presence_offline', {
        postProcess: 'capitalizeFirstChar',
      })
    );
  });

  it.each([
    ['group-calls-unavailable', 'core:group_call_engine_unavailable'],
    ['audio-surface-busy', 'core:group_call_join_failed'],
  ])(
    'without a reason (%s) it says so in the user language',
    async (error, key) => {
      joinAnswer = async () => ({ ok: false, error });
      const message = await join();
      expect(message).toBe(i18n.t(key));
      expect(message).not.toBe(i18n.t(key, { lng: 'en' }));
    }
  );
});
