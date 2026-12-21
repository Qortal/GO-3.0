import { useCallback, useState, type ReactNode } from 'react';
import {
  ListItemIcon,
  Menu,
  MenuItem,
  Typography,
  useTheme,
} from '@mui/material';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import { BACK_PRIORITY, useAndroidBack } from '../utils/androidBack';

/**
 * GO: a menu row that opens a second menu beside it.
 *
 * Hub builds its notification and mute submenus with react-contexify, which
 * opens them on hover. GO's menus are MUI menus used mostly by touch, so the
 * row opens its own menu on tap instead. Android Back closes that menu before
 * the one under it.
 */
export function GoSubmenu({
  icon,
  label,
  children,
  disabled = false,
}: {
  icon?: ReactNode;
  label: ReactNode;
  /** The submenu's rows; the function form gets a way to close the submenu. */
  children: ReactNode | ((closeSubmenu: () => void) => ReactNode);
  disabled?: boolean;
}) {
  const theme = useTheme();
  const [anchorEl, setAnchorEl] = useState<HTMLElement | null>(null);
  const open = Boolean(anchorEl);
  const closeSubmenu = useCallback(() => setAnchorEl(null), []);

  useAndroidBack(
    () => {
      closeSubmenu();
      return true;
    },
    // Above the menu that holds this row, so Back closes this one first.
    { priority: BACK_PRIORITY.dialog + 1, enabled: open }
  );

  return (
    <>
      <MenuItem
        aria-expanded={open}
        aria-haspopup="menu"
        disabled={disabled}
        onClick={(event) => {
          event.stopPropagation();
          setAnchorEl(event.currentTarget);
        }}
        selected={open}
      >
        {icon && <ListItemIcon sx={{ minWidth: '32px' }}>{icon}</ListItemIcon>}
        <Typography
          variant="inherit"
          sx={{ flex: 1, fontSize: '14px', minWidth: 0 }}
        >
          {label}
        </Typography>
        <ChevronRightRoundedIcon sx={{ fontSize: 20, ml: 1, opacity: 0.7 }} />
      </MenuItem>
      <Menu
        anchorEl={anchorEl}
        anchorOrigin={{ horizontal: 'right', vertical: 'top' }}
        disableAutoFocus
        disableAutoFocusItem
        disableEnforceFocus
        disableRestoreFocus
        onClick={(event) => event.stopPropagation()}
        onClose={closeSubmenu}
        open={open}
        slotProps={{
          paper: {
            sx: {
              backgroundColor: `color-mix(in srgb, ${theme.palette.background.surface} 70%, #000)`,
              backgroundImage: 'none',
              border: `1px solid ${theme.palette.divider}`,
              borderRadius: '8px',
              boxShadow: '0 12px 28px rgba(0, 0, 0, 0.28)',
              maxWidth: 'calc(100vw - 24px)',
              minWidth: 220,
              padding: theme.spacing(0.65),
              '& .MuiMenuItem-root': {
                borderRadius: '6px',
                fontSize: '13px',
                fontWeight: 600,
                minHeight: 36,
                padding: theme.spacing(0.65, 1),
                whiteSpace: 'normal',
                // Finger-sized rows on phones, as in the menus that open this.
                [theme.breakpoints.down('md')]: { minHeight: 44 },
              },
            },
          },
        }}
        transformOrigin={{ horizontal: 'left', vertical: 'top' }}
      >
        {typeof children === 'function' ? children(closeSubmenu) : children}
      </Menu>
    </>
  );
}
