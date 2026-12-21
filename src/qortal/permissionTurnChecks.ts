/**
 * GO: what a Q-App request that waited behind another one in the approval
 * dialog checks when its turn comes.
 *
 * GO's approval queue lives with the dialog (hooks/useModal.tsx), while the
 * request handlers (qortal/get.ts) post each request at once. A handler that
 * can be allowed meanwhile (an app budget refilled by the request in front)
 * registers its check here under the request's id; the dialog asks it before
 * showing the request, and shows the request's fresh payload when it is still
 * not allowed.
 */

export type PermissionTurnCheck = {
  /**
   * True when the request no longer needs to be shown. The signal aborts
   * when the dialog stops waiting for it (TURN_CHECK_TIME_MS).
   */
  isAlreadyAllowed: (signal?: AbortSignal) => boolean | Promise<boolean>;
  /** The payload as the check left it (it may say why it still asks). */
  payload: Record<string, unknown>;
};

export type PermissionTurnAnswer = {
  allowed: boolean;
  /** The payload to show instead, when the request is still shown. */
  payload: Record<string, unknown> | null;
};

/** How long a check waits for the requests in front to finish acting. */
export const TURN_CHECK_WAIT_MS = 1500;

/**
 * How long the check itself may take (it may read the node). Nothing is on
 * screen meanwhile and every request behind it waits, so past this the
 * request is shown as it is.
 */
export const TURN_CHECK_TIME_MS = 5000;

type Registered = PermissionTurnCheck & { order: number };

const checks = new Map<string, Registered>();
// Requests asked before a registered one and not answered yet, by order.
const unanswered = new Map<string, { order: number; settled: Promise<void> }>();
let nextOrder = 0;

const sleep = (ms: number) =>
  new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * Notes a request that was just posted to the dialog. Returns the function
 * that marks it answered (call it once the handler has its answer).
 */
export function notePermissionRequest(
  requestId: string,
  check?: PermissionTurnCheck
): () => void {
  nextOrder += 1;
  let settle = () => {};
  const settled = new Promise<void>((resolve) => {
    settle = resolve;
  });
  const order = nextOrder;
  unanswered.set(requestId, { order, settled });
  if (check) checks.set(requestId, { ...check, order });
  return () => {
    unanswered.delete(requestId);
    checks.delete(requestId);
    settle();
  };
}

/**
 * Asks whether the request with this id is allowed by now. A request with no
 * check, or whose check fails, is shown as it was asked. A check that says
 * yes has already acted (an app budget took the request), so the request
 * goes ahead whatever the dialog does next.
 */
export async function permissionTurnCheck(
  requestId: unknown
): Promise<PermissionTurnAnswer> {
  const id = typeof requestId === 'string' ? requestId : '';
  const check = checks.get(id);
  if (!check) return { allowed: false, payload: null };
  // Lets the answers in front finish acting (a budget refilled by "Top up
  // and approve"), for a moment at most.
  const earlier = [...unanswered.values()]
    .filter((entry) => entry.order < check.order)
    .map((entry) => entry.settled);
  if (earlier.length) {
    await Promise.race([Promise.all(earlier), sleep(TURN_CHECK_WAIT_MS)]);
  }
  await sleep(0);
  if (checks.get(id) !== check) return { allowed: false, payload: null };
  const stop = new AbortController();
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timedOut = new Promise<'timed_out'>((resolve) => {
    timer = setTimeout(() => resolve('timed_out'), TURN_CHECK_TIME_MS);
  });
  try {
    const result = await Promise.race([
      Promise.resolve().then(() => check.isAlreadyAllowed(stop.signal)),
      timedOut,
    ]);
    if (result === 'timed_out') {
      // The check stops here and takes nothing; the user answers.
      stop.abort();
      return { allowed: false, payload: { ...check.payload } };
    }
    const allowed = result === true;
    return { allowed, payload: allowed ? null : { ...check.payload } };
  } catch {
    return { allowed: false, payload: null };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * The turn check for the dialog's queue, or undefined when the request has
 * none: the dialog then swaps it in at once, without taking the one before
 * it off screen first.
 */
export function permissionTurnCheckFor(
  requestId: unknown
): (() => Promise<PermissionTurnAnswer>) | undefined {
  const id = typeof requestId === 'string' ? requestId : '';
  if (!checks.has(id)) return undefined;
  return () => permissionTurnCheck(id);
}

/** Forgets every request; for tests. */
export function resetPermissionTurnChecksForTests() {
  checks.clear();
  unanswered.clear();
  nextOrder = 0;
}
