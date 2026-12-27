/**
 * Trying again what did not publish.
 *
 * The person approved the resources of a publish (or an app's budget took
 * them) and none of what failed was published, so GO tries it again under that
 * same approval: by itself after a node that did not answer, and once more
 * each time the person asks for it in GO's publish window. The Q-App that
 * asked for the publish gets its answer when that is done.
 */
import {
  isPublishAborted,
  PublishAbortedError,
} from '../../utils/publishAbort';
import { NodeNoAnswerError } from './nodeAnswer';

/** GO tries by itself this long after a node did not answer; then it asks. */
export const TRY_AGAIN_DELAYS_MS = [15_000, 60_000];
/** How often a wait looks whether the publish was cancelled meanwhile. */
const ABORT_CHECK_MS = 1_000;

/**
 * A signed transaction the node has not said yes to: it had no room for it,
 * or its answer never came, and then it may well hold it.
 */
type SignedButNotTaken = {
  /**
   * Sends that same signed transaction again, so nothing can be published or
   * paid for twice. Null when it can't be: another node is in use now, which
   * neither has the files nor knows the transaction.
   */
  sendAgain: () => Promise<unknown | null>;
};

const signedOf = new WeakMap<object, SignedButNotTaken>();

/** Notes on `error` how to go on with what was already signed. */
export function withSendAgain<E extends object>(
  error: E,
  sendAgain: SignedButNotTaken['sendAgain']
): E {
  signedOf.set(error, { sendAgain });
  return error;
}

const signedBehind = (error: unknown): SignedButNotTaken | null =>
  error && typeof error === 'object' ? (signedOf.get(error) ?? null) : null;

/** Worth another try without asking: nothing the node said was a "no". */
export const canTryAgainByItself = (error: unknown): boolean =>
  error instanceof NodeNoAnswerError || signedBehind(error) !== null;

/**
 * Publishes, or goes on from where the try that ended in `lastError` stopped:
 * what is signed is not uploaded and signed a second time.
 */
export async function publishOrGoOn<T>(
  lastError: unknown,
  publish: () => Promise<T>
): Promise<T> {
  const signed = signedBehind(lastError);
  const taken = signed ? await signed.sendAgain() : null;
  return taken === null ? publish() : (taken as T);
}

/** Waits, or throws as soon as the publish is cancelled. */
export async function waitUnlessCancelled(ms: number): Promise<void> {
  const until = Date.now() + ms;
  for (;;) {
    if (isPublishAborted()) throw new PublishAbortedError();
    const left = until - Date.now();
    if (left <= 0) return;
    await new Promise((resolve) =>
      setTimeout(resolve, Math.min(left, ABORT_CHECK_MS))
    );
  }
}

type RoundsInput = {
  /** How many resources the publish has. */
  count: number;
  /**
   * What failed, by resource, with the error behind it; undefined for what
   * trying again cannot change (a resource without data, say).
   */
  failed: Map<number, unknown>;
  /** The publish is over: cancelled, or the account changed. */
  stopped: () => boolean;
  /** The account that approved the publish is still the one in use. */
  sameAccount: () => Promise<boolean>;
  /** GO's publish window, for a Q-App's publish. */
  window: {
    tryingAgain: (rows: number[]) => void;
    askToTryAgain: () => Promise<boolean>;
  } | null;
};

/**
 * The resources to publish, in turn: each one once, then the failed ones
 * again, while that can help and the person has not left it at that.
 */
export async function* publishRounds({
  count,
  failed,
  stopped,
  sameAccount,
  window,
}: RoundsInput): AsyncGenerator<number> {
  let rows = Array.from({ length: count }, (_, index) => index);
  let triesByItself = 0;
  for (;;) {
    for (const row of rows) yield row;
    if (stopped()) return;
    const again = [...failed]
      .filter(([, cause]) => cause !== undefined)
      .map(([row]) => row)
      .sort((a, b) => a - b);
    if (!again.length) return;

    const byItself = again.filter((row) =>
      canTryAgainByItself(failed.get(row))
    );
    if (byItself.length && triesByItself < TRY_AGAIN_DELAYS_MS.length) {
      window?.tryingAgain(byItself);
      try {
        await waitUnlessCancelled(TRY_AGAIN_DELAYS_MS[triesByItself]);
      } catch {
        return;
      }
      triesByItself += 1;
      rows = byItself;
    } else {
      if (!(await window?.askToTryAgain())) return;
      window?.tryingAgain(again);
      triesByItself = 0;
      rows = again;
    }
    if (stopped() || !(await sameAccount())) return;
  }
}
