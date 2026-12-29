import { useCallback, useEffect, useRef, useState } from 'react';
import type { MouseEvent } from 'react';

/** How long the tooltip stays after a tap, unless something else is tapped. */
const TAP_TOOLTIP_MS = 4000;
/** What the browser still sends for a mouse after a finger's tap. */
const AFTER_TOUCH_MS = 1000;

/**
 * A tooltip that a tap opens, however short. MUI opens one on a timer that
 * the lifted finger cancels, so where a touch makes a list row render first,
 * a quick tap showed nothing. A mouse and the keyboard keep MUI's own way.
 *
 * Spread `tooltipProps` on the MUI Tooltip and `targetProps` on its child.
 */
export function useTapTooltip() {
  const [open, setOpen] = useState(false);
  const closeTimerRef = useRef<number | undefined>(undefined);
  const touchedAtRef = useRef(-Infinity);

  useEffect(() => () => window.clearTimeout(closeTimerRef.current), []);

  const justTouched = () => Date.now() - touchedAtRef.current < AFTER_TOUCH_MS;

  const onOpen = useCallback(() => {
    if (!justTouched()) setOpen(true);
  }, []);
  const onClose = useCallback(() => {
    window.clearTimeout(closeTimerRef.current);
    setOpen(false);
  }, []);
  const onTouchEnd = useCallback(() => {
    touchedAtRef.current = Date.now();
  }, []);
  const onClick = useCallback((event: MouseEvent) => {
    // The tooltip answers the tap, not what is around it.
    event.stopPropagation();
    if (!justTouched()) return;
    window.clearTimeout(closeTimerRef.current);
    setOpen(true);
    closeTimerRef.current = window.setTimeout(
      () => setOpen(false),
      TAP_TOOLTIP_MS
    );
  }, []);

  return {
    targetProps: { onClick, onTouchEnd },
    tooltipProps: { disableTouchListener: true, onClose, onOpen, open },
  };
}
