import { act, cleanup, render } from '@testing-library/react';
import { Activity } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useMountOnceOpened } from './useMountOnceOpened';

const seen: Array<{ open: boolean; mounted: boolean }> = [];

const Probe = ({ open }: { open: boolean }) => {
  const mounted = useMountOnceOpened(open);
  seen.push({ open, mounted });
  return mounted ? <div data-testid="dialog" /> : null;
};

const renderInActivity = (open: boolean, visible = true) => (
  <Activity mode={visible ? 'visible' : 'hidden'}>
    <Probe open={open} />
  </Activity>
);

describe('useMountOnceOpened', () => {
  afterEach(() => {
    cleanup();
    seen.length = 0;
  });

  it('is false until the first open', () => {
    const view = render(renderInActivity(false));
    act(() => view.rerender(renderInActivity(false)));
    expect(seen.every((entry) => entry.mounted === false)).toBe(true);
    expect(view.queryByTestId('dialog')).toBeNull();
  });

  it('turns true in the same render that opens it', () => {
    const view = render(renderInActivity(false));
    act(() => view.rerender(renderInActivity(true)));
    expect(seen[seen.length - 1]).toEqual({ open: true, mounted: true });
    expect(seen.some((entry) => entry.open && !entry.mounted)).toBe(false);
    expect(view.getByTestId('dialog')).toBeTruthy();
  });

  it('is true on mount when already open', () => {
    const view = render(renderInActivity(true));
    expect(seen[0]).toEqual({ open: true, mounted: true });
    expect(view.getByTestId('dialog')).toBeTruthy();
  });

  it('stays true after closing', () => {
    const view = render(renderInActivity(true));
    act(() => view.rerender(renderInActivity(false)));
    expect(seen[seen.length - 1]).toEqual({ open: false, mounted: true });
    expect(view.getByTestId('dialog')).toBeTruthy();
  });

  it('stays true when an Activity hides and shows it again', () => {
    const view = render(renderInActivity(true));
    act(() => view.rerender(renderInActivity(false)));
    act(() => view.rerender(renderInActivity(false, false)));
    act(() => view.rerender(renderInActivity(false, true)));
    expect(seen[seen.length - 1]).toEqual({ open: false, mounted: true });
    expect(view.getByTestId('dialog')).toBeTruthy();
  });
});
