import { act, fireEvent, render } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../background/background.ts', () => ({
  getFee: vi.fn(async () => ({ fee: '0.01' })),
  resolveRecipient: vi.fn(),
}));
vi.mock('../Group/groupApi', () => ({
  getPrimaryNameForAvatar: vi.fn(async () => ''),
}));
vi.mock('../../App', () => ({ getBaseApiReact: () => 'http://node' }));
// src/test/setup.ts stubs asmcrypto out; link parsing checks addresses.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);

import { useSendQortOverlay } from '../../hooks/useSendQortOverlay';
import { lightTheme } from '../../styles/theme-light';
import {
  clearPendingPaymentRequest,
  handleQortalDeepLink,
} from '../../utils/paymentLink';
import { SendQortOverlay } from './SendQortOverlay';

const unlocked = { current: true };

/** Send QORT as App shows it, in an open and unlocked wallet. */
const Wallet = () => {
  const send = useSendQortOverlay({
    walletUnlocked: true,
    walletUnlockedRef: unlocked,
    address: 'QgB7zMfujQMLkisp1Lc8PBkVYs75sYB3vV',
  });
  return (
    <ThemeProvider theme={lightTheme}>
      {send.isOpen && (
        <SendQortOverlay
          balance={100}
          paymentTo={send.paymentTo}
          paymentAmount={send.paymentAmount}
          paymentRequestCount={send.paymentRequestCount}
          onReturn={send.close}
          onSuccess={send.markSent}
          show={vi.fn()}
        />
      )}
    </ThemeProvider>
  );
};

const openLink = (recipient: string, amount: string) =>
  act(() => {
    handleQortalDeepLink(
      `qortal://pay?recipient=${recipient}&amount=${amount}`
    );
  });

const field = (id: string) => document.getElementById(id) as HTMLInputElement;

const retype = (id: string, text: string) => {
  fireEvent.change(field(id), { target: { value: text } });
  expect(field(id)).toHaveValue(text);
};

beforeEach(() => clearPendingPaymentRequest());
afterEach(() => clearPendingPaymentRequest());

describe('a payment link opened while Send QORT is open', () => {
  it('sets its amount again when it is the same link', () => {
    render(<Wallet />);
    openLink('BobShop', '5');
    expect(field('payment-amount')).toHaveValue('5');
    retype('payment-amount', '3');

    openLink('BobShop', '5');
    expect(field('payment-amount')).toHaveValue('5');
  });

  it('sets its recipient again when another was typed since', () => {
    render(<Wallet />);
    openLink('BobShop', '5');
    expect(field('payment-to')).toHaveValue('BobShop');
    retype('payment-to', 'Carol');

    openLink('BobShop', '7');
    expect(field('payment-to')).toHaveValue('BobShop');
    expect(field('payment-amount')).toHaveValue('7');
  });
});
