import { render, screen } from '@testing-library/react';
import { useRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useAutoFitFontPx, useAutoFitInputFont } from './AutoFitText';

const ADDRESS = 'QgRU2U8Qf1AF72qxf7rFMpp63VYjv89BrC';
const ROOM = 222;
/** Width of a character as a share of the font size. */
const CHAR = 0.6;

let zoom = 1;

/** Shown width of the text: the page enlarges the CSS size by `zoom`. */
const shownWidth = (cssPx: number) => ADDRESS.length * CHAR * cssPx * zoom;

function Address() {
  const ref = useRef<HTMLDivElement | null>(null);
  const px = useAutoFitFontPx(ref, ADDRESS, { maxFontPx: 14, minFontPx: 6 });
  return (
    <div ref={ref} data-testid="text">
      {px}
    </div>
  );
}

function Recipient() {
  const ref = useRef<HTMLInputElement | null>(null);
  useAutoFitInputFont(ref, ADDRESS, { maxFontPx: 15, minFontPx: 6 });
  return <input ref={ref} data-testid="field" value={ADDRESS} readOnly />;
}

describe('text fitted to its room', () => {
  beforeEach(() => {
    zoom = 1;
    vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(ROOM);
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      () =>
        ({
          font: '',
          measureText(text: string) {
            const px = Number(/([\d.]+)px/.exec(this.font)?.[1]);
            return { width: text.length * CHAR * px };
          },
        }) as unknown as RenderingContext
    );
    const real = window.getComputedStyle.bind(window);
    vi.spyOn(window, 'getComputedStyle').mockImplementation((el, pseudo) => {
      const style = real(el, pseudo);
      const px = parseFloat((el as HTMLElement).style.fontSize);
      if (!px) return style;
      return new Proxy(style, {
        get: (target, key) =>
          key === 'fontSize' ? `${px * zoom}px` : Reflect.get(target, key),
      });
    });
  });

  afterEach(() => vi.restoreAllMocks());

  it.each([0.85, 1, 1.1, 1.3])(
    'fits an address at a font size setting of %s',
    (setting) => {
      zoom = setting;
      render(<Address />);
      const px = Number(screen.getByTestId('text').textContent);

      expect(shownWidth(px)).toBeLessThanOrEqual(ROOM);
      // No smaller than it has to be.
      expect(shownWidth(px)).toBeGreaterThan(ROOM * 0.96);
    }
  );

  it('fits the recipient field at a larger font size setting', () => {
    zoom = 1.3;
    render(<Recipient />);
    const px = parseFloat(screen.getByTestId('field').style.fontSize);

    expect(shownWidth(px)).toBeLessThanOrEqual(ROOM);
    expect(shownWidth(px)).toBeGreaterThan(ROOM * 0.96);
  });

  it('leaves nothing behind on the page after measuring', () => {
    const { container } = render(<Address />);
    expect(document.body.children).toHaveLength(1);
    expect(document.body.firstElementChild).toBe(container);
  });
});
