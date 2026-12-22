import { ThemeProvider } from '@mui/material/styles';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../hooks/useSecureScreen', () => ({ useSecureScreen: vi.fn() }));
vi.mock('../../utils/globalApi', () => ({
  getBaseApiReact: () => 'http://127.0.0.1:12391',
}));

import '../../i18n/i18n';
import { createAvatarTestHarness } from '../../lib/qdnAvatars/testHarness';
import { setQdnAvatarCacheForTests } from '../../lib/qdnAvatars/defaultCache';
import { darkTheme } from '../../styles/theme-dark';
import { QortalRequestExtensionDialog } from './QortalRequestExtensionDialog';

// GO's approval dialog when an app budget is used up, ended or at its limit,
// or doesn't cover a publish.

type Message = Parameters<typeof QortalRequestExtensionDialog>[0]['message'];

const NOW = new Date(2026, 10, 20, 12, 0, 0).getTime();
const OPENED_APP = { name: 'Opened-App', service: 'APP' };
const ENDED_AT = new Date(2026, 10, 18, 12, 0, 0).getTime();

const usedUp = {
  text1: 'Do you give this application permission to publish to QDN?',
  fee: '0.01',
  requestingApp: OPENED_APP,
  expiresAt: NOW + 60_000,
  budget: {
    state: 'used_up',
    used: '1',
    total: '1',
    endedAt: null,
    limits: 'higher',
    fee: '0.01',
    count: 1,
  },
} as Message;

const ended = {
  ...usedUp,
  budget: {
    ...(usedUp as { budget: object }).budget,
    state: 'ended',
    used: '0.4',
    endedAt: ENDED_AT,
  },
} as Message;

const atLimit = {
  ...usedUp,
  budget: {
    ...(usedUp as { budget: object }).budget,
    state: 'limit',
    used: '0.2',
    limit: { per: 'minute', max: 20 },
  },
} as Message;

const renderDialog = (message: Message) => {
  const onAccept = vi.fn();
  const onCancel = vi.fn();
  const ui = (current: Message, requestId: number) => (
    <ThemeProvider theme={darkTheme}>
      <QortalRequestExtensionDialog
        open
        requestId={requestId}
        message={current}
        sendPaymentError=""
        onAccept={onAccept}
        onCancel={onCancel}
        onCountdownComplete={vi.fn()}
      />
    </ThemeProvider>
  );
  let requestId = 1;
  const view = render(ui(message, requestId));
  return {
    onAccept,
    onCancel,
    /** The next request on screen (a new request id). */
    show: (next: Message) => {
      requestId += 1;
      view.rerender(ui(next, requestId));
    },
  };
};

const waitASecond = () =>
  act(() => {
    vi.advanceTimersByTime(1000);
  });

const topUpButton = () => screen.getByTestId('qortal-request-top-up');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
  setQdnAvatarCacheForTests(
    createAvatarTestHarness({
      handler: () => new Promise<Response>(() => {}),
    }).cache
  );
});

afterEach(() => {
  setQdnAvatarCacheForTests(null);
  vi.useRealTimers();
});

describe('the approval dialog when an app budget is used up or ended', () => {
  it('offers to top up, or to approve just this one, or to decline', () => {
    const { onAccept, onCancel } = renderDialog(usedUp);
    expect(screen.getByText('Budget used up')).toBeTruthy();
    expect(
      screen.getByText(/Opened-App has used 1 of its 1 QORT/)
    ).toBeTruthy();
    expect(screen.getByText('Approve this one only')).toBeTruthy();
    expect(screen.queryByText('Accept')).toBeNull();
    waitASecond();

    fireEvent.click(screen.getByText('5 QORT'));
    fireEvent.click(screen.getByText('No end date'));
    fireEvent.click(topUpButton());
    expect(onAccept).toHaveBeenCalledWith(
      expect.objectContaining({
        requestId: 1,
        budgetTopUp: {
          amount: '5',
          end: { kind: 'never' },
          // The budget's own limits to start with.
          limits: 'higher',
        },
      })
    );
    expect(onCancel).not.toHaveBeenCalled();
  });

  it('waits a second before Top up and approve takes a tap, like Accept', () => {
    const { onAccept } = renderDialog(usedUp);
    fireEvent.click(topUpButton());
    expect(onAccept).not.toHaveBeenCalled();
    waitASecond();
    fireEvent.click(topUpButton());
    expect(onAccept).toHaveBeenCalledTimes(1);
  });

  it('approves just this one without a top-up', () => {
    const { onAccept } = renderDialog(usedUp);
    waitASecond();
    fireEvent.click(screen.getByText('Approve this one only'));
    expect(onAccept).toHaveBeenCalledTimes(1);
    expect(onAccept.mock.calls[0][0]).not.toHaveProperty('budgetTopUp');
  });

  it("won't top up with an amount that can't pay for this request", () => {
    const { onAccept } = renderDialog({
      ...usedUp,
      budget: { ...(usedUp as { budget: object }).budget, count: 5 },
    } as Message);
    waitASecond();
    fireEvent.click(screen.getByText('Custom'));
    fireEvent.change(screen.getByRole('textbox', { name: 'Amount in QORT' }), {
      target: { value: '0.02' },
    });
    expect(
      screen.getByText('Not enough for this request (0.05 QORT)')
    ).toBeTruthy();
    fireEvent.click(topUpButton());
    expect(onAccept).not.toHaveBeenCalled();
  });

  it('says when the budget ended', () => {
    renderDialog(ended);
    expect(screen.getByText(/^Budget ended on /)).toBeTruthy();
    expect(screen.getByText(/0\.4 of 1 QORT used/)).toBeTruthy();
  });

  it('starts the choices afresh for the next request', () => {
    const { show } = renderDialog(usedUp);
    waitASecond();
    fireEvent.click(screen.getByText('10 QORT'));
    expect(
      screen.getByText('About 1000 actions at 0.01 QORT each')
    ).toBeTruthy();
    show({ ...usedUp } as Message);
    expect(
      screen.getByText('About 100 actions at 0.01 QORT each')
    ).toBeTruthy();
  });

  it('says why it asks when the app reached its limit, and asks as usual', () => {
    const { onAccept } = renderDialog(atLimit);
    expect(screen.getByTestId('budget-limit-note').textContent).toBe(
      'Opened-App reached its limit of 20 actions a minute, so this one asks.'
    );
    expect(screen.queryByTestId('budget-refill')).toBeNull();
    expect(screen.queryByTestId('qortal-request-top-up')).toBeNull();
    waitASecond();
    fireEvent.click(screen.getByText('Accept'));
    expect(onAccept).toHaveBeenCalledTimes(1);
  });

  it("says why the budget doesn't pay for a publish that replaces something, and asks as usual", () => {
    const { onAccept } = renderDialog({
      ...usedUp,
      budget: { state: 'replaces' },
    } as Message);
    expect(screen.getByTestId('budget-not-covered-note').textContent).toBe(
      "Opened-App's budget doesn't cover this: it replaces something already published."
    );
    expect(screen.queryByTestId('budget-refill')).toBeNull();
    expect(screen.queryByTestId('qortal-request-top-up')).toBeNull();
    waitASecond();
    fireEvent.click(screen.getByText('Accept'));
    expect(onAccept).toHaveBeenCalledTimes(1);
  });

  it('says when the same thing is already being published', () => {
    renderDialog({ ...usedUp, budget: { state: 'publishing' } } as Message);
    expect(screen.getByTestId('budget-not-covered-note').textContent).toBe(
      "This is already being published, so Opened-App's budget doesn't cover it again. Approving publishes it a second time."
    );
    expect(screen.queryByTestId('budget-limit-note')).toBeNull();
  });

  it('shows nothing about budgets for a request without one', () => {
    renderDialog({ ...usedUp, budget: undefined } as Message);
    expect(screen.queryByTestId('budget-refill')).toBeNull();
    expect(screen.queryByTestId('budget-limit-note')).toBeNull();
    expect(screen.queryByTestId('budget-not-covered-note')).toBeNull();
    expect(screen.getByText('Accept')).toBeTruthy();
  });
});
