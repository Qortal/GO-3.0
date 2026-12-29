import type { ReactNode } from 'react';
import { Box, IconButton, Tooltip } from '@mui/material';
import ForumRoundedIcon from '@mui/icons-material/ForumRounded';
import { useTranslation } from 'react-i18next';

/** Room the card keeps free on its right, so its text stays clear of it. */
export const WHOLE_CONVERSATION_ROOM_PX = 52;

type QuotedMessageFrameProps = {
  children: ReactNode;
  /** Opens the whole conversation the reply belongs to; absent: no button. */
  onOpenConversation?: () => void;
  /** Only a line of text: the button stands right beside it. */
  narrow?: boolean;
  /** Finger-sized on phones. */
  touchSized: boolean;
};

/**
 * Around the card of the message a reply answers: a button on its right shows
 * the whole conversation. It lies over the card, which is a button itself.
 */
export const QuotedMessageFrame = ({
  children,
  onOpenConversation,
  narrow = false,
  touchSized,
}: QuotedMessageFrameProps) => {
  const { t } = useTranslation(['group']);
  if (!onOpenConversation) return children;
  const label = t('group:message_item.whole_conversation', {
    postProcess: 'capitalizeFirstChar',
  });
  const size = touchSized ? 44 : 32;
  const button = (
    <IconButton
      aria-label={label}
      onClick={(event) => {
        event.stopPropagation();
        onOpenConversation();
      }}
      sx={{
        color: 'text.secondary',
        height: size,
        padding: 0,
        position: 'absolute',
        right: (WHOLE_CONVERSATION_ROOM_PX - size) / 2,
        top: '50%',
        transform: 'translateY(-50%)',
        width: size,
      }}
    >
      <ForumRoundedIcon sx={{ fontSize: 20 }} />
    </IconButton>
  );
  return (
    <Box
      sx={{
        alignSelf: 'flex-start',
        display: 'flex',
        flexDirection: 'column',
        maxWidth: '100%',
        minWidth: narrow ? 0 : 'min(540px, 100%)',
        position: 'relative',
        width: 'fit-content',
      }}
    >
      {children}
      {/* On a phone a long hold opens the message's menu, nothing beside it. */}
      {touchSized ? (
        button
      ) : (
        <Tooltip disableFocusListener title={label}>
          {button}
        </Tooltip>
      )}
    </Box>
  );
};
