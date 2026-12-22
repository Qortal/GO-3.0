import { act, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n/i18n';

vi.mock('../../background/background.ts', () => ({
  getFee: vi.fn(async () => ({ fee: '0.01' })),
  resolveRecipient: vi.fn(),
}));
vi.mock('../Group/groupApi', () => ({
  getPrimaryNameForAvatar: vi.fn(async () => ''),
}));
// The scan button shows only where GO has a camera (the phone app).
vi.mock('../../utils/qrScanner', () => ({ isQrScannerAvailable: () => true }));
vi.mock('../../App', () => ({ getBaseApiReact: () => 'http://node' }));

import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import { lightTheme } from '../../styles/theme-light';
import { SendQortOverlay } from './SendQortOverlay';

const pressBack = () => {
  const back = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(back);
  });
  return back.defaultPrevented;
};

describe('Android Back with the QR scanner open in Send QORT', () => {
  const mediaDevices = Object.getOwnPropertyDescriptor(
    navigator,
    'mediaDevices'
  );

  beforeEach(() => {
    // The camera is still starting.
    Object.defineProperty(navigator, 'mediaDevices', {
      configurable: true,
      value: { getUserMedia: () => new Promise(() => undefined) },
    });
  });

  afterEach(() => {
    if (mediaDevices) {
      Object.defineProperty(navigator, 'mediaDevices', mediaDevices);
    } else {
      delete (navigator as { mediaDevices?: unknown }).mediaDevices;
    }
    vi.clearAllMocks();
  });

  it('closes the camera, and Send with what was typed stays', () => {
    const onReturn = vi.fn();
    render(
      <ThemeProvider theme={lightTheme}>
        <SendQortOverlay
          balance={10}
          paymentTo="alice"
          onReturn={onReturn}
          onSuccess={vi.fn()}
          show={vi.fn()}
        />
      </ThemeProvider>
    );
    fireEvent.click(
      screen.getByRole('button', {
        name: i18n.t('core:action.scan_qr_code', {
          postProcess: 'capitalizeFirstChar',
        }),
      })
    );
    expect(document.querySelector('video')).not.toBeNull();

    expect(pressBack()).toBe(true);
    expect(document.querySelector('video')).toBeNull();
    expect(onReturn).not.toHaveBeenCalled();
    expect(screen.getByDisplayValue('alice')).toBeInTheDocument();

    // The next Back closes Send.
    expect(pressBack()).toBe(true);
    expect(onReturn).toHaveBeenCalledTimes(1);
  });
});
