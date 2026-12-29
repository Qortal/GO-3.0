import { useContext, useEffect, useMemo, useRef, useState } from 'react';
import { alpha, Box, ButtonBase, CircularProgress } from '@mui/material';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import ImageRoundedIcon from '@mui/icons-material/ImageRounded';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import VideocamRoundedIcon from '@mui/icons-material/VideocamRounded';
import { useTranslation } from 'react-i18next';
import { formatTransferBytes } from '../../../utils/qdnDownloadNotifications';
import {
  ChatMediaGalleryContext,
  collectChatMedia,
  type ChatMediaItem,
} from '../chatMediaGallery';
import { ReticulumImageViewer } from '../ReticulumImageViewer';
import { RETICULUM_INLINE_IMAGE_THRESHOLD_BYTES } from '../reticulumImageRequestGate';
import { albumFileOf, type AlbumFile } from './albumFile';
import { albumRows } from './albums';
import { useChatFile } from './useChatFile';

const ALBUM_WIDTH_PX = 440;
const HIGHEST_SINGLE_PX = 420;
/** One that took longer than this to come waits for another tap. */
const OPENS_BY_ITSELF_MS = 10_000;

/** The width of a picture for its height; a very long one is cut a little. */
const ratioOf = ({ height, width }: AlbumFile): number =>
  width && height ? Math.min(1.9, Math.max(0.65, width / height)) : 1.33;

const formatDuration = (durationMs: number): string => {
  const seconds = Math.max(1, Math.round(durationMs / 1000));
  const parts = [Math.floor(seconds / 60) % 60, seconds % 60];
  const hours = Math.floor(seconds / 3600);
  return (hours ? [hours, ...parts] : parts)
    .map((part, index) => (index ? String(part).padStart(2, '0') : part))
    .join(':');
};

/** The tiny picture that came in the message, until the real one is here. */
export const SoftPreview = ({ url }: { url: string }) => (
  <Box
    alt=""
    component="img"
    draggable={false}
    src={url}
    sx={{
      filter: 'blur(8px)',
      // Larger than its place: the background shines through a blurred edge.
      height: 'calc(100% + 48px)',
      left: '-24px',
      maxWidth: 'none',
      objectFit: 'cover',
      position: 'absolute',
      top: '-24px',
      width: 'calc(100% + 48px)',
    }}
  />
);

/** One picture or video of an album. A tap opens it large, or fetches it. */
const AlbumTile = ({
  file,
  number,
  onOpen,
  total,
}: {
  file: AlbumFile;
  number: number;
  onOpen: (file: AlbumFile) => Promise<boolean>;
  total: number;
}) => {
  const { t } = useTranslation(['group', 'reticulum']);
  const isPicture = file.kind === 'image';
  const small = useChatFile(
    file.small && {
      eventId: file.eventId,
      manifest: file.small,
      scope: file.scope,
    },
    { loadsByItself: true, wantsUrl: true }
  );
  // The small one is enough in an album; alone, a picture is shown sharp.
  const needsWhole =
    isPicture && (total === 1 || !file.small || small.status === 'failed');
  const isBig = file.sizeBytes >= RETICULUM_INLINE_IMAGE_THRESHOLD_BYTES;
  const whole = useChatFile(file, {
    loadsByItself: needsWhole && !isBig,
    wantsUrl: needsWhole,
  });
  const [tappedAt, setTappedAt] = useState(0);
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);

  const open = async () => {
    if (await onOpen(file)) return;
    setTappedAt(Date.now());
    whole.load();
  };

  const isHere = whole.status === 'ready';
  const openRef = useRef(onOpen);
  openRef.current = onOpen;
  useEffect(() => {
    if (!isHere || !tappedAt) return;
    setTappedAt(0);
    if (Date.now() - tappedAt < OPENS_BY_ITSELF_MS) void openRef.current(file);
  }, [file, isHere, tappedAt]);

  const picture = [whole.url, small.url].find(
    (url) => url && url !== brokenUrl
  );
  // Behind a small one the whole picture comes, or doesn't, unnoticed.
  const isQuiet = isPicture && Boolean(small.url) && !tappedAt;
  const isLoading = whole.status === 'loading' && !isQuiet;
  const isAway = whole.status === 'failed' && !isQuiet;
  const waitsForTap = whole.status === 'idle' && !isQuiet;
  const Sign = isAway
    ? RefreshRoundedIcon
    : !isPicture && isHere
      ? PlayArrowRoundedIcon
      : waitsForTap && (!isPicture || isBig)
        ? DownloadRoundedIcon
        : null;
  const badge = [
    file.durationMs ? formatDuration(file.durationMs) : '',
    Sign === DownloadRoundedIcon || (isLoading && isBig)
      ? formatTransferBytes(file.sizeBytes)
      : '',
  ]
    .filter(Boolean)
    .join(' · ');
  const name = t(
    total === 1
      ? 'reticulum:image_viewer.chat_image'
      : isPicture
        ? 'group:chat_files.album_picture'
        : 'group:chat_files.album_video',
    { number, postProcess: 'capitalizeFirstChar', total }
  );
  const KindIcon = isPicture ? ImageRoundedIcon : VideocamRoundedIcon;

  return (
    <ButtonBase
      aria-label={
        isAway
          ? `${name}: ${t('group:message_item.try_again')}`
          : [name, badge].filter(Boolean).join(', ')
      }
      data-chat-file={file.id}
      onClick={() => void open()}
      sx={(theme) => ({
        backgroundColor: isPicture
          ? alpha(theme.palette.text.primary, 0.07)
          : theme.palette.common.black,
        display: 'block',
        height: '100%',
        overflow: 'hidden',
        position: 'relative',
        width: '100%',
        '&.Mui-focusVisible::after': {
          border: `2px solid ${theme.palette.primary.main}`,
          content: '""',
          inset: 0,
          position: 'absolute',
        },
      })}
    >
      {!picture && !file.previewUrl && (
        <KindIcon
          aria-hidden
          sx={(theme) => ({
            color: isPicture
              ? theme.palette.text.secondary
              : alpha(theme.palette.common.white, 0.6),
            fontSize: 28,
            left: 'calc(50% - 14px)',
            opacity: Sign || isLoading ? 0 : 1,
            position: 'absolute',
            top: 'calc(50% - 14px)',
          })}
        />
      )}
      {!picture && file.previewUrl && <SoftPreview url={file.previewUrl} />}
      {picture && (
        <Box
          alt=""
          component="img"
          decoding="async"
          draggable={false}
          onError={() => setBrokenUrl(picture)}
          src={picture}
          sx={{
            height: '100%',
            inset: 0,
            objectFit: 'cover',
            position: 'absolute',
            width: '100%',
          }}
        />
      )}
      {(Sign || isLoading) && (
        <Box
          sx={(theme) => ({
            alignItems: 'center',
            backgroundColor: alpha(theme.palette.common.black, 0.55),
            borderRadius: '50%',
            color: theme.palette.common.white,
            display: 'flex',
            height: 34,
            justifyContent: 'center',
            left: 'calc(50% - 17px)',
            position: 'absolute',
            top: 'calc(50% - 17px)',
            width: 34,
          })}
        >
          {isLoading ? (
            <CircularProgress
              color="inherit"
              size={24}
              thickness={4}
              {...(whole.progress
                ? { value: whole.progress * 100, variant: 'determinate' }
                : {})}
            />
          ) : (
            Sign && <Sign aria-hidden sx={{ fontSize: 22 }} />
          )}
        </Box>
      )}
      {badge && (
        <Box
          aria-hidden
          sx={(theme) => ({
            backgroundColor: alpha(theme.palette.common.black, 0.55),
            borderRadius: '6px',
            bottom: 6,
            color: theme.palette.common.white,
            fontSize: '11px',
            fontVariantNumeric: 'tabular-nums',
            lineHeight: 1.5,
            maxWidth: 'calc(100% - 12px)',
            overflow: 'hidden',
            padding: '1px 6px',
            position: 'absolute',
            right: 6,
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          })}
        >
          {badge}
        </Box>
      )}
    </ButtonBase>
  );
};

type Opened = {
  containerElement: HTMLElement | null;
  gallery: { items: ChatMediaItem[]; index: number } | null;
  file: AlbumFile;
  src: string;
};

/** The pictures and videos of these messages, close together in rows. */
export const ChatAlbum = ({
  alignEnd = false,
  groupId,
  messages,
  myAddress,
}: {
  /** Your own ones stand on the right on a phone. */
  alignEnd?: boolean;
  groupId?: unknown;
  messages: any[];
  myAddress: string;
}) => {
  const albumRef = useRef<HTMLDivElement | null>(null);
  const chatMediaGallery = useContext(ChatMediaGalleryContext);
  const [opened, setOpened] = useState<Opened | null>(null);
  const files = useMemo(
    () =>
      messages.flatMap(
        (message) => albumFileOf(message, { groupId, myAddress }) ?? []
      ),
    [groupId, messages, myAddress]
  );

  /** Shows it large when it is on this device; else says that it isn't. */
  const open = async (file: AlbumFile): Promise<boolean> => {
    const resources = window.reticulumResources;
    const status = await resources?.getStatus?.(file.id).catch(() => null);
    if (!status?.success || !status.complete) return false;
    const result = await resources?.getUrl?.(file.id).catch(() => null);
    if (!result?.success || !result.url) return false;
    const [gallery = null] = [
      chatMediaGallery?.getItems() ?? [],
      collectChatMedia(messages),
    ].flatMap((items) => {
      const index = items.findIndex(
        (item) => item.fileHash === file.id && item.messageKey === file.eventId
      );
      return index >= 0 ? [{ items, index }] : [];
    });
    // Without its place among the others a video can't be played.
    if (!gallery && file.kind === 'video') return true;
    setOpened({
      containerElement:
        albumRef.current?.closest<HTMLElement>(
          '[data-reticulum-chat-root="true"]'
        ) ?? document.body,
      file,
      gallery,
      src: result.url,
    });
    return true;
  };

  const ratios = files.map(ratioOf);
  const isSingle = files.length === 1;
  let next = 0;
  return (
    <>
      <Box
        data-chat-album
        ref={albumRef}
        sx={{
          alignSelf: alignEnd ? 'flex-end' : 'flex-start',
          borderRadius: '10px',
          contain: 'layout paint',
          display: 'flex',
          flexDirection: 'column',
          gap: '3px',
          isolation: 'isolate',
          marginTop: '8px',
          maxWidth: '100%',
          overflow: 'hidden',
          width: isSingle
            ? Math.min(ALBUM_WIDTH_PX, HIGHEST_SINGLE_PX * ratios[0])
            : ALBUM_WIDTH_PX,
        }}
      >
        {albumRows(ratios).map((count) => {
          const from = next;
          next += count;
          const width = ratios
            .slice(from, next)
            .reduce((sum, ratio) => sum + ratio, 0);
          return (
            <Box
              key={from}
              sx={{
                // Never much higher than it is wide.
                aspectRatio: `${isSingle ? width : Math.max(1.2, width)}`,
                display: 'flex',
                gap: '3px',
                width: '100%',
              }}
            >
              {files.slice(from, next).map((file, index) => (
                <Box
                  key={file.eventId || file.id}
                  sx={{
                    // Shares that add up to less than 1 would leave a gap.
                    flex: `${ratios[from + index] * 10} 1 0`,
                    minWidth: 0,
                  }}
                >
                  <AlbumTile
                    file={file}
                    number={from + index + 1}
                    onOpen={open}
                    total={files.length}
                  />
                </Box>
              ))}
            </Box>
          );
        })}
      </Box>
      {opened && (
        <ReticulumImageViewer
          containerElement={opened.containerElement}
          fileName={opened.file.fileName || undefined}
          gallery={opened.gallery}
          mimeType={String(opened.file.manifest.mimeType || '') || undefined}
          onClose={() => setOpened(null)}
          open
          src={opened.src}
        />
      )}
    </>
  );
};
