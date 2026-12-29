import {
  type ReactNode,
  useEffect,
  useLayoutEffect,
  useMemo,
  useState,
} from 'react';
import { alpha, Avatar, Box, ButtonBase, LinearProgress } from '@mui/material';
import { type Theme } from '@mui/material/styles';
import AppsRoundedIcon from '@mui/icons-material/AppsRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import DownloadRoundedIcon from '@mui/icons-material/DownloadRounded';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import GroupsRoundedIcon from '@mui/icons-material/GroupsRounded';
import LanguageRoundedIcon from '@mui/icons-material/LanguageRounded';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useTranslation } from 'react-i18next';
import { executeEvent } from '../../../../utils/events';
import { openFileViewer } from '../../../../utils/fileViewerEvents';
import {
  getBaseApiReact,
  getBaseApiReactForAvatar,
} from '../../../../utils/globalApi';
import { formatTransferBytes } from '../../../../utils/qdnDownloadNotifications';
import { openTextLink } from '../../../../utils/qortalLink/openQortalLink';
import { ChatFileIcon } from '../../ChatFileIcon';
import { FileNameWithExtension } from '../../FileNameWithExtension';
import { GifImage } from '../../gifs/GifImage';
import {
  parseReticulumQAppLinks,
  useReticulumQAppPreview,
} from '../../ReticulumQAppLinkPreview';
import { type AlbumFile } from '../albumFile';
import { PictureTile } from '../ChatAlbum';
import { useChatFile } from '../useChatFile';
import { useOpenOnceHere } from '../useOpenOnceHere';
import { type ListedChatFile } from './listedChatFile';
import {
  type ListedFile,
  type ListedItem,
  type ListedKind,
  type ListedLink,
  listedRows,
  tilesInRow,
} from './listedFileItems';
import { monthText, shortTimeText } from './listedTimes';
import { type MoreMenuItem, useMoreMenu } from './useMoreMenu';

/** What the rows need to know about the chat around them. */
export type ListedAbout = {
  channelNameOf: (channelId: string) => string;
  nameOf: (address: string) => string;
  /** False while the list waits behind the chat: nothing opens by itself. */
  isShown: boolean;
  /** Closes the list, for what opens in another part of GO. */
  leave: () => void;
  /** Shows a picture or video large; tells whether it is on this device. */
  openLarge: (file: ListedChatFile) => Promise<boolean>;
  /** Absent for a message the chat can't go to. */
  showInChat: (item: ListedItem) => (() => void) | undefined;
};

/** What only flies past is neither read nor fetched. */
const STAYS_AFTER_MS = 120;
const useStays = (): boolean => {
  const [stays, setStays] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setStays(true), STAYS_AFTER_MS);
    return () => clearTimeout(timer);
  }, []);
  return stays;
};
const GAP = 4;
const oneLine = {
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

const faceSx = (theme: Theme) => ({
  alignItems: 'center',
  backgroundColor: alpha(theme.palette.text.primary, 0.08),
  borderRadius: '9px',
  color: 'text.secondary',
  display: 'flex',
  flexShrink: 0,
  height: 44,
  justifyContent: 'center',
  overflow: 'hidden',
  position: 'relative',
  width: 44,
});

const useShowInChat = (
  item: ListedItem,
  { showInChat }: ListedAbout
): MoreMenuItem[] => {
  const { t } = useTranslation(['group']);
  const show = showInChat(item);
  return show
    ? [
        {
          icon: <ForumRoundedIcon fontSize="small" />,
          label: t('group:chat_files.list.show_in_chat'),
          run: show,
        },
      ]
    : [];
};

/** "27 Dec · Otter · #general": what is cut off is the channel. */
const SentLine = ({
  about: { channelNameOf, nameOf },
  item,
}: {
  about: ListedAbout;
  item: ListedItem;
}) => {
  const { i18n } = useTranslation();
  const channel = channelNameOf(item.channelId);
  return (
    <Box
      component="span"
      sx={{ ...oneLine, color: 'text.secondary', display: 'block' }}
    >
      {[
        shortTimeText(item.sentAt, i18n.language),
        nameOf(item.authorAddress),
        channel && `#${channel}`,
      ]
        .filter(Boolean)
        .join(' · ')}
    </Box>
  );
};

const Row = ({
  children,
  face,
  label,
  menuItems,
  menuLabel,
  onClick,
}: {
  children: ReactNode;
  face: ReactNode;
  label: string;
  menuItems: MoreMenuItem[];
  menuLabel: string;
  onClick: () => void;
}) => {
  const { menu, onContextMenu } = useMoreMenu(menuItems, menuLabel);
  return (
    <Box sx={{ alignItems: 'center', display: 'flex' }}>
      <ButtonBase
        aria-label={label}
        focusRipple
        onClick={onClick}
        onContextMenu={onContextMenu}
        sx={{
          borderRadius: '10px',
          flex: 1,
          // A button has letters of its own otherwise.
          fontFamily: 'inherit',
          fontSize: '12.5px',
          gap: '12px',
          justifyContent: 'flex-start',
          lineHeight: '18px',
          minWidth: 0,
          padding: '8px 2px 8px 8px',
          textAlign: 'start',
        }}
      >
        {face}
        <Box component="span" sx={{ display: 'block', flex: 1, minWidth: 0 }}>
          {children}
        </Box>
      </ButtonBase>
      {menu}
    </Box>
  );
};

const titleSx = {
  ...oneLine,
  display: 'block',
  fontSize: '14px',
  fontWeight: 700,
  lineHeight: '20px',
} as const;

/** The small picture of a file, or the sign for what it is. */
const FileFace = ({
  file,
  isHere,
}: {
  file: ListedChatFile;
  isHere: boolean;
}) => {
  const stays = useStays();
  const small = useChatFile(
    file.small && {
      eventId: file.eventId,
      manifest: file.small,
      scope: file.scope,
    },
    { loadsByItself: stays, wantsUrl: true }
  );
  const [brokenUrl, setBrokenUrl] = useState<string | null>(null);
  const picture = [small.url, file.previewUrl].find(
    (url) => url && url !== brokenUrl
  );
  return (
    <Box aria-hidden component="span" sx={faceSx}>
      {picture ? (
        <Box
          alt=""
          component="img"
          draggable={false}
          onError={() => setBrokenUrl(picture)}
          src={picture}
          sx={{ height: '100%', objectFit: 'cover', width: '100%' }}
        />
      ) : file.isSealed ? (
        <LockRoundedIcon />
      ) : (
        <ChatFileIcon fileName={file.fileName} mimeType={file.mimeType} />
      )}
      {!isHere && !file.isSealed && (
        <Box
          component="span"
          sx={(theme) => ({
            backgroundColor: alpha(theme.palette.common.black, 0.55),
            borderTopLeftRadius: '7px',
            bottom: 0,
            color: theme.palette.common.white,
            display: 'flex',
            position: 'absolute',
            right: 0,
          })}
        >
          <DownloadRoundedIcon sx={{ fontSize: 15 }} />
        </Box>
      )}
    </Box>
  );
};

/** A file or a sound: a tap fetches it, and opens it once it is here. */
const FileRow = ({ about, item }: { about: ListedAbout; item: ListedFile }) => {
  const { t } = useTranslation(['core', 'group']);
  const { file } = item;
  const { load, progress, status } = useChatFile(file.isSealed ? null : file, {
    loadsByItself: false,
    wantsUrl: false,
  });
  const isHere = status === 'ready';
  const isLoading = status === 'loading';
  const hasFailed = status === 'failed';
  const fallback = t('group:message_item.file_attachment');
  const name = file.fileName || fallback;
  const size = formatTransferBytes(file.sizeBytes);
  const menuItems = useShowInChat(item, about);
  const open = () =>
    openFileViewer({
      fileHash: file.id,
      fileName: file.fileName || undefined,
      fileSize: file.sizeBytes || undefined,
      mimeType: file.mimeType || undefined,
    });
  const { wait } = useOpenOnceHere(isHere, () => about.isShown && open());
  const act = () => {
    // Only its own message has the key to it.
    if (file.isSealed) menuItems[0]?.run();
    else if (isHere) open();
    else if (!isLoading) {
      wait();
      load();
    }
  };
  return (
    <Row
      face={<FileFace file={file} isHere={isHere} />}
      label={
        isHere || file.isSealed
          ? `${t('core:action.open', { postProcess: 'capitalizeFirstChar' })}: ${name}`
          : t('group:chat_files.download', { fileName: name, size })
      }
      menuItems={menuItems}
      menuLabel={t('group:chat_files.more', { fileName: name })}
      onClick={act}
    >
      <FileNameWithExtension
        fallback={fallback}
        name={file.fileName}
        sx={{ fontSize: '14px', fontWeight: 700, lineHeight: '20px' }}
      />
      <Box
        aria-live={hasFailed ? 'polite' : undefined}
        component="span"
        sx={{
          ...oneLine,
          color: hasFailed ? 'error.main' : 'text.secondary',
          display: 'block',
          fontVariantNumeric: 'tabular-nums',
        }}
      >
        {hasFailed
          ? `${t('group:message_item.file_unavailable')} · ${t('group:message_item.try_again')}`
          : isLoading && progress
            ? `${formatTransferBytes(progress * file.sizeBytes)} / ${size}`
            : size}
      </Box>
      {isLoading ? (
        <LinearProgress
          aria-hidden
          sx={{ borderRadius: '2px', height: 3, my: '7.5px' }}
          {...(progress
            ? { value: progress * 100, variant: 'determinate' as const }
            : {})}
        />
      ) : (
        <SentLine about={about} item={item} />
      )}
    </Row>
  );
};

/** Only from the reader's own node, or out of the page itself. */
const isOwnPicture = (url: string | undefined): url is string =>
  Boolean(url) &&
  (/^data:image\//i.test(url) || url.startsWith(`${getBaseApiReact()}/`));

const LinkRow = ({ about, item }: { about: ListedAbout; item: ListedLink }) => {
  const { t } = useTranslation(['core', 'group']);
  const { link } = item;
  const first = useShowInChat(item, about);
  const page = useMemo(
    () =>
      link.kind === 'app'
        ? (parseReticulumQAppLinks(link.url)[0] ?? null)
        : null,
    [link]
  );
  const stays = useStays();
  const { data } = useReticulumQAppPreview(stays ? page : null);
  const address = `${link.place}${
    link.path && !link.path.startsWith('/') && link.kind === 'app' ? '/' : ''
  }${link.path}`;
  const title =
    link.text ||
    data?.title ||
    data?.body ||
    (link.kind === 'group' ? t('group:chat_files.list.group_link') : address);
  const picture = isOwnPicture(data?.thumbnail)
    ? data.thumbnail
    : link.kind === 'app' && stays
      ? `${getBaseApiReactForAvatar()}/arbitrary/THUMBNAIL/${encodeURIComponent(link.place)}/qortal_avatar?async=true`
      : undefined;
  const copy = async () => {
    let type: 'success' | 'error' = 'success';
    try {
      await navigator.clipboard.writeText(link.url);
    } catch {
      type = 'error';
    }
    executeEvent('openGlobalSnackBar', {
      message: t(
        type === 'success'
          ? 'core:message.generic.link_copied'
          : 'core:tabs_home.copy_failed',
        { postProcess: 'capitalizeFirstChar' }
      ),
      type,
    });
  };
  return (
    <Row
      face={
        <Avatar
          alt=""
          component="span"
          src={picture}
          sx={(theme) => ({ ...faceSx(theme), borderRadius: '9px' })}
          variant="rounded"
        >
          {link.kind === 'web' ? (
            <LanguageRoundedIcon />
          ) : link.kind === 'app' ? (
            <AppsRoundedIcon />
          ) : (
            <GroupsRoundedIcon />
          )}
        </Avatar>
      }
      label={`${t('core:action.open', { postProcess: 'capitalizeFirstChar' })}: ${title}, ${link.place}`}
      menuItems={[
        ...first,
        {
          icon: <ContentCopyRoundedIcon fontSize="small" />,
          label: t('core:action.copy_link', {
            postProcess: 'capitalizeFirstChar',
          }),
          run: () => void copy(),
        },
      ]}
      menuLabel={t('group:chat_files.more', { fileName: title })}
      onClick={() => {
        // It opens in another part of GO, which this list would cover.
        if (link.kind !== 'web') about.leave();
        void openTextLink(link.url);
      }}
    >
      <Box component="span" sx={titleSx} title={title}>
        {title}
      </Box>
      <Box
        component="span"
        sx={{ ...oneLine, color: 'text.secondary', display: 'block' }}
        title={link.url}
      >
        {/* Always where it leads, and never the same words twice. */}
        {title !== address
          ? address || link.url
          : address === link.place
            ? link.url
            : link.place}
      </Box>
      <SentLine about={about} item={item} />
    </Row>
  );
};

/** A picture, a video or a GIF. */
const Tile = ({ about, item }: { about: ListedAbout; item: ListedFile }) => {
  const { i18n, t } = useTranslation(['group', 'reticulum']);
  const { file } = item;
  const stays = useStays();
  const name = [
    file.fileName ||
      (file.isGif
        ? 'GIF'
        : t('reticulum:image_viewer.chat_image', {
            postProcess: 'capitalizeFirstChar',
          })),
    about.nameOf(item.authorAddress),
    shortTimeText(item.sentAt, i18n.language),
  ].join(', ');
  const { menu, onContextMenu } = useMoreMenu(
    useShowInChat(item, about),
    t('group:chat_files.more', { fileName: name }),
    (theme) => ({
      backgroundColor: alpha(theme.palette.common.black, 0.45),
      color: theme.palette.common.white,
      height: 28,
      position: 'absolute',
      right: 4,
      top: 4,
      width: 28,
      // A finger needs more room than the eye.
      '&::after': { content: '""', inset: -8, position: 'absolute' },
      '&:hover': { backgroundColor: alpha(theme.palette.common.black, 0.65) },
      '& .MuiSvgIcon-root': { fontSize: 18 },
    })
  );
  return (
    <Box
      onContextMenu={onContextMenu}
      sx={(theme) => ({
        aspectRatio: '1',
        backgroundColor: alpha(theme.palette.text.primary, 0.07),
        borderRadius: '6px',
        minWidth: 0,
        overflow: 'hidden',
        position: 'relative',
      })}
    >
      {stays &&
        (file.libraryGif ? (
          <ButtonBase
            aria-label={name}
            onClick={() => void about.openLarge(file)}
            sx={{ display: 'block', height: '100%', width: '100%' }}
          >
            <GifImage eager fill gif={file.libraryGif} />
          </ButtonBase>
        ) : (
          <PictureTile<ListedChatFile & AlbumFile>
            file={file as ListedChatFile & AlbumFile}
            name={name}
            onOpen={about.openLarge}
          />
        ))}
      {menu}
    </Box>
  );
};

const ESTIMATE: Record<ListedKind, number> = {
  files: 72,
  gifs: 120,
  links: 72,
  media: 120,
  sound: 72,
};

/** The items under their months; only what is on the screen is drawn. */
export const ListedFilesRows = ({
  about,
  items,
  kind,
  scroller,
}: {
  about: ListedAbout;
  items: ListedItem[];
  kind: ListedKind;
  /** The box that these rows scroll in. */
  scroller: HTMLElement;
}) => {
  const { i18n } = useTranslation();
  const [width, setWidth] = useState(0);
  useLayoutEffect(() => {
    const measure = () => setWidth(scroller.clientWidth);
    measure();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(measure);
    observer.observe(scroller);
    return () => observer.disconnect();
  }, [scroller]);
  const isGrid = kind === 'media' || kind === 'gifs';
  const perRow = isGrid ? tilesInRow(width) : 1;
  const rows = useMemo(() => listedRows(items, perRow), [items, perRow]);
  const tile = width
    ? (width - 16 - GAP * (perRow - 1)) / perRow + GAP
    : ESTIMATE[kind];
  const virtualizer = useVirtualizer({
    count: rows.length,
    estimateSize: (index) =>
      rows[index].type === 'month' ? 36 : isGrid ? tile : ESTIMATE[kind],
    getItemKey: (index) => rows[index].key,
    getScrollElement: () => scroller,
    overscan: 6,
  });
  // The heights of a grid follow from its width.
  useEffect(() => {
    virtualizer.measure();
  }, [tile, virtualizer]);

  return (
    <Box
      role="list"
      sx={{ height: virtualizer.getTotalSize(), position: 'relative' }}
    >
      {virtualizer.getVirtualItems().map(({ index, key, start }) => {
        const row = rows[index];
        return (
          <Box
            data-index={index}
            key={key}
            ref={virtualizer.measureElement}
            role={row.type === 'month' ? 'presentation' : 'listitem'}
            sx={{
              left: 0,
              position: 'absolute',
              px: '8px',
              top: 0,
              transform: `translateY(${start}px)`,
              width: '100%',
            }}
          >
            {row.type === 'month' ? (
              <Box
                component="h3"
                sx={{
                  color: 'text.secondary',
                  fontSize: '13px',
                  fontWeight: 700,
                  lineHeight: '18px',
                  margin: 0,
                  padding: '12px 4px 6px',
                  '&::first-letter': { textTransform: 'uppercase' },
                }}
              >
                {monthText(row.at, i18n.language)}
              </Box>
            ) : isGrid ? (
              <Box
                sx={{
                  display: 'grid',
                  gap: `${GAP}px`,
                  gridTemplateColumns: `repeat(${perRow}, minmax(0, 1fr))`,
                  pb: `${GAP}px`,
                }}
              >
                {row.items.map(
                  (item) =>
                    item.type === 'file' && (
                      <Tile about={about} item={item} key={item.key} />
                    )
                )}
              </Box>
            ) : (
              row.items.map((item) =>
                item.type === 'link' ? (
                  <LinkRow about={about} item={item} key={item.key} />
                ) : (
                  <FileRow about={about} item={item} key={item.key} />
                )
              )
            )}
          </Box>
        );
      })}
    </Box>
  );
};
