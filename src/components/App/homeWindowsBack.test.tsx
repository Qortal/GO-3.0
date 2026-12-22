import { act, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider as JotaiProvider } from 'jotai';
import { AnimatePresence } from 'framer-motion';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';

vi.mock('../../hooks/useSecureScreen', () => ({ useSecureScreen: vi.fn() }));
vi.mock('../../background/background.ts', () => ({
  getFee: vi.fn(async () => ({ fee: '1.25' })),
}));
vi.mock('../../App', () => ({ getBaseApiReact: () => 'http://node' }));
// The form inside Send is not the point here.
vi.mock('../QortPayment', () => ({ QortPayment: () => <div>send form</div> }));

import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import { lightTheme } from '../../styles/theme-light';
import { executeEvent } from '../../utils/events';
import { BackupWalletModal } from '../Auth/BackupWalletModal';
import { RegisterName } from '../RegisterName';
import { ReceiveQortOverlay } from './ReceiveQortOverlay';
import { SendQortOverlay } from './SendQortOverlay';
import { SuccessOverlay } from './SuccessOverlay';

const pressBack = () => {
  const back = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(back);
  });
  return back.defaultPrevented;
};

const themed = (node: React.ReactNode) => (
  <ThemeProvider theme={lightTheme}>{node}</ThemeProvider>
);

// Send, Receive, Back up wallet and Register name open over Home (its
// account window, the quick tools, Qortino's getting started).
describe('Android Back on the windows Home opens', () => {
  afterEach(() => {
    vi.clearAllMocks();
  });

  it('closes Receive QORT', () => {
    const onReturn = vi.fn();
    const view = render(
      themed(<ReceiveQortOverlay address="QAddress" onReturn={onReturn} />)
    );
    expect(pressBack()).toBe(true);
    expect(onReturn).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(pressBack()).toBe(false);
  });

  it('closes Send QORT', () => {
    const onReturn = vi.fn();
    const view = render(
      themed(
        <SendQortOverlay
          balance={10}
          paymentTo=""
          onReturn={onReturn}
          onSuccess={vi.fn()}
          show={vi.fn()}
        />
      )
    );
    expect(pressBack()).toBe(true);
    expect(onReturn).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(pressBack()).toBe(false);
  });

  it('leaves Back alone while Send or Receive fades out', () => {
    const onReturn = vi.fn();
    const overlays = (open: boolean) =>
      themed(
        <AnimatePresence>
          {open && (
            <ReceiveQortOverlay
              key="receive"
              address="QAddress"
              onReturn={onReturn}
            />
          )}
          {open && (
            <SendQortOverlay
              key="send"
              balance={10}
              paymentTo=""
              onReturn={onReturn}
              onSuccess={vi.fn()}
              show={vi.fn()}
            />
          )}
        </AnimatePresence>
      );
    const view = render(overlays(true));
    view.rerender(overlays(false));
    // Still on screen, fading: closed already, so Back goes on to what is
    // under them.
    expect(screen.getByText('send form')).toBeInTheDocument();
    expect(pressBack()).toBe(false);
    expect(onReturn).not.toHaveBeenCalled();
  });

  it('continues from the screen after a sent payment', () => {
    const onAction = vi.fn();
    const view = render(
      themed(
        <SuccessOverlay
          messageKey="message.success.transfer"
          buttonLabelKey="action.continue"
          onAction={onAction}
          fullPage
        />
      )
    );
    expect(pressBack()).toBe(true);
    expect(onAction).toHaveBeenCalledTimes(1);

    view.unmount();
    expect(pressBack()).toBe(false);
  });

  it('closes Back up wallet while it is open', () => {
    const onClose = vi.fn();
    const modal = (open: boolean) =>
      themed(
        <BackupWalletModal
          onClose={onClose}
          open={open}
          rawWallet={{ address0: 'QAddress', name: 'alice' }}
        />
      );
    const view = render(modal(true));
    expect(pressBack()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);

    view.rerender(modal(false));
    expect(pressBack()).toBe(false);
  });

  it('closes Register name', async () => {
    render(
      <JotaiProvider store={createStore()}>
        {themed(
          <RegisterName
            setOpenSnack={vi.fn()}
            setInfoSnack={vi.fn()}
            userInfo={{ address: 'QAddress' }}
            show={vi.fn()}
            balance={10}
          />
        )}
      </JotaiProvider>
    );
    act(() => {
      executeEvent('openRegisterName', {});
    });
    await screen.findByRole('dialog');

    expect(pressBack()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(pressBack()).toBe(false);
  });
});
