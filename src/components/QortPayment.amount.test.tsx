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
