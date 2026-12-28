import type { ReactNode } from 'react';
import { Box, ButtonBase, Tooltip, useTheme } from '@mui/material';
import { alpha } from '@mui/material/styles';
import type { SvgIconComponent } from '@mui/icons-material';

/** The circle, and what a button with words is wider than its words. */
export const TOP_BAR_BUTTON_PX = 34;
const TEXT_ICON_PX = 16;
const TEXT_GAP_PX = 4;
const TEXT_PAD_PX = 8;
const BARE_TEXT_PAD_PX = 10;
export const TOP_BAR_TEXT_BUTTON_EXTRA_PX =
  TEXT_ICON_PX + TEXT_GAP_PX + TEXT_PAD_PX * 2;
/** The same for one with its words alone. */
export const TOP_BAR_BARE_TEXT_BUTTON_EXTRA_PX = BARE_TEXT_PAD_PX * 2;

export const topBarTextSx = {
  fontSize: 12,
  fontWeight: 700,
  lineHeight: 1,
  whiteSpace: 'nowrap',
} as const;

type TopBarIconButtonProps = {
  icon: SvgIconComponent;
  /** What it does: for screen readers, and shown on a long press. */
  label: string;
  onClick: () => void;
  /** Its own colour, as the big buttons under the bar have. */
  tone: string;
  /** For one that shows a page: whether that page is on screen. */
  selected?: boolean;
  /** On the lower corner of the circle. */
  badge?: ReactNode;
  /** A word or two beside the icon, where there is room. */
  text?: string;
  /** The words in place of the icon, where there is not. */
  textOnly?: boolean;
};

/** One of the Apps window's small round buttons in the top bar. */
export const TopBarIconButton = ({
  icon: Icon,
  label,
  onClick,
  tone,
  selected,
  badge,
  text,
  textOnly = false,
}: TopBarIconButtonProps) => {
  const theme = useTheme();
  const isDark = theme.palette.mode === 'dark';
  return (
    <Tooltip enterTouchDelay={450} leaveTouchDelay={1800} title={label}>
      <ButtonBase
        aria-label={label}
        aria-pressed={selected}
        onClick={onClick}
        sx={{
          borderRadius: 999,
          // Four fit beside the online count and the picture from 320px on.
          flex: text ? '0 0 auto' : '0 1 42px',
          height: 44,
          minWidth: TOP_BAR_BUTTON_PX,
          '&:active > span': { transform: 'scale(0.92)' },
        }}
      >
        <Box
          component="span"
          sx={{
            alignItems: 'center',
            backgroundColor: alpha(
              tone,
              selected ? (isDark ? 0.3 : 0.24) : isDark ? 0.14 : 0.12
            ),
            borderRadius: text ? 999 : '50%',
            boxShadow: selected ? `0 0 0 1.5px ${alpha(tone, 0.75)}` : 'none',
            color: tone,
            display: 'flex',
            flexShrink: 0,
            gap: `${TEXT_GAP_PX}px`,
            height: TOP_BAR_BUTTON_PX,
            justifyContent: 'center',
            position: 'relative',
            px: text ? `${textOnly ? BARE_TEXT_PAD_PX : TEXT_PAD_PX}px` : 0,
            transition:
              'background-color 200ms ease, box-shadow 200ms ease, transform 140ms ease',
            width: text ? 'auto' : TOP_BAR_BUTTON_PX,
          }}
        >
          {text && textOnly ? null : (
            <Icon sx={{ fontSize: text ? TEXT_ICON_PX : 19 }} />
          )}
          {text ? (
            <Box
              component="span"
              sx={{ ...topBarTextSx, color: 'text.primary' }}
            >
              {text}
            </Box>
          ) : null}
          {badge}
        </Box>
      </ButtonBase>
    </Tooltip>
  );
};
