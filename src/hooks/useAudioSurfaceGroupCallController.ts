import { useAtomValue, useSetAtom } from 'jotai';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  callAudioDevicesAtom,
  infoSnackGlobalAtom,
  openSnackGlobalAtom,
  userInfoAtom,
} from '../atoms/global';
import { myStatusAtom } from '../atoms/presence';
import {
  buildDefaultAudioSurfaceBridgeState,
  isAudioSurfaceSnapshotEvent,
} from '../lib/group-call/audioSurfaceBridge';
import { deriveGroupCallStartupStatus } from '../lib/group-call/groupCallStartupUx';
import { traceGcallAudioSurface } from '../lib/group-call/gcallAudioSurfaceTrace';
import type {
  AudioEngineJoinOptions,
  GroupCallControllerApi,
} from '../lib/group-call/audioEngineTypes';

export function useAudioSurfaceGroupCallController(
  uiActive = false
): GroupCallControllerApi {
  const userInfo = useAtomValue(userInfoAtom);
  const myStatus = useAtomValue(myStatusAtom);
  const callAudioDevices = useAtomValue(callAudioDevicesAtom);
  const setInfoSnackGlobal = useSetAtom(infoSnackGlobalAtom);
  const setOpenSnackGlobal = useSetAtom(openSnackGlobalAtom);
  const { t } = useTranslation(['core']);
  const [bridgeState, setBridgeState] = useState(
    buildDefaultAudioSurfaceBridgeState()
  );
  const [startupClock, setStartupClock] = useState(0);
  const lastSnapshotLogRef = useRef<{
    roomState: string;
    gcallJoinError: string | null;
    roomId: string;
  } | null>(null);
  const startupStageSinceRef = useRef<number>(Date.now());
  const latestUserRef = useRef(userInfo);
  const latestStatusRef = useRef(myStatus);
  const latestDevicesRef = useRef(callAudioDevices);
  const latestUiActiveRef = useRef(uiActive);
  /** The engine gave the reason of the last join itself (gcallJoinError). */
  const joinReasonShownRef = useRef(false);

  useEffect(() => {
    latestUserRef.current = userInfo;
  }, [userInfo]);

  useEffect(() => {
    latestStatusRef.current = myStatus;
  }, [myStatus]);

  useEffect(() => {
    latestDevicesRef.current = callAudioDevices;
  }, [callAudioDevices]);

  useEffect(() => {
    latestUiActiveRef.current = uiActive;
  }, [uiActive]);

  useEffect(() => {
    if (!window.audioSurface) {
      traceGcallAudioSurface(
        'controller.setup: no window.audioSurface; ensureReady skipped'
      );
      return;
    }
    const unsubscribe = window.audioSurface.onEvent((event) => {
      if (event.type === 'engine-ready') {
        traceGcallAudioSurface('controller.event: engine-ready', {
          bootstrapRevisionApplied: event.bootstrapRevisionApplied,
        });
        setBridgeState((current) => ({
          ...current,
          hostReady: true,
          bootstrapRevisionApplied: event.bootstrapRevisionApplied,
        }));
        return;
      }
      if (event.type === 'engine-closed') {
        traceGcallAudioSurface('controller.event: engine-closed');
        lastSnapshotLogRef.current = null;
        setBridgeState(buildDefaultAudioSurfaceBridgeState());
        return;
      }
      if (isAudioSurfaceSnapshotEvent(event)) {
        const s = event.snapshot;
        if (s.gcallJoinError) joinReasonShownRef.current = true;
        const prev = lastSnapshotLogRef.current;
        if (
          !prev ||
          prev.roomState !== s.roomState ||
          prev.gcallJoinError !== s.gcallJoinError ||
          prev.roomId !== s.roomId
        ) {
          lastSnapshotLogRef.current = {
            roomState: s.roomState,
            gcallJoinError: s.gcallJoinError,
            roomId: s.roomId,
          };
          traceGcallAudioSurface('controller.event: snapshot (changed)', {
            roomState: s.roomState,
            roomId: s.roomId,
            gcallJoinError: s.gcallJoinError,
          });
        }
        setBridgeState((current) => ({
          ...current,
          snapshot: event.snapshot,
        }));
        return;
      }
      if (event.type === 'engine-error') {
        traceGcallAudioSurface('controller.event: engine-error', {
          message: event.message,
        });
      }
    });
    return unsubscribe;
  }, []);

  useEffect(() => {
    if (!window.audioSurface || !bridgeState.hostReady) return;
    void window.audioSurface.sendCommand({
      type: 'set-user',
      userInfo,
      myStatus,
    });
  }, [bridgeState.hostReady, myStatus, userInfo]);

  useEffect(() => {
    if (!window.audioSurface || !bridgeState.hostReady) return;
    void window.audioSurface.sendCommand({
      type: 'set-device-preferences',
      inputDeviceId: callAudioDevices.inputDeviceId,
      inputDeviceLabel: callAudioDevices.inputDeviceLabel ?? null,
      inputDeviceGroupId: callAudioDevices.inputDeviceGroupId ?? null,
      outputDeviceId: callAudioDevices.outputDeviceId,
      outputDeviceLabel: callAudioDevices.outputDeviceLabel ?? null,
      outputDeviceGroupId: callAudioDevices.outputDeviceGroupId ?? null,
    });
  }, [
    callAudioDevices.inputDeviceGroupId,
    callAudioDevices.inputDeviceId,
    callAudioDevices.inputDeviceLabel,
    callAudioDevices.outputDeviceGroupId,
    callAudioDevices.outputDeviceId,
    callAudioDevices.outputDeviceLabel,
    bridgeState.hostReady,
  ]);

  useEffect(() => {
    if (!window.audioSurface || !bridgeState.hostReady) return;
    void window.audioSurface.sendCommand({
      type: 'set-ui-active',
      uiActive,
    });
  }, [bridgeState.hostReady, uiActive]);

  const snapshot = bridgeState.snapshot;

  const startupStageKey = useMemo(() => {
    const remoteCount = Math.max(0, snapshot.participants.length - 1);
    const hasInboundAudio =
      (snapshot.metrics.packetsReceived ?? 0) > 0 ||
      (snapshot.metrics.packetsDecoded ?? 0) > 0;
    return [
      snapshot.roomState,
      remoteCount > 0 ? 'remote' : 'solo',
      snapshot.mediaViable ? 'viable' : 'unready',
      hasInboundAudio ? 'inbound' : 'silent',
      snapshot.localConnectionHint ? 'hint' : 'stable',
    ].join(':');
  }, [
    snapshot.localConnectionHint,
    snapshot.mediaViable,
    snapshot.metrics.packetsDecoded,
    snapshot.metrics.packetsReceived,
    snapshot.participants.length,
    snapshot.roomState,
  ]);

  useEffect(() => {
    startupStageSinceRef.current = Date.now();
    setStartupClock((tick) => tick + 1);
  }, [startupStageKey]);

  useEffect(() => {
    if (
      snapshot.roomState !== 'joining' &&
      !(snapshot.roomState === 'connected' && !snapshot.mediaViable)
    ) {
      return;
    }
    const id = window.setInterval(() => {
      setStartupClock((tick) => tick + 1);
    }, 1_000);
    return () => window.clearInterval(id);
  }, [snapshot.mediaViable, snapshot.roomState]);

  const sendCommand = useCallback(
    async (
      command: Parameters<NonNullable<Window['audioSurface']>['sendCommand']>[0]
    ) => {
      if (!window.audioSurface) {
        traceGcallAudioSurface(
          'controller.sendCommand: blocked (no window.audioSurface)',
          {
            type: command.type,
          }
        );
        return { ok: false as const, error: 'audio-surface-unavailable' };
      }
      const ready = await window.audioSurface.ensureReady();
      traceGcallAudioSurface('controller.ensureReady: result', {
        type: command.type,
        success: (ready as { success?: boolean })?.success,
        error: (ready as { error?: string })?.error,
      });
      if (!ready?.success) {
        return {
          ok: false as const,
          error: ready?.error ?? 'audio-surface-not-ready',
        };
      }
      const devices = latestDevicesRef.current;
      await window.audioSurface.sendCommand({
        type: 'set-user',
        userInfo: latestUserRef.current,
        myStatus: latestStatusRef.current,
      });
      await window.audioSurface.sendCommand({
        type: 'set-device-preferences',
        inputDeviceId: devices.inputDeviceId,
        inputDeviceLabel: devices.inputDeviceLabel ?? null,
        inputDeviceGroupId: devices.inputDeviceGroupId ?? null,
        outputDeviceId: devices.outputDeviceId,
        outputDeviceLabel: devices.outputDeviceLabel ?? null,
        outputDeviceGroupId: devices.outputDeviceGroupId ?? null,
      });
      await window.audioSurface.sendCommand({
        type: 'set-ui-active',
        uiActive: latestUiActiveRef.current,
      });
      const cmdType = command.type;
      const detail =
        cmdType === 'join-group-call'
          ? {
              type: cmdType,
              roomId: command.roomId,
              chatId: command.chatId,
            }
          : { type: cmdType };
      traceGcallAudioSurface('controller.sendCommand: request', detail);
      const response = await window.audioSurface.sendCommand(command);
      traceGcallAudioSurface('controller.sendCommand: response', {
        type: cmdType,
        ok: response.ok,
        error: response.ok ? undefined : response.error,
      });
      return response;
    },
    []
  );
  void startupClock;

  const startupStatus = useMemo(
    () =>
      deriveGroupCallStartupStatus({
        snapshot,
        elapsedStageMs: Math.max(0, Date.now() - startupStageSinceRef.current),
      }),
    [snapshot, startupClock]
  );

  const joinGroupCall = useCallback(
    async (
      roomId: string,
      chatId: string,
      options?: AudioEngineJoinOptions
    ) => {
      traceGcallAudioSurface('controller.joinGroupCall: entered', {
        roomId,
        chatId,
      });
      const electronApi = window.electronAPI as any;
      // Readiness is sampled by the Electron main process. Where it does not
      // exist (mobile) there is nothing to consult, so do not treat the absent
      // reading as "busy" — that would block every call.
      const readinessSupported =
        typeof electronApi?.getSystemCallReadiness === 'function';
      const cachedReadiness = readinessSupported
        ? await electronApi.getSystemCallReadiness()
        : null;
      const readiness = !readinessSupported
        ? null
        : cachedReadiness?.status === 'good'
          ? cachedReadiness
          : ((await electronApi?.refreshSystemCallReadiness?.()) ??
            cachedReadiness);
      if (readinessSupported && (!readiness || readiness.status !== 'good')) {
        traceGcallAudioSurface(
          'controller.joinGroupCall: blocked by system readiness',
          {
            status: readiness?.status ?? 'unavailable',
            reasons: readiness?.reasons ?? [],
            cpuLoad: readiness?.cpuLoad ?? null,
            memoryPressure: readiness?.memoryPressure ?? null,
            eventLoopLagMs: readiness?.eventLoopLagMs ?? null,
            cachedStatus: cachedReadiness?.status ?? 'unavailable',
            cachedReasons: cachedReadiness?.reasons ?? [],
          }
        );
        setInfoSnackGlobal({
          type: 'error',
          message:
            'Your system is too busy for calls right now. Close other apps and try again.',
        });
        setOpenSnackGlobal(true);
        return;
      }
      joinReasonShownRef.current = false;
      const response = await sendCommand({
        type: 'join-group-call',
        roomId,
        chatId,
        options,
      });
      if (!response.ok) {
        traceGcallAudioSurface('controller.joinGroupCall: sendCommand failed', {
          error: response.error,
        });
        // GroupCallJoinErrorNotifier names the reason; don't write over it.
        if (joinReasonShownRef.current) return;
        // Without this the join silently dies and the user is left staring at
        // a call that never connects.
        setInfoSnackGlobal({
          type: 'error',
          message: t(
            response.error === 'group-calls-unavailable'
              ? 'core:group_call_engine_unavailable'
              : 'core:group_call_join_failed'
          ),
        });
        setOpenSnackGlobal(true);
      }
    },
    [sendCommand, setInfoSnackGlobal, setOpenSnackGlobal, t]
  );

  const leaveGroupCall = useCallback(async () => {
    await sendCommand({ type: 'leave-group-call' });
  }, [sendCommand]);

  const clearGcallJoinError = useCallback(() => {
    void sendCommand({ type: 'clear-join-error' });
  }, [sendCommand]);

  const setMuted = useCallback(
    (muted: boolean) => {
      void sendCommand({ type: 'set-muted', muted });
    },
    [sendCommand]
  );

  const setHearCall = useCallback(
    (hearCall: boolean) => {
      void sendCommand({ type: 'set-hear-call', hearCall });
    },
    [sendCommand]
  );

  const toggleHearCall = useCallback(() => {
    void sendCommand({ type: 'set-hear-call', hearCall: !snapshot.hearCall });
  }, [sendCommand, snapshot.hearCall]);

  const exportGroupCallDiagnostics = useCallback(
    async (options?: { download?: boolean; clipboard?: boolean }) => {
      const response = await sendCommand({
        type: 'export-diagnostics',
        options,
      });
      return response.ok ? response.payload : null;
    },
    [sendCommand]
  );

  return useMemo(
    () => ({
      roomState: snapshot.roomState,
      participants: snapshot.participants,
      myRole: snapshot.myRole,
      activeSpeakers: snapshot.activeSpeakers,
      metrics: snapshot.metrics,
      mediaViable: snapshot.mediaViable,
      localConnectionHint: snapshot.localConnectionHint,
      topologyLabel: snapshot.topologyLabel,
      joinGroupCall,
      leaveGroupCall,
      gcallJoinError: snapshot.gcallJoinError,
      clearGcallJoinError,
      exportGroupCallDiagnostics,
      muted: snapshot.muted,
      microphoneProblem: snapshot.microphoneProblem,
      setMuted,
      hearCall: snapshot.hearCall,
      setHearCall,
      toggleHearCall,
      roomId: snapshot.roomId,
      memberPrimaryNames: snapshot.memberPrimaryNames,
      memberGateGroupName: snapshot.memberGateGroupName,
      audioQualityProfile: snapshot.audioQualityProfile,
      startupStatus,
    }),
    [
      clearGcallJoinError,
      exportGroupCallDiagnostics,
      joinGroupCall,
      leaveGroupCall,
      setHearCall,
      setMuted,
      snapshot.activeSpeakers,
      snapshot.audioQualityProfile,
      snapshot.gcallJoinError,
      snapshot.hearCall,
      snapshot.localConnectionHint,
      snapshot.mediaViable,
      snapshot.memberGateGroupName,
      snapshot.memberPrimaryNames,
      snapshot.metrics,
      snapshot.microphoneProblem,
      snapshot.muted,
      snapshot.myRole,
      snapshot.participants,
      snapshot.roomId,
      snapshot.roomState,
      startupStatus,
      snapshot.topologyLabel,
      toggleHearCall,
    ]
  );
}
