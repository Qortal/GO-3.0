import { Fragment, useCallback, useState } from 'react';
import {
  Box,
  Button,
  ButtonBase,
  Drawer,
  Typography,
  useTheme,
  type SxProps,
  type Theme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CloudDownloadOutlinedIcon from '@mui/icons-material/CloudDownloadOutlined';
import WarningAmberRoundedIcon from '@mui/icons-material/WarningAmberRounded';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import {
  isUsingImportExportSettingsAtom,
  settingsQDNLastUpdatedAtom,
  userInfoAtom,
} from '../../../atoms/global';
import { savedAppsStateAtom } from '../../Apps/AppsLauncher/savedAppsSync';
import { useRestoreSettingsFromQdn } from '../../Save/useRestoreSettingsFromQdn';
import { rememberedSettingsCopy } from '../../../hooks/qdnSettingsCopy';
import { BACK_PRIORITY, useAndroidBack } from '../../../utils/androidBack';
import { useCloseWithGoWindows } from '../../../utils/closeGoWindows';
import { executeEvent } from '../../../utils/events';
import { SAFE_AREA_BOTTOM } from '../../../utils/mobileSafeArea';
import { useGoLayout } from '../../../layout/goLayout';
import { MOBILE_TABS_DIALOG_Z } from '../mobileLayout';

/** How many pinned apps, folders and bookmarks a layout holds. */
export type LayoutCounts = { pins: number; folders: number; bookmarks: number };

/**
 * Whether the layout saved on QDN can be put back: the account's settings
 * on QDN were read and hold one, QDN is where settings go (not an export
 * file), and there is a name to read them with.
 */
export const useCanRestoreLayout = (
  address: string | null | undefined
): boolean => {
  const name: string = useAtomValue(userInfoAtom)?.name || '';
  const saved = useAtomValue(savedAppsStateAtom);
  const isUsingImportExport = useAtomValue(isUsingImportExportSettingsAtom);
  return (
    !!address &&
    !!name &&
    isUsingImportExport === false &&
    saved.address === address &&
    saved.status === 'read' &&
    saved.hasCopy
  );
};

type RestoreLayoutButtonProps = {
  /** `pill`: in the Pinned pills row; `button`: Pinned's empty state. */
  variant: 'pill' | 'button';
  onClick: () => void;
  /** The pills row's look, for `pill`. */
  sx?: SxProps<Theme>;
};

/** Opens the Restore from QDN sheet. */
export const RestoreLayoutButton = ({
  variant,
  onClick,
  sx,
}: RestoreLayoutButtonProps) => {
  const { t } = useTranslation(['core']);
  const label = t('core:launcher.restore', {
    postProcess: 'capitalizeFirstChar',
  });
  if (variant === 'button') {
    return (
      <Button
        onClick={onClick}
        startIcon={<CloudDownloadOutlinedIcon />}
        sx={{ borderRadius: 999, px: 2.5 }}
        variant="outlined"
      >
        {label}
      </Button>
    );
  }
  return (
    <ButtonBase onClick={onClick} sx={sx}>
      <CloudDownloadOutlinedIcon sx={{ fontSize: 18 }} />
      {label}
    </ButtonBase>
  );
};

type RestoreLayoutSheetProps = {
  open: boolean;
  onClose: () => void;
  /** The signed-in account, whose launcher is shown. */
  address: string | null | undefined;
  /** What this phone shows now, against what QDN holds. */
  onPhone: LayoutCounts;
  /** Right before the layout changes: the tiles' boxes, for their glide. */
  onBeforeRestore?: () => void;
};

/**
 * Restore from QDN, as a sheet from the bottom: when the layout was saved
 * on QDN, what it holds against what this phone shows, and what restoring
 * does, before the user says Restore. The layout then becomes exactly the
 * one last saved there, from the desktop Hub or another phone.
 */
export const RestoreLayoutSheet = ({
  open,
  onClose,
  address,
  onPhone,
  onBeforeRestore,
}: RestoreLayoutSheetProps) => {
  const theme = useTheme();
  const { t, i18n } = useTranslation(['core']);
  const name: string = useAtomValue(userInfoAtom)?.name || '';
  const saved = useAtomValue(savedAppsStateAtom);
  const lastUpdated = useAtomValue(settingsQDNLastUpdatedAtom) as number;
  const restore = useRestoreSettingsFromQdn(address, name);
  const centredSheet = useGoLayout((l) => l.go && l.widthClass !== 'compact');
  const [isRestoring, setIsRestoring] = useState(false);
  const [error, setError] = useState('');

  const close = useCallback(() => {
    if (isRestoring) return;
    setError('');
    onClose();
  }, [isRestoring, onClose]);

  // Back closes the sheet, and does nothing while the restore runs.
  useAndroidBack(
    () => {
      close();
      return true;
    },
    { priority: BACK_PRIORITY.sheet, enabled: open }
  );
  useCloseWithGoWindows(open, close);

  const snack = (type: 'success' | 'info', message: string) =>
    executeEvent('openGlobalSnackBar', { message, type });

  const run = async () => {
    setIsRestoring(true);
    setError('');
    onBeforeRestore?.();
    try {
      const outcome = await restore();
      setIsRestoring(false);
      onClose();
      if (outcome === 'restored') {
        snack(
          'success',
          t('core:launcher.restored', { postProcess: 'capitalizeFirstChar' })
        );
      } else {
        snack(
          'info',
          t('core:launcher.restore_no_copy', {
            postProcess: 'capitalizeFirstChar',
          })
        );
      }
    } catch (failure) {
      // The hook's message is translated; the sheet stays for a retry.
      setIsRestoring(false);
      setError(
        failure instanceof Error && failure.message
          ? failure.message
          : t('core:launcher.restore_failed', {
              postProcess: 'capitalizeFirstChar',
            })
      );
    }
  };

  // QDN's time for the copy read here, else for the one this phone knows.
  const savedAt = open
    ? (rememberedSettingsCopy(address || '')?.updated ??
      (lastUpdated > 0 ? lastUpdated : null))
    : null;
  const savedAtText = savedAt
    ? new Intl.DateTimeFormat(i18n.language, {
        dateStyle: 'medium',
        timeStyle: 'short',
      }).format(new Date(savedAt))
    : '';

  const onQdn: LayoutCounts = {
    pins: saved.saved?.pins.length ?? 0,
    folders: saved.saved?.data.folders.length ?? 0,
    bookmarks: saved.saved?.data.bookmarks.length ?? 0,
  };
  const rows: { key: keyof LayoutCounts; label: string }[] = [
    {
      key: 'pins',
      label: t('core:launcher.restore_pinned_apps', {
        postProcess: 'capitalizeFirstChar',
      }),
    },
    {
      key: 'folders',
      label: t('core:launcher.restore_folders', {
        postProcess: 'capitalizeFirstChar',
      }),
    },
    {
      key: 'bookmarks',
      label: t('core:launcher.restore_bookmarks_label', {
        postProcess: 'capitalizeFirstChar',
      }),
    },
  ];
  const headSx = {
    color: 'text.secondary',
    fontSize: '0.72rem',
    fontWeight: 700,
    letterSpacing: 0.4,
    textAlign: 'right',
    textTransform: 'uppercase',
  } as const;

  return (
    <Drawer
      anchor="bottom"
      onClose={close}
      open={open}
      sx={{ zIndex: MOBILE_TABS_DIALOG_Z }}
      PaperProps={{
        sx: {
          backgroundColor: 'background.paper',
          backgroundImage: 'none',
          borderColor: 'divider',
          borderTop: 1,
          borderTopLeftRadius: 20,
          borderTopRightRadius: 20,
          color: 'text.primary',
          paddingBottom: `calc(${SAFE_AREA_BOTTOM} + 12px)`,
          ...(centredSheet ? { maxWidth: 560, mx: 'auto' } : {}),
        },
      }}
    >
      <Box
        aria-labelledby="restore-layout-title"
        role="dialog"
        sx={{ px: 2, pt: 1 }}
      >
        <Box
          sx={{
            backgroundColor: 'action.disabled',
            borderRadius: 999,
            height: 4,
            mb: 1.75,
            mx: 'auto',
            width: 36,
          }}
        />
        <Box sx={{ alignItems: 'center', display: 'flex', gap: 1.5, mb: 2 }}>
          <Box
            sx={{
              alignItems: 'center',
              backgroundColor: alpha(theme.palette.primary.main, 0.14),
              borderRadius: '12px',
              color: 'primary.main',
              display: 'flex',
              flexShrink: 0,
              height: 44,
              justifyContent: 'center',
              width: 44,
            }}
          >
            <CloudDownloadOutlinedIcon />
          </Box>
          <Box sx={{ minWidth: 0 }}>
            <Typography
              id="restore-layout-title"
              sx={{ fontSize: '1rem', fontWeight: 700, lineHeight: 1.3 }}
            >
              {t('core:launcher.restore_title', {
                postProcess: 'capitalizeFirstChar',
              })}
            </Typography>
            {savedAtText ? (
              <Typography sx={{ color: 'text.secondary', fontSize: '0.8rem' }}>
                {t('core:launcher.restore_saved_on', {
                  when: savedAtText,
                  postProcess: 'capitalizeFirstChar',
                })}
              </Typography>
            ) : null}
          </Box>
        </Box>

        {/* What QDN holds against what this phone shows. */}
        <Box
          data-testid="restore-layout-counts"
          sx={{
            alignItems: 'center',
            backgroundColor: alpha(theme.palette.text.primary, 0.04),
            borderRadius: '14px',
            columnGap: 2,
            display: 'grid',
            gridTemplateColumns: 'minmax(0, 1fr) auto auto',
            mb: 1.5,
            px: 1.5,
            py: 1.25,
            rowGap: 0.75,
          }}
        >
          <span />
          <Typography sx={headSx}>
            {t('core:launcher.restore_on_qdn', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Typography>
          <Typography sx={headSx}>
            {t('core:launcher.restore_on_phone', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Typography>
          {rows.map((row) => (
            <Fragment key={row.key}>
              <Typography noWrap sx={{ fontSize: '0.9rem' }}>
                {row.label}
              </Typography>
              <Typography
                data-testid={`restore-qdn-${row.key}`}
                sx={{
                  fontSize: '0.95rem',
                  fontWeight: 700,
                  textAlign: 'right',
                }}
              >
                {onQdn[row.key]}
              </Typography>
              <Typography
                data-testid={`restore-phone-${row.key}`}
                sx={{
                  color: 'text.secondary',
                  fontSize: '0.95rem',
                  textAlign: 'right',
                }}
              >
                {onPhone[row.key]}
              </Typography>
            </Fragment>
          ))}
        </Box>

        <Box
          sx={{
            alignItems: 'flex-start',
            backgroundColor: alpha(theme.palette.warning.main, 0.1),
            borderRadius: '14px',
            display: 'flex',
            gap: 1,
            mb: error ? 1 : 2,
            px: 1.5,
            py: 1.25,
          }}
        >
          <WarningAmberRoundedIcon
            sx={{ color: 'warning.main', fontSize: 20, mt: '1px' }}
          />
          <Typography sx={{ fontSize: '0.85rem', lineHeight: 1.45 }}>
            {t('core:launcher.restore_text', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Typography>
        </Box>

        {error ? (
          <Typography
            role="alert"
            sx={{ color: 'error.main', fontSize: '0.85rem', mb: 2, px: 0.5 }}
          >
            {error}
          </Typography>
        ) : null}

        <Box sx={{ display: 'flex', gap: 1 }}>
          <Button
            disabled={isRestoring}
            fullWidth
            onClick={close}
            sx={{ borderRadius: 999 }}
            variant="outlined"
          >
            {t('core:action.cancel', { postProcess: 'capitalizeFirstChar' })}
          </Button>
          <Button
            fullWidth
            loading={isRestoring}
            onClick={() => void run()}
            sx={{ borderRadius: 999 }}
            variant="contained"
          >
            {t('core:launcher.restore_action', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Button>
        </Box>
      </Box>
    </Drawer>
  );
};
