import { useLayoutEffect, useRef, useState } from 'react';

export type PopupSize = { width: number; height: number };

export const samePopupSize = (left: PopupSize, right: PopupSize): boolean =>
  left.width === right.width && left.height === right.height;

const readWindowSize = (): PopupSize =>
  typeof window !== 'undefined'
    ? { width: window.innerWidth, height: window.innerHeight }
    : { width: 800, height: 600 };

/**
 * The window size, for a popup sized to the window (the chat's Q-Manager).
 * It is followed only while the popup is open: a resize then re-renders the
 * whole chat, and the window changes size on its own (the status bar coming
 * back after Apps, the keyboard). Opening reads it again in a layout effect,
 * so the popup's first frame already has the current size.
 */
export function useWindowSizeWhileOpen(open: boolean): PopupSize {
  const [size, setSize] = useState(readWindowSize);
  // The size last set: an unchanged one is not set again at all, which
  // could still render the chat once more.
  const sizeRef = useRef(size);
  useLayoutEffect(() => {
    if (!open) return undefined;
    const update = () => {
      const next = readWindowSize();
      if (samePopupSize(sizeRef.current, next)) return;
      sizeRef.current = next;
      setSize(next);
    };
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, [open]);
  return size;
}
