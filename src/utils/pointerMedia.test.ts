import { describe, expect, it } from 'vitest';
import { MOUSE_QUERY, TOUCH_QUERY } from './pointerMedia';

type Screen = { hover: 'hover' | 'none'; pointer: 'coarse' | 'fine' };

/** Answers a media query of (name: value) parts for a kind of screen. */
const matches = (query: string, screen: Screen): boolean =>
  query.split(',').some((option) =>
    option.split(' and ').every((part) => {
      const [, name, value] = /\((\w+): (\w+)\)/.exec(part) ?? [];
      return screen[name as keyof Screen] === value;
    })
  );

describe('how the screen is worked', () => {
  it.each([
    ['a phone', { hover: 'none', pointer: 'coarse' }, 'touch'],
    // As the Galaxy S8+ reports itself.
    ['a Samsung phone', { hover: 'hover', pointer: 'coarse' }, 'touch'],
    ['a computer', { hover: 'hover', pointer: 'fine' }, 'mouse'],
    ['a screen with a pen only', { hover: 'none', pointer: 'fine' }, 'touch'],
  ] as [string, Screen, 'touch' | 'mouse'][])('%s', (_name, screen, kind) => {
    expect(matches(TOUCH_QUERY, screen)).toBe(kind === 'touch');
    expect(matches(MOUSE_QUERY, screen)).toBe(kind === 'mouse');
  });
});
