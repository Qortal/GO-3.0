import {
  type KeyboardEvent,
  type SyntheticEvent,
  useEffect,
  useState,
} from 'react';
import {
  closestCenter,
  DndContext,
  type DragEndEvent,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import {
  arrayMove,
  horizontalListSortingStrategy,
  rectSortingStrategy,
  SortableContext,
  useSortable,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  alpha,
  Box,
  Button,
  ButtonBase,
  LinearProgress,
  Typography,
} from '@mui/material';
import { type Theme } from '@mui/material/styles';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import DescriptionRoundedIcon from '@mui/icons-material/DescriptionRounded';
import GraphicEqRoundedIcon from '@mui/icons-material/GraphicEqRounded';
import ImageRoundedIcon from '@mui/icons-material/ImageRounded';
import InsertDriveFileRoundedIcon from '@mui/icons-material/InsertDriveFileRounded';
import MovieRoundedIcon from '@mui/icons-material/MovieRounded';
import PictureAsPdfRoundedIcon from '@mui/icons-material/PictureAsPdfRounded';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import { useTranslation } from 'react-i18next';
import { filePreviewAddress } from '../../../../electron/src/reticulum-chat-file-preview';
import { formatTransferBytes } from '../../../utils/qdnDownloadNotifications';
import { SECTION_SWIPE_IGNORE_ATTR } from '../../Mobile/sectionSwipe/sectionSwipe';
import { useComposerTouchChrome } from '../ComposerDismissButton';
import { FileNameWithExtension } from '../FileNameWithExtension';
import { formatDuration } from './formatDuration';
import {
  isBeingSent,
  restartWaitingFile,
  takeOutWaitingFile,
  useWaitingFileStatus,
  type WaitingChatFile,
  type WaitingFileStatus,
} from './waitingFiles';
import { wordsSx } from './wordsButton';

const TILE_HEIGHT = 68;
/** A finger that rests this long on a tile takes it along; a shorter one
 *  moves the row. */
const HOLD_TO_MOVE_MS = 220;
/** Drawing a larger one only for a tile would slow a weak device down. */
const LARGEST_DRAWN = 5_000_000;

const nothingToSay = () => undefined;
/** dnd-kit says these in English; a tile's own label says what is needed. */
const QUIET = {
  announcements: {
    onDragCancel: nothingToSay,
    onDragEnd: nothingToSay,
    onDragOver: nothingToSay,
    onDragStart: nothingToSay,
  },
  screenReaderInstructions: { draggable: '' },
};

/** What lies on a picture, in either theme: light on dark glass. */
const onPictureSx = (theme: Theme, opacity = 0.62) => ({
  backgroundColor: alpha(theme.palette.common.black, opacity),
  color: theme.palette.common.white,
});

/** What a waiting file looks like, as soon as there is something to see. */
const useTilePicture = (
  { source }: WaitingChatFile,
  { look }: WaitingFileStatus
): string | null => {
  const [url, setUrl] = useState<string | null>(null);
  const small = look?.small?.base64;
  const drawsItself =
    look !== null &&
    !small &&
    Boolean(look.preview) &&
    source.type.startsWith('image/') &&
    source.size <= LARGEST_DRAWN;
  useEffect(() => {
    if (!drawsItself) return undefined;
    const made = URL.createObjectURL(source);
    setUrl(made);
    return () => {
      URL.revokeObjectURL(made);
      setUrl(null);
    };
  }, [drawsItself, source]);
  if (small) return `data:image/webp;base64,${small}`;
  return url ?? filePreviewAddress(look);
};

const TileIcon = ({ type }: { type: string }) => {
  if (type.startsWith('image/')) return <ImageRoundedIcon />;
  if (type.startsWith('video/')) return <MovieRoundedIcon />;
  if (type.startsWith('audio/')) return <GraphicEqRoundedIcon />;
  if (type === 'application/pdf') return <PictureAsPdfRoundedIcon />;
  if (/^text\/|word|document|sheet|present/.test(type)) {
    return <DescriptionRoundedIcon />;
  }
  return <InsertDriveFileRoundedIcon />;
};

/** A small round button on a tile; a finger has more room than it shows. */
const RoundButton = ({
  children,
  isInMiddle = false,
  isTouch,
  keepFocus,
  label,
  onClick,
}: {
  children: React.ReactNode;
  isInMiddle?: boolean;
  isTouch: boolean;
  keepFocus?: (event: SyntheticEvent) => void;
  label: string;
  onClick: () => void;
}) => {
  const size = isInMiddle ? 32 : isTouch ? 24 : 20;
  const inset = isInMiddle ? '50%' : '4px';
  return (
    <ButtonBase
      aria-label={label}
      onClick={onClick}
      onMouseDown={(event) => {
        // Not the beginning of a drag, and the keyboard stays.
        event.stopPropagation();
        keepFocus?.(event);
      }}
      onTouchStart={(event) => event.stopPropagation()}
      title={label}
      sx={(theme) => ({
        ...onPictureSx(theme, 0.7),
        borderRadius: '50%',
        height: size,
        overflow: 'visible',
        position: 'absolute',
        top: inset,
        width: size,
        zIndex: 1,
        ...(isInMiddle
          ? { left: '50%', transform: 'translate(-50%, -50%)' }
          : { right: inset }),
        '&::after': isTouch
          ? { content: '""', inset: '-8px', position: 'absolute' }
          : {},
        '&:hover, &:focus-visible': {
          backgroundColor: theme.palette.common.black,
        },
        '&:focus-visible': {
          outline: `2px solid ${theme.palette.primary.main}`,
        },
      })}
    >
      {children}
    </ButtonBase>
  );
};

const Tile = ({
  canMove,
  count,
  file,
  isTouch,
  keepFocus,
  onMove,
  onTakeOut,
  onTryAgain,
  place,
}: {
  canMove: boolean;
  count: number;
  file: WaitingChatFile;
  isTouch: boolean;
  keepFocus?: (event: SyntheticEvent) => void;
  onMove: (step: -1 | 1) => void;
  onTakeOut: () => void;
  onTryAgain: () => void;
  place: number;
}) => {
  const { t } = useTranslation(['core', 'group']);
  const status = useWaitingFileStatus(file);
  const picture = useTilePicture(file, status);
  const { isDragging, listeners, setNodeRef, transform, transition } =
    useSortable({ disabled: !canMove || count < 2, id: file.id });
  const { name, size, type } = file.source;
  // A video is a tile until it turns out that nothing of it can be shown.
  const isVideo =
    type.startsWith('video/') && (Boolean(picture) || !status.look);
  const isShown = file.isImage || isVideo;
  const isSending = isBeingSent(file);
  const hasFailed = status.state === 'failed';
  const takeOutLabel = isSending
    ? t('group:chat_files.tray.cancel', { fileName: name })
    : t('group:chat_files.tray.take_out', { fileName: name });
  const tryAgain = (
    <RoundButton
      isInMiddle
      isTouch={isTouch}
      keepFocus={keepFocus}
      label={t('group:message_item.try_again')}
      onClick={onTryAgain}
    >
      <RefreshRoundedIcon sx={{ fontSize: 20 }} />
    </RoundButton>
  );

  const onKeyDown = (event: KeyboardEvent) => {
    if (event.target !== event.currentTarget || !canMove) return;
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    onMove(event.key === 'ArrowLeft' ? -1 : 1);
  };

  const line = hasFailed
    ? status.error
    : status.state === 'preparing'
      ? t('group:chat_files.tray.preparing')
      : isSending
        ? t('group:chat_files.tray.sending')
        : formatTransferBytes(size);

  return (
    <Box
      aria-label={
        canMove && count > 1
          ? t('group:chat_files.tray.place', { count, fileName: name, place })
          : name
      }
      data-waiting-file={file.id}
      data-waiting-state={status.state}
      onKeyDown={onKeyDown}
      ref={setNodeRef}
      role="listitem"
      tabIndex={isTouch ? undefined : 0}
      title={hasFailed ? (status.error ?? undefined) : name}
      {...listeners}
      sx={(theme) => ({
        backgroundColor: alpha(theme.palette.text.primary, 0.05),
        border: `1px solid ${
          hasFailed
            ? theme.palette.error.main
            : alpha(theme.palette.text.primary, 0.13)
        }`,
        borderRadius: '10px',
        boxSizing: 'border-box',
        cursor: canMove && count > 1 ? 'grab' : 'default',
        flexShrink: 0,
        height: TILE_HEIGHT,
        opacity: isDragging ? 0.75 : 1,
        overflow: 'hidden',
        position: 'relative',
        touchAction: 'manipulation',
        userSelect: 'none',
        WebkitTouchCallout: 'none',
        zIndex: isDragging ? 1 : 'auto',
        '&:focus-visible': {
          outline: `2px solid ${theme.palette.primary.main}`,
          outlineOffset: '1px',
        },
        ...(isShown
          ? { width: isTouch ? 80 : 96 }
          : {
              alignItems: 'center',
              display: 'flex',
              gap: '10px',
              maxWidth: '100%',
              padding: isTouch ? '0 36px 0 10px' : '0 30px 0 10px',
              width: isTouch ? 210 : 230,
            }),
      })}
      style={{ transform: CSS.Translate.toString(transform), transition }}
    >
      {status.state !== 'going' && (
        <RoundButton
          isTouch={isTouch}
          keepFocus={keepFocus}
          label={takeOutLabel}
          onClick={onTakeOut}
        >
          <CloseRoundedIcon sx={{ fontSize: isTouch ? 16 : 14 }} />
        </RoundButton>
      )}
      {isShown ? (
        <>
          {picture ? (
            <Box
              alt=""
              component="img"
              draggable={false}
              src={picture}
              sx={{
                display: 'block',
                height: '100%',
                objectFit: 'cover',
                width: '100%',
              }}
            />
          ) : (
            <Box
              sx={{
                alignItems: 'center',
                color: 'text.secondary',
                display: 'flex',
                height: '100%',
                justifyContent: 'center',
              }}
            >
              <TileIcon type={type} />
            </Box>
          )}
          {hasFailed && (
            <Box
              sx={(theme) => ({
                ...onPictureSx(theme),
                bottom: 0,
                fontSize: '11px',
                fontWeight: 600,
                left: 0,
                lineHeight: '14px',
                overflow: 'hidden',
                padding: '1px 6px',
                position: 'absolute',
                right: 0,
                textAlign: 'center',
                textOverflow: 'ellipsis',
                whiteSpace: 'nowrap',
              })}
            >
              {line}
            </Box>
          )}
          {isVideo && picture && !isSending && !hasFailed && (
            <Box
              aria-hidden
              sx={(theme) => ({
                ...onPictureSx(theme),
                alignItems: 'center',
                borderRadius: '6px',
                bottom: 4,
                display: 'flex',
                fontSize: '11px',
                fontVariantNumeric: 'tabular-nums',
                fontWeight: 600,
                gap: '2px',
                lineHeight: '14px',
                padding: '1px 6px 1px 3px',
                position: 'absolute',
                right: 4,
              })}
            >
              <PlayArrowRoundedIcon sx={{ fontSize: 13 }} />
              {status.look?.durationMs
                ? formatDuration(status.look.durationMs)
                : null}
            </Box>
          )}
          {hasFailed && tryAgain}
        </>
      ) : (
        <>
          <Box
            sx={(theme) => ({
              alignItems: 'center',
              backgroundColor: alpha(theme.palette.primary.main, 0.14),
              borderRadius: '9px',
              color: 'primary.main',
              display: 'flex',
              flexShrink: 0,
              height: 44,
              justifyContent: 'center',
              overflow: 'hidden',
              position: 'relative',
              width: 44,
            })}
          >
            {picture ? (
              <Box
                alt=""
                component="img"
                draggable={false}
                src={picture}
                sx={{ height: '100%', objectFit: 'cover', width: '100%' }}
              />
            ) : (
              <TileIcon type={type} />
            )}
            {hasFailed && tryAgain}
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography
              component="div"
              sx={{ fontSize: '13px', fontWeight: 600 }}
            >
              <FileNameWithExtension fallback={name} name={name} />
            </Typography>
            <Typography
              noWrap
              sx={{
                color: hasFailed ? 'error.main' : 'text.secondary',
                fontSize: '12px',
              }}
            >
              {line}
            </Typography>
          </Box>
        </>
      )}
      {(isSending || status.state === 'preparing') && (
        <LinearProgress
          aria-label={line ?? undefined}
          sx={{
            bottom: 0,
            height: 4,
            left: 0,
            position: 'absolute',
            right: 0,
          }}
        />
      )}
    </Box>
  );
};

/** The files that wait above the text until the message is sent. */
export const ChatFileTray = ({
  files,
  isForEdit = false,
  isSending,
  keepFocus,
  onChange,
  onSendAgain,
}: {
  files: WaitingChatFile[];
  /** An edit only takes a picture, so there is no choice. */
  isForEdit?: boolean;
  isSending: boolean;
  /** Stops a tap from taking the keyboard away from the message. */
  keepFocus?: (event: SyntheticEvent) => void;
  onChange: (change: (files: WaitingChatFile[]) => WaitingChatFile[]) => void;
  onSendAgain: () => void;
}) => {
  const { t } = useTranslation(['core', 'group']);
  const isTouch = useComposerTouchChrome();
  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 5 } }),
    useSensor(TouchSensor, {
      activationConstraint: { delay: HOLD_TO_MOVE_MS, tolerance: 8 },
    })
  );
  if (!files.length) return null;
  const pictures = files.filter((file) => file.canBePicture);
  const goAsPictures = pictures.some((file) => file.isImage);

  const move = (from: number, to: number) =>
    onChange((current) =>
      from < 0 || to < 0 || to >= current.length
        ? current
        : arrayMove(current, from, to)
    );

  const switchPictures = () => {
    for (const file of pictures) {
      if (file.isImage !== goAsPictures || isBeingSent(file)) continue;
      restartWaitingFile(file, { isImage: !goAsPictures });
    }
    onChange((current) => [...current]);
  };

  return (
    <Box sx={{ minWidth: 0, width: '100%' }}>
      <DndContext
        accessibility={QUIET}
        collisionDetection={closestCenter}
        onDragEnd={({ active, over }: DragEndEvent) => {
          if (!over || active.id === over.id) return;
          move(
            files.findIndex((file) => file.id === active.id),
            files.findIndex((file) => file.id === over.id)
          );
        }}
        sensors={sensors}
      >
        <SortableContext
          items={files.map((file) => file.id)}
          strategy={
            isTouch ? horizontalListSortingStrategy : rectSortingStrategy
          }
        >
          <Box
            {...{ [SECTION_SWIPE_IGNORE_ATTR]: '' }}
            aria-label={t('group:chat_files.tray.label')}
            data-chat-file-tray
            role="list"
            sx={{
              display: 'flex',
              gap: '8px',
              padding: '2px',
              ...(isTouch
                ? // One row, however many: the keyboard leaves little room.
                  {
                    overflowX: 'auto',
                    overscrollBehaviorX: 'contain',
                    scrollbarWidth: 'none',
                    '&::-webkit-scrollbar': { display: 'none' },
                  }
                : {
                    flexWrap: 'wrap',
                    maxHeight: TILE_HEIGHT * 2.5,
                    overflowY: 'auto',
                  }),
            }}
          >
            {files.map((file, index) => (
              <Tile
                canMove={!isSending}
                count={files.length}
                file={file}
                isTouch={isTouch}
                keepFocus={keepFocus}
                key={file.id}
                onMove={(step) => move(index, index + step)}
                onTakeOut={() => {
                  takeOutWaitingFile(file);
                  onChange((current) => current.filter((one) => one !== file));
                }}
                onTryAgain={() => {
                  if (file.status.wasSent) onSendAgain();
                  else restartWaitingFile(file);
                }}
                place={index + 1}
              />
            ))}
          </Box>
        </SortableContext>
      </DndContext>
      {pictures.length > 0 && !isForEdit && (
        <Button
          disabled={isSending}
          onClick={switchPictures}
          onMouseDown={keepFocus}
          size="small"
          sx={[
            wordsSx,
            {
              borderRadius: '8px',
              fontSize: '12px',
              minHeight: isTouch ? 36 : undefined,
              padding: '2px 8px',
            },
          ]}
        >
          {goAsPictures
            ? t('group:chat_files.tray.as_files')
            : t('group:chat_files.tray.as_pictures')}
        </Button>
      )}
    </Box>
  );
};
