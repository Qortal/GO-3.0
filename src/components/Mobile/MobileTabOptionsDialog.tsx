import {
  Box,
  Dialog,
  Divider,
  IconButton,
  Typography,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import CreateNewFolderRoundedIcon from '@mui/icons-material/CreateNewFolderRounded';
import DriveFileRenameOutlineRoundedIcon from '@mui/icons-material/DriveFileRenameOutlineRounded';
import FolderOffRoundedIcon from '@mui/icons-material/FolderOffRounded';
import FolderRoundedIcon from '@mui/icons-material/FolderRounded';
import InfoOutlinedIcon from '@mui/icons-material/InfoOutlined';
import LinkRoundedIcon from '@mui/icons-material/LinkRounded';
import RestoreRoundedIcon from '@mui/icons-material/RestoreRounded';
import TuneRoundedIcon from '@mui/icons-material/TuneRounded';
import { useTranslation } from 'react-i18next';
import { dialogModalBackdropSx, getDialogPaperSx } from '../App/dialogSurface';
import { MOBILE_TABS_DIALOG_Z } from './mobileLayout';
import { isGoLayout } from '../../layout/goLayout';
import type { TabFolder } from './mobileTabOrganization';
import type { OpenTab } from './useOpenTabs';
import { isDevZipTab } from './devMode/devModeApp';
import { useCloseWithGoWindows } from '../../utils/closeGoWindows';

type OptionRowProps = {
  icon: typeof CreateNewFolderRoundedIcon;
  label: string;
  onClick: () => void;
  accent?: 'primary' | 'warning' | 'neutral';
  delayMs?: number;
};

function OptionRow({
  icon: Icon,
  label,
  onClick,
  accent = 'primary',
  delayMs = 0,
}: OptionRowProps) {
  const theme = useTheme();
  const accentColor =
    accent === 'warning'
      ? theme.palette.warning.main
      : accent === 'neutral'
        ? theme.palette.text.secondary
        : theme.palette.primary.main;

  return (
    <Box
      role="menuitem"
      onClick={onClick}
      sx={{
        '@keyframes tabOptionIn': {
          from: { opacity: 0, transform: 'translateY(8px)' },
          to: { opacity: 1, transform: 'translateY(0)' },
        },
        alignItems: 'center',
        // Resting style stays visible; `both` hides the row only while the
        // animation is pending, so a WebView that never runs CSS animations
        // still shows the options.
        animation: `tabOptionIn 220ms cubic-bezier(0.22, 1, 0.36, 1) ${delayMs}ms both`,
        borderRadius: '12px',
        cursor: 'pointer',
        display: 'flex',
        gap: 1,
        px: 0.85,
        py: 0.9,
        transition: 'background-color 120ms ease',
        '&:active': {
          bgcolor: alpha(theme.palette.text.primary, 0.08),
        },
      }}
    >
      <Box
        sx={{
          alignItems: 'center',
          bgcolor: alpha(accentColor, 0.12),
          borderRadius: '10px',
          color: accentColor,
          display: 'flex',
          flexShrink: 0,
          height: 34,
          justifyContent: 'center',
          width: 34,
        }}
      >
        <Icon sx={{ fontSize: 18 }} />
      </Box>
      <Typography sx={{ flex: 1, fontSize: '0.92rem', fontWeight: 600 }}>
        {label}
      </Typography>
    </Box>
  );
}

type MobileTabOptionsDialogProps = {
  open: boolean;
  tab: OpenTab | null;
  tabTitle: string;
  folders: TabFolder[];
  currentFolderId: string | null;
  hasCustomLabel: boolean;
  onClose: () => void;
  onCreateFolder: () => void;
  onAddToFolder: (folderId: string) => void;
  onRemoveFromFolder: () => void;
  onRename: () => void;
  /** Leave out to hide the address row. */
  onChangeAddress?: () => void;
  onRestoreName: () => void;
  /** The app's details (name, publisher, rating); leave out to hide. */
  onShowDetails?: () => void;
};

export function MobileTabOptionsDialog({
  open,
  tab,
  tabTitle,
  folders,
  currentFolderId,
  hasCustomLabel,
  onClose,
  onCreateFolder,
  onAddToFolder,
  onRemoveFromFolder,
  onRename,
  onChangeAddress,
  onRestoreName,
  onShowDetails,
}: MobileTabOptionsDialogProps) {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const label = (key: string) =>
    t(key, { postProcess: 'capitalizeFirstChar' }) as string;
  useCloseWithGoWindows(open, onClose);
  const isInternal = Boolean(tab?.internal);
  // A Dev Mode app lives in memory only: no folder, no qortal:// address.
  const isDevZip = isDevZipTab(tab);
  // GO: the paper caps at the window height and clips (overflow hidden), and
  // in landscape the rows and folders run past it, so the body scrolls.
  const scrollBody = isGoLayout();
  let optionIndex = 0;
  const nextDelay = () => 50 + optionIndex++ * 40;

  return (
    <Dialog
      open={open}
      onClose={onClose}
      fullWidth
      maxWidth="xs"
      disableAutoFocus
      disableEnforceFocus
      disableRestoreFocus
      sx={{ zIndex: MOBILE_TABS_DIALOG_Z }}
      slotProps={{
        backdrop: { sx: dialogModalBackdropSx },
      }}
      PaperProps={{
        sx: {
          ...getDialogPaperSx(theme, { maxWidth: 360, radius: 20 }),
          mx: 'auto',
          ...(scrollBody ? { display: 'flex', flexDirection: 'column' } : null),
        },
      }}
    >
      <Box
        sx={{
          px: 2,
          pt: 1.75,
          pb: 2,
          ...(scrollBody ? { minHeight: 0, overflowY: 'auto' } : null),
        }}
      >
        <Box
          sx={{
            alignItems: 'center',
            display: 'flex',
            justifyContent: 'space-between',
            mb: 1.25,
          }}
        >
          <Box sx={{ alignItems: 'center', display: 'flex', gap: 1 }}>
            <Box
              sx={{
                alignItems: 'center',
                bgcolor: alpha(theme.palette.primary.main, 0.14),
                borderRadius: '12px',
                color: theme.palette.primary.main,
                display: 'flex',
                height: 40,
                justifyContent: 'center',
                width: 40,
              }}
            >
              <TuneRoundedIcon sx={{ fontSize: 20 }} />
            </Box>
            <Box>
              <Typography sx={{ fontSize: '1.02rem', fontWeight: 700 }}>
                {label('core:tabs_home.tab_options')}
              </Typography>
              <Typography
                sx={{
                  color: theme.palette.text.secondary,
                  fontSize: '0.78rem',
                  maxWidth: 220,
                  overflow: 'hidden',
                  textOverflow: 'ellipsis',
                  whiteSpace: 'nowrap',
                }}
              >
                {tabTitle}
              </Typography>
            </Box>
          </Box>
          <IconButton
            size="small"
            aria-label={label('core:action.close')}
            onClick={onClose}
          >
            <CloseRoundedIcon fontSize="small" />
          </IconButton>
        </Box>

        <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.25 }}>
          {!isDevZip ? (
            <OptionRow
              delayMs={nextDelay()}
              icon={CreateNewFolderRoundedIcon}
              label={label('core:tabs_home.new_folder_with_tab')}
              onClick={onCreateFolder}
            />
          ) : null}
          <OptionRow
            delayMs={nextDelay()}
            icon={DriveFileRenameOutlineRoundedIcon}
            label={label('core:tabs_home.rename_tab')}
            onClick={onRename}
          />
          {!isInternal && !isDevZip && onChangeAddress ? (
            <OptionRow
              delayMs={nextDelay()}
              icon={LinkRoundedIcon}
              label={label('core:tabs_home.change_address')}
              onClick={onChangeAddress}
            />
          ) : null}
          {hasCustomLabel ? (
            <OptionRow
              delayMs={nextDelay()}
              accent="neutral"
              icon={RestoreRoundedIcon}
              label={label('core:tabs_home.restore_name')}
              onClick={onRestoreName}
            />
          ) : null}
          {currentFolderId ? (
            <OptionRow
              delayMs={nextDelay()}
              accent="warning"
              icon={FolderOffRoundedIcon}
              label={label('core:tabs_home.remove_from_folder')}
              onClick={onRemoveFromFolder}
            />
          ) : null}
          {onShowDetails && !isInternal && !isDevZip ? (
            <OptionRow
              delayMs={nextDelay()}
              accent="neutral"
              icon={InfoOutlinedIcon}
              label={label('core:tabs_home.app_details')}
              onClick={onShowDetails}
            />
          ) : null}
        </Box>

        {folders.length > 0 && !isDevZip ? (
          <>
            <Divider sx={{ my: 1.5, opacity: 0.65 }} />
            <Typography
              sx={{
                color: theme.palette.text.secondary,
                fontSize: '0.72rem',
                fontWeight: 700,
                letterSpacing: 0.6,
                mb: 0.75,
                px: 0.85,
                textTransform: 'uppercase',
              }}
            >
              {label('core:tabs_home.add_to_folder')}
            </Typography>
            <Box sx={{ display: 'flex', flexDirection: 'column', gap: 0.2 }}>
              {folders.map((folder, index) => (
                <OptionRow
                  key={folder.id}
                  accent={folder.id === currentFolderId ? 'neutral' : 'primary'}
                  delayMs={nextDelay() + index * 20}
                  icon={FolderRoundedIcon}
                  label={folder.name}
                  onClick={() => onAddToFolder(folder.id)}
                />
              ))}
            </Box>
          </>
        ) : null}
      </Box>
    </Dialog>
  );
}
