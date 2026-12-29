import { type ComponentProps, useCallback, useState } from 'react';
import {
  Box,
  Dialog,
  IconButton,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import { useTranslation } from 'react-i18next';
import { BACK_PRIORITY, useAndroidBack } from '../../../../utils/androidBack';
import { useCloseWithGoWindows } from '../../../../utils/closeGoWindows';
import { openFileViewer } from '../../../../utils/fileViewerEvents';
import {
  SAFE_AREA_BOTTOM,
  SAFE_AREA_TOP,
} from '../../../../utils/mobileSafeArea';
import { MobilePanelHeader } from '../../../Mobile/MobilePanelHeader';
import { collectChatMedia } from '../../chatMediaGallery';
import { requestLibraryGifUrl } from '../../gifs/gifMediaCache';
import { ReticulumImageViewer } from '../../ReticulumImageViewer';
import { type ListedChatFile } from './listedChatFile';
import { type ListedItem } from './listedFileItems';
import { ListedFiles, type ListedFilesProps } from './ListedFiles';
import { useMoreMenu } from './useMoreMenu';

type Large = Pick<
  ComponentProps<typeof ReticulumImageViewer>,
  'fileName' | 'gallery' | 'mimeType' | 'src'
>;

/** The address of a picture or video that is on this device; else null. */
async function addressOf(file: ListedChatFile): Promise<string | null> {
  if (file.libraryGif) {
    return requestLibraryGifUrl(file.libraryGif, 12).catch(() => null);
  }
  const resources = window.reticulumResources;
  const status = await resources?.getStatus?.(file.id).catch(() => null);
  if (!status?.success || !status.complete) return null;
  const result = await resources?.getUrl?.(file.id).catch(() => null);
  return result?.success && result.url ? result.url : null;
}

/**
 * The files and links of a chat: the whole screen on a phone, a window
 * elsewhere.
 */
export const ChatFilesDialog = ({
  onClose,
  onOpenQManager,
  onShowInChat,
  ...list
}: Omit<ListedFilesProps, 'onCount' | 'onLeave' | 'onOpenLarge'> & {
  onClose: () => void;
  /** Absent for a chat without files of its own on QDN. */
  onOpenQManager?: () => void;
}) => {
  const { t } = useTranslation(['core', 'group']);
  const theme = useTheme();
  const isNarrow = useMediaQuery(theme.breakpoints.down('md'));
  const [count, setCount] = useState<number | null>(null);
  const [large, setLarge] = useState<Large | null>(null);

  useAndroidBack(
    () => {
      onClose();
      return true;
    },
    { enabled: true, priority: BACK_PRIORITY.dialog }
  );
  useCloseWithGoWindows(true, onClose);

  const openLarge = useCallback(
    async (file: ListedChatFile, messages: Record<string, unknown>[]) => {
      const src = await addressOf(file);
      if (!src) return false;
      const items = collectChatMedia(messages);
      const index = items.findIndex(
        ({ fileHash, gif, messageKey }) =>
          messageKey === file.eventId &&
          (file.libraryGif ? Boolean(gif) : fileHash === file.id)
      );
      // Without its place among the others a video can't be played there.
      if (index < 0 && file.kind === 'video') {
        openFileViewer({
          fileHash: file.id,
          fileName: file.fileName || undefined,
          fileSize: file.sizeBytes || undefined,
          mimeType: file.mimeType || undefined,
        });
        return true;
      }
      setLarge({
        fileName: file.fileName || undefined,
        gallery: index < 0 ? null : { index, items },
        mimeType: file.mimeType || undefined,
        src,
      });
      return true;
    },
    []
  );
  const showInChat = useCallback(
    (item: ListedItem) => {
      onClose();
      onShowInChat(item);
    },
    [onClose, onShowInChat]
  );
  const { menu } = useMoreMenu(
    onOpenQManager
      ? [
          {
            icon: <FolderRoundedIcon fontSize="small" />,
            label: t('group:chat_files.list.open_q_manager'),
            run: () => {
              onClose();
              onOpenQManager();
            },
          },
        ]
      : [],
    t('group:chat_files.list.more')
  );
  const title = (
    <>
      {t('group:chat_files.list.title')}{' '}
      {count !== null && (
        <Box component="span" sx={{ color: 'text.secondary', ml: 0.5 }}>
          {count}
        </Box>
      )}
    </>
  );

  return (
    <>
      <Dialog
        aria-label={t('group:chat_files.list.title')}
        // The keys belong to the picture while one is shown over the list.
        disableEnforceFocus={large !== null}
        disableEscapeKeyDown={large !== null}
        fullScreen={isNarrow}
        fullWidth
        maxWidth="md"
        onClose={onClose}
        open
        slotProps={{
          paper: {
            sx: {
              backgroundColor: 'background.paper',
              backgroundImage: 'none',
              // The whole screen starts under the bars of the phone.
              ...(isNarrow
                ? { pb: SAFE_AREA_BOTTOM, pt: SAFE_AREA_TOP }
                : { height: 'min(820px, calc(100vh - 48px))' }),
            },
          },
        }}
      >
        {isNarrow ? (
          <MobilePanelHeader
            actions={menu}
            icon={<FolderRoundedIcon />}
            onClose={onClose}
            title={title}
          />
        ) : (
          <Box
            sx={{
              alignItems: 'center',
              display: 'flex',
              flexShrink: 0,
              pl: 2,
              pr: 1,
              pt: 1,
            }}
          >
            <Typography
              component="h2"
              sx={{ flex: 1, fontSize: 17, fontWeight: 700 }}
            >
              {title}
            </Typography>
            {menu}
            <IconButton
              aria-label={t('core:action.close', {
                postProcess: 'capitalizeFirstChar',
              })}
              onClick={onClose}
            >
              <CloseRoundedIcon />
            </IconButton>
          </Box>
        )}
        <ListedFiles
          {...list}
          onCount={setCount}
          onLeave={onClose}
          onOpenLarge={openLarge}
          onShowInChat={showInChat}
        />
      </Dialog>
      {large && (
        <ReticulumImageViewer
          {...large}
          containerElement={document.body}
          onClose={() => setLarge(null)}
          open
        />
      )}
    </>
  );
};
