import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { namedFirst, usePageFilter, type FilteredPage } from './usePageFilter';

const app = (name: string, extra: Record<string, unknown> = {}) => ({
  name,
  service: 'APP',
  metadata: { title: name },
  ...extra,
});
const APPS = [
  app('Q-Tube'),
  app('Q-Mail'),
  app('TubeFan'),
  app('Q-Tube', { service: 'WEBSITE' }),
  app('Notes', { metadata: { title: 'Notes', description: 'for tube lists' } }),
];

const render = (page: FilteredPage | null) =>
  renderHook((props: FilteredPage | null) => usePageFilter(props, APPS), {
    initialProps: page,
  });
const settle = () => act(() => void vi.advanceTimersByTime(200));

beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

describe('usePageFilter', () => {
  it('follows what is typed a moment later, and is cleared at once', () => {
    const { result } = render('official');
    act(() => result.current.setTyped(' tube '));
    expect(result.current.typed).toBe(' tube ');
    expect(result.current.applied).toBe('');
    settle();
    expect(result.current.applied).toBe('tube');
    act(() => result.current.setTyped(''));
    expect(result.current.applied).toBe('');
  });

  it('counts what the other page has', () => {
    const { result, rerender } = render('official');
    act(() => result.current.setTyped('tube'));
    settle();
    // TubeFan, and Notes for its text; not the website of an official name.
    expect(result.current.elsewhere).toBe(2);
    rerender('community');
    expect(result.current.elsewhere).toBe(1);
  });

  it('filters no other page', () => {
    const { result } = render(null);
    act(() => result.current.setTyped('tube'));
    settle();
    expect(result.current.applied).toBe('');
    expect(result.current.elsewhere).toBe(0);
  });
});

describe('namedFirst', () => {
  it('puts apps named so before those that only mention it', () => {
    const list = [APPS[4], APPS[2], APPS[0]];
    expect(namedFirst(list, 'TUBE')).toEqual([APPS[2], APPS[0], APPS[4]]);
    expect(namedFirst(list, ' ')).toBe(list);
  });
});
