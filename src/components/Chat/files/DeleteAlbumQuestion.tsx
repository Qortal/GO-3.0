import { useRef } from 'react';
import { Box, Button, Dialog, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { BACK_PRIORITY, useAndroidBack } from '../../../utils/androidBack';
import { useCloseWithGoWindows } from '../../../utils/closeGoWindows';

/** Before a whole album goes: its pictures are gone for everybody, for good. */
export const DeleteAlbumQuestion = ({
  number,
  onAnswer,
}: {
  /** How many would be deleted; 0 while nothing is asked. */
  number: number;
  onAnswer: (isYes: boolean) => void;
}) => {
  const { t } = useTranslation(['core', 'group']);
  const open = number > 0;
  // Keeps the number while it fades out.
  const numberRef = useRef(number);
  if (open) numberRef.current = number;
  const cancel = () => onAnswer(false);
  useAndroidBack(
    () => {
      cancel();
      return true;
    },
    { enabled: open, priority: BACK_PRIORITY.dialog }
  );
  useCloseWithGoWindows(open, cancel);

  return (
    <Dialog
      aria-describedby="delete-album-text"
      aria-labelledby="delete-album-title"
      fullWidth
      maxWidth="xs"
      onClose={cancel}
      open={open}
      slotProps={{ paper: { sx: { borderRadius: '18px', mx: 2, p: 2.25 } } }}
    >
      <Typography
        component="h2"
        id="delete-album-title"
        sx={{ fontSize: '1.05rem', fontWeight: 700, lineHeight: 1.3 }}
      >
        {t('group:chat_files.delete_album')}
      </Typography>
      <Typography
        id="delete-album-text"
        sx={{
          color: 'text.secondary',
          fontSize: '0.88rem',
          lineHeight: 1.5,
          mt: 1.25,
        }}
      >
        {t('group:chat_files.delete_album_text', { number: numberRef.current })}
      </Typography>
      <Box sx={{ display: 'flex', gap: 1, mt: 2.25 }}>
        <Button fullWidth onClick={cancel} sx={buttonSx} variant="outlined">
          {t('core:action.cancel', { postProcess: 'capitalizeFirstChar' })}
        </Button>
        <Button
          color="error"
          fullWidth
          onClick={() => onAnswer(true)}
          sx={buttonSx}
          variant="contained"
        >
          {t('group:chat_files.delete_all', {
            number: numberRef.current,
            postProcess: 'capitalizeFirstChar',
          })}
        </Button>
      </Box>
    </Dialog>
  );
};

const buttonSx = {
  borderRadius: '12px',
  fontWeight: 700,
  minHeight: 44,
  textTransform: 'none',
} as const;
