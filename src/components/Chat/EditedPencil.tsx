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

/** The moments of a message's edits, newest first, each minute once. */
export const editMoments = (times: readonly number[]): string[] => {
  const moments = new Set<string>();
  for (let index = times.length - 1; index >= 0; index -= 1) {
    const moment = formatMessageDetailMoment(times[index]);
    if (!moment || moments.has(moment)) continue;
    if (moments.size === MAX_TIMES_SHOWN) return [...moments, '…'];
    moments.add(moment);
  }
  return [...moments];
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
