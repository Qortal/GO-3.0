import { afterEach, describe, expect, it, vi } from 'vitest';

// A Q-App's SEND_COIN goes through qortal-requests.ts, which answers the
// listener with the error get.ts sendCoin rejected with: its code, when it
// has one, travels with the message.

// Only sendCoin is used here; the other handlers are never reached.
vi.mock('../get.ts', () => ({ sendCoin: vi.fn() }));

import { sendCoin } from '../get';
import '../qortal-requests';
import { codedQortalRequestError } from '../qortal-request-errors';

/** Sends a SEND_COIN as the listener does; returns the answer. */
function askSendCoin(): Promise<Record<string, unknown>> {
  return new Promise((resolve) => {
    const requestId = `req-${Math.random()}`;
    const listener = (event: MessageEvent) => {
      if (
        event.data?.type !== 'backgroundMessageResponse' ||
        event.data?.requestId !== requestId
      ) {
        return;
      }
      window.removeEventListener('message', listener);
      resolve(event.data);
    };
    window.addEventListener('message', listener);
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          type: 'backgroundMessage',
          action: 'SEND_COIN',
          requestId,
          payload: { coin: 'QORT', amount: 1, recipient: 'QRecipient' },
          isExtension: true,
        },
        origin: window.location.origin,
        source: window,
      })
    );
  });
}

afterEach(() => {
  vi.mocked(sendCoin).mockReset();
});

describe('SEND_COIN answers', () => {
  it('passes the code of a payment GO cannot tell went through', async () => {
    vi.mocked(sendCoin).mockRejectedValue(
      codedQortalRequestError(
        'PAYMENT_OUTCOME_UNKNOWN',
        "GO couldn't tell whether this payment went through."
      )
    );
    expect(await askSendCoin()).toMatchObject({
      action: 'SEND_COIN',
      error: 'PAYMENT_OUTCOME_UNKNOWN',
      code: 'PAYMENT_OUTCOME_UNKNOWN',
      message: "GO couldn't tell whether this payment went through.",
    });
  });

  it("gives the node's reason for a refused payment", async () => {
    vi.mocked(sendCoin).mockRejectedValue(
      new Error('transaction invalid: insufficient balance (NO_BALANCE)')
    );
    const answer = await askSendCoin();
    expect(answer).toMatchObject({
      error: 'transaction invalid: insufficient balance (NO_BALANCE)',
      message: 'transaction invalid: insufficient balance (NO_BALANCE)',
    });
    expect(answer).not.toHaveProperty('code');
  });

  it('answers with the result of a payment that was sent', async () => {
    vi.mocked(sendCoin).mockResolvedValue({ signature: 'SIG' });
    expect(await askSendCoin()).toMatchObject({
      payload: { signature: 'SIG' },
    });
  });
});
