/**
 * The Q-App or website frame shown at a point of GO's page: through GO's
 * own frames (the viewer's react-frame-component frame, same origin as GO)
 * to the first frame GO can't look into, which is the app's.
 */

/** GO's own frames are looked through at most this deep. */
const MAX_DEPTH = 4;

const isFrame = (node: Element | null): node is HTMLIFrameElement =>
  node?.tagName === 'IFRAME';

const contains = (rect: DOMRect, x: number, y: number) =>
  rect.width > 0 &&
  rect.height > 0 &&
  x >= rect.left &&
  x < rect.right &&
  y >= rect.top &&
  y < rect.bottom;

/**
 * The frame at a point of a document: the element there, or, when
 * something of GO's lies over the frame without taking touches (an edge
 * shadow), the last frame whose box holds the point.
 */
function frameAt(
  doc: Document,
  x: number,
  y: number
): HTMLIFrameElement | null {
  const found =
    typeof doc.elementFromPoint === 'function'
      ? doc.elementFromPoint(x, y)
      : null;
  if (isFrame(found)) return found;
  const frames = Array.from(doc.getElementsByTagName('iframe'));
  for (let i = frames.length - 1; i >= 0; i -= 1) {
    if (contains(frames[i].getBoundingClientRect(), x, y)) return frames[i];
  }
  return null;
}

export function appFrameAt(
  x: number,
  y: number,
  root: Document = document
): HTMLIFrameElement | null {
  let doc: Document = root;
  let left = x;
  let top = y;
  for (let depth = 0; depth < MAX_DEPTH; depth += 1) {
    const found = frameAt(doc, left, top);
    if (!found) return null;
    let inner: Document | null = null;
    try {
      inner = found.contentDocument;
    } catch {
      inner = null;
    }
    // Another origin: the app's own frame.
    if (!inner) return found;
    const rect = found.getBoundingClientRect();
    left -= rect.left + found.clientLeft;
    top -= rect.top + found.clientTop;
    doc = inner;
  }
  return null;
}

/** An origin as the page writes it, or '' when it is none. */
export function originOf(value: string): string {
  try {
    const origin = new URL(value).origin;
    return origin === 'null' ? '' : origin;
  } catch {
    return '';
  }
}
