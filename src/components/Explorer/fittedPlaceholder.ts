/**
 * A search field's placeholder that fits its field. A browser cuts a
 * placeholder too long for its field wherever the field ends, mid-word,
 * and while the field has the focus not even CSS's text-overflow puts an
 * ellipsis there: on a phone (360–412 px) "Name, address or transaction
 * signature" lost its last letters. Too long, it is cut after its last
 * whole word that fits (or character, in a language written without
 * spaces) and ends with "…".
 */
import { useCallback, useEffect, useLayoutEffect, useState } from 'react';

const ELLIPSIS = '…';
const SPARE_PX = 2;
/** What a cut leaves at its end before the ellipsis: spaces and the commas, colons and the like of every language. */
const TRAILING = /[\s,;:、，；：،؛]+$/u;

/**
 * `text` as it fits `room` CSS px, as `measure` says text is drawn: whole,
 * or as much as fits with "…" after it, cut after a word where the text has
 * spaces. Unknown room (0 or less) leaves it whole.
 */
export function fitPlaceholder(
  text: string,
  room: number,
  measure: (text: string) => number
): string {
  if (!(room > 0) || measure(text) <= room) return text;
  // The places it may end: after each word, or after each character.
  const pieces = /\s/.test(text.trim())
    ? text.split(/(?<=\s)/u)
    : Array.from(text);
  let fitted = '';
  let shown = '';
  for (const piece of pieces) {
    const next = shown + piece;
    const candidate = next.replace(TRAILING, '') + ELLIPSIS;
    if (measure(candidate) > room) break;
    shown = next;
    fitted = candidate;
  }
  // Not even its first word fits: as many of its characters as do.
  if (!fitted)
    for (const char of Array.from(text)) {
      const candidate = (shown + char).replace(TRAILING, '') + ELLIPSIS;
      if (measure(candidate) > room) break;
      shown += char;
      fitted = candidate;
    }
  return fitted || ELLIPSIS;
}

let measureContext: CanvasRenderingContext2D | null = null;
/** A canvas to measure text on, or null where there is none. */
function context(): CanvasRenderingContext2D | null {
  if (!measureContext)
    try {
      measureContext = document.createElement('canvas').getContext('2d');
    } catch {
      measureContext = null;
    }
  return measureContext;
}

const px = (value: string) => {
  const n = Number.parseFloat(value);
  return Number.isFinite(n) ? n : 0;
};

/** `text` fitted to `input`: measured in its own font, again when its size or the fonts change. */
export function useFittedPlaceholder(
  input: HTMLInputElement | null,
  text: string
): string {
  const [fitted, setFitted] = useState(text);

  const fit = useCallback(() => {
    const style = input ? getComputedStyle(input) : null;
    // A pixel or two kept spare: a glyph's edge isn't cut either.
    const room =
      input && style
        ? input.clientWidth -
          px(style.paddingLeft) -
          px(style.paddingRight) -
          SPARE_PX
        : 0;
    // Not laid out yet: nothing to measure against.
    const ctx = room > 0 ? context() : null;
    if (!style || !ctx) {
      setFitted(text);
      return;
    }
    ctx.font = `${style.fontStyle} ${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
    if ('letterSpacing' in ctx)
      ctx.letterSpacing = px(style.letterSpacing) ? style.letterSpacing : '0px';
    setFitted(
      fitPlaceholder(text, room, (shown) => ctx.measureText(shown).width)
    );
  }, [input, text]);

  useLayoutEffect(fit, [fit]);

  useEffect(() => {
    if (!input) return undefined;
    // Its room as the window opens or turns, and Inter once it has loaded.
    input.addEventListener('focus', fit);
    window.addEventListener('resize', fit);
    const observer =
      typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(fit);
    observer?.observe(input);
    let live = true;
    void document.fonts?.ready.then(() => {
      if (live) fit();
    });
    return () => {
      live = false;
      input.removeEventListener('focus', fit);
      window.removeEventListener('resize', fit);
      observer?.disconnect();
    };
  }, [input, fit]);

  return fitted;
}
