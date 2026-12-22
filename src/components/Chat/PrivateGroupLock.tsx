import { Box, Tooltip } from '@mui/material';
import type { SxProps, Theme } from '@mui/material/styles';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useHoldTooltip } from './useHoldTooltip';

/**
 * The lock of a private group (a closed group, joined by invitation or an
 * approved request), on its row in the group list and before its name in
 * the chat header. In Q-Chat it says "Private group" and nothing more, as
 * Hub's chat header does: whether the group's messages are encrypted is
 * what "End-to-end encrypted" says, shown only where they are. The legacy
 * chat encrypts every private group's messages, so there it says "Private
 * Encrypted Group". The words are its tooltip and its accessible name; on a
 * phone, holding the lock shows them (not the row or group menu around
 * it), and a tap still goes to what is around it.
 */
export function PrivateGroupLock({
  children,
  reticulumChat,
  sx,
}: {
  /** The lock icon itself (its size and colour are the caller's). */
  children: ReactNode;
  /** Q-Chat over Reticulum, where a private group may not encrypt yet. */
  reticulumChat: boolean;
  sx?: SxProps<Theme>;
}) {
  const { t } = useTranslation(['group']);
  const label = reticulumChat
    ? t('group:groups_widget.private_group')
    : t('group:chat_group.private_encrypted_group');
  const { targetProps, tooltipProps } = useHoldTooltip();
  const extraSx = Array.isArray(sx) ? sx : [sx];

  return (
    <Tooltip title={label} {...tooltipProps}>
      <Box
        {...targetProps}
        aria-label={label}
        component="span"
        data-testid="private-group-lock"
        role="img"
        sx={[
          {
            display: 'inline-flex',
            flexShrink: 0,
            lineHeight: 0,
          },
          ...extraSx,
        ]}
      >
        {children}
      </Box>
    </Tooltip>
  );
}
