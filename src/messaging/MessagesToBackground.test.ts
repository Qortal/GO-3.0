import { afterEach, describe, expect, it } from 'vitest';

import { sendMessageBackground } from './MessagesToBackground';

// What a caller of window.sendMessage gets back from the background's answer.

/** Answers the next background message with `reply`. */
function answerNextWith(reply: Record<string, unknown>) {
  const listener = (event: MessageEvent) => {
    if (event.data?.type !== 'backgroundMessage') return;
    window.removeEventListener('message', listener);
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          ...reply,
          requestId: event.data.requestId,
          action: event.data.action,
          type: 'backgroundMessageResponse',
        },
        origin: window.location.origin,
        source: window,
      })
    );
  };
  window.addEventListener('message', listener);
  return listener;
}

/** A sendCoin message, as Send QORT sends it. */
const ask = () =>
  sendMessageBackground('sendCoin', {}, 1000, undefined, undefined);

let pending: ((event: MessageEvent) => void) | null = null;

afterEach(() => {
  if (pending) window.removeEventListener('message', pending);
  pending = null;
});

describe('sendMessageBackground', () => {
  it('returns the payload of an answer', async () => {
    pending = answerNextWith({ payload: true });
    await expect(ask()).resolves.toBe(true);
  });

  it("passes an error's code on with its message", async () => {
    pending = answerNextWith({
      error: "GO couldn't tell whether this payment went through.",
      code: 'PAYMENT_OUTCOME_UNKNOWN',
    });
    await expect(ask()).resolves.toEqual({
      error: "GO couldn't tell whether this payment went through.",
      code: 'PAYMENT_OUTCOME_UNKNOWN',
      message: "GO couldn't tell whether this payment went through.",
    });
  });

  it('answers an error without a code as before', async () => {
    pending = answerNextWith({ error: 'NO_BALANCE' });
    await expect(ask()).resolves.toEqual({
      error: 'NO_BALANCE',
      message: 'NO_BALANCE',
    });
  });
});
