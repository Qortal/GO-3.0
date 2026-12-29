import { useId, type ElementType, type ReactNode } from 'react';
import { Box, Tooltip, Typography, useTheme } from '@mui/material';
import { useTapTooltip } from '../../hooks/useTapTooltip';

type Props = {
  color: string;
  hint: ReactNode;
  Icon: ElementType;
  label: string;
} & Record<`data-${string}`, string>;

/**
 * A small still icon beside a message's time, with its tooltip, touch target
 * and accessible name and description.
 */
export const MessageGlyph = ({
  color,
  hint,
  Icon,
  label,
  ...dataAttributes
}: Props) => {
  const theme = useTheme();
  const hintId = useId();
  const { targetProps, tooltipProps } = useTapTooltip();

  return (
    <Tooltip
      {...tooltipProps}
      title={
        <>
          <Typography
            component="span"
            sx={{ display: 'block' }}
            variant="caption"
          >
            <strong>{label}</strong>
          </Typography>
          <Typography
            component="span"
            sx={{ display: 'block' }}
            variant="caption"
          >
            {hint}
          </Typography>
        </>
      }
    >
      {/* Focusable so the tooltip opens from the keyboard; the hint is also
          the accessible description. Padding with a matching negative margin
          gives a 25 px target around the 13 px icon without moving it. A tap
          shows the tooltip only, not the row's quick-action bar. */}
      <Box
        aria-describedby={hintId}
        aria-label={label}
        component="span"
        {...dataAttributes}
        {...targetProps}
        role="img"
        tabIndex={0}
        sx={{
          alignItems: 'center',
          borderRadius: '50%',
          color,
          cursor: 'help',
          display: 'inline-flex',
          flexShrink: 0,
          lineHeight: 1,
          margin: '-6px',
          marginLeft: '-2px',
          padding: '6px',
          verticalAlign: 'middle',
          '&:focus-visible': {
            outline: `2px solid ${theme.palette.primary.main}`,
            outlineOffset: '-2px',
          },
        }}
      >
        <Icon aria-hidden sx={{ fontSize: '13px' }} />
        <Box
          component="span"
          id={hintId}
          sx={{
            border: 0,
            clip: 'rect(0 0 0 0)',
            height: '1px',
            margin: '-1px',
            overflow: 'hidden',
            padding: 0,
            position: 'absolute',
            whiteSpace: 'nowrap',
            width: '1px',
          }}
        >
          {hint}
        </Box>
      </Box>
    </Tooltip>
  );
};
