import { useId } from 'react';
import {
  Button,
  Dialog,
  DialogActions,
  DialogContent,
  DialogContentText,
  DialogTitle,
  useTheme,
} from '@mui/material';
import { useTranslation } from 'react-i18next';
import {
  dialogActionsSx,
  dialogContentSx,
  dialogContentTextSx,
  dialogTitleSx,
  getDialogPaperSx,
  getDialogSecondaryButtonSx,
} from '../App/dialogSurface';

const capital = { postProcess: 'capitalizeFirstChar' } as const;

/** Asks before what was filled in, but not published, is thrown away. */
export const LeavePublishDialog = ({
  open,
  text,
  onKeep,
  onDiscard,
}: {
  open: boolean;
  text: string;
  onKeep: () => void;
  onDiscard: () => void;
}) => {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const titleId = useId();
  const textId = useId();
  return (
    <Dialog
      PaperProps={{ sx: getDialogPaperSx(theme, { maxWidth: 420 }) }}
      aria-describedby={textId}
      aria-labelledby={titleId}
      onClose={onKeep}
      open={open}
    >
      <DialogTitle
        id={titleId}
        sx={{ ...dialogTitleSx, color: 'text.primary' }}
      >
        {t('core:publish_form.leave_title', capital)}
      </DialogTitle>
      <DialogContent sx={dialogContentSx}>
        <DialogContentText
          id={textId}
          sx={{
            ...dialogContentTextSx,
            color: 'text.secondary',
            overflowWrap: 'anywhere',
          }}
        >
          {text}
        </DialogContentText>
      </DialogContent>
      <DialogActions sx={dialogActionsSx}>
        <Button
          onClick={onDiscard}
          sx={{
            ...getDialogSecondaryButtonSx(theme),
            backgroundColor: 'transparent',
            borderColor: 'divider',
            color: 'error.main',
            '&:hover': { backgroundColor: 'action.hover' },
          }}
        >
          {t('core:publish_form.discard', capital)}
        </Button>
        <Button
          autoFocus
          onClick={onKeep}
          sx={{
            ...getDialogSecondaryButtonSx(theme),
            backgroundColor: 'primary.main',
            color: 'primary.contrastText',
            '&:hover': { backgroundColor: 'primary.dark' },
          }}
        >
          {t('core:publish_form.keep_editing', capital)}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
