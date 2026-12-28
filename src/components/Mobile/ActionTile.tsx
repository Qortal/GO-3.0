import { Box, ButtonBase, Typography, useTheme } from '@mui/material';
import { alpha, darken } from '@mui/material/styles';
import type { SvgIconComponent } from '@mui/icons-material';

type ActionTileProps = {
  icon: SvgIconComponent;
  label: string;
  onClick: () => void;
  /** Red for one that closes or removes something. */
  tone?: 'primary' | 'error';
  /** For one that is on or off: which it is. */
  pressed?: boolean;
  disabled?: boolean;
};

/**
 * One of the big buttons in a row at the top of a small window (the link of
 * a page, an open tab's menu): what it does, under its icon.
 */
export const ActionTile = ({
  icon: Icon,
  label,
  onClick,
  tone = 'primary',
  pressed,
  disabled,
}: ActionTileProps) => {
  const theme = useTheme();
  const color = theme.palette[tone].main;
  const isDark = theme.palette.mode === 'dark';
  return (
    <ButtonBase
      aria-pressed={pressed}
      disabled={disabled}
      onClick={onClick}
      sx={{
        alignItems: 'center',
        borderRadius: '14px',
        display: 'flex',
        flexDirection: 'column',
        gap: 0.6,
        justifyContent: 'flex-start',
        minWidth: 0,
        opacity: disabled ? 0.4 : 1,
        px: 0,
        py: 0.75,
        '&:active > span:first-of-type': { transform: 'scale(0.93)' },
      }}
    >
      <Box
        component="span"
        sx={{
          alignItems: 'center',
          backgroundColor: pressed ? color : alpha(color, isDark ? 0.16 : 0.2),
          borderRadius: '15px',
          // The light theme's blue is too pale for a line drawing on its tint.
          color: pressed
            ? theme.palette[tone].contrastText
            : isDark
              ? color
              : darken(color, tone === 'primary' ? 0.35 : 0.1),
          display: 'flex',
          height: 46,
          justifyContent: 'center',
          transition: 'background-color 160ms ease, transform 140ms ease',
          width: 46,
        }}
      >
        <Icon sx={{ fontSize: 23 }} />
      </Box>
      <Typography
        component="span"
        sx={{
          color: 'text.primary',
          display: '-webkit-box',
          fontSize: '0.65rem',
          fontWeight: 600,
          letterSpacing: '-0.015em',
          hyphens: 'auto',
          lineHeight: 1.2,
          maxWidth: '100%',
          overflow: 'hidden',
          overflowWrap: 'break-word',
          textAlign: 'center',
          WebkitBoxOrient: 'vertical',
          WebkitLineClamp: 2,
        }}
      >
        {label}
      </Typography>
    </ButtonBase>
  );
};
