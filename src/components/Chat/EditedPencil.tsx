import { Box, useTheme } from '@mui/material';
import EditRoundedIcon from '@mui/icons-material/EditRounded';
import { useTranslation } from 'react-i18next';
import { MessageGlyph } from './MessageGlyph';
import { formatMessageDetailMoment } from './messageDetailMoment';

/** The hint stays readable for a message that was edited all day. */
const MAX_TIMES_SHOWN = 10;

/** "Edited", or how often when that is known. */
export const useEditedLabel = () => {
  const { t } = useTranslation(['core', 'group']);
  return (times: readonly number[]): string =>
    times.length > 1
      ? t('group:message_item.edited_times', {
          count: times.length,
          postProcess: 'capitalizeFirstChar',
        })
      : t('core:message.generic.edited', {
          postProcess: 'capitalizeFirstChar',
        });
};

/** The moments of a message's edits, newest first. */
export const editMoments = (times: readonly number[]): string[] => {
  const newest = times
    .slice(-MAX_TIMES_SHOWN)
    .reverse()
    .map(formatMessageDetailMoment)
    .filter(Boolean);
  return times.length > MAX_TIMES_SHOWN ? [...newest, '…'] : newest;
};

/**
 * The orange pencil on an edited message. Pointing at it, or a tap on a
 * phone, says when the message was edited, and how often.
 */
export const EditedPencil = ({ times }: { times: readonly number[] }) => {
  const theme = useTheme();
  const label = useEditedLabel()(times);
  return (
    <MessageGlyph
      color={theme.palette.warning.main}
      data-message-edited={String(times.length)}
      hint={editMoments(times).map((moment) => (
        <Box component="span" key={moment} sx={{ display: 'block' }}>
          {moment}
        </Box>
      ))}
      Icon={EditRoundedIcon}
      label={label}
    />
  );
};
