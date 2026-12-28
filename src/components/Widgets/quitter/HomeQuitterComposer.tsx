import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Button,
  ButtonBase,
  CircularProgress,
  Dialog,
  DialogContent,
  DialogTitle,
  IconButton,
  LinearProgress,
  Typography,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ImageOutlinedIcon from '@mui/icons-material/ImageOutlined';
import VideocamOutlinedIcon from '@mui/icons-material/VideocamOutlined';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import SendRoundedIcon from '@mui/icons-material/SendRounded';
import ExpandLessRoundedIcon from '@mui/icons-material/ExpandLessRounded';
import AddCircleOutlineRoundedIcon from '@mui/icons-material/AddCircleOutlineRounded';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import GifBoxOutlinedIcon from '@mui/icons-material/GifBoxOutlined';
import PollOutlinedIcon from '@mui/icons-material/PollOutlined';
import AttachFileRoundedIcon from '@mui/icons-material/AttachFileRounded';
import PlayCircleFilledRoundedIcon from '@mui/icons-material/PlayCircleFilledRounded';
import StopRoundedIcon from '@mui/icons-material/StopRounded';
import { useAtom, useAtomValue } from 'jotai';
import { Capacitor } from '@capacitor/core';
import { useTranslation } from 'react-i18next';
import { userInfoAtom } from '../../../atoms/global';
import { nodeNameOwner, useChosenName } from '../../../hooks/useAccountNames';
import { chosenNameFor, confirmedChosenName } from '../../../utils/chosenName';
import { useSoftKeyboardInset } from '../../../hooks/useSoftKeyboardInset';
import { AppThumbnailAvatar } from '../../Apps/AppThumbnailAvatar';
import {
  mobileContentBehindTabBarAtom,
  useCoverMobileTabBar,
} from '../../Mobile/mobileTabBarCover';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../../utils/events';
import { openTorqRevComposer } from './torqRevShare';
import { detachStreamedChunkUpload } from '../../../utils/streamedChunkUpload';
import { BACK_PRIORITY, useAndroidBack } from '../../../utils/androidBack';
import { ChatGifPicker } from '../../Chat/gifs/ChatGifPicker';
import { libraryGifKey, type LibraryGif } from '../../Chat/gifs/libraryGifs';
import { MAX_SIZE_PUBLIC_NODE } from '../../../constants/constants';
import {
  buildQtubeVideoIdentifier,
  extractVideoThumbnailBase64,
  QuitterPublishCancelledError,
  quitterThumbSrc,
  TORQ_VIDEO_TITLE_MAX_LENGTH,
} from './quitterPublish';
import {
  normalizeTorqPoll,
  publishTorqPost,
  torqFileRejection,
  TORQ_MAX_GIFS,
  TORQ_MAX_IMAGES,
  TORQ_MIN_POLL_OPTIONS,
  type PublishedTorqPost,
} from './torqPublish';
import {
  plainTextToTorqDoc,
  torqDocToPostBody,
  type TorqDocNode,
} from './torqRichText';
import { TorqTextEditor } from './TorqTextEditor';
import { TorqPollEditor } from './TorqPollEditor';
import { startLiveVideoUpload } from './quitterStreamedVideo';
import {
  QuitterVideoEditorDialog,
  type QuitterVideoEditorValue,
} from './QuitterVideoEditorDialog';
import { HOME_POST_APP } from './composerTarget';
import {
  ComposerAttachmentCards,
  ComposerAttachmentEditDialog,
  ComposerGifStack,
  ComposerImageGrid,
} from './ComposerPostPreview';
import {
  clearQuitterComposerSession,
  getQuitterComposerSession,
  homeComposerOpenAtom,
  lastTorqVideoCategory,
  patchQuitterComposerSession,
  rememberTorqVideoCategory,
  type SessionFileDraft,
  type SessionImageDraft,
  type SessionVideoDraft,
  type SessionVideoProbe,
  type SessionVideoProgress,
} from './quitterComposerSession';
import {
  formatBytes,
  isCapacitorAndroid,
  probeVideo,
  startBackgroundVideoPrepare,
  torqVideoNodeLimit,
  VideoPrepareCancelledError,
  VideoPrepareError,
  type PrepareVideoResult,
  type VideoPrepareErrorCode,
  type VideoPrepareJob,
} from './quitterVideoCompress';
import {
  DEFAULT_TORQ_VIDEO_PRESET,
  defaultTorqVideoPreset,
  planTorqVideo,
  videoTitleFromFileName,
} from './torqVideoPlan';
import { useTorqVideoText } from './torqVideoText';
import {
  QUITTER_SHARED_MEDIA_EVENT,
  takePendingQuitterShare,
  type SharedComposerMedia,
} from './quitterShareIntake';

/** A post the composer just published, with the DOCUMENT it wrote. */
export type HomeComposerPublished = PublishedTorqPost & { author: string };

type HomeQuitterComposerProps = {
  onPublished?: (published: HomeComposerPublished) => void;
};

type ImageDraft = SessionImageDraft;
type VideoDraft = SessionVideoDraft;

type PendingVideoPick = {
  file: File | null;
  nativePath?: string;
  mimeType?: string;
  size: number;
  previewUrl: string;
  fileName: string;
};

type LastPublishedPost = {
  author: string;
  postIdentifier: string;
};

type LiveVideoUpload = NonNullable<ReturnType<typeof startLiveVideoUpload>>;

const isCancelError = (err: any) =>
  err instanceof QuitterPublishCancelledError ||
  err instanceof VideoPrepareCancelledError ||
  err?.name === 'QuitterPublishCancelledError' ||
  err?.name === 'VideoPrepareCancelledError' ||
  /cancel/i.test(String(err?.message || err));

const VIDEO_ERROR_KEYS: Record<VideoPrepareErrorCode, string> = {
  missing: 'error.video_missing',
  read_failed: 'error.video_read_failed',
  invalid_output: 'error.video_output_invalid',
};

const revokeBlobUrl = (url?: string) => {
  if (url?.startsWith('blob:')) URL.revokeObjectURL(url);
};

/** Open Torq in a Q-Apps tab (optionally at one of its pages). */
const openComposerApp = (path?: string) => {
  executeEvent('addTab', {
    data: {
      identifier: '',
      name: HOME_POST_APP,
      ...(path ? { path } : {}),
      service: 'APP',
    },
  });
  executeEvent('open-apps-mode', {});
};

/**
 * Posting to Torq from Home, at the top of the Torq feed window: folded, a
 * one-line "Post to Torq" entry; open, the whole composer (text, images,
 * GIFs, a video, files, a poll). It folds away again after a post or a
 * Cancel, keeping an unfinished draft for next time.
 */
export const HomeQuitterComposer = ({
  onPublished,
}: HomeQuitterComposerProps) => {
  const theme = useTheme();
  const { t } = useTranslation(['group', 'core']);
  const tc = useCallback(
    (key: string, options: Record<string, unknown> = {}) =>
      t(`group:home_composer.${key}`, {
        postProcess: 'capitalizeFirstChar',
        ...options,
      }),
    [t]
  );
  const videoText = useTorqVideoText();
  const userInfo = useAtomValue(userInfoAtom);
  // Posts go under the name chosen in the account panel, or the primary.
  const chosenName = useChosenName(userInfo?.address);
  const primaryName = String(
    userInfo?.name || userInfo?.primaryName || ''
  ).trim();
  const userName = String(chosenName || primaryName).trim();
  const hasName = Boolean(userName);

  const session = getQuitterComposerSession();
  const appName = HOME_POST_APP;
  const [expanded, setExpanded] = useAtom(homeComposerOpenAtom);
  // The editor takes the focus when the entry opens it, not on a remount.
  const [focusEditor, setFocusEditor] = useState(false);
  const [torqDoc, setTorqDoc] = useState<TorqDocNode>(
    () => session.torqDoc || plainTextToTorqDoc('')
  );
  // Bumped to remount the editor when its content is replaced from outside.
  const [editorKey, setEditorKey] = useState(0);
  const [images, setImages] = useState<ImageDraft[]>(session.images);
  const [video, setVideo] = useState<VideoDraft | null>(session.video);
  const [gifs, setGifs] = useState<LibraryGif[]>(session.gifs);
  const [pollChoices, setPollChoices] = useState<string[] | null>(
    session.pollChoices
  );
  const [pollAnonymous, setPollAnonymous] = useState(session.pollAnonymous);
  const [files, setFiles] = useState<SessionFileDraft[]>(session.files);
  const [gifDialogOpen, setGifDialogOpen] = useState(false);
  const [editingFileId, setEditingFileId] = useState<string | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  const [publishing, setPublishing] = useState(false);
  const [status, setStatus] = useState(session.status);
  const [error, setError] = useState(session.error);
  const [compressPercent, setCompressPercent] = useState<number | null>(
    session.compressPercent
  );
  const [compressLabel, setCompressLabel] = useState(session.compressLabel);
  const [videoProgress, setVideoProgress] =
    useState<SessionVideoProgress | null>(session.videoProgress);
  const [preparedVideo, setPreparedVideo] = useState<PrepareVideoResult | null>(
    session.preparedVideo
  );
  const [liveSentBytes, setLiveSentBytes] = useState(0);
  const [lastPublished, setLastPublished] = useState<LastPublishedPost | null>(
    null
  );
  const rootRef = useRef<HTMLDivElement>(null);
  const editorBoxRef = useRef<HTMLDivElement>(null);
  const [editorFocused, setEditorFocused] = useState(false);
  const imageInputRef = useRef<HTMLInputElement>(null);
  const videoInputRef = useRef<HTMLInputElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const compressJobRef = useRef<VideoPrepareJob | null>(session.compressJob);
  const publishAbortRef = useRef<AbortController | null>(null);
  const liveUploadRef = useRef<LiveVideoUpload | null>(null);
  // Prevent the persist effect from writing stale draft back after clear.
  const clearingDraftRef = useRef(false);
  // Bumped for each attached video: a slow probe of an earlier one is dropped.
  const attachSeqRef = useRef(0);
  // A probe that ends after an unmount is finished by the next composer.
  const mountedRef = useRef(false);
  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const videoStateRef = useRef(video);
  videoStateRef.current = video;

  const torqBody = useMemo(() => torqDocToPostBody(torqDoc), [torqDoc]);

  // Persist draft + compress job across remounts (layout/node/network changes).
  useEffect(() => {
    if (clearingDraftRef.current) {
      clearingDraftRef.current = false;
      return;
    }
    patchQuitterComposerSession({
      images,
      video,
      preparedVideo,
      compressPercent,
      compressLabel,
      videoProgress,
      status,
      error,
      compressJob: compressJobRef.current,
      torqDoc,
      gifs,
      pollChoices,
      pollAnonymous,
      files,
    });
  }, [
    images,
    video,
    preparedVideo,
    compressPercent,
    compressLabel,
    videoProgress,
    status,
    error,
    torqDoc,
    gifs,
    pollChoices,
    pollAnonymous,
    files,
  ]);

  // Re-attach to an in-flight compress job after remount.
  useEffect(() => {
    const job = compressJobRef.current;
    if (!job || preparedVideo) return;
    let active = true;
    void job.promise
      .then((result) => {
        if (!active) return;
        setPreparedVideo(result);
        setCompressPercent(100);
        // The last word the compressor sent while away is in the session.
        setVideoProgress(getQuitterComposerSession().videoProgress);
        setStatus('');
      })
      .catch((err) => {
        // Failed while this composer was unmounted: show it, and let Publish
        // start a fresh compression instead of re-awaiting the failed job.
        if (!active || compressJobRef.current !== job) return;
        compressJobRef.current = null;
        const cancelled = isCancelError(err);
        setCompressPercent(null);
        setVideoProgress({ stage: cancelled ? 'canceled' : 'failed' });
        setStatus(cancelled ? tc('status.cancelled') : '');
        if (!cancelled) setError(videoErrorMessage(err));
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preparedVideo, tc]);

  /**
   * What went wrong with the video, in GO's language. The encoder's own
   * words (English, technical) only go to the log.
   */
  const videoErrorMessage = (err: any) => {
    console.warn('[torq video]', err?.message || err);
    return err instanceof VideoPrepareError
      ? tc(VIDEO_ERROR_KEYS[err.code])
      : tc('error.compression_failed');
  };

  const videoPlan = useMemo(
    () =>
      video
        ? planTorqVideo(
            {
              size: video.size,
              mimeType: video.mimeType,
              fileName: video.fileName,
              probe: video.probe,
              nodeLimitBytes: video.nodeLimitBytes,
            },
            video.preset
          )
        : null,
    [video]
  );

  const resetDraft = useCallback(() => {
    attachSeqRef.current += 1;
    if (video?.previewUrl?.startsWith('blob:')) {
      URL.revokeObjectURL(video.previewUrl);
    }
    images.forEach((img) => {
      if (img.previewUrl.startsWith('blob:'))
        URL.revokeObjectURL(img.previewUrl);
    });
    files.forEach((item) => revokeBlobUrl(item.thumbnailPreview));
    publishAbortRef.current?.abort();
    publishAbortRef.current = null;
    liveUploadRef.current?.upload.cancel();
    liveUploadRef.current = null;
    compressJobRef.current?.cancel();
    compressJobRef.current = null;
    clearingDraftRef.current = true;
    setEditorOpen(false);
    setPublishing(false);
    setTorqDoc(plainTextToTorqDoc(''));
    setEditorKey((key) => key + 1);
    setImages([]);
    setVideo(null);
    setGifs([]);
    setPollChoices(null);
    setPollAnonymous(false);
    setFiles([]);
    setEditingFileId(null);
    setPreparedVideo(null);
    setCompressPercent(null);
    setCompressLabel('');
    setVideoProgress(null);
    setLiveSentBytes(0);
    setStatus('');
    setError('');
    setExpanded(false);
    setFocusEditor(false);
    setEditorFocused(false);
    clearQuitterComposerSession();
  }, [video, images, files, setExpanded]);

  const openPublishedPost = useCallback((post: LastPublishedPost) => {
    openComposerApp(
      `post/${encodeURIComponent(post.author)}/${encodeURIComponent(post.postIdentifier)}`
    );
  }, []);

  /** The entry opens the composer and puts the cursor in it. */
  const openComposer = () => {
    setLastPublished(null);
    setStatus('');
    setFocusEditor(true);
    setExpanded(true);
  };

  /** Fold it away; an unfinished draft stays for next time. */
  const foldComposer = () => {
    setFocusEditor(false);
    setEditorFocused(false);
    setExpanded(false);
  };

  const maxImages = TORQ_MAX_IMAGES;

  /**
   * Resolve an image mime type without trusting `file.type` — files handed over
   * by the Android share sheet can arrive with a non-string/absent type.
   */
  const resolveImageMime = (file: File, hint?: string): string => {
    const fromHint = typeof hint === 'string' ? hint : '';
    if (fromHint.startsWith('image/')) return fromHint;
    const fromFile = typeof file?.type === 'string' ? file.type : '';
    if (fromFile.startsWith('image/')) return fromFile;
    const ext = String(file?.name || '')
      .toLowerCase()
      .match(/\.(jpe?g|png|webp|gif)$/)?.[1];
    if (!ext) return '';
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    return `image/${ext}`;
  };

  const addImageFiles = (
    entries: { file: File; mimeType?: string }[],
    currentCount: number
  ) => {
    setError('');
    const remaining = maxImages - currentCount;
    const next: ImageDraft[] = [];
    for (const entry of entries.slice(0, Math.max(0, remaining))) {
      const file = entry?.file;
      if (!file) continue;
      const mime = resolveImageMime(file, entry.mimeType);
      if (mime === 'image/gif') {
        setError(tc('error.gif_images_unsupported'));
        continue;
      }
      if (!mime) continue;
      next.push({
        id: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
        file,
        previewUrl: URL.createObjectURL(file),
      });
    }
    if (entries.length > remaining) {
      setError(tc('error.too_many_images', { count: maxImages }));
    }
    if (next.length) {
      setImages((prev) => [...prev, ...next].slice(0, maxImages));
    }
  };

  const handlePickImages = async (fileList: FileList | null) => {
    if (!fileList?.length) return;
    addImageFiles(
      Array.from(fileList).map((file) => ({ file })),
      images.length
    );
  };

  const moveImage = (index: number, delta: number) => {
    setImages((prev) => {
      const swapWith = index + delta;
      if (swapWith < 0 || swapWith >= prev.length) return prev;
      const next = [...prev];
      [next[index], next[swapWith]] = [next[swapWith], next[index]];
      return next;
    });
  };

  const handlePickFiles = (fileList: FileList | null) => {
    if (!fileList?.length) return;
    setError('');
    const accepted: SessionFileDraft[] = [];
    let rejection = '';
    for (const file of Array.from(fileList)) {
      const reason = torqFileRejection(file);
      if (reason) {
        rejection = reason;
        continue;
      }
      accepted.push({
        id: `${file.name}-${file.size}-${Date.now()}-${Math.random()}`,
        file,
      });
    }
    if (accepted.length) setFiles((prev) => [...prev, ...accepted]);
    if (rejection) setError(rejection);
  };

  const removeFile = (id: string) => {
    setFiles((prev) => {
      revokeBlobUrl(prev.find((item) => item.id === id)?.thumbnailPreview);
      return prev.filter((item) => item.id !== id);
    });
  };

  const moveFile = (fromId: string, toId: string) => {
    setFiles((prev) => {
      const from = prev.findIndex((item) => item.id === fromId);
      const to = prev.findIndex((item) => item.id === toId);
      if (from < 0 || to < 0) return prev;
      const next = [...prev];
      [next[from], next[to]] = [next[to], next[from]];
      return next;
    });
  };

  const setFileThumbnail = (id: string, thumbnail: File) => {
    setError('');
    // Outside the state update: React runs that while drawing, where a picture
    // that can't be read would take down the whole app.
    let thumbnailPreview: string;
    try {
      thumbnailPreview = URL.createObjectURL(thumbnail);
    } catch {
      setError(videoText.tv('cover.image_failed'));
      return;
    }
    setFiles((prev) => {
      // The file can be removed while its cover is being prepared.
      if (!prev.some((item) => item.id === id)) {
        revokeBlobUrl(thumbnailPreview);
        return prev;
      }
      return prev.map((item) => {
        if (item.id !== id) return item;
        revokeBlobUrl(item.thumbnailPreview);
        return { ...item, thumbnail, thumbnailPreview };
      });
    });
  };

  const saveFileDetails = (id: string, title: string, filename: string) => {
    setFiles((prev) =>
      prev.map((item) => (item.id === id ? { ...item, title, filename } : item))
    );
    setEditingFileId(null);
  };

  // Android Back closes the GIF picker instead of sending GO to the
  // background.
  useAndroidBack(
    () => {
      setGifDialogOpen(false);
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: gifDialogOpen }
  );

  const handleSelectGif = (gif: LibraryGif) => {
    setGifDialogOpen(false);
    if (gifs.some((item) => libraryGifKey(item) === libraryGifKey(gif))) {
      return;
    }
    if (gifs.length >= TORQ_MAX_GIFS) {
      setError(tc('error.too_many_gifs', { count: TORQ_MAX_GIFS }));
      return;
    }
    setError('');
    setGifs((prev) => [...prev, gif]);
  };

  /** A title for a new video: its file name, or the day a camera filmed it. */
  const defaultVideoTitle = (fileName: string) => {
    const parsed = videoTitleFromFileName(fileName);
    if (parsed?.kind === 'name') {
      return parsed.title.slice(0, TORQ_VIDEO_TITLE_MAX_LENGTH);
    }
    return videoText
      .datedTitle(parsed?.kind === 'date' ? parsed.date : new Date())
      .slice(0, TORQ_VIDEO_TITLE_MAX_LENGTH);
  };

  /**
   * The probe's answer for a new video: its size, the node's limit and the
   * preset it starts with, then compression and a cover. A composer that
   * unmounted meanwhile leaves this to the next one, which finds the probe
   * in the session.
   */
  const finishVideoProbe = async (pending: SessionVideoProbe) => {
    const seq = attachSeqRef.current;
    const { probe, nodeLimitBytes } = await pending.promise;
    if (!mountedRef.current) return;
    if (getQuitterComposerSession().videoProbe !== pending) return;
    const current = videoStateRef.current;
    if (!current || current.previewUrl !== pending.previewUrl) return;
    patchQuitterComposerSession({ videoProbe: null });
    const size = current.size > 0 ? current.size : probe?.size || 0;
    const next: VideoDraft = {
      ...current,
      size,
      probe,
      nodeLimitBytes,
      duration: current.duration || probe?.durationSec || 0,
      preset: defaultTorqVideoPreset({
        size,
        mimeType: current.mimeType,
        fileName: current.fileName,
        probe,
        nodeLimitBytes,
      }),
    };
    videoStateRef.current = next;
    setVideo(next);
    startVideoPrepareJob(next);

    // The cover: the clearest of a few early frames (the editor offers more).
    const cover = await extractVideoThumbnailBase64(pending.previewUrl).catch(
      () => null
    );
    if (attachSeqRef.current !== seq || !cover) return;
    setVideo((prev) =>
      prev && prev.previewUrl === pending.previewUrl
        ? {
            ...prev,
            videoImage: prev.videoImage || cover.videoImage,
            duration: prev.duration || cover.duration || 0,
          }
        : prev
    );
  };

  // A video attached just before this composer (re)mounted: finish its probe.
  useEffect(() => {
    const pending = getQuitterComposerSession().videoProbe;
    if (pending) void finishVideoProbe(pending);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /**
   * One tap: the picked video goes on the post at once with a title, the
   * last category and a cover, and starts compressing for Torq. "Edit
   * details" changes any of it.
   */
  const attachVideo = (pick: PendingVideoPick) => {
    setError('');
    attachSeqRef.current += 1;
    compressJobRef.current?.cancel();
    compressJobRef.current = null;
    const previous = videoStateRef.current;
    if (
      previous?.previewUrl?.startsWith('blob:') &&
      previous.previewUrl !== pick.previewUrl
    ) {
      URL.revokeObjectURL(previous.previewUrl);
    }
    const draft: VideoDraft = {
      file: pick.file,
      nativePath: pick.nativePath,
      mimeType: pick.mimeType,
      size: pick.size,
      previewUrl: pick.previewUrl,
      fileName: pick.fileName,
      title: defaultVideoTitle(pick.fileName),
      description: '',
      category: lastTorqVideoCategory(),
      duration: 0,
      videoImage: undefined,
      extracts: undefined,
      preset: DEFAULT_TORQ_VIDEO_PRESET,
      probe: null,
      nodeLimitBytes: MAX_SIZE_PUBLIC_NODE,
    };
    const pending: SessionVideoProbe = {
      previewUrl: pick.previewUrl,
      promise: Promise.all([
        probeVideo(pick.nativePath),
        torqVideoNodeLimit(),
      ]).then(([probe, nodeLimitBytes]) => ({ probe, nodeLimitBytes })),
    };
    // In the session at once: a remount before the next render still has it.
    patchQuitterComposerSession({
      video: draft,
      videoProbe: pending,
      videoProgress: { stage: 'reading' },
      preparedVideo: null,
      compressJob: null,
    });
    videoStateRef.current = draft;
    setVideo(draft);
    setPreparedVideo(null);
    setCompressPercent(null);
    setCompressLabel('');
    setVideoProgress({ stage: 'reading' });
    setExpanded(true);
    void finishVideoProbe(pending);
  };

  // Media shared from other apps via the Android "Torq" share target:
  // expand the composer and pre-attach the photo(s) / video.
  const applySharedMediaRef = useRef<
    (media: SharedComposerMedia | null) => void
  >(() => undefined);
  applySharedMediaRef.current = (media) => {
    if (!media) return;
    setExpanded(true);
    if (media.images.length) {
      addImageFiles(media.images, images.length);
    }

    if (media.video) {
      attachVideo({
        file: null,
        nativePath: media.video.nativePath,
        mimeType: media.video.mimeType,
        size: media.video.size,
        fileName: media.video.fileName,
        previewUrl: Capacitor.convertFileSrc(media.video.nativePath),
      });
    }
  };
  useEffect(() => {
    let scrollTimer: number | undefined;
    const handler = () => {
      const media = takePendingQuitterShare();
      if (!media) return;
      applySharedMediaRef.current(media);
      // The Torq window can be far down Home: once Home is on screen, bring
      // the composer with the shared media to the top.
      window.clearTimeout(scrollTimer);
      scrollTimer = window.setTimeout(() => {
        rootRef.current?.scrollIntoView?.({
          behavior: 'smooth',
          block: 'start',
        });
      }, 400);
    };
    // Media may have arrived before this composer mounted (cold launch).
    handler();
    subscribeToEvent(QUITTER_SHARED_MEDIA_EVENT, handler);
    return () => {
      window.clearTimeout(scrollTimer);
      unsubscribeFromEvent(QUITTER_SHARED_MEDIA_EVENT, handler);
    };
  }, []);

  // Typing in the open composer (its text, a poll choice, ...) with the
  // keyboard up: the floating Home, Apps and Chat buttons would sit over its
  // lower part (Cancel, Publish), so they step aside until the keyboard goes
  // down or the typing moves out of the composer, as they do for typing in
  // Chat and Q-Apps. Tracked on the document so focus that ends anywhere else
  // on Home counts as leaving. Only when Home runs on behind the buttons
  // (immersive mode on): otherwise it ends above them and they cover nothing.
  const keyboardUp = useSoftKeyboardInset() > 0;
  const contentBehindTabBar = useAtomValue(mobileContentBehindTabBarAtom);
  const [focusInside, setFocusInside] = useState(false);
  useEffect(() => {
    if (!expanded) return;
    const inside = (node: EventTarget | null) =>
      node instanceof Node && Boolean(rootRef.current?.contains(node));
    const onFocusIn = (event: FocusEvent) =>
      setFocusInside(inside(event.target));
    const onFocusOut = (event: FocusEvent) =>
      setFocusInside(inside(event.relatedTarget));
    setFocusInside(inside(document.activeElement));
    document.addEventListener('focusin', onFocusIn);
    document.addEventListener('focusout', onFocusOut);
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      document.removeEventListener('focusout', onFocusOut);
    };
  }, [expanded]);
  useCoverMobileTabBar(
    expanded && focusInside && keyboardUp && contentBehindTabBar
  );

  // The keyboard opens over the bottom of Home: once it is up, bring the
  // editor to the middle of what is left (as Qortino's box on Home does).
  useEffect(() => {
    if (!editorFocused) return;
    const bringIntoView = () =>
      editorBoxRef.current?.scrollIntoView?.({
        behavior: 'smooth',
        block: 'center',
      });
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', bringIntoView);
    const timer = window.setTimeout(bringIntoView, 450);
    return () => {
      viewport?.removeEventListener('resize', bringIntoView);
      window.clearTimeout(timer);
    };
  }, [editorFocused]);

  const handlePickVideoAndroid = async () => {
    try {
      const { pickVideoFile } = await import('./quitterVideoCompress');
      const picked = await pickVideoFile();
      if (!picked) return;
      attachVideo({
        file: picked.file,
        nativePath: picked.nativePath,
        mimeType: picked.mimeType,
        size: picked.size,
        fileName: picked.name,
        previewUrl: Capacitor.convertFileSrc(picked.nativePath),
      });
    } catch (err: any) {
      if (!/cancel/i.test(String(err?.message || err))) {
        setError(err?.message || tc('error.video_pick_failed'));
      }
    }
  };

  const handlePickVideo = async (fileList: FileList | null) => {
    const file = fileList?.[0];
    if (!file) return;
    if (
      !file.type.startsWith('video/') &&
      !/\.(mp4|mov|webm|mkv|3gp|m4v|avi)$/i.test(file.name)
    ) {
      setError(tc('error.not_a_video'));
      return;
    }
    attachVideo({
      file,
      mimeType: file.type || 'video/*',
      size: file.size,
      fileName: file.name,
      previewUrl: URL.createObjectURL(file),
    });
  };

  const removeImage = (id: string) => {
    setImages((prev) => {
      const target = prev.find((item) => item.id === id);
      if (target) URL.revokeObjectURL(target.previewUrl);
      return prev.filter((item) => item.id !== id);
    });
  };

  const clearVideo = () => {
    attachSeqRef.current += 1;
    if (video?.previewUrl && video.previewUrl.startsWith('blob:')) {
      URL.revokeObjectURL(video.previewUrl);
    }
    compressJobRef.current?.cancel();
    compressJobRef.current = null;
    patchQuitterComposerSession({ videoProbe: null });
    setVideo(null);
    setPreparedVideo(null);
    setCompressPercent(null);
    setCompressLabel('');
    setVideoProgress(null);
  };

  /** ✕ on the card while compressing: Publish starts it again. */
  const stopCompressing = () => {
    compressJobRef.current?.cancel();
    compressJobRef.current = null;
    setPreparedVideo(null);
    setCompressPercent(null);
    setCompressLabel('');
    setVideoProgress({ stage: 'canceled' });
    setStatus('');
  };

  const handleCancelPublish = () => {
    publishAbortRef.current?.abort();
    liveUploadRef.current?.upload.cancel();
    compressJobRef.current?.cancel();
    compressJobRef.current = null;
    setError('');
    if (publishing) {
      // Keep publishing=true until the publish loop stops and cleans up
      // any partial Q-Tube VIDEO/metadata resources.
      setCompressLabel(tc('status.cancelling'));
      setStatus(tc('status.cancelling'));
      return;
    }
    setPreparedVideo(null);
    setCompressPercent(null);
    setCompressLabel(tc('status.cancelled_retry'));
    setVideoProgress(null);
    setStatus(tc('status.cancelled'));
  };

  const handleEditorCancel = () => {
    setEditorOpen(false);
  };

  /** Start preparing the video in the background; returns the job. */
  const startVideoPrepareJob = (draft: VideoDraft): VideoPrepareJob => {
    compressJobRef.current?.cancel();
    setPreparedVideo(null);
    const plan = planTorqVideo(
      {
        size: draft.size,
        mimeType: draft.mimeType,
        fileName: draft.fileName,
        probe: draft.probe,
        nodeLimitBytes: draft.nodeLimitBytes,
      },
      draft.preset
    );
    const needsWork = plan.transcode;
    setCompressLabel('');
    if (needsWork) {
      setCompressPercent(0);
      setVideoProgress({ stage: 'compressing', percent: 0, etaSec: null });
      setStatus(tc('status.compressing_background'));
    } else {
      setCompressPercent(100);
      setVideoProgress(null);
      // An earlier preset's "compressing in the background" is over.
      setStatus('');
    }
    const job = startBackgroundVideoPrepare({
      file: draft.file,
      size: draft.size,
      name: `${draft.title || 'video'}.mp4`,
      mimeType: draft.mimeType,
      nativePath: draft.nativePath,
      plan,
      notificationTitle: draft.title || tc('video.notification.title'),
      labels: videoText.notificationLabels(),
      onProgress: (progress) => {
        setVideoProgress(progress);
        const percent =
          progress.stage === 'compressing'
            ? progress.percent
            : progress.stage === 'failed' || progress.stage === 'canceled'
              ? null
              : undefined;
        if (percent !== undefined) setCompressPercent(percent);
        // Kept for a remount while compressing (layout/node changes).
        patchQuitterComposerSession({
          videoProgress: progress,
          ...(percent !== undefined ? { compressPercent: percent } : {}),
        });
      },
    });
    compressJobRef.current = job;
    patchQuitterComposerSession({ compressJob: job });
    void job.promise
      .then((result) => {
        if (compressJobRef.current !== job) return;
        setPreparedVideo(result);
        setCompressPercent(100);
        if (needsWork) setStatus('');
      })
      .catch((err: any) => {
        if (compressJobRef.current !== job) return;
        // Let the next Publish start over instead of re-awaiting this failure.
        compressJobRef.current = null;
        const cancelled = isCancelError(err);
        setCompressPercent(null);
        setVideoProgress({ stage: cancelled ? 'canceled' : 'failed' });
        if (!cancelled) setError(videoErrorMessage(err));
        setStatus(cancelled ? tc('status.cancelled') : '');
      });
    return job;
  };

  const handleEditorConfirm = (value: QuitterVideoEditorValue) => {
    if (!video) return;
    const nextVideo: VideoDraft = {
      ...video,
      title: value.title,
      description: value.description,
      category: value.category,
      duration: value.duration || video.duration,
      videoImage: value.videoImage,
      extracts: value.extracts,
      preset: value.preset,
    };
    const needsNewJob =
      video.preset !== value.preset ||
      (!preparedVideo && !compressJobRef.current);
    rememberTorqVideoCategory(value.category);
    setVideo(nextVideo);
    // Minimize editor immediately; compression continues with OS notification.
    setEditorOpen(false);
    setExpanded(true);
    if (needsNewJob) {
      startVideoPrepareJob(nextVideo);
    }
  };

  const editorInitial: QuitterVideoEditorValue = useMemo(
    () => ({
      title: video?.title || '',
      description: video?.description || '',
      category: video?.category || lastTorqVideoCategory(),
      duration: video?.duration || 0,
      videoImage: video?.videoImage,
      extracts: video?.extracts,
      preset: video?.preset || DEFAULT_TORQ_VIDEO_PRESET,
    }),
    [video]
  );

  const videoCompressing =
    Boolean(video) &&
    !publishing &&
    compressPercent != null &&
    compressPercent >= 0 &&
    compressPercent < 100;

  const normalizedPoll = useMemo(
    () => (pollChoices ? normalizeTorqPoll(pollChoices) : null),
    [pollChoices]
  );
  const pollInvalid = pollChoices != null && !normalizedPoll;
  const hasBody = torqBody.text.length > 0;
  const hasMedia =
    images.length > 0 ||
    video != null ||
    gifs.length > 0 ||
    files.length > 0 ||
    normalizedPoll != null;

  const videoReading = videoProgress?.stage === 'reading';

  const canPublish =
    hasName &&
    !publishing &&
    !pollInvalid &&
    !videoReading &&
    (hasBody || hasMedia) &&
    (!video || (video.title.trim().length > 0 && video.category > 0));

  const handlePublish = async () => {
    if (!canPublish || !hasName) return;
    publishAbortRef.current?.abort();
    const abort = new AbortController();
    publishAbortRef.current = abort;
    setPublishing(true);
    setError('');
    setLiveSentBytes(0);
    setStatus(
      videoCompressing || (video && !preparedVideo && compressJobRef.current)
        ? tc('status.waiting_compression')
        : tc('status.preparing')
    );
    let live: LiveVideoUpload | null = null;
    let videoFile: File | null = null;
    // The name the post goes under, video chunks included.
    let postName = userName;
    try {
      if (chosenName) {
        // Core is asked now whether the account still owns the chosen name,
        // not trusted from an earlier answer (a post a minute ago, say). One
        // sold or given away since is dropped, and the post goes under the
        // primary name; while Core can't say, the choice stands and Core
        // checks the name when it takes the post.
        const address = userInfo?.address;
        postName =
          (await confirmedChosenName(address, nodeNameOwner, {
            fresh: true,
          })) ||
          chosenNameFor(address) ||
          primaryName;
        if (abort.signal.aborted) {
          throw new QuitterPublishCancelledError();
        }
      }
      let videoIdentifier: string | undefined;
      if (video) {
        let prepared = preparedVideo;
        if (!prepared) {
          // Nothing running (never started, or it failed): start it now.
          const job = compressJobRef.current || startVideoPrepareJob(video);
          // Upload the finished part of the file while the rest compresses.
          videoIdentifier = buildQtubeVideoIdentifier(video.title);
          live = startLiveVideoUpload({
            job,
            userName: postName,
            videoIdentifier,
            onLiveProgress: (sent) => {
              if (!abort.signal.aborted) setLiveSentBytes(sent);
            },
          });
          liveUploadRef.current = live;
          setStatus(
            live
              ? tc('status.uploading_while_compressing')
              : tc('status.waiting_compression')
          );
          try {
            prepared = await job.promise;
          } catch (err) {
            // In GO's language, as the card says it; the detail is logged.
            if (isCancelError(err)) throw err;
            throw new Error(videoErrorMessage(err));
          }
          if (abort.signal.aborted) {
            throw new QuitterPublishCancelledError();
          }
          setPreparedVideo(prepared);
          if (live) {
            // Stop before deciding: a chunk may still be on its way out.
            live.unfollow();
            await live.upload.stopLive();
          }
        }
        videoFile = prepared.file;
        // Drop source File so only the publish buffer stays in WebView memory.
        setVideo((prev) => (prev ? { ...prev, file: null } : prev));
        const publishingLabel = prepared.compressed
          ? tc('status.publishing_size', {
              size: formatBytes(prepared.file.size),
            })
          : tc('status.publishing_video');
        setCompressPercent(35);
        setCompressLabel(publishingLabel);
        setStatus(publishingLabel);
      }

      if (abort.signal.aborted) {
        throw new QuitterPublishCancelledError();
      }

      // Drive the progress bar from QDN chunk events during publish.
      const onChunkProgress = (event: Event) => {
        if (abort.signal.aborted) return;
        const payload = (event as CustomEvent).detail || {};
        const submitted = Number(payload?.chunksSubmitted);
        const total = Number(payload?.totalChunks);
        if (!Number.isFinite(total) || total <= 0) return;
        const done = Math.max(0, Math.min(total, submitted || 0));
        const pct = 35 + Math.round((done / total) * 55);
        const label = tc('status.publishing_chunks', { done, total });
        setCompressPercent(pct);
        setCompressLabel(label);
        setStatus(label);
      };
      subscribeToEvent('receiveChunks', onChunkProgress);

      const videoInput =
        video && videoFile
          ? {
              file: videoFile,
              metadata: {
                title: video.title.trim(),
                description: video.description,
                category: video.category,
                duration: video.duration,
                videoImage: video.videoImage,
                extracts: video.extracts,
              },
              // Live chunks went to this identifier, so the publish must too.
              identifier: live ? videoIdentifier : undefined,
              // Any live chunk on the node must be reconciled by the upload.
              streamedUpload: live?.upload.touchedNode() ? live.upload : null,
            }
          : null;
      const onProgress = (message: string, percent?: number) => {
        if (abort.signal.aborted) return;
        setStatus(message);
        setCompressLabel(message);
        if (typeof percent === 'number') {
          setCompressPercent(Math.max(0, Math.min(100, percent)));
        }
      };

      let published: PublishedTorqPost | undefined;
      try {
        published = await publishTorqPost({
          text: torqBody.text,
          richText: torqBody.richText,
          userName: postName,
          images: images.map((item) => ({ file: item.file })),
          video: videoInput,
          gifs,
          poll: pollChoices
            ? normalizeTorqPoll(pollChoices, {
                anonymous: pollAnonymous,
              })
            : null,
          files: files.map((item) => ({
            file: item.file,
            title: item.title,
            filename: item.filename,
            thumbnail: item.thumbnail,
          })),
          onProgress,
          signal: abort.signal,
        });
      } finally {
        unsubscribeFromEvent('receiveChunks', onChunkProgress);
      }

      if (abort.signal.aborted) {
        throw new QuitterPublishCancelledError();
      }

      const nextPublished: LastPublishedPost | null = published?.postIdentifier
        ? { author: postName, postIdentifier: published.postIdentifier }
        : null;
      resetDraft();
      setLastPublished(nextPublished);
      setStatus(tc('status.published'));
      if (published?.postIdentifier) {
        onPublished?.({ ...published, author: postName });
      }
    } catch (err: any) {
      if (isCancelError(err)) {
        setStatus(tc('status.cancelled'));
        setError('');
        setCompressPercent(null);
        setCompressLabel(tc('status.cancelled_retry'));
      } else {
        setError(err?.message || tc('error.publish_failed'));
        setStatus('');
        setCompressPercent(null);
      }
    } finally {
      live?.unfollow();
      live?.upload.cancel();
      if (liveUploadRef.current === live) liveUploadRef.current = null;
      // A retry uses a new identifier; never reuse this attempt's chunks.
      detachStreamedChunkUpload(videoFile);
      setLiveSentBytes(0);
      if (publishAbortRef.current === abort) {
        publishAbortRef.current = null;
      }
      setPublishing(false);
    }
  };

  /** The video card's second line: what the compressor is doing, in words. */
  const describeVideoProgress = (progress: SessionVideoProgress): string => {
    switch (progress.stage) {
      case 'reading':
        return videoText.tv('status.probing');
      case 'compressing':
        return [
          tc('status.compressing_percent', { percent: progress.percent }),
          progress.etaSec != null ? videoText.timeLeft(progress.etaSec) : '',
        ]
          .filter(Boolean)
          .join(' · ');
      case 'ready': {
        const size = formatBytes(progress.bytes);
        if (!progress.compressed) return tc('status.ready_as_is', { size });
        if (progress.originalBytes > progress.bytes) {
          return tc('status.ready_smaller', {
            size,
            percent: Math.round(
              (1 - progress.bytes / progress.originalBytes) * 100
            ),
          });
        }
        return tc('status.ready_size', { size });
      }
      case 'original':
        return progress.reason === 'not_smaller'
          ? tc('status.original_not_smaller')
          : tc('status.original_not_converted');
      case 'failed':
        return tc('error.compression_failed');
      case 'canceled':
        return tc('status.cancelled_retry');
      default:
        return '';
    }
  };
  const videoCardLine = video
    ? compressLabel ||
      (videoProgress ? describeVideoProgress(videoProgress) : '') ||
      [
        formatBytes(preparedVideo?.file.size || video.size),
        videoPlan ? videoText.presetName(videoPlan.preset) : '',
      ]
        .filter(Boolean)
        .join(' · ')
    : '';

  const isDark = theme.palette.mode === 'dark';
  // Folded, the entry shows the draft's first line: a draft is never hidden.
  const draftPreview =
    torqBody.text.split('\n').find((line) => line.trim().length > 0) || '';
  const busy = publishing || videoCompressing;
  const postToLabel = tc('post_to', { app: appName });

  const torqLogoButton = (
    <ButtonBase
      aria-label={tc('open_app', { app: appName })}
      onClick={() => openComposerApp()}
      sx={{
        borderRadius: '50%',
        flexShrink: 0,
        transition: 'transform 140ms ease',
        '&:active': { transform: 'scale(0.94)' },
        '&:focus-visible': {
          outline: `2px solid ${alpha(theme.palette.primary.main, 0.6)}`,
          outlineOffset: 2,
        },
      }}
    >
      <AppThumbnailAvatar
        appName={appName}
        fallbackSize={20}
        sx={{
          bgcolor: alpha(theme.palette.common.black, isDark ? 0.25 : 0.06),
          border: `1px solid ${alpha(theme.palette.common.white, isDark ? 0.12 : 0.5)}`,
          height: 34,
          width: 34,
          '& img': { objectFit: 'cover' },
        }}
      />
    </ButtonBase>
  );

  const revButton = (
    // Torq's own Rev editor (torqRevShare).
    <Button
      size="small"
      variant="outlined"
      aria-label={tc('rev_aria')}
      startIcon={<AddCircleOutlineRoundedIcon />}
      onClick={() => void openTorqRevComposer()}
      sx={{
        borderRadius: '10px',
        flexShrink: 0,
        fontWeight: 600,
        minWidth: 0,
        px: 1.1,
        textTransform: 'none',
        '& .MuiButton-startIcon': { mr: 0.5 },
      }}
    >
      {tc('action_rev')}
    </Button>
  );

  return (
    <Box
      ref={rootRef}
      data-home-composer={expanded ? 'open' : 'folded'}
      sx={{
        display: 'flex',
        flexDirection: 'column',
        gap: 1,
        minWidth: 0,
        width: '100%',
      }}
    >
      <Box
        sx={{
          alignItems: 'center',
          display: 'flex',
          gap: 1,
          minWidth: 0,
        }}
      >
        {torqLogoButton}
        {expanded ? (
          <Typography
            noWrap
            sx={{
              color: theme.palette.text.primary,
              flex: 1,
              fontSize: '0.95rem',
              fontWeight: 650,
              minWidth: 0,
            }}
          >
            {postToLabel}
          </Typography>
        ) : (
          <ButtonBase
            aria-label={postToLabel}
            onClick={openComposer}
            sx={{
              alignItems: 'center',
              backgroundColor: isDark
                ? alpha(theme.palette.common.white, 0.04)
                : alpha(theme.palette.common.black, 0.03),
              border: `1px solid ${alpha(theme.palette.text.primary, isDark ? 0.2 : 0.16)}`,
              borderRadius: '999px',
              display: 'flex',
              flex: 1,
              gap: 1,
              height: 40,
              justifyContent: 'flex-start',
              minWidth: 0,
              px: 1.5,
              transition:
                'background-color 140ms ease, border-color 140ms ease',
              '&:hover': {
                backgroundColor: alpha(theme.palette.primary.main, 0.06),
                borderColor: alpha(theme.palette.primary.main, 0.4),
              },
              '&:focus-visible': {
                outline: `2px solid ${alpha(theme.palette.primary.main, 0.6)}`,
                outlineOffset: 2,
              },
            }}
          >
            <EditRoundedIcon
              sx={{
                color: theme.palette.text.secondary,
                flexShrink: 0,
                fontSize: 17,
              }}
            />
            <Typography
              noWrap
              sx={{
                color:
                  draftPreview && !busy
                    ? theme.palette.text.primary
                    : theme.palette.text.secondary,
                fontSize: 14,
                minWidth: 0,
              }}
            >
              {busy
                ? status || compressLabel || videoCardLine
                : draftPreview || postToLabel}
            </Typography>
          </ButtonBase>
        )}
        {revButton}
        {expanded ? (
          <IconButton
            size="small"
            aria-label={t('core:action.hide', {
              postProcess: 'capitalizeFirstChar',
            })}
            onClick={foldComposer}
          >
            <ExpandLessRoundedIcon />
          </IconButton>
        ) : null}
      </Box>

      {!expanded && busy ? (
        <LinearProgress
          variant={
            compressPercent == null || compressPercent < 0
              ? 'indeterminate'
              : 'determinate'
          }
          value={Math.max(0, compressPercent ?? 0)}
          sx={{ borderRadius: 999, height: 3 }}
        />
      ) : null}

      {lastPublished && !expanded ? (
        <Box
          sx={{
            alignItems: 'center',
            backgroundColor: alpha(theme.palette.success.main, 0.1),
            border: `1px solid ${alpha(theme.palette.success.main, 0.28)}`,
            borderRadius: '12px',
            display: 'flex',
            flexWrap: 'wrap',
            gap: 1,
            justifyContent: 'space-between',
            px: 1.25,
            py: 0.75,
          }}
        >
          <Typography
            sx={{
              color: theme.palette.text.primary,
              fontSize: 13,
              fontWeight: 600,
              minWidth: 0,
            }}
          >
            {tc('published_to', { app: appName })}
          </Typography>
          <Button
            size="small"
            variant="contained"
            startIcon={<OpenInNewRoundedIcon />}
            onClick={() => openPublishedPost(lastPublished)}
            sx={{
              borderRadius: '999px',
              flexShrink: 0,
              fontWeight: 650,
              textTransform: 'none',
            }}
          >
            {tc('open_latest_post')}
          </Button>
        </Box>
      ) : null}

      {expanded ? (
        <Box
          sx={{
            display: 'flex',
            flexDirection: 'column',
            gap: 1.25,
          }}
        >
          {!hasName ? (
            <Typography
              sx={{
                backgroundColor: alpha(theme.palette.warning.main, 0.1),
                border: `1px solid ${alpha(theme.palette.warning.main, 0.28)}`,
                borderRadius: '10px',
                color: theme.palette.text.primary,
                fontSize: 13,
                px: 1.25,
                py: 1,
              }}
            >
              {tc('register_name', { app: appName })}
            </Typography>
          ) : null}

          <Box
            ref={editorBoxRef}
            onFocus={() => setEditorFocused(true)}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node)) {
                setEditorFocused(false);
              }
            }}
          >
            <TorqTextEditor
              key={editorKey}
              initialDoc={torqDoc}
              autoFocus={focusEditor && hasName}
              disabled={!hasName || publishing}
              onChange={setTorqDoc}
            />
          </Box>

          {/* Attachments in the order the post shows them. */}
          <ComposerGifStack
            gifs={gifs}
            disabled={publishing}
            onRemove={(gif) =>
              setGifs((prev) =>
                prev.filter(
                  (item) => libraryGifKey(item) !== libraryGifKey(gif)
                )
              )
            }
          />

          <ComposerAttachmentCards
            files={files}
            userName={userName}
            disabled={publishing}
            onRemove={removeFile}
            onMove={moveFile}
            onEdit={setEditingFileId}
            onThumbnail={setFileThumbnail}
            onError={(message) =>
              setError(message || tc('error.thumbnail_too_large'))
            }
          />

          {pollChoices ? (
            <TorqPollEditor
              choices={pollChoices}
              anonymous={pollAnonymous}
              disabled={publishing}
              onChoicesChange={setPollChoices}
              onAnonymousChange={setPollAnonymous}
              onRemove={() => {
                setPollChoices(null);
                setPollAnonymous(false);
              }}
            />
          ) : null}

          <ComposerImageGrid
            images={images}
            disabled={publishing}
            onRemove={removeImage}
            onMove={moveImage}
          />

          {video ? (
            <Box
              sx={{
                border: `1px solid ${theme.palette.divider}`,
                borderRadius: '16px',
                overflow: 'hidden',
                width: '100%',
              }}
            >
              <Box
                sx={{
                  alignItems: 'center',
                  aspectRatio: '16 / 9',
                  backgroundColor: '#000',
                  backgroundImage: video.videoImage
                    ? `url(${quitterThumbSrc(video.videoImage)})`
                    : undefined,
                  backgroundPosition: 'center',
                  backgroundSize: 'cover',
                  display: 'flex',
                  justifyContent: 'center',
                  width: '100%',
                }}
              >
                <PlayCircleFilledRoundedIcon
                  sx={{ color: 'rgba(255,255,255,0.85)', fontSize: 56 }}
                />
              </Box>
              <Box
                sx={{
                  alignItems: 'center',
                  display: 'flex',
                  gap: 1,
                  minWidth: 0,
                  px: 1.25,
                  py: 1,
                }}
              >
                <Box sx={{ flex: 1, minWidth: 0 }}>
                  <Typography
                    sx={{
                      fontSize: 14,
                      fontWeight: 700,
                      overflow: 'hidden',
                      textOverflow: 'ellipsis',
                      whiteSpace: 'nowrap',
                    }}
                  >
                    {video.title}
                  </Typography>
                  <Typography
                    sx={{
                      color: theme.palette.text.secondary,
                      fontSize: 12,
                    }}
                  >
                    {videoCardLine}
                  </Typography>
                  {videoPlan?.steppedDown && !publishing ? (
                    <Typography
                      sx={{
                        color: theme.palette.text.secondary,
                        fontSize: 11.5,
                      }}
                    >
                      {videoText.tv('quality.stepped_down', {
                        quality: videoText.presetName(videoPlan.requested),
                        used: videoText.presetName(videoPlan.preset),
                      })}
                    </Typography>
                  ) : null}
                  {videoPlan?.overLimit && !publishing ? (
                    <Typography
                      sx={{ color: theme.palette.warning.main, fontSize: 11.5 }}
                    >
                      {tc('video.over_limit', {
                        limit: formatBytes(video.nodeLimitBytes),
                      })}
                    </Typography>
                  ) : null}
                  {publishing && liveSentBytes > 0 ? (
                    <Typography
                      sx={{
                        color: theme.palette.text.secondary,
                        fontSize: 11.5,
                      }}
                    >
                      {tc('status.live_uploaded', {
                        size: formatBytes(liveSentBytes),
                      })}
                    </Typography>
                  ) : null}
                  {publishing ||
                  videoCompressing ||
                  videoReading ||
                  (compressPercent != null && compressPercent < 100) ? (
                    <LinearProgress
                      variant={
                        videoReading ||
                        compressPercent == null ||
                        compressPercent < 0
                          ? 'indeterminate'
                          : 'determinate'
                      }
                      value={Math.max(0, compressPercent ?? 0)}
                      sx={{
                        borderRadius: 999,
                        height: 4,
                        mt: 0.75,
                        mb: 0.25,
                      }}
                    />
                  ) : null}
                </Box>
                {videoCompressing ? (
                  <IconButton
                    size="small"
                    aria-label={tc('video.stop')}
                    onClick={stopCompressing}
                  >
                    <StopRoundedIcon sx={{ fontSize: 18 }} />
                  </IconButton>
                ) : null}
                <IconButton
                  size="small"
                  aria-label={tc('edit_video')}
                  disabled={publishing || videoReading}
                  onClick={() => setEditorOpen(true)}
                >
                  <EditRoundedIcon sx={{ fontSize: 18 }} />
                </IconButton>
                <IconButton
                  size="small"
                  aria-label={tc('remove_video')}
                  disabled={publishing}
                  onClick={clearVideo}
                >
                  <CloseRoundedIcon sx={{ fontSize: 18 }} />
                </IconButton>
              </Box>
            </Box>
          ) : null}

          <Box
            sx={{
              alignItems: 'center',
              display: 'flex',
              flexWrap: 'wrap',
              gap: 0.75,
              justifyContent: 'space-between',
            }}
          >
            <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 0.25 }}>
              <input
                ref={imageInputRef}
                type="file"
                accept="image/jpeg,image/png,image/webp"
                multiple
                hidden
                onChange={(event) => {
                  void handlePickImages(event.target.files);
                  event.target.value = '';
                }}
              />
              <input
                ref={videoInputRef}
                type="file"
                accept="video/*,.mp4,.mov,.webm,.mkv,.3gp,.m4v,.avi"
                hidden
                onChange={(event) => {
                  void handlePickVideo(event.target.files);
                  event.target.value = '';
                }}
              />
              <input
                ref={fileInputRef}
                type="file"
                multiple
                hidden
                onChange={(event) => {
                  handlePickFiles(event.target.files);
                  event.target.value = '';
                }}
              />
              <IconButton
                aria-label={tc('add_image')}
                disabled={!hasName || publishing || images.length >= maxImages}
                onClick={() => imageInputRef.current?.click()}
              >
                <ImageOutlinedIcon />
              </IconButton>
              <IconButton
                aria-label={tc('add_gif')}
                disabled={
                  !hasName || publishing || gifs.length >= TORQ_MAX_GIFS
                }
                onClick={() => setGifDialogOpen(true)}
              >
                <GifBoxOutlinedIcon />
              </IconButton>
              <IconButton
                aria-label={tc('add_video')}
                disabled={!hasName || publishing || Boolean(video)}
                onClick={() => {
                  if (isCapacitorAndroid()) {
                    void handlePickVideoAndroid();
                    return;
                  }
                  videoInputRef.current?.click();
                }}
              >
                <VideocamOutlinedIcon />
              </IconButton>
              <IconButton
                aria-label={tc('add_files')}
                disabled={!hasName || publishing}
                onClick={() => fileInputRef.current?.click()}
              >
                <AttachFileRoundedIcon />
              </IconButton>
              <IconButton
                aria-label={tc('add_poll')}
                aria-pressed={pollChoices != null}
                disabled={!hasName || publishing}
                onClick={() => {
                  if (pollChoices) {
                    setPollChoices(null);
                    setPollAnonymous(false);
                  } else {
                    setPollChoices(
                      Array.from({ length: TORQ_MIN_POLL_OPTIONS }, () => '')
                    );
                  }
                }}
                sx={
                  pollChoices
                    ? {
                        backgroundColor: alpha(
                          theme.palette.primary.main,
                          0.12
                        ),
                        color: theme.palette.primary.main,
                      }
                    : undefined
                }
              >
                <PollOutlinedIcon />
              </IconButton>
            </Box>
            <Box sx={{ display: 'flex', gap: 0.75, ml: 'auto' }}>
              <Button
                variant="outlined"
                color="inherit"
                // Stops a publish or a compression that is running; with
                // nothing running it folds the composer, keeping the draft.
                onClick={busy ? handleCancelPublish : foldComposer}
                sx={{
                  borderRadius: '999px',
                  fontWeight: 650,
                  px: 1.75,
                  textTransform: 'none',
                }}
              >
                {t('core:action.cancel', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </Button>
              <Button
                variant="contained"
                disabled={!canPublish}
                onClick={() => void handlePublish()}
                startIcon={
                  publishing ? (
                    <CircularProgress size={16} color="inherit" />
                  ) : (
                    <SendRoundedIcon />
                  )
                }
                sx={{
                  borderRadius: '999px',
                  fontWeight: 650,
                  px: 2,
                  textTransform: 'none',
                }}
              >
                {publishing
                  ? tc('publishing')
                  : videoCompressing
                    ? tc('publish_when_ready')
                    : t('core:action.publish', {
                        postProcess: 'capitalizeFirstChar',
                      })}
              </Button>
            </Box>
          </Box>

          {pollInvalid ? (
            <Typography
              sx={{ color: theme.palette.text.secondary, fontSize: 12 }}
            >
              {tc('poll_needs_choices', { count: TORQ_MIN_POLL_OPTIONS })}
            </Typography>
          ) : null}
          {status ? (
            <Typography
              sx={{ color: theme.palette.text.secondary, fontSize: 12 }}
            >
              {status}
            </Typography>
          ) : null}
          {error ? (
            <Typography
              sx={{ color: theme.palette.error.main, fontSize: 12.5 }}
            >
              {error}
            </Typography>
          ) : null}
        </Box>
      ) : null}

      <ComposerAttachmentEditDialog
        draft={files.find((item) => item.id === editingFileId) || null}
        onCancel={() => setEditingFileId(null)}
        onSave={saveFileDetails}
      />

      <Dialog
        open={gifDialogOpen}
        onClose={() => setGifDialogOpen(false)}
        fullWidth
        maxWidth="xs"
        PaperProps={{ sx: { borderRadius: '16px' } }}
      >
        <DialogTitle
          sx={{
            alignItems: 'center',
            display: 'flex',
            fontSize: 16,
            fontWeight: 650,
            justifyContent: 'space-between',
            pb: 1,
          }}
        >
          {tc('gif_dialog_title')}
          <IconButton
            size="small"
            aria-label={t('core:action.close', {
              postProcess: 'capitalizeFirstChar',
            })}
            onClick={() => setGifDialogOpen(false)}
          >
            <CloseRoundedIcon fontSize="small" />
          </IconButton>
        </DialogTitle>
        <DialogContent sx={{ px: 1.5, pb: 1.5 }}>
          {gifDialogOpen ? (
            <ChatGifPicker height={420} onSelect={handleSelectGif} />
          ) : null}
        </DialogContent>
      </Dialog>

      {video ? (
        <QuitterVideoEditorDialog
          open={editorOpen}
          previewUrl={video.previewUrl}
          size={video.size}
          fileName={video.fileName}
          mimeType={video.mimeType}
          probe={video.probe}
          nodeLimitBytes={video.nodeLimitBytes}
          initial={editorInitial}
          onCancel={handleEditorCancel}
          onConfirm={handleEditorConfirm}
        />
      ) : null}
    </Box>
  );
};
