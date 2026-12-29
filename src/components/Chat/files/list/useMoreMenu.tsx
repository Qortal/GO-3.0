import { type MouseEvent, type ReactNode, useState } from 'react';
import {
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  type SxProps,
  type Theme,
} from '@mui/material';
import MoreVertRoundedIcon from '@mui/icons-material/MoreVertRounded';

export type MoreMenuItem = {
  icon: ReactNode;
  label: string;
  run: () => void;
};

/**
 * What else can be done with something: three dots with a menu, which a long
 * press on the thing itself opens too (`onContextMenu`, for what is around).
 */
export function useMoreMenu(
  items: MoreMenuItem[],
  label: string,
  sx?: SxProps<Theme>
): {
  menu: ReactNode;
  onContextMenu: (event: MouseEvent<HTMLElement>) => void;
} {
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);
  const onContextMenu = (event: MouseEvent<HTMLElement>) => {
    if (!items.length) return;
    event.preventDefault();
    setAnchor(event.currentTarget);
  };
  if (!items.length) return { menu: null, onContextMenu };
  return {
    menu: (
      <>
        <IconButton
          aria-expanded={Boolean(anchor)}
          aria-haspopup="menu"
          aria-label={label}
          onClick={(event) => {
            event.stopPropagation();
            setAnchor(event.currentTarget);
          }}
          sx={[
            { color: 'text.secondary', flexShrink: 0, height: 40, width: 40 },
            ...(Array.isArray(sx) ? sx : sx ? [sx] : []),
          ]}
        >
          <MoreVertRoundedIcon sx={{ fontSize: 20 }} />
        </IconButton>
        <Menu
          anchorEl={anchor}
          onClick={(event) => event.stopPropagation()}
          onClose={() => setAnchor(null)}
          open={Boolean(anchor)}
        >
          {items.map(({ icon, label: itemLabel, run }) => (
            <MenuItem
              key={itemLabel}
              onClick={() => {
                setAnchor(null);
                run();
              }}
            >
              <ListItemIcon>{icon}</ListItemIcon>
              <ListItemText>{itemLabel}</ListItemText>
            </MenuItem>
          ))}
        </Menu>
      </>
    ),
    onContextMenu,
  };
}
