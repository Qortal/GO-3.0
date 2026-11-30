import { act } from '@testing-library/react';
import { Activity, memo, useCallback, useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  type PopupSize,
  samePopupSize,
  useClampedPopupSize,
  useWindowSizeWhileOpen,
} from './qManagerWindowSize';

const renders: string[] = [];

const Popup = ({ open }: { open: boolean }) => {
  const size = useWindowSizeWhileOpen(open);
  renders.push(`${size.width}x${size.height}`);
  return <div data-testid="size">{`${size.width}x${size.height}`}</div>;
};

const resizeTo = (width: number, height: number) => {
  Object.defineProperty(window, 'innerWidth', {
    configurable: true,
    value: width,
  });
  Object.defineProperty(window, 'innerHeight', {
    configurable: true,
    value: height,
  });
  window.dispatchEvent(new Event('resize'));
};

describe('useWindowSizeWhileOpen', () => {
  const actEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT;
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    renders.length = 0;
    resizeTo(400, 800);
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = actEnvironment;
    act(() => root.unmount());
    container.remove();
  });

  it('does not render the chat for a resize while the popup is closed', () => {
    act(() => root.render(<Popup open={false} />));
    const before = renders.length;

    act(() => resizeTo(800, 400));

    expect(renders.length).toBe(before);
  });

  it('has the current size on the first frame it is open', () => {
    act(() => root.render(<Popup open={false} />));
    act(() => resizeTo(800, 400));

    // A tap opens it (a sync render): the size must already be the new one
    // when that render's commit is done, not one passive effect later.
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = false;
    flushSync(() => root.render(<Popup open />));

    expect(container.textContent).toBe('800x400');
  });

  it('follows resizes while open, and stops once closed', () => {
    act(() => root.render(<Popup open />));
    act(() => resizeTo(500, 700));
    expect(container.textContent).toBe('500x700');

    // An unchanged size (the resume nudge) renders nothing.
    const before = renders.length;
    act(() => window.dispatchEvent(new Event('resize')));
    expect(renders.length).toBe(before);

    act(() => root.render(<Popup open={false} />));
    const closed = renders.length;
    act(() => resizeTo(900, 300));
    expect(renders.length).toBe(closed);
  });

  it('compares sizes by value', () => {
    expect(
      samePopupSize({ width: 1, height: 2 }, { width: 1, height: 2 })
    ).toBe(true);
    expect(
      samePopupSize({ width: 1, height: 2 }, { width: 2, height: 2 })
    ).toBe(false);
  });
});

// The chat's Q-Manager size, as ChatGroup keeps it: state, a ref to its
// latest value, a clamp to the window, and the saved size. A memo, as the
// chat is.
const clampRenders: string[] = [];
const ClampedPopup = memo(
  ({ maxWidth, saved }: { maxWidth: number; saved: PopupSize | null }) => {
    const [size, setSize] = useState<PopupSize>({ width: 300, height: 300 });
    const sizeRef = useRef(size);
    sizeRef.current = size;
    const clamp = useCallback(
      (next: PopupSize) => ({
        width: Math.min(maxWidth, next.width),
        height: next.height,
      }),
      [maxWidth]
    );
    useClampedPopupSize(sizeRef, setSize, clamp, saved);
    clampRenders.push(`${size.width}x${size.height}`);
    return <div>{`${size.width}x${size.height}`}</div>;
  }
);

describe('useClampedPopupSize', () => {
  const actEnvironment = (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean })
    .IS_REACT_ACT_ENVIRONMENT;
  let container: HTMLDivElement;
  let root: Root;

  beforeEach(() => {
    clampRenders.length = 0;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
  });

  afterEach(() => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = actEnvironment;
    act(() => root.unmount());
    container.remove();
  });

  it('clamps the saved size to the window before the paint', () => {
    (
      globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }
    ).IS_REACT_ACT_ENVIRONMENT = false;
    flushSync(() =>
      root.render(
        <ClampedPopup maxWidth={500} saved={{ width: 900, height: 400 }} />
      )
    );
    expect(container.textContent).toBe('500x400');

    // The window narrows: clamped again in the same commit.
    flushSync(() =>
      root.render(
        <ClampedPopup maxWidth={450} saved={{ width: 900, height: 400 }} />
      )
    );
    expect(container.textContent).toBe('450x400');
  });

  it('keeps the size, and renders nothing, when it is already right', () => {
    const Section = ({ visible }: { visible: boolean }) => {
      const saved = useMemo(() => ({ width: 320, height: 300 }), []);
      const popup = useMemo(
        () => <ClampedPopup maxWidth={500} saved={saved} />,
        [saved]
      );
      return <Activity mode={visible ? 'visible' : 'hidden'}>{popup}</Activity>;
    };
    act(() => root.render(<Section visible />));
    expect(container.textContent).toBe('320x300');

    // A show of the parked chat runs the clamp again.
    act(() => root.render(<Section visible={false} />));
    const rendersWhileHidden = clampRenders.length;
    act(() => root.render(<Section visible />));

    expect(clampRenders.length).toBe(rendersWhileHidden);
    expect(container.textContent).toBe('320x300');
  });
});
