import type { MicrophoneProblem } from '../call/audioDevices';
import type { GroupCallAudioQualityProfile } from './groupCallAudioProfile';
import type { GroupCallLocalConnectionHint } from './groupCallLocalConnectionHint';
import type { GroupCallMetricsSnapshot } from './router';

export type AudioEngineRoomState = 'idle' | 'joining' | 'connected' | 'ended';

export type AudioEngineRole =
  | 'participant'
  | 'cluster-forwarder'
  | 'root-forwarder'
  | 'standby-forwarder';

export type AudioEngineTopologyLabel = 'Reticulum' | 'WebRTC';

export type AudioEngineSelectableStatus =
  | 'online'
  | 'busy'
  | 'offline';

export interface AudioEngineParticipant {
  address: string;
  publicKey: string;
  speaking: boolean;
  role: AudioEngineRole;
}

export interface AudioEngineJoinOptions {
  memberGateGroupId?: number;
  memberGateGroupName?: string;
  memberGateAddresses?: string[];
  /**
   * People the group's call badge showed in this call before joining. When it
   * is above 0 the engine waits for the incumbent root before it may elect
   * itself (see groupCallJoinAuthority.ts). Local only, never sent.
   */
  occupiedRoomParticipantHint?: number;
}

export type GroupCallStartupStage =
  | 'idle'
  | 'joining-call'
  | 'syncing-participants'
  | 'securing-audio'
  | 'starting-audio'
  | 'connected'
  | 'degraded';

export interface GroupCallStartupStatus {
  stage: GroupCallStartupStage;
  headline: string;
  detail: string | null;
  tone: 'neutral' | 'info' | 'warning';
  showProgress: boolean;
  delayed: boolean;
}

export interface AudioEngineUserIdentity {
  address: string;
  publicKey: string;
  name?: string;
}

export interface GroupCallControllerSnapshot {
  roomState: AudioEngineRoomState;
  participants: AudioEngineParticipant[];
  myRole: AudioEngineRole;
  activeSpeakers: string[];
  metrics: GroupCallMetricsSnapshot;
  mediaViable: boolean;
  localConnectionHint: GroupCallLocalConnectionHint | null;
  topologyLabel: AudioEngineTopologyLabel;
  gcallJoinError: string | null;
  muted: boolean;
  /** Nobody hears this device: its microphone did not open, and why. */
  microphoneProblem: MicrophoneProblem | null;
  hearCall: boolean;
  roomId: string;
  memberPrimaryNames: Record<string, string>;
  memberGateGroupName: string;
  audioQualityProfile: GroupCallAudioQualityProfile;
  startupStatus: GroupCallStartupStatus;
}

export interface GroupCallControllerApi extends GroupCallControllerSnapshot {
  joinGroupCall: (
    roomId: string,
    chatId: string,
    options?: AudioEngineJoinOptions
  ) => Promise<void>;
  leaveGroupCall: () => Promise<void>;
  clearGcallJoinError: () => void;
  exportGroupCallDiagnostics: (options?: {
    download?: boolean;
    clipboard?: boolean;
  }) => Promise<unknown>;
  setMuted: (muted: boolean) => void;
  setHearCall: (hearCall: boolean) => void;
  toggleHearCall: () => void;
}
