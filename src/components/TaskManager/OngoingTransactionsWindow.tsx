import { useMemo, type ReactNode } from 'react';
import { Popover, useTheme } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { BACK_PRIORITY, useAndroidBack } from '../../utils/androidBack';
import { useCloseWithGoWindows } from '../../utils/closeGoWindows';
import { windowPaperSx } from '../NodeManager/nodeManagerLook';

/** The account avatar's corner of the top bar, where the window drops from. */
const AVATAR_ANCHOR = '[data-go-notifications-anchor]';

/** Where the window hangs without a top bar on screen: the top right. */
const FALLBACK_TOP_PX = 64;
const EDGE_PX = 8;

/** The avatar's corner, when it is drawn (the bar can be hidden). */
function visibleAvatarAnchor(): HTMLElement | null {
  if (typeof document === 'undefined') return null;
  const anchor = document.querySelector<HTMLElement>(AVATAR_ANCHOR);
  if (!anchor) return null;
  const box = anchor.getBoundingClientRect();
  return box.width > 0 && box.height > 0 ? anchor : null;
}

/**
 * GO's ongoing transactions window: it drops from the account avatar, the
 * way Notifications does, at Hub's size (narrower on a phone). Android Back,
 * Escape, a tap outside and GO's windows closing all close it.
 */
export function OngoingTransactionsWindow({
  open,
  onClose,
  children,
}: {
  open: boolean;
  onClose: () => void;
  children: ReactNode;
}) {
  const theme = useTheme();
  const { t } = useTranslation(['core']);

  useAndroidBack(
    () => {
      onClose();
      return true;
    },
    { enabled: open, priority: BACK_PRIORITY.dialog }
  );
  useCloseWithGoWindows(open, onClose);

  // Looked up as it opens: the bar is drawn by then.
  const anchorEl = useMemo(() => (open ? visibleAvatarAnchor() : null), [open]);

  return (
    <Popover
      anchorEl={anchorEl}
      anchorOrigin={{ horizontal: 'right', vertical: 'bottom' }}
      anchorPosition={{
        left: typeof window === 'undefined' ? 0 : window.innerWidth - EDGE_PX,
        top: FALLBACK_TOP_PX,
      }}
      anchorReference={anchorEl ? 'anchorEl' : 'anchorPosition'}
      marginThreshold={EDGE_PX}
      onClose={onClose}
      open={open}
      slotProps={{
        paper: {
          'aria-label': t('core:message.generic.ongoing_transactions', {
            postProcess: 'capitalizeFirstChar',
          }),
          role: 'dialog',
          sx: {
            ...windowPaperSx(theme),
            display: 'flex',
            flexDirection: 'column',
            maxHeight: 'min(560px, 75vh)',
            maxWidth: `calc(100vw - ${EDGE_PX * 2}px)`,
            mt: 0.75,
            overflow: 'hidden',
            width: `min(400px, calc(100vw - ${EDGE_PX * 2}px))`,
          },
        },
      }}
      transformOrigin={{ horizontal: 'right', vertical: 'top' }}
    >
      {children}
    </Popover>
  );
}
