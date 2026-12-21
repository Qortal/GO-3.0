import { useState } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogTitle,
  IconButton,
  Typography,
} from '@mui/material';
import CloudDownloadOutlinedIcon from '@mui/icons-material/CloudDownloadOutlined';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import {
  isUsingImportExportSettingsAtom,
  userInfoAtom,
} from '../../../atoms/global';
import { savedAppsStateAtom } from '../../Apps/AppsLauncher/savedAppsSync';
import { useRestoreSettingsFromQdn } from '../../Save/useRestoreSettingsFromQdn';
import { BACK_PRIORITY, useAndroidBack } from '../../../utils/androidBack';
import { MOBILE_TABS_DIALOG_Z } from '../mobileLayout';

type RestoreBookmarksButtonProps = {
  /** The signed-in account, whose launcher is shown. */
  address: string | null | undefined;
  /** What happened, for the panel's snackbar. */
  onDone: (type: 'success' | 'error', message: string) => void;
};

/**
 * Tabs, while editing: puts the folders and bookmarks (and the pinned apps)
 * back to the layout last saved on QDN, from the desktop Hub or another
 * phone, after asking. Shown once the account's settings on QDN were read
 * and hold a layout.
 */
export const RestoreBookmarksButton = ({
  address,
  onDone,
}: RestoreBookmarksButtonProps) => {
  const { t } = useTranslation(['core']);
  const name: string = useAtomValue(userInfoAtom)?.name || '';
  const saved = useAtomValue(savedAppsStateAtom);
  const isUsingImportExport = useAtomValue(isUsingImportExportSettingsAtom);
  const restore = useRestoreSettingsFromQdn(address, name);
  const [isAsking, setIsAsking] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);

  // Back closes the question first, before the Tabs panel leaves edit mode,
  // and does nothing while the restore runs.
  useAndroidBack(
    () => {
      if (!isRestoring) setIsAsking(false);
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: isAsking }
  );

  const canRestore =
    !!address &&
    !!name &&
    isUsingImportExport === false &&
    saved.address === address &&
    saved.status === 'read' &&
    saved.hasCopy;
  if (!canRestore && !isAsking) return null;

  const label = t('core:launcher.restore_bookmarks', {
    postProcess: 'capitalizeFirstChar',
  });

  const handleRestore = async () => {
    setIsRestoring(true);
    try {
      const outcome = await restore();
      onDone(
        outcome === 'restored' ? 'success' : 'error',
        outcome === 'restored'
          ? t('core:launcher.restored', { postProcess: 'capitalizeFirstChar' })
          : t('core:launcher.restore_no_copy', {
              postProcess: 'capitalizeFirstChar',
            })
      );
    } catch {
      onDone(
        'error',
        t('core:launcher.restore_failed', {
          postProcess: 'capitalizeFirstChar',
        })
      );
    } finally {
      setIsRestoring(false);
      setIsAsking(false);
    }
  };

  return (
    <>
      <IconButton
        aria-label={label}
        disabled={!canRestore}
        onClick={(event) => {
          event.stopPropagation();
          setIsAsking(true);
        }}
        size="small"
        title={label}
      >
        <CloudDownloadOutlinedIcon />
      </IconButton>
      <Dialog
        fullWidth
        maxWidth="xs"
        onClose={() => {
          if (!isRestoring) setIsAsking(false);
        }}
        open={isAsking}
        sx={{ zIndex: MOBILE_TABS_DIALOG_Z }}
      >
        <DialogTitle>
          {t('core:launcher.restore_title', {
            postProcess: 'capitalizeFirstChar',
          })}
        </DialogTitle>
        <DialogContent>
          <Typography sx={{ fontSize: 14, opacity: 0.8 }}>
            {t('core:launcher.restore_text', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Typography>
        </DialogContent>
        <DialogActions>
          <Button disabled={isRestoring} onClick={() => setIsAsking(false)}>
            {t('core:action.cancel', { postProcess: 'capitalizeFirstChar' })}
          </Button>
          <Button
            loading={isRestoring}
            onClick={handleRestore}
            variant="contained"
          >
            {t('core:launcher.restore_action', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Button>
        </DialogActions>
      </Dialog>
    </>
  );
};
