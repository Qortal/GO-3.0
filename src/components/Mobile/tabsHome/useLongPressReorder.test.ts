import { describe, expect, it } from 'vitest';
import {
  edgeScrollStep,
  restOver,
  type FingerRest,
} from './useLongPressReorder';

describe('edgeScrollStep', () => {
  const bounds = { top: 100, bottom: 700 };

  it('does not scroll away from the edges', () => {
    expect(edgeScrollStep(bounds, 400)).toBe(0);
    expect(edgeScrollStep(bounds, 164)).toBe(0);
    expect(edgeScrollStep(bounds, 636)).toBe(0);
  });

  it('scrolls up near the top, faster closer to it', () => {
    expect(edgeScrollStep(bounds, 132)).toBeCloseTo(-7);
    expect(edgeScrollStep(bounds, 100)).toBeCloseTo(-14);
  });

  it('scrolls down near the bottom', () => {
    expect(edgeScrollStep(bounds, 668)).toBeCloseTo(7);
  });

  it('caps the speed past the edges', () => {
    expect(edgeScrollStep(bounds, 0)).toBe(-14);
    expect(edgeScrollStep(bounds, 900)).toBe(14);
  });

  it('does not scroll up past the first items', () => {
    // Clear of the edge already: only the open tabs are above.
    expect(edgeScrollStep(bounds, 110, 170)).toBe(0);
    // Still in the edge, or above it: there is more to bring down.
    expect(edgeScrollStep(bounds, 110, 150)).toBeLessThan(0);
    expect(edgeScrollStep(bounds, 110, -400)).toBeLessThan(0);
    expect(edgeScrollStep(bounds, 700, 170)).toBe(14);
  });
});

describe('restOver', () => {
  /** A drag to the right, `step` px every 16 ms; the longest it rested. */
  const longestRest = (step: number) => {
    let rest: FingerRest | null = null;
    let longest = 0;
    for (let frame = 0; frame < 60; frame++) {
      const now = frame * 16;
      rest = restOver(rest, 'folder', frame * step, 0, now);
      longest = Math.max(longest, now - rest.since);
    }
    return longest;
  };

  it('is a rest once the finger stays, or only trembles', () => {
    expect(longestRest(0)).toBeGreaterThan(900);
    const rest = restOver(null, 'folder', 100, 100, 0);
    expect(restOver(rest, 'folder', 104, 97, 200)).toBe(rest);
  });

  it('is none while the finger is on its way, a slow one too', () => {
    // 60 px a second takes over half a second to cross a large folder's rim.
    expect(longestRest(1)).toBeLessThan(170);
    expect(longestRest(5)).toBeLessThan(170);
  });

  it('starts anew over another item', () => {
    const rest = restOver(null, 'folder', 100, 100, 0);
    expect(restOver(rest, 'app', 100, 100, 200).since).toBe(200);
  });
});
