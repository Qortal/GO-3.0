/**
 * Android Back inside a Q-App (GO phones and tablets).
 *
 * A back press while a Q-App tab is on screen first goes back a page in the
 * app (the history GO keeps from NAVIGATION_HISTORY). With no page to go back
 * to, it does what it does anywhere else in GO (Home, then the background).
 *
 * A Q-App that has its own layers (a drawer, a menu, a dialog, a full-screen
 * viewer) can ask to see the press first, so Back closes the top layer instead
 * of leaving the page under it:
 *
 *   1. The app says it listens, once it is ready (and again after a reload):
 *        qortalRequest({ action: 'SET_BACK_HANDLER', enabled: true })
 *      `enabled: false` stops it. Hosts that do not know the action answer
 *      with an error, so send it without waiting and ignore the error.
 *
 *   2. On each back press GO posts to the app frame (to its own origin):
 *        { action: 'ANDROID_BACK', requestedHandler: 'UI', requestId }
 *
 *   3. The app answers at once, with the same requestId:
 *        window.parent.postMessage({
 *          action: 'ANDROID_BACK_RESULT', requestedHandler: 'UI',
 *          requestId, consumed: true | false,
 *        }, '*')
 *      consumed: true  — the app closed something; GO does nothing more.
 *      consumed: false — nothing open; GO goes back a page, or leaves the app.
 *      No answer within QAPP_BACK_TIMEOUT_MS counts as `false`.
 *
 * A second press while GO still waits for the answer is swallowed.
 */

/** How long GO waits for ANDROID_BACK_RESULT before going back itself. */
export const QAPP_BACK_TIMEOUT_MS = 400;

const listeningTabs = new Set<string>();

type Pending = {
  tabId: string;
  settle: (consumed: boolean) => void;
};
const pending = new Map<string, Pending>();
let requestSeq = 0;

/** SET_BACK_HANDLER from the app in `tabId`. */
export function setQappListensForBack(tabId: string, enabled: boolean): void {
  if (!tabId) return;
  if (enabled) listeningTabs.add(tabId);
  else listeningTabs.delete(tabId);
}

export function qappListensForBack(tabId: string | null | undefined): boolean {
  return Boolean(tabId) && listeningTabs.has(tabId as string);
}

export function isQappBackPending(tabId: string | null | undefined): boolean {
  if (!tabId) return false;
  for (const entry of pending.values()) {
    if (entry.tabId === tabId) return true;
  }
  return false;
}

/** The tab closed: forget that it listened and drop a press it holds. */
export function forgetQappBack(tabId: string): void {
  listeningTabs.delete(tabId);
  for (const [requestId, entry] of pending) {
    if (entry.tabId === tabId) {
      pending.delete(requestId);
      entry.settle(false);
    }
  }
}

/**
 * ANDROID_BACK_RESULT from the app in `tabId`. Only an answer to a press GO
 * sent to that same tab counts.
 */
export function settleQappBack(
  tabId: string,
  requestId: unknown,
  consumed: unknown
): void {
  if (typeof requestId !== 'string') return;
  const entry = pending.get(requestId);
  if (!entry || entry.tabId !== tabId) return;
  pending.delete(requestId);
  entry.settle(consumed === true);
}

const frameOrigin = (iframe: HTMLIFrameElement): string | null => {
  try {
    const url = new URL(iframe.src);
    if (url.protocol !== 'http:' && url.protocol !== 'https:') return null;
    return url.origin;
  } catch {
    return null;
  }
};

/**
 * Asks the app in `tabId` whether it takes this back press. Resolves true when
 * it closed something, false when it did not, did not answer in time, or the
 * frame can't be reached.
 */
export function askQappToTakeBack(
  tabId: string,
  iframe: HTMLIFrameElement | null | undefined,
  timeoutMs = QAPP_BACK_TIMEOUT_MS
): Promise<boolean> {
  const target = iframe?.contentWindow;
  const origin = iframe ? frameOrigin(iframe) : null;
  if (!target || !origin) return Promise.resolve(false);

  requestSeq += 1;
  const requestId = `go-back-${Date.now().toString(36)}-${requestSeq}`;
  return new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => {
      if (pending.delete(requestId)) resolve(false);
    }, timeoutMs);
    pending.set(requestId, {
      tabId,
      settle: (consumed) => {
        clearTimeout(timer);
        resolve(consumed);
      },
    });
    try {
      target.postMessage(
        { action: 'ANDROID_BACK', requestedHandler: 'UI', requestId },
        origin
      );
    } catch {
      pending.delete(requestId);
      clearTimeout(timer);
      resolve(false);
    }
  });
}

export function resetQappBackForTests(): void {
  listeningTabs.clear();
  pending.clear();
  requestSeq = 0;
}
