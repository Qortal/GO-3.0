import { Box, Tooltip, Typography } from '@mui/material';
import type { SxProps, Theme } from '@mui/material/styles';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import { useTranslation } from 'react-i18next';
import { useHoldTooltip } from './useHoldTooltip';

export type E2eEncryptedLabelConversation = 'group' | 'direct';
export type E2eEncryptedLabelVariant = 'line' | 'icon';

/**
 * "End-to-end encrypted" for a group or direct message whose new messages
 * are sealed: the lock and the words where a line has room for them
 * (`line`), the lock alone beside a name where it has not (`icon`: the phone
 * chat headers). Green, as in Hub's chat headers. Its tooltip, also its
 * accessible name, says who can read the messages and that photos and files
 * aren't encrypted yet; on a phone, holding the label shows it (not the
 * group menu or button around it). Never taller than its line, so nothing
 * moves.
 */
export function E2eEncryptedLabel({
  conversation,
  variant,
  iconSize,
  sx,
}: {
  conversation: E2eEncryptedLabelConversation;
  variant: E2eEncryptedLabelVariant;
  /** The lock's size in px (default: 13 on a line, 14 beside a name). */
  iconSize?: number;
  sx?: SxProps<Theme>;
}) {
  const { t } = useTranslation(['core', 'group']);
  const label =
    conversation === 'direct'
      ? t('core:message.generic.dm_e2e_label')
      : t('group:chat_e2e_ui.header.encrypted');
  const tooltip =
    conversation === 'direct'
      ? t('core:message.generic.dm_e2e_tooltip')
      : t('group:chat_e2e_ui.header.encrypted_tooltip');
  const { targetProps, tooltipProps } = useHoldTooltip();
  const extraSx = Array.isArray(sx) ? sx : [sx];

  if (variant === 'icon') {
    return (
      // Named by the words it stands for; the tooltip describes it.
      <Tooltip describeChild title={tooltip} {...tooltipProps}>
        <Box
          {...targetProps}
          aria-label={label}
          component="span"
          data-testid="e2e-encrypted-label"
          data-variant="icon"
          role="img"
          sx={[
            (theme) => ({
              color: theme.palette.success.main,
              display: 'inline-flex',
              flexShrink: 0,
              lineHeight: 0,
            }),
            ...extraSx,
          ]}
        >
          <LockRoundedIcon aria-hidden sx={{ fontSize: iconSize ?? 14 }} />
        </Box>
      </Tooltip>
    );
  }

  return (
    <Tooltip title={tooltip} {...tooltipProps}>
      <Box
        {...targetProps}
        data-testid="e2e-encrypted-label"
        data-variant="line"
        sx={[
          (theme) => ({
            alignItems: 'center',
            color: theme.palette.success.main,
            display: 'flex',
            gap: '4px',
            minWidth: 0,
          }),
          ...extraSx,
        ]}
      >
        <LockRoundedIcon
          aria-hidden
          sx={{ flexShrink: 0, fontSize: iconSize ?? 13 }}
        />
        <Typography
          component="span"
          sx={{
            color: 'inherit',
            fontSize: 11.5,
            fontWeight: 600,
            lineHeight: 1.25,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
          }}
        >
          {label}
        </Typography>
      </Box>
    </Tooltip>
  );
}
