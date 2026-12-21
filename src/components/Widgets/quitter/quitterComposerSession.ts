import { atom, getDefaultStore } from 'jotai';
import type {
  PrepareVideoResult,
  VideoPrepareJob,
  VideoPrepareProgress,
} from './quitterVideoCompress';
import type { VideoProbeResult } from '../../../plugins/VideoCompress';
import type { TorqVideoPreset } from './torqVideoPlan';
import type { LibraryGif } from '../../Chat/gifs/libraryGifs';
import type { TorqDocNode } from './torqRichText';

export type SessionImageDraft = {
  id: string;
  file: File;
  previewUrl: string;
};

export type SessionFileDraft = {
  id: string;
  file: File;
  /** Shown on the post's file card; defaults to the file name. */
  title?: string;
  /** Published file name; defaults to the picked file's name. */
  filename?: string;
  /** Cover picture, already shrunk for publishing. */
  thumbnail?: File;
  thumbnailPreview?: string;
};

export type SessionVideoDraft = {
  file: File | null;
  nativePath?: string;
  mimeType?: string;
  size: number;
  previewUrl: string;
  fileName: string;
  title: string;
  description: string;
  category: number;
  duration: number;
  videoImage?: string;
  /** Q-Tube hover frames (4 data URLs). */
  extracts?: string[];
  preset: TorqVideoPreset;
  /** What native probe read from the video; null while unknown. */
  probe: VideoProbeResult | null;
  /** The most the node takes for one video. */
  nodeLimitBytes: number;
};

/**
 * Where the video card is: reading the file, or what the compressor last
 * said (the card words it in GO's language).
 */
export type SessionVideoProgress = VideoPrepareProgress | { stage: 'reading' };

/**
 * A just-attached video's probe. Kept here, not in the composer, so a
 * composer that remounts while it runs still finishes it.
 */
export type SessionVideoProbe = {
  previewUrl: string;
  promise: Promise<{
    probe: VideoProbeResult | null;
    nodeLimitBytes: number;
  }>;
};

type QuitterComposerSession = {
  images: SessionImageDraft[];
  video: SessionVideoDraft | null;
  preparedVideo: PrepareVideoResult | null;
  compressPercent: number | null;
  compressLabel: string;
  videoProgress: SessionVideoProgress | null;
  status: string;
  error: string;
  compressJob: VideoPrepareJob | null;
  /** The attached video's probe while it runs. */
  videoProbe: SessionVideoProbe | null;
  /** The post's body; null while nothing was written. */
  torqDoc: TorqDocNode | null;
  gifs: LibraryGif[];
  /** Null when the post has no poll. */
  pollChoices: string[] | null;
  pollAnonymous: boolean;
  files: SessionFileDraft[];
};

const emptySession = (): QuitterComposerSession => ({
  images: [],
  video: null,
  preparedVideo: null,
  compressPercent: null,
  compressLabel: '',
  videoProgress: null,
  status: '',
  error: '',
  compressJob: null,
  videoProbe: null,
  torqDoc: null,
  gifs: [],
  pollChoices: null,
  pollAnonymous: false,
  files: [],
});

let session: QuitterComposerSession = emptySession();

/**
 * Whether the Home composer is open (unfolded at the top of the Torq feed
 * window). Kept outside the composer, like the draft, so it survives a
 * remount, and so Home can show the window for a share while the feed is
 * turned off (the share intake opens it before the composer mounts).
 */
export const homeComposerOpenAtom = atom(false);

export function setHomeComposerOpen(open: boolean): void {
  getDefaultStore().set(homeComposerOpenAtom, open);
}

export function getQuitterComposerSession(): QuitterComposerSession {
  return session;
}

export function patchQuitterComposerSession(
  patch: Partial<QuitterComposerSession>
): void {
  session = { ...session, ...patch };
}

export function clearQuitterComposerSession(): void {
  session.images.forEach((img) => {
    if (img.previewUrl.startsWith('blob:')) URL.revokeObjectURL(img.previewUrl);
  });
  session.files.forEach((item) => {
    if (item.thumbnailPreview?.startsWith('blob:')) {
      URL.revokeObjectURL(item.thumbnailPreview);
    }
  });
  if (session.video?.previewUrl?.startsWith('blob:')) {
    URL.revokeObjectURL(session.video.previewUrl);
  }
  session.compressJob?.cancel();
  session = emptySession();
  setHomeComposerOpen(false);
}

const VIDEO_CATEGORY_KEY = 'torq-video-category';
const DEFAULT_VIDEO_CATEGORY = 26;

/** The category the last Torq video went under (Qortal at first). */
export function lastTorqVideoCategory(): number {
  try {
    const value = Number(window.localStorage.getItem(VIDEO_CATEGORY_KEY));
    return Number.isInteger(value) && value > 0 && value < 1000
      ? value
      : DEFAULT_VIDEO_CATEGORY;
  } catch {
    return DEFAULT_VIDEO_CATEGORY;
  }
}

export function rememberTorqVideoCategory(category: number): void {
  if (!Number.isInteger(category) || category <= 0) return;
  try {
    window.localStorage.setItem(VIDEO_CATEGORY_KEY, String(category));
  } catch {
    // storage full or blocked: the next video starts at the default
  }
}
