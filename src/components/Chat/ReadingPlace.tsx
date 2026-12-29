import { Component } from 'react';
import type { VirtualItem, Virtualizer } from '@tanstack/react-virtual';

type RowKey = VirtualItem['key'];

/** A row to hold on to when the rows around it change. */
type HeldRow = {
  key: RowKey;
  /** The edge that is held: a row cut off at the top is held at its end. */
  edge: 'start' | 'end';
  /** How far that edge is below the top of the view. */
  at: number;
  /** How far the message's text was below the row's start; null: not known. */
  text: number | null;
};

type ReadingPlaceProps = {
  /** The list goes to its end or to a message by itself: nothing is held. */
  isMovingItself?: () => boolean;
  /** The view was moved to this place, before anything was painted. */
  onMove?: (top: number) => void;
  /** The virtualizer's `measurementsCache` as of this render. */
  rows: readonly VirtualItem[];
  virtualizer: Virtualizer<any, any>;
};

/** With no more than its own padding out of view, a row is in full view. */
const ROW_PADDING = 4;
/** So many rows above the view stand in when all those in it are gone. */
const ROWS_ABOVE = 40;

/** The first row that starts at or below `top`. */
const firstRowFrom = (rows: readonly VirtualItem[], top: number) => {
  let low = 0;
  let high = rows.length;
  while (low < high) {
    const middle = (low + high) >> 1;
    if (rows[middle].start < top) low = middle + 1;
    else high = middle;
  }
  return low;
};

/** The top of a text's first letter; its box begins a little above that. */
const topOfLetters = (text: Element): number => {
  const first = document
    .createTreeWalker(text, NodeFilter.SHOW_TEXT)
    .nextNode();
  const letter = document.createRange();
  if (first?.nodeValue) {
    letter.setStart(first, 0);
    letter.setEnd(first, 1);
  }
  const [box = text.getBoundingClientRect()] = letter.getClientRects?.() ?? [];
  return box.top;
};

/**
 * How far the message itself is below the start of its row. What stands over
 * it comes and goes with the messages before it, or loads late: the line over
 * the first unread one, the name and the time, the message it answers, the
 * preview of a link. The mark of an edited message moves its letters, too.
 */
const textTopInRow = (view: HTMLElement, index: number): number | null => {
  const row = view.querySelector(`[data-index="${index}"]`);
  const column = row?.querySelector('[data-parts-above-text]');
  if (!row || !column) return null;
  const parts = Array.from(column.children).slice(
    Number(column.getAttribute('data-parts-above-text'))
  );
  const text =
    parts
      .map((part) =>
        part.matches('.tiptap') ? part : part.querySelector('.tiptap')
      )
      .find(Boolean) ?? parts[0];
  if (!text) return null;
  return topOfLetters(text) - row.getBoundingClientRect().top;
};

/**
 * Keeps the message somebody reads where it is, whatever is added, removed or
 * grows above it or between: the view moves by as much, in the same step in
 * which the rows do. The first message in full view is the one held on to,
 * until the reader scrolls: one that comes in over it is not read yet, and
 * its height not known. When it is gone, it is the next one.
 *
 * Stands behind the list's rows, so that they are measured by the time it
 * looks. Each row needs its `data-index`, the view `overflow-anchor: none`.
 */
export class ReadingPlace extends Component<ReadingPlaceProps> {
  /** Where the view was put, and where the screen has it (whole pixels). */
  private putAt = NaN;
  private shownAt = NaN;
  /** The message held on to, and where the view was then. */
  private eye: RowKey | null = null;
  private eyeAt = NaN;
  /** What was held on to when the list was last on screen. */
  private held: HeldRow[] = [];
  /** Where the text begins in the first rows held on to, as last drawn. */
  private textTops = new Map<RowKey, number | null>();
  private changedOffScreen = false;
  private rowsWhenParked: readonly VirtualItem[] | null = null;

  /** A parked chat shows again, with the rows that came in meanwhile. */
  componentDidMount() {
    this.changedOffScreen =
      this.rowsWhenParked !== null && this.rowsWhenParked !== this.props.rows;
    this.shownAgain();
  }

  componentWillUnmount() {
    this.rowsWhenParked = this.props.rows;
  }

  getSnapshotBeforeUpdate(previous: ReadingPlaceProps): HeldRow[] | null {
    const view = this.view();
    if (!view) return null;
    if (this.changedOffScreen) return this.held;
    this.held = this.rowsToHold(view, previous.rows);
    return this.held;
  }

  componentDidUpdate(
    previous: ReadingPlaceProps,
    _state: unknown,
    held: HeldRow[] | null
  ) {
    const view = this.view();
    if (!view) {
      if (previous.rows !== this.props.rows) this.changedOffScreen = true;
      return;
    }
    this.changedOffScreen = false;
    if (held && !this.props.isMovingItself?.()) this.holdOn(view, held);
    // Compared with next time. By then the text may have moved already: a
    // preview over it loads without the list being told.
    const inView = this.rowsInView(view, this.props.rows);
    this.textTops = new Map(
      inView.slice(0, 2).map((row) => [row.key, textTopInRow(view, row.index)])
    );
    this.eye = inView[0]?.key ?? null;
    this.eyeAt = view.scrollTop;
  }

  /**
   * Called when the list may be back on screen. Off screen it has no height
   * and can't be moved: what changed meanwhile is made up for now.
   */
  shownAgain() {
    const view = this.view();
    if (!this.changedOffScreen || !view) return;
    this.changedOffScreen = false;
    if (!this.props.isMovingItself?.()) this.holdOn(view, this.held);
  }

  /** The list's scrolling box, while it is on screen. */
  private view(): HTMLElement | null {
    const view = this.props.virtualizer.scrollElement as HTMLElement | null;
    return view?.clientHeight ? view : null;
  }

  /**
   * A screen with 2.6 pixels to each of ours rounds where the view was put.
   * Added up over many steps, that would move the text after all.
   */
  private topOf(view: HTMLElement) {
    return view.scrollTop === this.shownAt ? this.putAt : view.scrollTop;
  }

  /** From the first one in full view down, and first of all the eye's. */
  private rowsInView(
    view: HTMLElement,
    rows: readonly VirtualItem[]
  ): VirtualItem[] {
    const top = this.topOf(view);
    const bottom = top + view.clientHeight;
    const eye = view.scrollTop === this.eyeAt ? this.eye : null;
    const inView: VirtualItem[] = [];
    for (
      let index = firstRowFrom(rows, top - ROW_PADDING);
      index < rows.length && rows[index].start < bottom;
      index += 1
    ) {
      const row = rows[index];
      if (row.end <= row.start) continue;
      if (row.key === eye) inView.unshift(row);
      else inView.push(row);
    }
    return inView;
  }

  private rowsToHold(
    view: HTMLElement,
    rows: readonly VirtualItem[]
  ): HeldRow[] {
    const top = this.topOf(view);
    const held = this.rowsInView(view, rows).map((row, place): HeldRow => {
      const text = this.textTops.get(row.key) ?? null;
      return {
        at: row.start - top,
        edge: 'start',
        key: row.key,
        text: text ?? (place === 0 ? textTopInRow(view, row.index) : null),
      };
    });
    // Those above stand in when all in view are gone.
    const first = firstRowFrom(rows, top - ROW_PADDING);
    const isFilling = (row: VirtualItem) => row.end > top + view.clientHeight;
    for (const row of rows
      .slice(Math.max(0, first - ROWS_ABOVE), first)
      .reverse()) {
      if (row.end <= row.start) continue;
      // One that fills the whole view may still grow below.
      const edge = isFilling(row) ? 'start' : 'end';
      held.push({ at: row[edge] - top, edge, key: row.key, text: null });
    }
    return held;
  }

  private holdOn(view: HTMLElement, held: readonly HeldRow[]) {
    const { rows } = this.props;
    for (const { at, edge, key, text } of held) {
      const row = rows.find((candidate) => candidate.key === key);
      // Gone, or drawn in another message's row by now.
      if (!row || row.end <= row.start) continue;
      const textNow = text === null ? null : textTopInRow(view, row.index);
      const top =
        row[edge] - at + (textNow === null ? 0 : textNow - (text ?? 0));
      if (Math.abs(top - this.topOf(view)) > 0.01) this.moveTo(view, top);
      this.eye = key;
      this.eyeAt = view.scrollTop;
      return;
    }
  }

  private moveTo(view: HTMLElement, top: number) {
    const { onMove, virtualizer } = this.props;
    view.scrollTop = top;
    this.putAt = top;
    this.shownAt = view.scrollTop;
    if (Math.abs(this.shownAt - top) >= 1) {
      // The list ends before that place. It may be longer again by the end of
      // this step, when the new rows are measured; after it, this is it.
      queueMicrotask(() => {
        this.putAt = this.shownAt;
      });
    }
    // The scroll event comes a frame late: until then the rows would be those
    // of the old place, and the new one empty.
    virtualizer.scrollOffset = this.shownAt;
    virtualizer.options.onChange?.(virtualizer, false);
    onMove?.(this.shownAt);
  }

  render() {
    return null;
  }
}
