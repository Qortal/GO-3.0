import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { encodeScreenshot } from './screenshotImage';

/** What was drawn and encoded, in order. */
let steps: string[] = [];
let makesWebp = true;

beforeEach(() => {
  steps = [];
  makesWebp = true;
  vi.stubGlobal(
    'createImageBitmap',
    vi.fn(async () => ({ width: 1000, height: 3200, close: vi.fn() }))
  );
  const context = {
    globalCompositeOperation: 'source-over',
    fillStyle: '#000000',
    drawImage: () => steps.push('draw'),
    fillRect(...area: number[]) {
      steps.push(
        `${this.globalCompositeOperation} ${this.fillStyle} ${area.join(' ')}`
      );
    },
  };
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(
    context as unknown as ReturnType<HTMLCanvasElement['getContext']>
  );
  vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
    (done, type, quality) => {
      steps.push(`${type} ${quality}`);
      // A type the browser can't make comes back as PNG, without an error.
      const made = type === 'image/webp' && !makesWebp ? 'image/png' : type;
      done(new Blob(['picture'], { type: made }));
    }
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('encodeScreenshot', () => {
  it('makes a WebP that fits', async () => {
    const shot = await encodeScreenshot(new Blob(['png']));
    expect(shot.blob.type).toBe('image/webp');
    expect(shot).toMatchObject({ width: 500, height: 1600 });
    expect(steps).toEqual(['draw', 'image/webp 0.86']);
  });

  it('makes a JPEG on white, not a PNG, where the browser has no WebP', async () => {
    makesWebp = false;
    const shot = await encodeScreenshot(new Blob(['png']));
    expect(shot.blob.type).toBe('image/jpeg');
    expect(shot).toMatchObject({ width: 500, height: 1600 });
    expect(steps).toEqual([
      'draw',
      'image/webp 0.86',
      'destination-over white 0 0 500 1600',
      'image/jpeg 0.86',
    ]);
  });
});
