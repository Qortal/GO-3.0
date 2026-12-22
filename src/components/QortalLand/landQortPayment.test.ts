import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('i18next', () => ({ default: { t: (key: string) => key } }));

import { sendLandQortPayment } from './landQortPayment';

// QortalLand tells the room a player was paid only when GO's sendCoin says
// the payment was sent (`true`).

const PLAYER = 'QPlayerAddress0000000000000000001';
const originalSendMessage = window.sendMessage;
const sendMessage = vi.fn();

beforeEach(() => {
  window.sendMessage = sendMessage;
});

afterEach(() => {
  window.sendMessage = originalSendMessage;
  sendMessage.mockReset();
});

describe('a QORT payment from QortalLand', () => {
  it('resolves when the payment was sent, paying with the unlocked wallet', async () => {
    sendMessage.mockResolvedValue(true);
    await expect(sendLandQortPayment(PLAYER, 1)).resolves.toBeUndefined();
    expect(sendMessage).toHaveBeenCalledWith(
      'sendCoin',
      {
        amount: 1,
        receiver: PLAYER,
        password: null,
        skipConfirmPassword: true,
      },
      120000
    );
  });

  it("throws the node's reason when the payment was refused", async () => {
    sendMessage.mockResolvedValue({
      error: 'transaction invalid: insufficient balance (NO_BALANCE)',
      message: 'transaction invalid: insufficient balance (NO_BALANCE)',
    });
    await expect(sendLandQortPayment(PLAYER, 1)).rejects.toThrow(
      'transaction invalid: insufficient balance (NO_BALANCE)'
    );
  });

  it.each([undefined, false, {}])(
    'throws for an answer that is not `true` (%j)',
    async (answer) => {
      sendMessage.mockResolvedValue(answer);
      await expect(sendLandQortPayment(PLAYER, 1)).rejects.toThrow(
        'QORT payment failed'
      );
    }
  );

  it('says GO cannot tell, not that it failed, when no answer came in time', async () => {
    sendMessage.mockRejectedValue({
      error: 'timeout',
      message: 'Request timed out after 120000 ms (action: sendCoin)',
    });
    const error = await sendLandQortPayment(PLAYER, 1).catch((e) => e);
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toBe(
      'question:message.error.payment_outcome_unknown'
    );
    expect(error.code).toBe('PAYMENT_OUTCOME_UNKNOWN');
  });
});
