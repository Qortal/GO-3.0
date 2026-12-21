import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

// The Send screen resolves the recipient before the confirmation, shows name
// and full address there, and sends to that address with the fee it showed
// (GO-19, GO-20). The tests of names with invisible characters use the real
// resolveRecipient from background.ts.

const ALICE = 'QP9Jj4S3jpCgvPnaABMx8VWzND3qpji6rP';
const FEE = '0.01000000';

function withParams(key: string, options?: Record<string, unknown>) {
  const params = { ...(options || {}) };
  delete params.postProcess;
  delete params.defaultValue;
  return Object.keys(params).length ? `${key} ${JSON.stringify(params)}` : key;
}

// recipientDisplayLabel translates through the app's i18next instance (the
// confirmation shows "name (address)"), so load it here instead of relying on
// another module importing it.
import '../i18n/i18n';

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: withParams, i18n: { language: 'en' } }),
}));
vi.mock('../background/background.ts', () => ({
  getFee: vi.fn(),
  resolveRecipient: vi.fn(),
}));
vi.mock('./Group/groupApi', () => ({
  getPrimaryNameForAvatar: vi.fn(async () => 'alice-primary'),
}));
vi.mock('../utils/qrScanner', () => ({ isQrScannerAvailable: () => false }));
vi.mock('./QrScannerOverlay', () => ({ QrScannerOverlay: () => null }));
vi.mock('../utils/events', () => ({ executeEvent: vi.fn() }));
// src/test/setup.ts stubs asmcrypto out; addresses need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
// The real background.ts is loaded below without its worker, its handlers
// for GO's own messages, the Q-App request module and the QDN publish module.
vi.mock('../qortal/qortal-requests', () => ({
  getNotificationOsPushDisabled: vi.fn(() => false),
}));
vi.mock('../background/background-cases', () => ({}));
vi.mock('../qdn/publish/publish', () => ({ reusableGet: vi.fn() }));
vi.mock('../chatComputePow.worker.js?worker', () => ({
  default: class {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    postMessage() {}
  },
}));

import { QortPayment } from './QortPayment';
import { lightTheme } from '../styles/theme-light';
import { getFee, resolveRecipient } from '../background/background.ts';
import { getPrimaryNameForAvatar } from './Group/groupApi';
import { executeEvent } from '../utils/events';
import {
  checkValueTransferFee,
  RecipientInvisibleCharactersError,
} from '../transactions/paymentSafety';

type Background = typeof import('../background/background');
/** The real resolveRecipient; the module mock above stands in for it. */
let realResolveRecipient: Background['resolveRecipient'];

beforeAll(async () => {
  realResolveRecipient = (
    await vi.importActual<Background>('../background/background')
  ).resolveRecipient;
});

/** The message GO refuses `fee` with. */
function feeRefusal(fee: string): string {
  try {
    checkValueTransferFee(fee);
  } catch (error) {
    return (error as Error).message;
  }
  throw new Error(`${fee} is not refused`);
}

const sendMessage = vi.fn();

const clickSend = () =>
  fireEvent.click(screen.getByRole('button', { name: 'core:action.send' }));

function renderPayment(props: Record<string, unknown> = {}) {
  const show = vi.fn(async (_message: unknown) => true);
  const onSuccess = vi.fn();
  render(
    <ThemeProvider theme={lightTheme}>
      <QortPayment
        balance={100}
        show={show}
        onSuccess={onSuccess}
        defaultPaymentTo="alice"
        defaultPaymentAmount={1.5}
        {...props}
      />
    </ThemeProvider>
  );
  const password = document.getElementById(
    'payment-password'
  ) as HTMLInputElement;
  fireEvent.focus(password);
  fireEvent.change(password, { target: { value: 'pw' } });
  return { show, onSuccess };
}

beforeEach(() => {
  vi.mocked(getFee).mockResolvedValue({ timestamp: 1, fee: FEE });
  vi.mocked(resolveRecipient).mockResolvedValue({
    address: ALICE,
    name: 'Alice',
  });
  sendMessage.mockResolvedValue(true);
  (window as unknown as { sendMessage: unknown }).sendMessage = sendMessage;
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  delete (window as unknown as { sendMessage?: unknown }).sendMessage;
});

describe('QortPayment', () => {
  it('confirms with name and full address, then pays that address with the shown fee', async () => {
    const { show, onSuccess } = renderPayment();
    fireEvent.click(screen.getByRole('button', { name: 'core:action.send' }));

    await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
    expect(resolveRecipient).toHaveBeenCalledWith('alice');
    const { message, paymentFee } = show.mock.calls[0][0] as {
      message: string;
      paymentFee: string;
    };
    expect(message).toContain('core:message.question.transfer_qort_to');
    expect(message).toContain('"amount":"1.5"');
    expect(message).toContain(`Alice (${ALICE})`);
    expect(paymentFee).toBe(`${FEE} QORT`);

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(sendMessage).toHaveBeenCalledWith('sendCoin', {
      amount: 1.5,
      receiver: ALICE,
      password: 'pw',
      approvedFee: FEE,
    });
  });

  it('shows the lookup error and asks nothing when the name is unknown', async () => {
    vi.mocked(resolveRecipient).mockRejectedValueOnce(
      new Error('name does not exist')
    );
    const { show } = renderPayment({ defaultPaymentTo: 'nobody' });
    fireEvent.click(screen.getByRole('button', { name: 'core:action.send' }));

    expect(await screen.findByText('name does not exist')).toBeTruthy();
    expect(show).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it.each([
    ['above the limit', '5.00000000'],
    ['that cannot be read', 'NaN'],
  ])(
    'shows the refusal and asks nothing when the node fee is one %s',
    async (_label, fee) => {
      vi.mocked(getFee).mockResolvedValue({ timestamp: 1, fee });
      const { show } = renderPayment();
      clickSend();

      expect(await screen.findByText(feeRefusal(fee))).toBeTruthy();
      expect(show).not.toHaveBeenCalled();
      expect(sendMessage).not.toHaveBeenCalled();
    }
  );

  it('says so, without a raw "Failed to fetch", when the node does not answer the fee lookup', async () => {
    vi.mocked(getFee).mockRejectedValue(new TypeError('Failed to fetch'));
    const { show } = renderPayment();
    clickSend();

    expect(
      await screen.findByText('question:message.error.fee_lookup_failed')
    ).toBeTruthy();
    expect(screen.queryByText('Failed to fetch')).toBeNull();
    expect(show).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it.each([
    ['a braille blank (U+2800)', 'alice\u2800'],
    ['a zero-width space (U+200B)', 'al\u200Bice'],
    ['a Hangul choseong filler (U+115F)', 'alice\u115F'],
    ['a Hangul jungseong filler (U+1160)', 'ali\u1160ce'],
    ['a Hangul filler (U+3164)', 'alice\u3164'],
    ['a halfwidth Hangul filler (U+FFA0)', 'al\uFFA0ice'],
  ])(
    'refuses a name with %s, asks nothing and sends nothing',
    async (_label, name) => {
      vi.mocked(resolveRecipient).mockImplementation(realResolveRecipient);
      // The node would answer that another account owns the name.
      const fetchMock = vi.fn(async () => ({
        ok: true,
        status: 200,
        json: async () => ({ name, owner: ALICE }),
      }));
      vi.stubGlobal('fetch', fetchMock);
      const { show } = renderPayment({ defaultPaymentTo: name });
      clickSend();

      expect(
        await screen.findByText(new RecipientInvisibleCharactersError().message)
      ).toBeTruthy();
      expect(fetchMock).not.toHaveBeenCalled();
      expect(getFee).not.toHaveBeenCalled();
      expect(show).not.toHaveBeenCalled();
      expect(sendMessage).not.toHaveBeenCalled();
    }
  );

  it('shows the registered name for a typed or prefilled address', async () => {
    renderPayment({ defaultPaymentTo: ALICE });
    expect(await screen.findByText('alice-primary')).toBeTruthy();
    expect(getPrimaryNameForAvatar).toHaveBeenCalledWith(ALICE);
  });

  it('starts one send for a double tap on Send', async () => {
    const { show, onSuccess } = renderPayment();
    const send = screen.getByRole('button', { name: 'core:action.send' });
    fireEvent.click(send);
    fireEvent.click(send);

    await waitFor(() => expect(onSuccess).toHaveBeenCalled());
    expect(resolveRecipient).toHaveBeenCalledTimes(1);
    expect(show).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledTimes(1);

    // Free again once that send is done.
    fireEvent.click(send);
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(2));
  });

  it('can send again after the confirmation is declined', async () => {
    const { show } = renderPayment();
    show.mockRejectedValueOnce(new Error('declined'));
    const send = screen.getByRole('button', { name: 'core:action.send' });
    fireEvent.click(send);
    await waitFor(() => expect(show).toHaveBeenCalledTimes(1));
    expect(sendMessage).not.toHaveBeenCalled();

    fireEvent.click(send);
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
  });

  it('keeps the wallet password away from autofill and password managers (N-33)', () => {
    renderPayment();
    const password = document.getElementById(
      'payment-password'
    ) as HTMLInputElement;
    expect(password).toHaveAttribute('autocomplete', 'off');
    expect(password).toHaveAttribute('data-1p-ignore', 'true');
    expect(password).toHaveAttribute('data-bwignore', 'true');
    expect(password).toHaveAttribute('data-lpignore', 'true');
  });

  // What the screen is told after it sent the payment: only `true` is a
  // payment the node took.
  it('shows the reason and keeps the screen open when the payment was not sent', async () => {
    sendMessage.mockResolvedValue({
      error: 'transaction invalid: invalid address (INVALID_ADDRESS)',
      message: 'transaction invalid: invalid address (INVALID_ADDRESS)',
    });
    const { onSuccess } = renderPayment();
    clickSend();

    expect(
      await screen.findByText(
        'transaction invalid: invalid address (INVALID_ADDRESS)'
      )
    ).toBeTruthy();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(executeEvent).not.toHaveBeenCalled();
  });

  it('shows a failure, not a payment, when the answer gives no reason', async () => {
    // sendCoinCase gives a reason for every payment it sent, so an answer
    // without one comes from a failure before signing.
    sendMessage.mockResolvedValue(undefined);
    const { onSuccess } = renderPayment();
    clickSend();

    expect(await screen.findByText('question:message.error.send')).toBeTruthy();
    expect(onSuccess).not.toHaveBeenCalled();
    expect(executeEvent).not.toHaveBeenCalled();
  });

  it('says GO cannot tell whether the payment went through when no answer comes in time', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    sendMessage.mockRejectedValue({
      error: 'timeout',
      message: 'Request timed out after 600000 ms (action: sendCoin)',
    });
    const { onSuccess } = renderPayment();
    clickSend();

    expect(
      await screen.findByText('question:message.error.payment_outcome_unknown')
    ).toBeTruthy();
    expect(onSuccess).not.toHaveBeenCalled();
    consoleError.mockRestore();
  });

  // The overlay can be closed while the payment is in flight.
  it.each([
    [
      'GO cannot tell whether it went through',
      {
        error: 'question:message.error.payment_outcome_unknown',
        code: 'PAYMENT_OUTCOME_UNKNOWN',
        message: 'question:message.error.payment_outcome_unknown',
      },
      {
        message: 'question:message.error.payment_outcome_unknown',
        type: 'warning',
      },
    ],
    [
      'the node refused it',
      {
        error: 'transaction invalid: invalid address (INVALID_ADDRESS)',
        message: 'transaction invalid: invalid address (INVALID_ADDRESS)',
      },
      {
        message: 'transaction invalid: invalid address (INVALID_ADDRESS)',
        type: 'error',
      },
    ],
  ])(
    'tells it in GO’s notification when the screen closed before it heard that %s',
    async (_label, answer, notification) => {
      let reply: (value: unknown) => void = () => {};
      sendMessage.mockReturnValue(
        new Promise((resolve) => {
          reply = resolve;
        })
      );
      renderPayment();
      clickSend();
      await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));

      cleanup();
      reply(answer);

      await waitFor(() =>
        expect(executeEvent).toHaveBeenCalledWith('openGlobalSnackBar', {
          ...notification,
          duration: 8000,
        })
      );
    }
  );

  it('tells it in GO’s notification when the screen closed and no answer came in time', async () => {
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => {});
    let timeOut: (reason: unknown) => void = () => {};
    sendMessage.mockReturnValue(
      new Promise((_resolve, reject) => {
        timeOut = reject;
      })
    );
    renderPayment();
    clickSend();
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));

    cleanup();
    timeOut({
      error: 'timeout',
      message: 'Request timed out after 600000 ms (action: sendCoin)',
    });

    await waitFor(() =>
      expect(executeEvent).toHaveBeenCalledWith('openGlobalSnackBar', {
        message: 'question:message.error.payment_outcome_unknown',
        type: 'warning',
        duration: 8000,
      })
    );
    consoleError.mockRestore();
  });
});
