import { type RefObject, useMemo, useRef } from 'react';
import { listenOnFrameWindow } from '../../utils/frameWindowListener';
import type { AppLine, LineApp, LineMessage } from './appLine';

/**
 * The origin a Q-App frame was opened on, or null when its src is empty,
 * unreadable or has no origin of its own (about:blank, data:). Q-Apps are
 * always served over http(s) (the node, or a local dev server in Dev Mode),
 * and every Q-App on one node shares this origin.
 */
export const qappFrameOrigin = (
  frame: HTMLIFrameElement | null | undefined
): string | null => {
  const src = frame?.src;
  if (!src) return null;
  try {
    const url = new URL(src);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
};

/**
 * The line to an app in a frame. The frame's window tells one app from
 * another. The origin can't: every Q-App on one node shares it. It says that
 * the page in the frame is still one from the address GO opened. A frame with
 * no http(s) address (being reset, or between two apps) may still hold the
 * page before, which must not ask under this app's name.
 */
export const createFrameLine = ({
  app,
  frame,
  frameWindow,
}: {
  app: LineApp;
  /** The app's frame as it is now, read for each message. */
  frame: () => HTMLIFrameElement | null | undefined;
  /** The window the frame stands in: its page's messages arrive there. */
  frameWindow: Window | null | undefined;
}): AppLine => {
  /** The app's page: its window, and the origin it was opened on. */
  const page = () => {
    const element = frame();
    const window = element?.contentWindow;
    const origin = qappFrameOrigin(element);
    return window && origin ? { window, origin } : null;
  };

  return {
    app: Object.freeze({ ...app }),
    isOpen: () => page() !== null,
    send: (message) => {
      const to = page();
      if (!to) return false;
      try {
        to.window.postMessage(message, to.origin);
        return true;
      } catch (error) {
        console.error('Failed to send a message to an app:', error);
        return false;
      }
    },
    listen: (listener) =>
      listenOnFrameWindow(frameWindow, 'message', (event: MessageEvent) => {
        const from = page();
        if (!from || event.source !== from.window) return;
        if (event.origin !== from.origin) return;
        const port = event.ports?.[0];
        const answer: LineMessage['answer'] =
          port && ((message) => port.postMessage(message));
        listener({ data: event.data, answer });
      }),
  };
};

/** The line of a viewer's frame: the same one for as long as its app is. */
export const useFrameLine = (
  frameWindow: Window | null | undefined,
  iframeRef: RefObject<HTMLIFrameElement | null> | null | undefined,
  app: LineApp
): AppLine => {
  const ref = useRef(iframeRef);
  ref.current = iframeRef;
  const { tabId, name, service, identifier } = app;
  const isDevMode = Boolean(app.isDevMode);
  const isPrivate = Boolean(app.isPrivate);
  const isPreview = Boolean(app.isPreview);
  return useMemo(
    () =>
      createFrameLine({
        app: {
          tabId,
          name,
          service,
          identifier,
          isDevMode,
          isPrivate,
          isPreview,
        },
        frame: () => ref.current?.current,
        frameWindow,
      }),
    [
      frameWindow,
      tabId,
      name,
      service,
      identifier,
      isDevMode,
      isPrivate,
      isPreview,
    ]
  );
};
