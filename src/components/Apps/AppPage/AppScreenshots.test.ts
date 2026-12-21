import { describe, expect, it } from 'vitest';
import { swipeStep } from './AppScreenshots';

describe("the lightbox's swipe", () => {
  it('goes to the next picture to the left, the one before to the right', () => {
    expect(swipeStep(-120, 10, false)).toBe(1);
    expect(swipeStep(120, -10, false)).toBe(-1);
  });

  it('turns the other way for right-to-left languages', () => {
    expect(swipeStep(-120, 10, true)).toBe(-1);
    expect(swipeStep(120, 10, true)).toBe(1);
  });

  it('ignores a short move, and one more up or down than sideways', () => {
    expect(swipeStep(-30, 0, false)).toBe(0);
    expect(swipeStep(-80, 120, false)).toBe(0);
    expect(swipeStep(80, 80, false)).toBe(0);
  });
});
