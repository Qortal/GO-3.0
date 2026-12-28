import { useEffect, useRef } from 'react';
import { ANDROID_BACK_EVENT } from '../bridge/capacitorBridge';

/**
 * Centralized Android hardware-back dispatcher.
 *
 * The Capacitor bridge dispatches a cancelable `ANDROID_BACK_EVENT` on every
 * hardware back press and minimizes the app only if nobody consumes it. Raw
 * `addEventListener` listeners fire in registration order with no notion of
 * priority, which is fragile when several overlays are mounted at once
 * (settings dialog over a chat detail over the tab shell, etc.).
 *
 * This module layers a small priority registry on top of that event: handlers
 * registered with a higher priority run first, and the first handler that
 * returns `true` consumes the press (preventing the default minimize). Handlers
 * registered later at the same priority run before earlier ones, so the most
 * recently mounted overlay wins ties — which matches user expectation.
 *
 * A window or menu without a handler of its own closes too: see
 * {@link closeWindowWithoutHandler}.
 */

/** Return `true` to consume the back press and stop propagation. */
type AndroidBackHandler = () => boolean;

interface BackEntry {
  handler: AndroidBackHandler;
  priority: number;
  seq: number;
  /**
   * The window on top when the handler was added: usually the handler's own.
   * Undefined until it was looked up, see {@link windowOf}. Null when it has
   * none.
   */
  window?: Element | null;
}

/** The MUI windows, drawers and menus on the page, the last one on top. */
const shownWindows = (): HTMLElement[] =>
  typeof document === 'undefined'
    ? []
    : [
        ...document.querySelectorAll<HTMLElement>(
          '.MuiModal-root:not(.MuiModal-hidden)'
        ),
      ];

/** One that is closing stays on the page while its backdrop fades out. */
const isClosing = (shown: HTMLElement): boolean =>
  shown.querySelector<HTMLElement>(':scope > .MuiBackdrop-root')?.style
    .opacity === '0';

const topWindow = (): HTMLElement | null =>
  shownWindows()
    .filter((shown) => !isClosing(shown))
    .pop() ?? null;

/** Presses Escape in a window. Returns whether something in it took the key. */
function pressEscapeIn(open: HTMLElement): boolean {
  // From the field in use when there is one, as on a keyboard: a list of
  // suggestions under it closes before the window does.
  const active = document.activeElement;
  const target = active && open.contains(active) ? active : open;
  let taken = true;
  const onUntaken = () => {
    taken = false;
  };
  window.addEventListener('keydown', onUntaken);
  target.dispatchEvent(
    new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })
  );
  window.removeEventListener('keydown', onUntaken);
  return taken;
}

/**
 * Closes the window on top as Escape would. Returns false when there is none,
 * or when it is one with Escape turned off (a game under way).
 */
function closeTopWindow(): boolean {
  const shown = shownWindows();
  const open = shown.filter((one) => !isClosing(one));
  if (open.length === 0) return false;
  // MUI stops the key when it passes it on to the window's onClose. Only the
  // window opened last does that, wherever it is on the page.
  if (open.reverse().some(pressEscapeIn)) return true;
  // While a window over this one fades out, MUI doesn't let this one take the
  // key yet. The press must not go on to what is behind both.
  return shown.length > open.length;
}

/**
 * A window that opens together with its handler is only in the page once the
 * effects have run, so it is looked up right after, or by the first press.
 */
function windowOf(entry: BackEntry): Element | null {
  if (entry.window === undefined) entry.window = topWindow();
  return entry.window;
}

const entries: BackEntry[] = [];
let seqCounter = 0;
let listening = false;
/** Run at the start of every press, before the handlers are picked. */
const beforeDispatch = new Set<() => void>();

function listen(): void {
  if (!listening && typeof window !== 'undefined') {
    window.addEventListener(ANDROID_BACK_EVENT, dispatch);
    listening = true;
  }
}

/** Conventional priority bands so call sites stay readable. */
export const BACK_PRIORITY = {
  /** Active call / full-screen media surfaces. */
  call: 100,
  /** Modal dialogs (settings, request prompts). */
  dialog: 80,
  /** Slide-in overlays (drawers, minting). */
  overlay: 70,
  /**
   * Screens stacked on an open conversation (the phone member list). Below
   * `overlay` so a drawer opened from the sheet closes before the sheet.
   */
  sheet: 60,
  /** In-section detail views (open chat thread, forum thread). */
  detail: 40,
  /** Section-level toggles (groups <-> DMs). */
  section: 30,
  /** Top-level view mode (return to Home). */
  root: 10,
} as const;

/** Runs the handlers below `belowPriority`, highest first; true if one took it. */
function runHandlers(belowPriority = Infinity): boolean {
  const ordered = entries
    .filter((entry) => entry.priority < belowPriority)
    .sort((a, b) => b.priority - a.priority || b.seq - a.seq);
  for (const entry of ordered) {
    let consumed = false;
    try {
      consumed = entry.handler();
    } catch {
      consumed = false;
    }
    if (consumed) return true;
  }
  return false;
}

function dispatch(ev: Event): void {
  // Work still on its way that the press must see done goes first, so the
  // handlers picked below are those of where it went.
  for (const before of [...beforeDispatch]) {
    try {
      before();
    } catch {
      // The press goes on regardless.
    }
  }
  if (
    runHandlers() &&
    typeof (ev as CustomEvent).preventDefault === 'function'
  ) {
    ev.preventDefault();
  }
}

/**
 * Finishes a back press that a handler took but then decided not to use (it
 * asked something first, such as a Q-App, and the answer was "not mine"):
 * the handlers below `belowPriority` get it, and if none takes it GO goes to
 * the background, as for any back press nobody takes.
 */
export function continueAndroidBack(belowPriority: number): void {
  if (runHandlers(belowPriority)) return;
  void import('@capacitor/app')
    .then(({ App }) => App.minimizeApp())
    .catch(() => {
      // minimizeApp is Android-only; ignore elsewhere.
    });
}

/**
 * Register a back handler. Returns an unregister function. Most callers should
 * prefer the {@link useAndroidBack} hook.
 */
export function registerAndroidBackHandler(
  handler: AndroidBackHandler,
  priority: number = BACK_PRIORITY.root,
  underWindows = false
): () => void {
  const entry: BackEntry = {
    handler,
    priority,
    seq: seqCounter++,
    window: underWindows ? null : undefined,
  };
  entries.push(entry);
  queueMicrotask(() => windowOf(entry));
  listen();
  return () => {
    const idx = entries.indexOf(entry);
    if (idx >= 0) entries.splice(idx, 1);
  };
}

/**
 * Run `before` at the start of every back press, before any handler is
 * picked: for a change still on its way that the press must act on (a round
 * button's section switch waiting for its frame, see tabTapSwitch). It may
 * render synchronously (flushSync); handlers it registers or removes count
 * for this press. Returns an unregister function.
 */
export function registerBeforeAndroidBack(before: () => void): () => void {
  beforeDispatch.add(before);
  listen();
  return () => {
    beforeDispatch.delete(before);
  };
}

/**
 * React hook to participate in the Android back stack. The handler is kept in a
 * ref so it always sees fresh state without re-registering on every render.
 *
 * @param handler returns `true` to consume the press.
 * @param options.priority one of {@link BACK_PRIORITY} (default: root).
 * @param options.enabled when false the handler is not registered.
 * @param options.underWindows for a card drawn below the windows, which can
 * open by itself while one is open: that window then closes first.
 */
export function useAndroidBack(
  handler: AndroidBackHandler,
  options?: { priority?: number; enabled?: boolean; underWindows?: boolean }
): void {
  const priority = options?.priority ?? BACK_PRIORITY.root;
  const enabled = options?.enabled ?? true;
  const underWindows = options?.underWindows ?? false;
  const handlerRef = useRef(handler);
  handlerRef.current = handler;

  useEffect(() => {
    if (!enabled) return;
    return registerAndroidBackHandler(
      () => handlerRef.current(),
      priority,
      underWindows
    );
  }, [enabled, priority, underWindows]);
}

/**
 * Most windows and menus have no handler of their own. Without this, Back
 * acted on what is behind them: it left the chat or the app, with the window
 * still open.
 */
function closeWindowWithoutHandler(): boolean {
  const top = topWindow();
  if (!top || entries.some((entry) => windowOf(entry) === top)) return false;
  return closeTopWindow();
}

// Ahead of the windows that have a handler, since it is on top of them, but
// after calls and full-screen viewers.
registerAndroidBackHandler(closeWindowWithoutHandler, BACK_PRIORITY.call - 1);
// A window whose handler let the press through still closes before anything
// behind it moves.
registerAndroidBackHandler(closeTopWindow, BACK_PRIORITY.overlay - 1);
