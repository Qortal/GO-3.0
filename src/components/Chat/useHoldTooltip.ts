import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent, TouchEvent } from 'react';
import { useLongPress } from '../../hooks/useLongPress';

/** How long the tooltip stays after the finger lifts (MUI's touch default). */
const HOLD_TOOLTIP_LINGER_MS = 1500;
/**
 * A context menu this soon after a finger came down on the mark is Android's
 * own long press, not a mouse's right click.
 */
const TOUCH_CONTEXT_MENU_MS = 1500;

/**
 * A small mark (the "Admins only" shield, the "End-to-end encrypted" lock)
 * that explains itself when held, as a mouse gets it on hover. The hold is
 * the mark's own: the message row, group menu or button around it neither
 * arms its own long press, nor gets Android's long-press context menu or the
 * click after the lift. A tap still goes to what is around the mark, and a
 * mouse keeps its hover tooltip and right-click menu.
 *
 * Spread `tooltipProps` on the MUI Tooltip and `targetProps` on its child.
 */
export function useHoldTooltip() {
  const [hoverOpen, setHoverOpen] = useState(false);
  const [held, setHeld] = useState(false);
  const lingerTimer = useRef<number | null>(null);
  const touchStartedAt = useRef(0);

  const clearLinger = useCallback(() => {
    if (lingerTimer.current !== null) {
      window.clearTimeout(lingerTimer.current);
      lingerTimer.current = null;
    }
  }, []);
  useEffect(() => clearLinger, [clearLinger]);

  const showHeld = useCallback(() => {
    clearLinger();
    setHeld(true);
  }, [clearLinger]);

  const hold = useLongPress(showHeld, { stopPropagation: true });
  const holdTouchStart = hold.onTouchStart;
  const holdTouchEnd = hold.onTouchEnd;

  const onTouchStart = useCallback(
    (event: TouchEvent) => {
      touchStartedAt.current = Date.now();
      holdTouchStart(event);
    },
    [holdTouchStart]
  );

  const onTouchEnd = useCallback(
    (event: TouchEvent) => {
      holdTouchEnd(event);
      clearLinger();
      lingerTimer.current = window.setTimeout(() => {
        lingerTimer.current = null;
        setHeld(false);
      }, HOLD_TOOLTIP_LINGER_MS);
    },
    [clearLinger, holdTouchEnd]
  );

  const onContextMenu = useCallback(
    (event: MouseEvent) => {
      if (Date.now() - touchStartedAt.current > TOUCH_CONTEXT_MENU_MS) return;
      event.preventDefault();
      event.stopPropagation();
      showHeld();
    },
    [showHeld]
  );

  const onOpen = useCallback(() => setHoverOpen(true), []);
  const onClose = useCallback(() => {
    clearLinger();
    setHoverOpen(false);
    setHeld(false);
  }, [clearLinger]);

  return {
    tooltipProps: {
      // The hold is handled here, with the slop that keeps a scroll a scroll.
      disableTouchListener: true,
      onClose,
      onOpen,
      open: held || hoverOpen,
    },
    targetProps: {
      onClickCapture: hold.onClickCapture,
      onContextMenu,
      onTouchCancel: onTouchEnd,
      onTouchEnd,
      onTouchMove: hold.onTouchMove,
      onTouchStart,
    },
  };
}
