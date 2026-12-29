import EditRoundedIcon from '@mui/icons-material/EditRounded';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MessageGlyph } from './MessageGlyph';

/** A finger's tap as the browser sends it, the mouse's events at its end. */
const tap = (element: Element) => {
  fireEvent.touchStart(element);
  fireEvent.touchEnd(element);
  fireEvent.mouseOver(element);
  fireEvent.click(element);
};
/** In steps, so that what a timer changes is drawn before the next one. */
const pass = async (ms: number) => {
  for (let passed = 0; passed < ms; passed += 100) {
    await act(() => vi.advanceTimersByTimeAsync(100));
  }
};

describe('MessageGlyph', () => {
  const onRowClick = vi.fn();
  const drawGlyph = () => {
    render(
      <div onClick={onRowClick}>
        <MessageGlyph
          color="orange"
          hint="Edited 2 times"
          Icon={EditRoundedIcon}
          label="Edited"
        />
        <p>text</p>
      </div>
    );
    return screen.getByRole('img', { name: 'Edited' });
  };

  beforeEach(() => {
    vi.useFakeTimers();
    onRowClick.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('says what it means on a tap that ends before anything was drawn', async () => {
    tap(drawGlyph());
    await pass(300);
    expect(screen.getByRole('tooltip').textContent).toContain('Edited 2 times');
    expect(onRowClick).not.toHaveBeenCalled();

    await pass(2500);
    expect(screen.queryByRole('tooltip')).not.toBeNull();
    await pass(3000);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('stays its whole time after a second tap', async () => {
    const glyph = drawGlyph();
    tap(glyph);
    await pass(3000);
    tap(glyph);
    await pass(3000);
    expect(screen.queryByRole('tooltip')).not.toBeNull();
    await pass(2000);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('closes when something else is tapped', async () => {
    const glyph = drawGlyph();
    glyph.focus();
    tap(glyph);
    await pass(300);
    fireEvent.mouseLeave(glyph);
    glyph.blur();
    await pass(1000);
    expect(screen.queryByRole('tooltip')).toBeNull();
  });

  it('opens under a mouse and stays while it is there, also after a click', async () => {
    const glyph = drawGlyph();
    fireEvent.mouseOver(glyph);
    await pass(300);
    expect(screen.queryByRole('tooltip')).not.toBeNull();
    fireEvent.click(glyph);
    await pass(10_000);
    expect(screen.queryByRole('tooltip')).not.toBeNull();
    fireEvent.mouseLeave(glyph);
    await pass(1000);
    expect(screen.queryByRole('tooltip')).toBeNull();
    expect(onRowClick).not.toHaveBeenCalled();
  });
});
