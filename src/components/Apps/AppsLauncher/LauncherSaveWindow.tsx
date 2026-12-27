import { useEffect, useId, useState } from 'react';
import { Box, Button, Paper, Slide, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import CloudDownloadOutlinedIcon from '@mui/icons-material/CloudDownloadOutlined';
import CloudUploadOutlinedIcon from '@mui/icons-material/CloudUploadOutlined';
import ErrorOutlineRoundedIcon from '@mui/icons-material/ErrorOutlineRounded';
import { useAtom, useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import {
  isUsingImportExportSettingsAtom,
  settingsQDNLastUpdatedAtom,
} from '../../../atoms/global';
import { savingSettingsAtom } from '../../Save/savingSettings';
import type { RestoreSettingsOutcome } from '../../Save/useRestoreSettingsFromQdn';
import { useSaveSettingsToQdn } from '../../Save/useSaveSettingsToQdn';
import { BACK_PRIORITY, useAndroidBack } from '../../../utils/androidBack';
import type { AppBookmarksForAddress } from '../AppBookmarks/bookmarkTypes';
import { launcherEditsAtom, launcherPutOffAtom } from './launcherQdnSync';
import { savedAppsStateAtom, useHasUnsavedSavedApps } from './savedAppsSync';

/** How long "saved" stays before the window goes. */
export const SAVED_NOTICE_MS = 2500;

interface LauncherSaveWindowProps {
  /** The account's bookmarks as the launcher shows them, or null. */
  bookmarks: AppBookmarksForAddress | null;
  myAddress?: string | null;
  /** The account's name: saving to QDN needs one. */
  myName?: string | null;
  /**
   * GO: also offers to restore the layout saved on QDN instead (from the
   * desktop Hub or another phone), asking first, since changes made here
   * that aren't saved are dropped.
   */
  onRestore?: () => Promise<RestoreSettingsOutcome>;
}

type Phase =
  | 'idle'
  | 'saving'
  | 'saved'
  | 'failed'
  | 'confirm-restore'
  | 'restoring'
  | 'restored';

/**
 * Offers to save the launcher to QDN once it was rearranged: the pinned apps,
 * the bookmarks and folders, and their order, so every device the account
 * signs in on shows the same. It stays until it is saved or put off; the next
 * change brings it back. Given `onRestore` (GO), it also offers to put the
 * layout saved on QDN back instead, after asking.
 */
export const LauncherSaveWindow = ({
  bookmarks,
  myAddress,
  myName,
  onRestore,
}: LauncherSaveWindowProps) => {
  const { t } = useTranslation(['core']);
  const titleId = useId();
  const textId = useId();
  const edits = useAtomValue(launcherEditsAtom);
  const saved = useAtomValue(savedAppsStateAtom);
  const isUsingImportExport = useAtomValue(isUsingImportExportSettingsAtom);
  const settingsQdnLastUpdated = useAtomValue(settingsQDNLastUpdatedAtom);
  const hasUnsaved = useHasUnsavedSavedApps(myAddress, bookmarks);
  const save = useSaveSettingsToQdn(myAddress, myName);

  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState('');
  /**
   * What failed. A failed save offers to try again; a failed restore offers
   * Save and the restore again, which asks first again.
   */
  const [failedAction, setFailedAction] = useState<'save' | 'restore'>('save');
  const [putOffEdits, setPutOffEdits] = useAtom(launcherPutOffAtom);

  const account = myAddress || null;
  const editCount = edits.address === account ? edits.count : 0;
  const putOffAt = putOffEdits.address === account ? putOffEdits.count : 0;
  // What is on QDN is known, and this account can publish there.
  const canSave =
    !!myName &&
    !!account &&
    isUsingImportExport === false &&
    settingsQdnLastUpdated !== -100 &&
    saved.address === account &&
    saved.status !== 'unknown';
  const isAsked = editCount > putOffAt && hasUnsaved && canSave;
  // Only with a layout on QDN to restore.
  const canRestore = !!onRestore && canSave && saved.hasCopy;
  // A save that was started elsewhere (GO's sheet in the top bar).
  const isSavingElsewhere =
    useAtomValue(savingSettingsAtom) && phase !== 'saving';
  const isDone = phase === 'saved' || phase === 'restored';
  const isBusy = phase === 'saving' || phase === 'restoring';
  const isConfirming = phase === 'confirm-restore' || phase === 'restoring';
  const showsRestore = canRestore && !isConfirming;
  const isOpen =
    isBusy ||
    isDone ||
    (phase === 'confirm-restore' && canRestore) ||
    (phase === 'failed' && editCount > putOffAt) ||
    isAsked;

  // Back closes the restore question, as Cancel does. While restoring it
  // only stays: leaving Pinned would take the card, and what the restore
  // did, off the screen.
  useAndroidBack(
    () => {
      if (phase !== 'restoring') setPhase('idle');
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: isOpen && isConfirming }
  );

  useEffect(() => {
    if (!isDone) return;
    const timer = window.setTimeout(() => setPhase('idle'), SAVED_NOTICE_MS);
    return () => window.clearTimeout(timer);
  }, [isDone]);

  const handleSave = async () => {
    setPhase('saving');
    setError('');
    try {
      const outcome = await save();
      setPhase(outcome === 'saved' ? 'saved' : 'idle');
    } catch (reason) {
      setError((reason as Error)?.message || '');
      setFailedAction('save');
      setPhase('failed');
    }
  };

  const handleRestore = async () => {
    if (!onRestore) return;
    setPhase('restoring');
    setError('');
    try {
      const outcome = await onRestore();
      if (outcome === 'restored') {
        setPhase('restored');
        return;
      }
      setError(
        t('core:launcher.restore_no_copy', {
          postProcess: 'capitalizeFirstChar',
        })
      );
    } catch (reason) {
      setError((reason as Error)?.message || '');
    }
    setFailedAction('restore');
    setPhase('failed');
  };

  const putOff = () => {
    setPutOffEdits({ address: account, count: editCount });
    setPhase('idle');
    setError('');
  };

  const title =
    phase === 'saved'
      ? t('core:message.success.published_qdn', {
          postProcess: 'capitalizeFirstChar',
        })
      : phase === 'restored'
        ? t('core:launcher.restored', { postProcess: 'capitalizeFirstChar' })
        : phase === 'failed'
          ? failedAction === 'restore'
            ? t('core:launcher.restore_failed', {
                postProcess: 'capitalizeFirstChar',
              })
            : t('core:message.error.save_qdn', {
                postProcess: 'capitalizeFirstChar',
              })
          : isConfirming
            ? t('core:launcher.restore_title', {
                postProcess: 'capitalizeFirstChar',
              })
            : t('core:launcher.save_title', {
                postProcess: 'capitalizeFirstChar',
              });
  const text =
    phase === 'failed' && error
      ? error
      : isConfirming
        ? t('core:launcher.restore_text', {
            postProcess: 'capitalizeFirstChar',
          })
        : t('core:launcher.save_text', { postProcess: 'capitalizeFirstChar' });
  const Icon = isDone
    ? CheckRoundedIcon
    : phase === 'failed'
      ? ErrorOutlineRoundedIcon
      : isConfirming
        ? CloudDownloadOutlinedIcon
        : CloudUploadOutlinedIcon;

  return (
    <Box
      sx={{
        bottom: 20,
        display: 'flex',
        justifyContent: 'center',
        left: 0,
        paddingInline: '16px',
        pointerEvents: 'none',
        position: 'absolute',
        right: 0,
        zIndex: 5,
      }}
    >
      <Slide direction="up" in={isOpen} mountOnEnter unmountOnExit>
        <Paper
          aria-describedby={isDone ? undefined : textId}
          aria-labelledby={titleId}
          aria-modal={isDone ? undefined : false}
          elevation={8}
          role={isDone ? 'status' : 'dialog'}
          sx={(theme) => ({
            alignItems: 'center',
            backgroundImage: 'none',
            border: `1px solid ${theme.palette.divider}`,
            borderRadius: '16px',
            display: 'flex',
            flexWrap: 'wrap',
            gap: '12px 14px',
            maxWidth: 600,
            padding: '14px 16px',
            pointerEvents: 'auto',
            width: '100%',
          })}
        >
          <Box
            aria-hidden
            sx={(theme) => {
              const tone = isDone
                ? theme.palette.success.main
                : phase === 'failed'
                  ? theme.palette.error.main
                  : theme.palette.primary.main;
              return {
                alignItems: 'center',
                backgroundColor: alpha(tone, 0.14),
                borderRadius: '50%',
                color: tone,
                display: 'flex',
                flexShrink: 0,
                height: 40,
                justifyContent: 'center',
                width: 40,
              };
            }}
          >
            <Icon sx={{ fontSize: 22 }} />
          </Box>
          <Box sx={{ flex: '1 1 220px', minWidth: 0 }}>
            <Typography
              id={titleId}
              sx={{ fontSize: '14px', fontWeight: 600, lineHeight: 1.4 }}
            >
              {title}
            </Typography>
            {isDone ? null : (
              <Typography
                id={textId}
                sx={(theme) => ({
                  color: theme.palette.text.secondary,
                  fontSize: '12.5px',
                  lineHeight: 1.45,
                  overflowWrap: 'anywhere',
                })}
              >
                {text}
              </Typography>
            )}
          </Box>
          {isDone ? null : (
            <Box
              sx={
                showsRestore
                  ? {
                      // Three buttons don't fit beside each other on a
                      // narrow phone: Restore goes on a line of its own.
                      alignItems: 'center',
                      display: 'flex',
                      flex: '1 1 100%',
                      flexWrap: 'wrap',
                      gap: '8px',
                      justifyContent: 'flex-end',
                      minWidth: 0,
                    }
                  : {
                      display: 'flex',
                      flexShrink: 0,
                      gap: '8px',
                      justifyContent: 'flex-end',
                      marginLeft: 'auto',
                    }
              }
            >
              {isConfirming ? (
                <>
                  <Button
                    color="inherit"
                    disabled={phase === 'restoring'}
                    onClick={() => setPhase('idle')}
                    sx={{ textTransform: 'none' }}
                  >
                    {t('core:action.cancel', {
                      postProcess: 'capitalizeFirstChar',
                    })}
                  </Button>
                  <Button
                    disabled={isSavingElsewhere}
                    disableElevation
                    loading={phase === 'restoring'}
                    onClick={handleRestore}
                    sx={{ borderRadius: '10px', textTransform: 'none' }}
                    variant="contained"
                  >
                    {t('core:launcher.restore_action', {
                      postProcess: 'capitalizeFirstChar',
                    })}
                  </Button>
                </>
              ) : (
                <>
                  {showsRestore ? (
                    <Button
                      disabled={phase === 'saving' || isSavingElsewhere}
                      onClick={() => {
                        setError('');
                        setPhase('confirm-restore');
                      }}
                      startIcon={<CloudDownloadOutlinedIcon />}
                      sx={{
                        borderRadius: '10px',
                        marginRight: 'auto',
                        textTransform: 'none',
                      }}
                    >
                      {t('core:launcher.restore', {
                        postProcess: 'capitalizeFirstChar',
                      })}
                    </Button>
                  ) : null}
                  <Box
                    sx={{
                      display: 'flex',
                      gap: '8px',
                      justifyContent: 'flex-end',
                      marginLeft: 'auto',
                    }}
                  >
                    <Button
                      color="inherit"
                      disabled={phase === 'saving'}
                      onClick={putOff}
                      sx={{ textTransform: 'none' }}
                    >
                      {t('core:launcher.save_later', {
                        postProcess: 'capitalizeFirstChar',
                      })}
                    </Button>
                    <Button
                      disabled={isSavingElsewhere}
                      disableElevation
                      loading={phase === 'saving'}
                      onClick={handleSave}
                      sx={{ borderRadius: '10px', textTransform: 'none' }}
                      variant="contained"
                    >
                      {phase === 'failed' && failedAction === 'save'
                        ? t('core:launcher.save_retry', {
                            postProcess: 'capitalizeFirstChar',
                          })
                        : t('core:message.generic.save_qdn', {
                            postProcess: 'capitalizeFirstChar',
                          })}
                    </Button>
                  </Box>
                </>
              )}
            </Box>
          )}
        </Paper>
      </Slide>
    </Box>
  );
};
