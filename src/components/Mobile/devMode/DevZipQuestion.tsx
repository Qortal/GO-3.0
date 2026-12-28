import { useRef } from 'react';
import { Box, Button, Dialog, Typography } from '@mui/material';
import { alpha } from '@mui/material/styles';
import FolderZipRoundedIcon from '@mui/icons-material/FolderZipRounded';
import { useTranslation } from 'react-i18next';
import { BACK_PRIORITY, useAndroidBack } from '../../../utils/androidBack';
import { useCloseWithGoWindows } from '../../../utils/closeGoWindows';

/**
 * Before a zip from another app is opened: any app on the phone can hand GO
 * one, and it runs like the Q-App it is named after.
 */
export function DevZipQuestion({
  name,
  onOpen,
  onCancel,
}: {
  /** The file's name; null while nothing is asked. */
  name: string | null;
  onOpen: () => void;
  onCancel: () => void;
}) {
  const { t } = useTranslation(['core']);
  const open = name != null;
  // Keeps the name while it fades out.
  const nameRef = useRef(name);
  if (open) nameRef.current = name;
  useAndroidBack(
    () => {
      onCancel();
      return true;
    },
    { enabled: open, priority: BACK_PRIORITY.dialog }
  );
  useCloseWithGoWindows(open, onCancel);

  return (
    <Dialog
      aria-describedby="dev-zip-text"
      aria-labelledby="dev-zip-title"
      fullWidth
      maxWidth="xs"
      onClose={onCancel}
      open={open}
      slotProps={{ paper: { sx: { borderRadius: '18px', mx: 2, p: 2.25 } } }}
    >
      <Box sx={{ alignItems: 'center', display: 'flex', gap: 1.5 }}>
        <Box
          sx={{
            alignItems: 'center',
            bgcolor: (theme) => alpha(theme.palette.primary.main, 0.14),
            borderRadius: '12px',
            color: 'primary.main',
            display: 'flex',
            flexShrink: 0,
            height: 42,
            justifyContent: 'center',
            width: 42,
          }}
        >
          <FolderZipRoundedIcon />
        </Box>
        <Box sx={{ minWidth: 0 }}>
          <Typography
            component="h2"
            id="dev-zip-title"
            sx={{ fontSize: '1.05rem', fontWeight: 700, lineHeight: 1.3 }}
          >
            {t('core:go_dev_mode.open_title')}
          </Typography>
          <Typography
            sx={{
              color: 'text.secondary',
              fontSize: '0.88rem',
              overflowWrap: 'anywhere',
            }}
          >
            {nameRef.current}
          </Typography>
        </Box>
      </Box>
      <Typography
        id="dev-zip-text"
        sx={{
          color: 'text.secondary',
          fontSize: '0.88rem',
          lineHeight: 1.5,
          mt: 1.75,
        }}
      >
        {t('core:go_dev_mode.open_text')}
      </Typography>
      <Box sx={{ display: 'flex', gap: 1, mt: 2.25 }}>
        {[
          { key: 'cancel', onClick: onCancel, variant: 'outlined' as const },
          { key: 'open', onClick: onOpen, variant: 'contained' as const },
        ].map(({ key, onClick, variant }) => (
          <Button
            fullWidth
            key={key}
            onClick={onClick}
            sx={{
              borderRadius: '12px',
              fontWeight: 700,
              minHeight: 44,
              textTransform: 'none',
            }}
            variant={variant}
          >
            {t(`core:action.${key}`, { postProcess: 'capitalizeFirstChar' })}
          </Button>
        ))}
      </Box>
    </Dialog>
  );
}
