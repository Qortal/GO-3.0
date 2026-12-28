import { type RefObject, useLayoutEffect, useState } from 'react';
import {
  TOP_BAR_BUTTON_PX,
  TOP_BAR_TEXT_BUTTON_EXTRA_PX,
} from './TopBarIconButton';

/** The least there is between two buttons, and beside the first and last. */
const MIN_GAP_PX = 6;

/** full: the words; short: the last one cut short; none: icons only. */
export type TextRoom = 'full' | 'short' | 'none';

/** What fits in `room` pixels, beside `icons` buttons that have no words. */
export function textRoomFor(
  room: number,
  icons: number,
  words: { full: number[]; short: number[] }
): TextRoom {
  const fits = (widths: number[]) =>
    icons * TOP_BAR_BUTTON_PX +
      widths.reduce((sum, w) => sum + w + TOP_BAR_TEXT_BUTTON_EXTRA_PX, 0) +
      (icons + widths.length + 1) * MIN_GAP_PX <=
    room;
  if (fits(words.full)) return 'full';
  return fits(words.short) ? 'short' : 'none';
}

/**
 * Whether the words of the Apps window's small buttons fit in their place in
 * the top bar. `measure` holds the words, unseen: one element for each
 * button that has them, and after those the last button's short one.
 */
export function useTextRoom(
  slot: HTMLElement | null,
  measure: RefObject<HTMLElement | null>,
  icons: number,
  enabled: boolean,
  /** The words, for when the language changes. */
  words: string
): TextRoom {
  const [room, setRoom] = useState<TextRoom>('none');
  useLayoutEffect(() => {
    const box = measure.current;
    if (!enabled || !slot || !box) {
      setRoom('none');
      return undefined;
    }
    const look = () => {
      const widths = Array.from(
        box.children,
        (word) => (word as HTMLElement).getBoundingClientRect().width
      );
      const short = widths.pop() ?? 0;
      setRoom(
        textRoomFor(slot.clientWidth, icons, {
          full: widths,
          short: [...widths.slice(0, -1), short],
        })
      );
    };
    look();
    if (typeof ResizeObserver === 'undefined') return undefined;
    // The words' size too: Android's text size can change while GO is open.
    const observer = new ResizeObserver(look);
    observer.observe(slot);
    observer.observe(box);
    return () => observer.disconnect();
  }, [enabled, icons, measure, slot, words]);
  return enabled ? room : 'none';
}
