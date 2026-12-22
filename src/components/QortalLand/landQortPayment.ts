import { paymentOutcomeUnknownError } from '../../transactions/paymentAnswer';

/** How long QortalLand waits for the answer to its QORT payment. */
const LAND_PAYMENT_TIMEOUT_MS = 120000;

/**
 * Sends QORT to another player from QortalLand, with the unlocked wallet.
 * Resolves only when the payment was sent. Otherwise it throws the reason,
 * or, when GO stopped waiting for the answer, that GO can't tell whether the
 * payment went through: the room is then not told, and the user checks their
 * transactions before paying again.
 */
export async function sendLandQortPayment(
  receiver: string,
  amount: number
): Promise<void> {
  let answer: unknown;
  try {
    answer = await window.sendMessage?.(
      'sendCoin',
      { amount, receiver, password: null, skipConfirmPassword: true },
      LAND_PAYMENT_TIMEOUT_MS
    );
  } catch {
    // No answer in time: the payment may still have gone through.
    throw paymentOutcomeUnknownError();
  }
  // Only `true` says the payment was sent.
  if (answer !== true) {
    const error = (answer as { error?: unknown } | undefined)?.error;
    throw new Error(
      typeof error === 'string' && error ? error : 'QORT payment failed'
    );
  }
}
