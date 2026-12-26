/**
 * Logging out ends the 1:1 call first. Afterwards the signing key and the
 * call record are gone, so no hang-up could be sent any more and the other
 * side would stay in a call with nobody in it.
 */

/** Logout goes on after this, whether or not the hang-up got out. */
export const END_CALL_FOR_LOGOUT_TIMEOUT_MS = 3_000;

let endRunningCall: (() => Promise<void>) | null = null;

/** The call provider's way to end its call. Returns the unregister function. */
export function registerCallEnderForLogout(
  end: () => Promise<void>
): () => void {
  endRunningCall = end;
  return () => {
    if (endRunningCall === end) endRunningCall = null;
  };
}

/** Hangs up a 1:1 call that dials or runs. Never throws, always returns. */
export async function endCallForLogout(): Promise<void> {
  const end = endRunningCall;
  if (!end) return;
  let timeoutId: ReturnType<typeof setTimeout> | undefined;
  try {
    await Promise.race([
      end(),
      new Promise<void>((resolve) => {
        timeoutId = setTimeout(resolve, END_CALL_FOR_LOGOUT_TIMEOUT_MS);
      }),
    ]);
  } catch (error) {
    console.warn('[Call] Hang-up before logout failed:', error);
  } finally {
    clearTimeout(timeoutId);
  }
}
