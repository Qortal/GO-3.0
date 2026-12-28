import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

import { moveCrop, ScreenshotCropDialog } from './ScreenshotCropDialog';
import { cropInPixels } from './screenshotImage';

const WHOLE = { x: 0, y: 0, width: 1, height: 1 };

describe('moveCrop', () => {
  it('moves one corner and leaves the opposite one', () => {
    const part = moveCrop(WHOLE, 'nw', 0.25, 0.5);
    expect(part).toEqual({ x: 0.25, y: 0.5, width: 0.75, height: 0.5 });
    expect(moveCrop(part, 'se', -0.25, -0.25)).toEqual({
      x: 0.25,
      y: 0.5,
      width: 0.5,
      height: 0.25,
    });
  });

  it('stays inside the picture, and never gets too small to hold', () => {
    expect(moveCrop(WHOLE, 'ne', 2, -2)).toEqual(WHOLE);
    const small = moveCrop(WHOLE, 'sw', 5, -5);
    expect(small.width).toBeCloseTo(0.15);
    expect(small.height).toBeCloseTo(0.15);
    expect(small.x).toBeCloseTo(0.85);
  });

  it('moves the part as it is, up to the edges', () => {
    const part = { x: 0.2, y: 0.2, width: 0.5, height: 0.5 };
    expect(moveCrop(part, 'move', 0.1, 0.1)).toMatchObject({
      width: 0.5,
      height: 0.5,
    });
    expect(moveCrop(part, 'move', 9, -9)).toEqual({
      x: 0.5,
      y: 0,
      width: 0.5,
      height: 0.5,
    });
  });
});

describe('cropInPixels', () => {
  it('gives whole pixels inside the picture', () => {
    expect(cropInPixels(null, 1080, 2340)).toEqual({
      x: 0,
      y: 0,
      width: 1080,
      height: 2340,
    });
    expect(
      cropInPixels({ x: 0.5, y: 0.25, width: 0.5, height: 0.75 }, 101, 201)
    ).toEqual({ x: 51, y: 50, width: 50, height: 151 });
  });

  it('is never empty', () => {
    const part = cropInPixels({ x: 1, y: 1, width: 0, height: 0 }, 10, 10);
    expect(part).toEqual({ x: 9, y: 9, width: 1, height: 1 });
  });
});

describe('ScreenshotCropDialog', () => {
  const picture = new Blob(['picture']);
  const onClose = vi.fn();
  const open = async (
    onApply: (crop: unknown) => Promise<void>,
    crop: typeof WHOLE | null = null
  ) => {
    render(
      <ThemeProvider theme={createTheme()}>
        <ScreenshotCropDialog
          crop={crop}
          onApply={onApply}
          onClose={onClose}
          picture={picture}
        />
      </ThemeProvider>
    );
    // jsdom loads no pictures and lays nothing out: 400 x 800 with room for it.
    const image = document.querySelector('img')!;
    Object.defineProperty(image, 'naturalWidth', { value: 400 });
    Object.defineProperty(image, 'naturalHeight', { value: 800 });
    fireEvent.load(image);
    await act(async () => {});
  };
  const press = (name: string) =>
    act(async () => {
      fireEvent.click(screen.getByRole('button', { name }));
    });

  /** jsdom's pointer events carry no place: a mouse event with an id does. */
  const pointer = (
    target: HTMLElement,
    type: 'pointerdown' | 'pointermove' | 'pointerup',
    pointerId: number,
    clientX = 0,
    clientY = 0
  ) => {
    const event = new MouseEvent(type, { bubbles: true, clientX, clientY });
    Object.defineProperty(event, 'pointerId', { value: pointerId });
    fireEvent(target, event);
  };

  beforeEach(() => {
    vi.clearAllMocks();
    URL.createObjectURL = vi.fn(() => 'blob:picture');
    URL.revokeObjectURL = vi.fn();
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => 448,
    });
    Object.defineProperty(HTMLElement.prototype, 'clientHeight', {
      configurable: true,
      get: () => 848,
    });
  });
  afterEach(() => {
    delete (HTMLElement.prototype as any).clientWidth;
    delete (HTMLElement.prototype as any).clientHeight;
  });

  it('cuts to where a corner was dragged', async () => {
    const onApply = vi.fn(async () => {});
    await open(onApply);
    const corner = screen.getByRole('button', {
      name: 'core:app_page.screenshots.corner_nw',
    });
    pointer(corner, 'pointerdown', 1, 10, 10);
    pointer(corner, 'pointermove', 1, 110, 410);
    // Another finger changes nothing.
    pointer(corner, 'pointermove', 2, 0, 0);
    pointer(corner, 'pointerup', 1);
    pointer(corner, 'pointermove', 1, 300, 800);

    await press('core:app_page.screenshots.crop_apply');
    expect(onApply).toHaveBeenCalledWith({
      x: 0.25,
      y: 0.5,
      width: 0.75,
      height: 0.5,
    });
  });

  it('starts from the part used before, and goes back to the whole picture', async () => {
    const onApply = vi.fn(async () => {});
    await open(onApply, { x: 0.1, y: 0.1, width: 0.5, height: 0.5 });
    await press('core:app_page.screenshots.crop_whole');
    await press('core:app_page.screenshots.crop_apply');
    expect(onApply).toHaveBeenCalledWith(null);
  });

  it('says so when the picture could not be cut, and stays open', async () => {
    const onApply = vi.fn(async () => {
      throw new Error('IMAGE_ENCODE');
    });
    await open(onApply);
    await press('core:app_page.screenshots.crop_apply');
    await waitFor(() =>
      expect(screen.getByRole('alert')).toHaveTextContent(
        'core:app_page.screenshots.crop_failed'
      )
    );
    expect(
      screen.getByRole('button', { name: 'core:action.cancel' })
    ).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
  });
});
