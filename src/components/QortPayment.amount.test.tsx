import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider } from '@mui/material/styles';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The amount in Send QORT: what the field shows, what the confirmation asks
// and what is sent are one number, however the amount got there.

const ALICE = 'QP9Jj4S3jpCgvPnaABMx8VWzND3qpji6rP';
const ABOVE_BALANCE = 'group:dashboard.send_qort_above_balance';
const BALANCE_NOT_LOADED = 'group:dashboard.send_qort_balance_not_loaded';

const scanner = vi.hoisted(() => ({
  onResult: (_text: string): void => {},
}));

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options?.amount ? `${key} [${options.amount}]` : key,
    i18n: { language: 'en' },
  }),
}));
vi.mock('../background/background.ts', () => ({
  getFee: vi.fn(),
  resolveRecipient: vi.fn(),
}));
vi.mock('./Group/groupApi', () => ({
  getPrimaryNameForAvatar: vi.fn(async () => ''),
}));
vi.mock('../utils/qrScanner', () => ({ isQrScannerAvailable: () => true }));
vi.mock('./QrScannerOverlay', () => ({
  QrScannerOverlay: ({ onResult }: { onResult: (text: string) => void }) => {
    scanner.onResult = onResult;
    return null;
  },
}));
vi.mock('../utils/events', () => ({ executeEvent: vi.fn() }));
// src/test/setup.ts stubs asmcrypto out; addresses need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);

import { QortPayment } from './QortPayment';
import { lightTheme } from '../styles/theme-light';
import { getFee, resolveRecipient } from '../background/background.ts';

const sendMessage = vi.fn();
const show = vi.fn(async (_question: { message: string }) => true);

const paymentForm = (props: Record<string, unknown> = {}) => (
  <ThemeProvider theme={lightTheme}>
    <QortPayment
      balance={100}
      show={show}
      onSuccess={vi.fn()}
      defaultPaymentTo="alice"
      defaultPaymentAmount={undefined}
      {...props}
    />
  </ThemeProvider>
);

const amountField = () => screen.getByLabelText('core:amount');

/** Empties the field, then types `keys` one key at a time. */
const typeAmount = async (keys: string) => {
  const user = userEvent.setup();
  await user.clear(amountField());
  await user.type(amountField(), keys);
};

const scan = (amount: string) =>
  act(() => scanner.onResult(`qortal:${ALICE}?amount=${amount}`));

/** Presses Send and gives the amounts of the confirmation and the payment. */
const pressSend = async () => {
  const password = document.getElementById(
    'payment-password'
  ) as HTMLInputElement;
  fireEvent.focus(password);
  fireEvent.change(password, { target: { value: 'pw' } });
  fireEvent.click(screen.getByRole('button', { name: 'core:action.send' }));
  await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
  const question = show.mock.calls[0][0].message;
  return {
    confirmed: /\[(.*)\]/.exec(question)?.[1],
    sent: sendMessage.mock.calls[0][1].amount,
  };
};

beforeEach(() => {
  vi.mocked(getFee).mockResolvedValue({ timestamp: 1, fee: '0.01000000' });
  vi.mocked(resolveRecipient).mockResolvedValue({
    address: ALICE,
    name: 'alice',
  });
  sendMessage.mockResolvedValue(true);
  (window as unknown as { sendMessage: unknown }).sendMessage = sendMessage;
});

afterEach(() => {
  vi.clearAllMocks();
  delete (window as unknown as { sendMessage?: unknown }).sendMessage;
});

describe('the amount in Send QORT', () => {
  it.each([
    ['1.5', '1.5', 1.5],
    ['12.75', '12.75', 12.75],
    ['.5', '0.5', 0.5],
    ['5.', '5', 5],
    ['0.00000001', '0.00000001', 0.00000001],
  ])(
    'typed as %s is confirmed as %s and sent',
    async (keys, confirmed, sent) => {
      render(paymentForm());
      await typeAmount(keys);
      expect(amountField()).toHaveValue(keys);
      expect(await pressSend()).toEqual({ confirmed, sent });
    }
  );

  it.each([
    ['1,5', '1.5', 1.5],
    ['0,5', '0.5', 0.5],
    ['12,75', '12.75', 12.75],
    [',25', '0.25', 0.25],
    ['1,000', '1', 1],
    ['1,5,5', '1.55', 1.55],
  ])(
    'takes the comma of %s for the decimal point: %s',
    async (keys, confirmed, sent) => {
      render(paymentForm());
      await typeAmount(keys);
      expect(Number((amountField() as HTMLInputElement).value)).toBe(sent);
      expect(await pressSend()).toEqual({ confirmed, sent });
    }
  );

  it('takes a comma typed after the 0 it starts with', async () => {
    render(paymentForm());
    expect(amountField()).toHaveValue('0');
    await userEvent.setup().type(amountField(), ',5');
    expect(amountField()).toHaveValue('0.5');
  });

  it.each(['1,5', '1.5'])(
    'keeps the digits of %s in their order when typed before the 0',
    async (keys) => {
      render(paymentForm());
      await userEvent.setup().type(amountField(), keys, {
        initialSelectionStart: 0,
        initialSelectionEnd: 0,
      });
      expect(amountField()).toHaveValue('1.50');
      expect(await pressSend()).toEqual({ confirmed: '1.5', sent: 1.5 });
    }
  );

  it('goes on where it was after a key it does not take', async () => {
    render(paymentForm({ defaultPaymentAmount: 1.5 }));
    await userEvent.setup().type(amountField(), 'a,3', {
      initialSelectionStart: 1,
      initialSelectionEnd: 1,
    });
    expect(amountField()).toHaveValue('13.5');
  });

  it('opens the number keyboard, with its decimal key', () => {
    render(paymentForm());
    expect(amountField()).toHaveAttribute('inputmode', 'decimal');
  });

  it('takes a pasted decimal comma', async () => {
    render(paymentForm());
    const user = userEvent.setup();
    await user.clear(amountField());
    await user.paste('1,25');
    expect(amountField()).toHaveValue('1.25');
  });

  it.each(['1,000', '12,500', '1,234.50', '1.234,50', '1,234,567'])(
    'refuses %s pasted, instead of paying a thousandth of it',
    async (text) => {
      render(paymentForm());
      const user = userEvent.setup();
      await user.click(amountField());
      // Behind the 0 the field starts with, and into an empty field.
      await user.paste(text);
      expect(amountField()).toHaveValue('0');
      await user.clear(amountField());
      await user.paste(text);
      expect(amountField()).toHaveValue('');
    }
  );

  it.each([
    ['before the 0', '0', 0],
    ['before a digit', '5', 0],
    ['between digits', '234', 1],
    ['behind digits', '1234', 4],
  ])('refuses 1,000 pasted %s', async (_where, amount, caret) => {
    render(paymentForm({ defaultPaymentAmount: Number(amount) }));
    const field = amountField() as HTMLInputElement;
    const user = userEvent.setup();
    await user.click(field);
    field.setSelectionRange(caret, caret);
    await user.paste('1,000');
    expect(field).toHaveValue(amount);
  });

  it('takes a pasted decimal comma with three digits that is no group', async () => {
    render(paymentForm({ balance: 10000 }));
    const user = userEvent.setup();
    await user.click(amountField());
    await user.paste('1234,567');
    expect(amountField()).toHaveValue('01234.567');
    await user.clear(amountField());
    await user.paste('0,125');
    expect(amountField()).toHaveValue('0.125');
  });

  it('is the one of the last scan, also when it was edited in between', async () => {
    render(paymentForm());
    scan('5');
    expect(amountField()).toHaveValue('5');
    await typeAmount('3');
    expect(amountField()).toHaveValue('3');

    scan('5');
    expect(amountField()).toHaveValue('5');
    expect(await pressSend()).toEqual({ confirmed: '5', sent: 5 });
  });

  it('is the one of a payment link for another recipient, also when it is the same', async () => {
    const { rerender } = render(paymentForm({ defaultPaymentAmount: 5 }));
    await typeAmount('3');

    rerender(paymentForm({ defaultPaymentTo: 'bob', defaultPaymentAmount: 5 }));
    expect(amountField()).toHaveValue('5');
    expect(await pressSend()).toEqual({ confirmed: '5', sent: 5 });
  });

  it('stays the same number when the field is left', async () => {
    render(paymentForm());
    scan('0.0000001');
    expect(amountField()).toHaveValue('0.0000001');
    fireEvent.blur(amountField());
    expect(amountField()).toHaveValue('0.0000001');

    await typeAmount('07.50');
    fireEvent.blur(amountField());
    expect(amountField()).toHaveValue('7.5');
    expect(await pressSend()).toEqual({ confirmed: '7.5', sent: 7.5 });
  });

  it('can be sent with every digit of a scanned amount, or edited', async () => {
    render(paymentForm());
    scan('1.12345678');
    expect(amountField()).toHaveValue('1.12345678');
    await userEvent.setup().type(amountField(), '{Backspace}');
    expect(amountField()).toHaveValue('1.1234567');
    expect(await pressSend()).toEqual({
      confirmed: '1.1234567',
      sent: 1.1234567,
    });
  });

  it('takes no more than the 8 decimals QORT has', async () => {
    render(paymentForm());
    await typeAmount('1.123456789');
    expect(amountField()).toHaveValue('1.12345678');

    // Pasted, it would be shown and confirmed with different last digits.
    fireEvent.change(amountField(), { target: { value: '2.12345678999' } });
    expect(amountField()).toHaveValue('1.12345678');
  });

  it('stays as typed while the balance has not loaded, and can be sent', async () => {
    render(paymentForm({ balance: null }));
    expect(screen.getByRole('status')).toHaveTextContent(BALANCE_NOT_LOADED);
    await typeAmount('5');
    fireEvent.blur(amountField());
    expect(amountField()).toHaveValue('5');
    expect(await pressSend()).toEqual({ confirmed: '5', sent: 5 });
  });

  it('stays as typed above the balance, with a line that says so', async () => {
    render(paymentForm({ balance: 12.34 }));
    expect(screen.queryByRole('status')).toBeNull();
    await typeAmount('50');
    fireEvent.blur(amountField());
    expect(amountField()).toHaveValue('50');
    expect(screen.getByRole('status')).toHaveTextContent(ABOVE_BALANCE);

    await typeAmount('5');
    expect(screen.queryByRole('status')).toBeNull();
    expect(getFee).not.toHaveBeenCalled();
  });

  it('counts the fee when the whole balance would go', async () => {
    render(paymentForm({ balance: 12.34 }));
    await typeAmount('12.34');
    expect(await screen.findByRole('status')).toHaveTextContent(ABOVE_BALANCE);

    // With the 0.01 fee exactly the balance.
    await typeAmount('12.33');
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('says nothing about the fee when the node does not tell it', async () => {
    vi.mocked(getFee).mockRejectedValue(new TypeError('Failed to fetch'));
    render(paymentForm({ balance: 12.34 }));
    await typeAmount('12.34');
    await waitFor(() => expect(getFee).toHaveBeenCalled());
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('asks for an amount while there is none', async () => {
    render(paymentForm());
    await userEvent.setup().clear(amountField());
    const password = document.getElementById(
      'payment-password'
    ) as HTMLInputElement;
    fireEvent.change(password, { target: { value: 'pw' } });
    for (const text of ['0', '0.', '.']) {
      fireEvent.change(amountField(), { target: { value: text } });
      fireEvent.click(screen.getByRole('button', { name: 'core:action.send' }));
      expect(screen.getByText('auth:action.enter_amount')).toBeInTheDocument();
    }
    expect(show).not.toHaveBeenCalled();
  });
});
