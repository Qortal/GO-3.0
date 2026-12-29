import { useVirtualizer } from '@tanstack/react-virtual';
import { act, render } from '@testing-library/react';
import { Activity, useCallback, useRef } from 'react';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { ReadingPlace } from './ReadingPlace';

// A list with the real virtualizer, laid out in numbers: jsdom has no layout.

type Row = {
  id: string;
  /** Of the message's text and what follows it. */
  height: number;
  /** Of what stands over the text: the name, the message it answers. */
  above?: number;
  /** How much lower the letters are drawn than their box begins. */
  lower?: number;
};

const VIEW = 300;
let viewHeight = VIEW;
/** Pixels of the screen to each of ours. */
let pixelRatio = 1;
let scrollTop = 0;
let resized: Array<(entries: unknown[]) => void> = [];
const moves = vi.fn();
let movesItself = false;

const contentHeight = () =>
  viewHeight === 0
    ? 0
    : Number(
        document.querySelector('[data-content]')?.getAttribute('data-height')
      );
const boxOf = (element: Element) => {
  if (viewHeight === 0) return { top: 0, height: 0 };
  const row = element.closest('[data-id]');
  if (!row) return { top: 0, height: viewHeight };
  const top = Number(row.getAttribute('data-start')) - scrollTop;
  const above = Number(row.getAttribute('data-above'));
  const height = Number(row.getAttribute('data-height'));
  return element === row
    ? { top, height: above + height }
    : { top: top + above, height };
};

/** `answered`: a message whose line with the name says so, 3 pixels higher. */
const List = ({ answered, rows }: { answered?: string; rows: Row[] }) => {
  const view = useRef<HTMLDivElement>(null);
  const virtualizer = useVirtualizer({
    count: rows.length,
    estimateSize: () => 60,
    getItemKey: useCallback((index: number) => rows[index].id, [rows]),
    getScrollElement: () => view.current,
    measureElement: (element) => element.getBoundingClientRect().height,
    overscan: 2,
  });
  virtualizer.shouldAdjustScrollPositionOnItemSizeChange = () => false;
  return (
    <div data-view="" ref={view}>
      <div data-content="" data-height={virtualizer.getTotalSize()}>
        {virtualizer.getVirtualItems().map(({ index, key, start }) => (
          <div
            data-above={
              (rows[index].above ?? 0) + (rows[index].id === answered ? 3 : 0)
            }
            data-height={rows[index].height}
            data-id={rows[index].id}
            data-index={index}
            data-start={start}
            key={key}
            ref={virtualizer.measureElement}
          >
            <div data-parts-above-text="1">
              <span />
              <p data-lower={rows[index].lower ?? 0}>{rows[index].id}</p>
            </div>
          </div>
        ))}
        <ReadingPlace
          isMovingItself={() => movesItself}
          onMove={moves}
          rows={virtualizer.measurementsCache}
          virtualizer={virtualizer}
        />
      </div>
    </div>
  );
};

/** Where the text of a message is painted, or null when it isn't drawn. */
const textAt = (id: string) => {
  const row = document.querySelector(`[data-id="${id}"]`);
  if (!row) return null;
  const text = row.querySelector('p')!;
  return (
    text.getBoundingClientRect().top + Number(text.getAttribute('data-lower'))
  );
};
const scrollTo = (top: number) => {
  const view = document.querySelector('[data-view]') as HTMLElement;
  act(() => {
    view.scrollTop = top;
    view.dispatchEvent(new Event('scroll'));
  });
};

const saved = new Map<string, PropertyDescriptor | undefined>();
const stub = (name: string, descriptor: PropertyDescriptor) => {
  saved.set(name, Object.getOwnPropertyDescriptor(Element.prototype, name));
  Object.defineProperty(Element.prototype, name, {
    configurable: true,
    ...descriptor,
  });
};

const messages = (from: number, to: number, height = 100): Row[] =>
  Array.from({ length: to - from }, (_, index) => ({
    id: `m${from + index}`,
    height: height + ((from + index) % 3) * 10,
  }));

describe('ReadingPlace', () => {
  beforeEach(() => {
    viewHeight = VIEW;
    pixelRatio = 1;
    scrollTop = 0;
    movesItself = false;
    resized = [];
    moves.mockClear();
    vi.stubGlobal(
      'ResizeObserver',
      class {
        constructor(callback: (entries: unknown[]) => void) {
          resized.push(callback);
        }
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      }
    );
    stub('getBoundingClientRect', {
      value(this: Element) {
        const { height, top } = boxOf(this);
        return {
          top,
          height,
          width: 400,
          bottom: top + height,
        } as unknown as DOMRect;
      },
    });
    Object.defineProperty(Range.prototype, 'getClientRects', {
      configurable: true,
      value(this: Range) {
        const text = this.startContainer.parentElement;
        const lower = text?.getAttribute('data-lower');
        return lower ? [{ top: boxOf(text!).top + Number(lower) }] : [];
      },
    });
    stub('clientHeight', { get: () => viewHeight });
    stub('scrollHeight', { get: contentHeight });
    stub('scrollTop', {
      get: () => (viewHeight === 0 ? 0 : scrollTop),
      set: (value: number) => {
        if (viewHeight === 0) return;
        const end = Math.max(0, contentHeight() - viewHeight);
        const placed = Math.max(0, Math.min(value, end));
        scrollTop = Math.round(placed * pixelRatio) / pixelRatio;
      },
    });
    Object.defineProperties(HTMLElement.prototype, {
      offsetHeight: { configurable: true, get: () => viewHeight },
      offsetWidth: { configurable: true, get: () => 400 },
    });
  });

  afterEach(() => {
    for (const [name, descriptor] of saved) {
      if (descriptor)
        Object.defineProperty(Element.prototype, name, descriptor);
      else delete (Element.prototype as any)[name];
    }
    saved.clear();
    delete (Range.prototype as any).getClientRects;
    delete (HTMLElement.prototype as any).offsetHeight;
    delete (HTMLElement.prototype as any).offsetWidth;
    vi.unstubAllGlobals();
  });

  // The virtualizer still waits to note that the scrolling is over.
  afterAll(() => new Promise<void>((resolve) => setTimeout(resolve, 250)));

  it('leaves the message where it is when others come in above it, between and below', () => {
    const rows = messages(0, 20);
    const { rerender } = render(<List rows={rows} />);
    scrollTo(530);
    // m4 is cut off at the top, m5 the first one in full view.
    const before = textAt('m5')!;
    expect(before).toBeGreaterThan(0);

    rerender(
      <List
        rows={[
          ...messages(100, 107, 170),
          ...rows.slice(0, 3),
          ...messages(200, 202, 33),
          ...rows.slice(3, 6),
          ...messages(300, 301, 90),
          ...rows.slice(6),
          ...messages(400, 410),
        ]}
      />
    );
    expect(textAt('m5')).toBe(before);
    // Drawn all the way down the view at once, not on the next scroll event.
    expect(textAt('m300')).toBe(before + 120);
    expect(textAt('m6')).toBe(before + 120 + 90);
    expect(moves).toHaveBeenLastCalledWith(scrollTop);
  });

  it('stays with it when one comes in over it that is not measured yet', () => {
    const rows = messages(0, 20);
    const { rerender } = render(<List rows={rows} />);
    // m4 is cut off at the top, and there is room for a small one between.
    scrollTo(440);
    const before = textAt('m5')!;
    rerender(
      <List
        rows={[
          ...rows.slice(0, 5),
          { id: 'm100', height: 40 },
          ...rows.slice(5),
        ]}
      />
    );
    expect(textAt('m5')).toBe(before);
    expect(textAt('m100')).toBe(before - 40);
    // Its picture has loaded: what is read stays, though it is further down.
    const element = document.querySelector('[data-id="m100"]')!;
    element.setAttribute('data-height', '64');
    act(() => {
      resized.forEach((report) => report([{ target: element }]));
    });
    expect(textAt('m100')).toBe(before - 64);
    expect(textAt('m5')).toBe(before);

    // The reader scrolls: from there on it is the first one they see.
    scrollTo(scrollTop - 5);
    const first = textAt('m100')!;
    expect(first).toBeGreaterThan(0);
    element.setAttribute('data-height', '90');
    act(() => {
      resized.forEach((report) => report([{ target: element }]));
    });
    expect(textAt('m100')).toBe(first);
  });

  it('leaves it there when a row above grows', () => {
    const rows = messages(0, 20);
    render(<List rows={rows} />);
    scrollTo(530);
    const before = textAt('m5')!;

    // The picture in the message that is cut off at the top has loaded.
    const element = document.querySelector('[data-id="m4"]')!;
    element.setAttribute('data-height', '420');
    act(() => {
      resized.forEach((report) =>
        report([{ target: element, borderBoxSize: undefined }])
      );
    });
    expect(textAt('m5')).toBe(before);
    expect(textAt('m4')).toBe(before - 420);
  });

  it('holds the text, not the name and the answered message over it', () => {
    const rows = messages(0, 20).map((row) => ({ ...row, above: 20 }));
    const { rerender } = render(<List rows={rows} />);
    scrollTo(535);
    const first = 'm5';
    const before = textAt(first)!;

    // The one before it is by the same person now: its name goes.
    rerender(
      <List
        rows={rows.map((row) =>
          row.id === first ? { ...row, above: 0 } : row
        )}
      />
    );
    act(() => {
      const element = document.querySelector(`[data-id="${first}"]`)!;
      resized.forEach((report) => report([{ target: element }]));
    });
    expect(textAt(first)).toBe(before);

    // The message it answers has come in too.
    rerender(
      <List
        rows={rows.map((row) =>
          row.id === first ? { ...row, above: 75 } : row
        )}
      />
    );
    act(() => {
      const element = document.querySelector(`[data-id="${first}"]`)!;
      resized.forEach((report) => report([{ target: element }]));
    });
    expect(textAt(first)).toBe(before);
  });

  it('holds the text when only the line over it changes', () => {
    const rows = messages(0, 20).map((row) => ({ ...row, above: 30 }));
    const { rerender } = render(<List rows={rows} />);
    // m4 is cut off at the top.
    scrollTo(560);
    expect(textAt('m5')).toBe(160);
    rerender(<List answered="m5" rows={rows} />);
    expect(textAt('m5')).toBe(160);
  });

  it('holds the letters of a message that somebody edits', () => {
    const rows = messages(0, 20);
    const { rerender } = render(<List rows={rows} />);
    scrollTo(530);
    const before = textAt('m5')!;
    rerender(
      <List
        rows={rows.map((row) => (row.id === 'm5' ? { ...row, lower: 3 } : row))}
      />
    );
    expect(textAt('m5')).toBe(before);
  });

  it('holds the text when a preview over it has loaded', () => {
    const rows = messages(0, 20).map((row) => ({ ...row, above: 30 }));
    render(<List rows={rows} />);
    // m4 is cut off at the top.
    scrollTo(560);
    const before = textAt('m5')!;
    expect(before).toBe(160);
    const element = document.querySelector('[data-id="m5"]')!;
    element.setAttribute('data-above', '190');
    act(() => {
      resized.forEach((report) => report([{ target: element }]));
    });
    expect(textAt('m5')).toBe(before);
  });

  it('takes a row whose padding alone is cut off for one in full view', () => {
    const rows = messages(0, 20);
    render(<List rows={rows} />);
    // m5 starts 3 pixels above the view.
    scrollTo(543);
    expect(textAt('m5')).toBe(-3);
    const element = document.querySelector('[data-id="m5"]')!;
    element.setAttribute('data-height', '300');
    act(() => {
      resized.forEach((report) => report([{ target: element }]));
    });
    expect(textAt('m5')).toBe(-3);
  });

  it('goes by the next message when the one it held is gone', () => {
    const rows = messages(0, 20);
    const { rerender } = render(<List rows={rows} />);
    scrollTo(530);
    const before = textAt('m6')!;
    rerender(
      <List
        rows={[...messages(100, 103), ...rows.filter(({ id }) => id !== 'm5')]}
      />
    );
    expect(textAt('m6')).toBe(before);
  });

  it('goes by the next one when it is drawn in the row of another', () => {
    const rows = messages(0, 20);
    const { rerender } = render(<List rows={rows} />);
    scrollTo(530);
    const before = textAt('m6')!;
    // Its picture stands in the album of the message before it now.
    rerender(
      <List
        rows={rows.map((row) => {
          if (row.id === 'm4') return { ...row, height: 400 };
          return row.id === 'm5' ? { ...row, height: 0 } : row;
        })}
      />
    );
    act(() => {
      for (const id of ['m4', 'm5']) {
        const element = document.querySelector(`[data-id="${id}"]`)!;
        resized.forEach((report) => report([{ target: element }]));
      }
    });
    expect(textAt('m6')).toBe(before);
  });

  it('does not drift on a screen with 2.6 pixels to each of ours', () => {
    pixelRatio = 2.625;
    let rows = messages(0, 20);
    const { rerender } = render(<List rows={rows} />);
    scrollTo(530);
    const before = textAt('m5')!;
    for (let step = 0; step < 16; step += 1) {
      rows = [...messages(1000 + step, 1001 + step, 47), ...rows];
      rerender(<List rows={rows} />);
      // At most half a pixel of the screen, and never more with time.
      expect(Math.abs(textAt('m5')! - before)).toBeLessThanOrEqual(0.4);
    }
  });

  it('makes up for what came in while the list was off screen', () => {
    const rows = messages(0, 20);
    const place = { current: null as ReadingPlace | null };
    const original = ReadingPlace.prototype.componentDidMount;
    vi.spyOn(ReadingPlace.prototype, 'componentDidMount').mockImplementation(
      function (this: ReadingPlace) {
        place.current = this;
        original.call(this);
      }
    );
    const { rerender } = render(<List rows={rows} />);
    scrollTo(530);
    rerender(<List rows={[...rows]} />);
    const before = textAt('m5')!;

    viewHeight = 0;
    rerender(<List rows={[...messages(100, 104), ...rows]} />);
    viewHeight = VIEW;
    act(() => place.current!.shownAgain());
    expect(textAt('m5')).toBe(before);
  });

  it('makes up for it when a parked chat shows again', () => {
    const rows = messages(0, 20);
    const chat = (mode: 'visible' | 'hidden', shown: Row[]) => (
      <Activity mode={mode}>
        <List rows={shown} />
      </Activity>
    );
    const { rerender } = render(chat('visible', rows));
    scrollTo(530);
    rerender(chat('visible', [...rows]));
    const before = textAt('m5')!;

    viewHeight = 0;
    rerender(chat('hidden', rows));
    viewHeight = VIEW;
    rerender(chat('visible', [...messages(100, 104), ...rows]));
    expect(textAt('m5')).toBe(before);
  });

  it('keeps its hands off while the list moves by itself', () => {
    const rows = messages(0, 20);
    const { rerender } = render(<List rows={rows} />);
    scrollTo(530);
    movesItself = true;
    rerender(<List rows={[...messages(100, 104), ...rows]} />);
    expect(scrollTop).toBe(530);
    expect(moves).not.toHaveBeenCalled();
  });
});
