/**
 * Listens on the window of a frame GO made (the Q-App's wrapper frame). That
 * frame can be sent to another origin (by a debugger, say); from then on
 * touching its window throws, and a throw in a React cleanup takes GO's whole
 * shell down. So neither adding nor removing the listener ever throws: a
 * window out of reach simply has none.
 *
 * @returns stops listening (safe to call more than once)
 */
export function listenOnFrameWindow(
  win: Window | null | undefined,
  type: string,
  listener: EventListener
): () => void {
  if (!win) return () => {};
  try {
    win.addEventListener(type, listener);
  } catch {
    return () => {};
  }
  return () => {
    try {
      win.removeEventListener(type, listener);
    } catch {
      // Out of reach now; its listeners went with its document.
    }
  };
}
