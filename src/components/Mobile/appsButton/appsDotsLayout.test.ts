import { describe, expect, it } from 'vitest';
import { appsDotsLayout, MAX_APPS_DOTS } from './appsDotsLayout';

const counts = Array.from({ length: MAX_APPS_DOTS }, (_, index) => index + 1);

describe('appsDotsLayout', () => {
  it.each(counts)('has %i dots, in the round button and apart', (count) => {
    const dots = appsDotsLayout(count);
    expect(dots).toHaveLength(count);
    dots.forEach((dot, index) => {
      expect(Math.hypot(dot.x - 12, dot.y - 12) + dot.r).toBeLessThan(10.6);
      dots.slice(index + 1).forEach((other) => {
        const gap =
          Math.hypot(dot.x - other.x, dot.y - other.y) - dot.r - other.r;
        // Still a gap at the icon's 26 px.
        expect(gap).toBeGreaterThan(1.2);
      });
    });
  });

  it.each(counts)('centres %i dots as a group', (count) => {
    const dots = appsDotsLayout(count);
    const middle = (of: (dot: (typeof dots)[number]) => number) =>
      (Math.min(...dots.map(of)) + Math.max(...dots.map(of))) / 2;
    expect(middle((dot) => dot.x)).toBeCloseTo(12);
    if (count === 3) {
      // By its corners, so that all are as far from the button's edge.
      const far = dots.map((dot) => Math.hypot(dot.x - 12, dot.y - 12));
      expect(Math.max(...far) - Math.min(...far)).toBeCloseTo(0);
    } else {
      expect(middle((dot) => dot.y)).toBeCloseTo(12);
    }
  });

  it('makes them smaller the more there are, and no more than fit', () => {
    const sizes = counts.map((count) => appsDotsLayout(count)[0].r);
    expect(sizes[0]).toBeGreaterThan(sizes[8]);
    expect(sizes[8]).toBeGreaterThan(sizes[18]);
    expect(appsDotsLayout(0)).toEqual([]);
    expect(appsDotsLayout(60)).toHaveLength(MAX_APPS_DOTS);
  });
});
