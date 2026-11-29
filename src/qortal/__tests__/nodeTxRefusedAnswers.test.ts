import { afterEach, describe, expect, it, vi } from 'vitest';

// A17: when GO refuses to sign the node's transaction (NodeTxRefusedError),
// the Q-App's answer from qortal-requests.ts carries the code NODE_TX_REFUSED.
// `error` stays the message, as Q-Apps already read it.
// MULTI_ASSET_PAYMENT_WITH_PRIVATE_DATA is left out on purpose: its refused
// publish can come after a payment went through.

// Only these handlers are used here; the others are never reached.
vi.mock('../get.ts', () => ({
  cancelSellOrder: vi.fn(),
  createSellOrder: vi.fn(),
  multiPaymentWithPrivateData: vi.fn(),
  publishMultipleQDNResources: vi.fn(),
  publishQDNResource: vi.fn(),
  reEncryptQortalKeys: vi.fn(),
  signTransaction: vi.fn(),
}));

import {
  cancelSellOrder,
  createSellOrder,
  multiPaymentWithPrivateData,
  publishMultipleQDNResources,
  publishQDNResource,
  reEncryptQortalKeys,
  signTransaction,
} from '../get';
import '../qortal-requests';
import { NodeTxRefusedError } from '../../transactions/nodeTxCheck';

const HANDLERS = {
  PUBLISH_QDN_RESOURCE: publishQDNResource,
  PUBLISH_MULTIPLE_QDN_RESOURCES: publishMultipleQDNResources,
  SIGN_TRANSACTION: signTransaction,
  CREATE_TRADE_SELL_ORDER: createSellOrder,
  CANCEL_TRADE_SELL_ORDER: cancelSellOrder,
  REENCRYPT_GROUP_KEYS: reEncryptQortalKeys,
};
const ACTIONS = Object.keys(HANDLERS) as (keyof typeof HANDLERS)[];

const REFUSED = 'The node changed the transaction. Nothing was signed.';

/** Sends a request as the listener does; returns the answer. */
function ask(action: string): Promise<Record<string, unknown>> {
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
          action,
          requestId,
          payload: {},
          isExtension: true,
        },
        origin: window.location.origin,
        source: window,
      })
    );
  });
}

afterEach(() => {
  for (const handler of Object.values(HANDLERS)) {
    vi.mocked(handler).mockReset();
  }
  vi.mocked(multiPaymentWithPrivateData).mockReset();
});

describe('answers to a transaction GO refused to sign (A17)', () => {
  it.each(ACTIONS)(
    '%s passes NODE_TX_REFUSED with the message',
    async (action) => {
      vi.mocked(HANDLERS[action]).mockRejectedValue(
        new NodeTxRefusedError('creator', REFUSED)
      );
      expect(await ask(action)).toEqual({
        requestId: expect.any(String),
        action,
        error: REFUSED,
        code: 'NODE_TX_REFUSED',
        type: 'backgroundMessageResponse',
      });
    }
  );

  it.each(ACTIONS)('%s answers another error as before', async (action) => {
    vi.mocked(HANDLERS[action]).mockRejectedValue(new Error('Upload failed'));
    expect(await ask(action)).toEqual({
      requestId: expect.any(String),
      action,
      error: 'Upload failed',
      type: 'backgroundMessageResponse',
    });
  });

  it.each(ACTIONS)(
    '%s answers an error with no message with "Unknown error"',
    async (action) => {
      vi.mocked(HANDLERS[action]).mockRejectedValue(new Error(''));
      expect(await ask(action)).toEqual({
        requestId: expect.any(String),
        action,
        // GO's English text (the language of the tests).
        error: 'Unknown error',
        type: 'backgroundMessageResponse',
      });
    }
  );

  it('MULTI_ASSET_PAYMENT_WITH_PRIVATE_DATA gives no code: payments may have gone', async () => {
    // A private-data publish runs after its payment, so a refusal there
    // does not mean that nothing was sent; the app must not take it as a
    // "nothing signed, try again".
    vi.mocked(multiPaymentWithPrivateData).mockRejectedValue(
      new NodeTxRefusedError('identifier', REFUSED)
    );
    expect(await ask('MULTI_ASSET_PAYMENT_WITH_PRIVATE_DATA')).toEqual({
      requestId: expect.any(String),
      action: 'MULTI_ASSET_PAYMENT_WITH_PRIVATE_DATA',
      error: REFUSED,
      type: 'backgroundMessageResponse',
    });
  });
});
