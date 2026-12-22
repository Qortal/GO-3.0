import { Box, Chip, Tooltip, Typography } from '@mui/material';
import type { SxProps, Theme } from '@mui/material/styles';
import ShieldRoundedIcon from '@mui/icons-material/ShieldRounded';
import { useTranslation } from 'react-i18next';
import { qchatMetaTextSize } from './reticulumChatTextScale';
import { useHoldTooltip } from './useHoldTooltip';

export type AdminsOnlyBadgeVariant = 'message' | 'channel' | 'chip';

/**
 * "Admins only": on a message sealed with the admin key (`message`: the
 * shield and the words, sized like the time beside it), the shield alone
 * where there is no room for words (`channel`: an admins-only channel's row,
 * the phone header's channel line, a grouped message, a message's time line
 * on a phone) and the outlined chip
 * of the wider layouts (`chip`: the channel header and the composer). Its
 * tooltip, also its accessible name, says who can read it; on a phone,
 * holding the mark shows it (not the menu of the row around it). Never
 * takes more than its own line height, so nothing around it moves.
 */
export function AdminsOnlyBadge({
  variant,
  iconSize = 14,
  sx,
}: {
  variant: AdminsOnlyBadgeVariant;
  /** The shield of the `channel` variant (px or a CSS size). */
  iconSize?: number | string;
  sx?: SxProps<Theme>;
}) {
  const { t } = useTranslation(['group']);
  const label = t('group:chat_e2e_ui.admins_only', {
    postProcess: 'capitalizeFirstChar',
  });
  const tooltip = t('group:chat_e2e_ui.admins_only_tooltip');
  const { targetProps, tooltipProps } = useHoldTooltip();
  const extraSx = Array.isArray(sx) ? sx : [sx];

  if (variant === 'chip') {
    return (
      <Tooltip title={tooltip} {...tooltipProps}>
        <Chip
          {...targetProps}
          data-testid="admins-only-badge"
          data-variant="chip"
          icon={<ShieldRoundedIcon aria-hidden />}
          label={label}
          size="small"
          sx={[
            (theme) => ({
              borderColor: theme.palette.warning.main,
              color: theme.palette.warning.main,
              flexShrink: 0,
              fontSize: 12,
              fontWeight: 600,
              height: 22,
              '& .MuiChip-icon': {
                color: theme.palette.warning.main,
                fontSize: 15,
              },
            }),
            ...extraSx,
          ]}
          variant="outlined"
        />
      </Tooltip>
    );
  }

  if (variant === 'channel') {
    return (
      <Tooltip title={tooltip} {...tooltipProps}>
        <Box
          {...targetProps}
          component="span"
          data-testid="admins-only-badge"
          data-variant="channel"
          role="img"
          sx={[
            { display: 'inline-flex', flexShrink: 0, lineHeight: 0 },
            ...extraSx,
          ]}
        >
          <ShieldRoundedIcon
            aria-hidden
            sx={(theme) => ({
              color: theme.palette.warning.main,
              fontSize: iconSize,
            })}
          />
        </Box>
      </Tooltip>
    );
  }

  return (
    <Tooltip title={tooltip} {...tooltipProps}>
      <Box
        {...targetProps}
        component="span"
        data-testid="admins-only-badge"
        data-variant="message"
        sx={[
          (theme) => ({
            alignItems: 'center',
            color: theme.palette.warning.main,
            display: 'inline-flex',
            flexShrink: 0,
            gap: '3px',
            lineHeight: 1,
          }),
          ...extraSx,
        ]}
      >
        <ShieldRoundedIcon
          aria-hidden
          sx={{ fontSize: qchatMetaTextSize(12.5) }}
        />
        <Typography
          component="span"
          sx={{
            color: 'inherit',
            fontFamily: 'Inter',
            fontSize: qchatMetaTextSize(11),
            fontWeight: 600,
            lineHeight: 1,
            whiteSpace: 'nowrap',
          }}
        >
          {label}
        </Typography>
      </Box>
    </Tooltip>
  );
}
