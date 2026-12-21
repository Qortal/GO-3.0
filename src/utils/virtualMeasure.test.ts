import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Virtualizer } from '@tanstack/react-virtual';
import {
  heldVirtualItemSize,
  measureLaidOutVirtualItem,
  measureVirtualItem,
  type MeasuringVirtualizer,
} from './virtualMeasure';

// A real TanStack Virtualizer, with jsdom's missing layout and
// ResizeObserver filled in by hand, so these check what the virtualizer
// itself does with each measurement: its sizes, its scroll corrections and
// the redraw it asks for.

class FakeResizeObserver {
  static instances: FakeResizeObserver[] = [];
  readonly targets = new Set<Element>();
  constructor(readonly callback: ResizeObserverCallback) {
    FakeResizeObserver.instances.push(this);
  }
  observe(target: Element): void {
    this.targets.add(target);
  }
  unobserve(target: Element): void {
    this.targets.delete(target);
  }
  disconnect(): void {
    this.targets.clear();
  }
}

/** What the browser reports for `row`: its height and whether it has a box. */
const layOut = (row: HTMLElement, height: number, shown: boolean) => {
  const rect = { height, width: 320, top: 0, left: 0, bottom: height };
  row.getBoundingClientRect = () => rect as DOMRect;
  row.getClientRects = () => (shown ? [rect] : []) as unknown as DOMRectList;
};

/** A ResizeObserver report of `height` for each row, as TanStack hears it. */
const report = (rows: HTMLElement[], height: number) => {
  const observer = FakeResizeObserver.instances.find((candidate) =>
    rows.every((row) => candidate.targets.has(row))
  );
  if (!observer) throw new Error('rows are not observed');
  observer.callback(
    rows.map(
      (target) =>
        ({
          target,
          borderBoxSize: [{ blockSize: height, inlineSize: 320 }],
        }) as unknown as ResizeObserverEntry
    ),
    observer as unknown as ResizeObserver
  );
};

const ESTIMATE = 50;

const makeList = ({ count = 4, scrollOffset = 0 } = {}) => {
  const onChange = vi.fn();
  const scrollToFn = vi.fn();
  const scroller = document.createElement('div');
  document.body.appendChild(scroller);
  const list = new Virtualizer<HTMLDivElement, HTMLDivElement>({
    count,
    estimateSize: () => ESTIMATE,
    getItemKey: (index) => `row-${index}`,
    getScrollElement: () => scroller,
    observeElementRect: (_instance, notify) => {
      notify({ width: 320, height: 200 });
      return () => {};
    },
    observeElementOffset: (_instance, notify) => {
      notify(scrollOffset, false);
      return () => {};
    },
    scrollToFn,
    measureElement: measureVirtualItem,
    onChange,
  });
  list._willUpdate();
  list.getTotalSize();
  const rows = Array.from({ length: count }, (_, index) => {
    const row = document.createElement('div');
    row.setAttribute('data-index', String(index));
    scroller.appendChild(row);
    return row;
  });
  // Setting up drew the first range and scrolled to the start.
  onChange.mockClear();
  scrollToFn.mockClear();
  return { list, onChange, rows, scrollToFn };
};

/** Each row shown at `height` and measured, as its ref does on mount. */
const showAndMeasure = (
  list: Virtualizer<HTMLDivElement, HTMLDivElement>,
  rows: HTMLDivElement[],
  height: number
) => {
  rows.forEach((row) => {
    layOut(row, height, true);
    list.measureElement(row);
  });
};

// TanStack takes ResizeObserver from the scroller's window, which under
// jsdom need not be globalThis.
const view = document.defaultView as unknown as Record<string, unknown>;
const viewResizeObserver = view.ResizeObserver;

beforeEach(() => {
  FakeResizeObserver.instances = [];
  vi.stubGlobal('ResizeObserver', FakeResizeObserver);
  view.ResizeObserver = FakeResizeObserver;
});

afterEach(() => {
  vi.unstubAllGlobals();
  view.ResizeObserver = viewResizeObserver;
  document.body.innerHTML = '';
});

describe('measureVirtualItem', () => {
  it('keeps the measured size of a row hidden under display:none', () => {
    const { list, onChange, rows, scrollToFn } = makeList({
      scrollOffset: 100,
    });
    showAndMeasure(list, rows, 40);
    expect(list.getTotalSize()).toBe(160);
    onChange.mockClear();
    scrollToFn.mockClear();

    rows.forEach((row) => layOut(row, 0, false));
    expect(measureVirtualItem(rows[0], undefined, list)).toBe(40);
    report(rows, 0);
    rows.forEach((row) => list.measureElement(row));

    // No size written, no scroll correction for the rows above the offset,
    // no redraw asked for.
    expect(onChange).not.toHaveBeenCalled();
    expect(scrollToFn).not.toHaveBeenCalled();
    expect(list.getTotalSize()).toBe(160);
    expect(list.measurementsCache.map((item) => item.size)).toEqual([
      40, 40, 40, 40,
    ]);

    // Shown again at the same height: nothing to do either.
    rows.forEach((row) => layOut(row, 40, true));
    report(rows, 40);
    expect(onChange).not.toHaveBeenCalled();
    expect(scrollToFn).not.toHaveBeenCalled();
  });

  it('keeps the estimate of a row first measured while hidden', () => {
    const { list, onChange, rows } = makeList();
    rows.forEach((row) => {
      layOut(row, 0, false);
      list.measureElement(row);
    });
    expect(onChange).not.toHaveBeenCalled();
    expect(list.getTotalSize()).toBe(4 * ESTIMATE);
  });

  it('measures a shown row that really is 0 high as 0', () => {
    const { list, onChange, rows } = makeList();
    showAndMeasure(list, rows, 40);
    onChange.mockClear();

    layOut(rows[1], 0, true);
    expect(measureVirtualItem(rows[1], undefined, list)).toBe(0);
    report([rows[1]], 0);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(list.getTotalSize()).toBe(120);
  });

  it('passes other sizes through', () => {
    const { list, onChange, rows } = makeList();
    showAndMeasure(list, rows, 40);
    onChange.mockClear();

    layOut(rows[2], 64, true);
    report([rows[2]], 64);
    expect(onChange).toHaveBeenCalledTimes(1);
    expect(list.getTotalSize()).toBe(184);
    // A 0 from a row out of the layout is the only one that changes.
    expect(measureVirtualItem(rows[2], undefined, list)).toBe(64);
  });

  it('keeps a size measured just before the hide, before any redraw', () => {
    const { list, onChange, rows } = makeList();
    showAndMeasure(list, rows, 40);
    list.getTotalSize();
    // Resized, and hidden before the list drew again: the virtualizer's
    // drawn sizes (measurementsCache) still say 40.
    layOut(rows[0], 70, true);
    report([rows[0]], 70);
    expect(list.measurementsCache[0].size).toBe(40);
    onChange.mockClear();

    layOut(rows[0], 0, false);
    report([rows[0]], 0);
    expect(onChange).not.toHaveBeenCalled();
    expect(list.getTotalSize()).toBe(70 + 3 * 40);
  });
});

describe('measureLaidOutVirtualItem', () => {
  it('is null only for a 0 from a row out of the layout', () => {
    const { list, rows } = makeList();
    layOut(rows[0], 0, false);
    expect(measureLaidOutVirtualItem(rows[0], undefined, list)).toBeNull();
    layOut(rows[0], 0, true);
    expect(measureLaidOutVirtualItem(rows[0], undefined, list)).toBe(0);
    layOut(rows[0], 33, false);
    expect(measureLaidOutVirtualItem(rows[0], undefined, list)).toBe(33);
  });
});

describe('heldVirtualItemSize', () => {
  it("falls back to the drawn size without the virtualizer's own sizes", () => {
    const row = document.createElement('div');
    const instance = {
      indexFromElement: () => 1,
      measurementsCache: [
        { index: 0, key: 'a', size: 10, start: 0, end: 10, lane: 0 },
        { index: 1, key: 'b', size: 33, start: 10, end: 43, lane: 0 },
      ],
    } as unknown as MeasuringVirtualizer<HTMLDivElement>;
    expect(heldVirtualItemSize(row, instance)).toBe(33);
  });

  it('is 0 for a row the virtualizer does not know', () => {
    const row = document.createElement('div');
    const instance = {
      indexFromElement: () => 5,
      measurementsCache: [],
    } as unknown as MeasuringVirtualizer<HTMLDivElement>;
    expect(heldVirtualItemSize(row, instance)).toBe(0);
  });
});
