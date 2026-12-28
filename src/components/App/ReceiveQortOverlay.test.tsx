import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import jsQR from 'jsqr';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';

const phone = vi.hoisted(() => ({ isPhone: true }));

vi.mock('../../bridge/capacitorBridge', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../bridge/capacitorBridge')>()),
  isCapacitor: () => phone.isPhone,
}));
vi.mock('../../utils/mobileFileSave', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/mobileFileSave')>()),
  saveBlobToMobileDocuments: vi.fn(),
}));

import { lightTheme } from '../../styles/theme-light';
import { subscribeToEvent, unsubscribeFromEvent } from '../../utils/events';
import {
  saveBlobToMobileDocuments,
  StoragePermissionError,
} from '../../utils/mobileFileSave';
import { ReceiveQortOverlay } from './ReceiveQortOverlay';

const ADDRESS = 'QP9Jj4S3jpCgvPnaABMx8VWzND3qpji6rP';

/** jsdom draws nothing, so this canvas fills the squares of a QR code. */
class TestPath2D {
  constructor(readonly d: string) {}
}

let pixels: Uint8ClampedArray;
let width: number;

const fakeContext = (canvas: HTMLCanvasElement) => {
  width = canvas.width;
  pixels = new Uint8ClampedArray(width * canvas.height * 4);
  let scale = 1;
  let shift = 0;
  const context = {
    fillStyle: '',
    fillRect(x: number, y: number, w: number, h: number) {
      const value = context.fillStyle.toLowerCase() === '#ffffff' ? 255 : 0;
      for (let row = y; row < y + h; row++) {
        for (let column = x; column < x + w; column++) {
          const at = (row * width + column) * 4;
          pixels.fill(value, at, at + 3);
          pixels[at + 3] = 255;
        }
      }
    },
    scale(x: number) {
      scale = x;
    },
    translate(x: number) {
      shift = x;
    },
    fill(path: TestPath2D) {
      for (const [, x, y] of path.d.matchAll(/M (\d+) (\d+) l 1 0/g)) {
        context.fillRect(
          (Number(x) + shift) * scale,
          (Number(y) + shift) * scale,
          scale,
          scale
        );
      }
    },
  };
  return context;
};

const messages: { type: string; message: string }[] = [];
const onMessage = (event: CustomEvent) => messages.push(event.detail);

const openReceive = () =>
  render(
    <ThemeProvider theme={lightTheme}>
      <ReceiveQortOverlay address={ADDRESS} onReturn={vi.fn()} />
    </ThemeProvider>
  );

const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });

beforeEach(() => {
  phone.isPhone = true;
  messages.length = 0;
  subscribeToEvent('openGlobalSnackBar', onMessage);
  vi.stubGlobal('Path2D', TestPath2D);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
    function (this: HTMLCanvasElement) {
      return fakeContext(this) as never;
    }
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
    (done, type) => done(new Blob(['png'], { type }))
  );
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.mocked(saveBlobToMobileDocuments).mockResolvedValue({
    path: '',
    uri: 'content://saved',
  });
});

afterEach(() => {
  unsubscribeFromEvent('openGlobalSnackBar', onMessage);
  vi.clearAllMocks();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('Receive QORT', () => {
  it('saves the QR code on the phone as a picture and says where', async () => {
    openReceive();
    await press('Download QR');
    await waitFor(() => expect(messages).toHaveLength(1));

    const [name, blob] = vi.mocked(saveBlobToMobileDocuments).mock.calls[0];
    expect(name).toBe('qort-wallet-qr.png');
    expect(blob.type).toBe('image/png');
    expect(messages[0]).toEqual({
      type: 'success',
      message: 'Saved to Documents/Qortal Go/Images/qort-wallet-qr.png',
    });
  });

  it('draws a code another phone can read, with white around it', async () => {
    openReceive();
    await press('Download QR');
    await waitFor(() => expect(messages).toHaveLength(1));

    expect(width).toBeGreaterThanOrEqual(1024);
    const code = jsQR(pixels, width, width);
    expect(code?.data).toBe(ADDRESS);
    // Four modules of white: the finder pattern in the corner is seven wide.
    const { topLeftCorner, topRightCorner } = code!.location;
    const modules = 17 + 4 * code!.version;
    const module = (topRightCorner.x - topLeftCorner.x) / modules;
    expect(topLeftCorner.x / module).toBeCloseTo(4, 0);
    expect(topLeftCorner.y / module).toBeCloseTo(4, 0);
  });

  it('says so when the picture could not be saved', async () => {
    vi.mocked(saveBlobToMobileDocuments).mockRejectedValue(new Error('full'));
    openReceive();
    await press('Download QR');
    await waitFor(() =>
      expect(messages).toEqual([
        { type: 'error', message: 'Error saving file' },
      ])
    );
  });

  it('leaves the storage permission to the message GO already gave', async () => {
    vi.mocked(saveBlobToMobileDocuments).mockRejectedValue(
      new StoragePermissionError(false)
    );
    openReceive();
    await press('Download QR');
    expect(messages).toEqual([]);

    // Refused this once: nothing else said so yet.
    const refused = new StoragePermissionError(true);
    vi.mocked(saveBlobToMobileDocuments).mockRejectedValue(refused);
    await press('Download QR');
    await waitFor(() =>
      expect(messages).toEqual([{ type: 'error', message: refused.message }])
    );
  });

  it('keeps the SVG download on a computer', async () => {
    phone.isPhone = false;
    vi.useFakeTimers();
    const createObjectURL = vi.fn(() => 'blob:qr');
    const revokeObjectURL = vi.fn();
    vi.stubGlobal(
      'URL',
      Object.assign(URL, { createObjectURL, revokeObjectURL })
    );
    const downloads: string[] = [];
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (
      this: HTMLAnchorElement
    ) {
      downloads.push(this.download);
    });
    try {
      openReceive();
      await press('Download QR');
      expect(downloads).toEqual(['qort-wallet-qr.svg']);
      expect(saveBlobToMobileDocuments).not.toHaveBeenCalled();
      // The browser still reads the blob after the click.
      expect(revokeObjectURL).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1000);
      expect(revokeObjectURL).toHaveBeenCalledWith('blob:qr');
    } finally {
      vi.useRealTimers();
    }
  });

  it('tells whether the address was copied', async () => {
    const writeText = vi.fn(async () => {});
    vi.stubGlobal(
      'navigator',
      Object.create(navigator, {
        clipboard: { value: { writeText } },
      })
    );
    openReceive();
    await press('Copy address');
    expect(writeText).toHaveBeenCalledWith(ADDRESS);
    expect(messages).toEqual([
      { type: 'success', message: 'Address copied to clipboard' },
    ]);

    messages.length = 0;
    writeText.mockRejectedValue(new Error('not allowed'));
    await press('Copy address');
    expect(messages).toEqual([
      { type: 'error', message: 'Failed to copy to clipboard' },
    ]);
  });
});
