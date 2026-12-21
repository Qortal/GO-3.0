import type { EarbumpTrack } from './earbumpLibraryApi';

let sharedEarbumpAudioInstance: HTMLAudioElement | null = null;
let sharedEarbumpActivityActive = false;
let sharedEarbumpTrackSnapshot: EarbumpTrack | null = null;

export const SHARED_EARBUMP_ACTIVITY_EVENT = 'qortino-earbump-activity';

export const getSharedEarbumpAudio = (): HTMLAudioElement | null => {
  if (typeof window === 'undefined') {
    return null;
  }

  if (sharedEarbumpAudioInstance == null) {
    sharedEarbumpAudioInstance = new Audio();
    sharedEarbumpAudioInstance.preload = 'metadata';
  }

  return sharedEarbumpAudioInstance;
};

export const getSharedEarbumpTrackSnapshot = () => sharedEarbumpTrackSnapshot;

export const getSharedEarbumpActivity = () => sharedEarbumpActivityActive;

export const setSharedEarbumpTrackSnapshot = (
  track: EarbumpTrack | null
) => {
  sharedEarbumpTrackSnapshot = track ? { ...track } : null;
};

/**
 * Tells GO's background player (notification, lock screen) what plays. Its
 * cover is found on QDN (go_media_watch.js).
 */
export const labelSharedEarbumpAudio = (
  audio: HTMLAudioElement,
  track: Pick<EarbumpTrack, 'artist' | 'id' | 'title'> | null
) => {
  const title = track?.title?.trim();
  const labels = {
    'data-media-artist': track?.artist?.trim(),
    // A song without a title is listed by its identifier: not a name to show.
    'data-media-title': title === track?.id ? '' : title,
  };
  for (const [name, value] of Object.entries(labels)) {
    if (value) audio.setAttribute(name, value);
    else audio.removeAttribute(name);
  }
};

export const emitSharedEarbumpActivity = (isActive: boolean) => {
  sharedEarbumpActivityActive = isActive;

  if (typeof window === 'undefined') {
    return;
  }

  window.dispatchEvent(
    new CustomEvent(SHARED_EARBUMP_ACTIVITY_EVENT, {
      detail: { isActive },
    })
  );
};

export const stopSharedEarbumpAudio = (audio: HTMLAudioElement | null) => {
  if (!audio) {
    return;
  }

  audio.pause();
  audio.removeAttribute('src');
  labelSharedEarbumpAudio(audio, null);
  audio.load();
};

/** Pause playback and clear track snapshot (logout / workspace teardown). */
export const stopSharedEarbumpPlayback = (): void => {
  stopSharedEarbumpAudio(getSharedEarbumpAudio());
  setSharedEarbumpTrackSnapshot(null);
  emitSharedEarbumpActivity(false);
};
