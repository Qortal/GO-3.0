import { GRID_GAP_PX, GRID_ROW_PX } from '../../Mobile/widgets/widgetGrid';
import {
  GO_HOME_MAX_W,
  GO_HOME_MIN_W,
  GO_HOME_WIDGET_HEIGHTS,
  GO_HOME_WINDOW_HEIGHTS,
  type GoHomeArrangement,
  type GoHomeHeightMode,
  type GoHomeWindowId,
  homeWidgetWindowId,
  isGoHomeWidgetWindowId,
} from './goHomeArrangement';
import type { HomeWindowId } from './homeLayout';

/**
 * GO's Home grid (GO only): the windows in a CSS grid of 4 columns on a
 * phone, 8 on a wider screen, each window as many columns wide as its size
 * says (goHomeArrangement, in quarters of Home) and as tall as its content
 * or its set height. Rows are 4 px, so windows of any height pack: the
 * grid's own placement puts a half-width window beside the one before it,
 * under whatever ends first. Pure: the stack, the editor and tests use it.
 */
export const GO_HOME_PHONE_COLUMNS = 4;
export const GO_HOME_WIDE_COLUMNS = 8;
/** Home this wide (a screen of 600 px and more) has 8 columns. */
export const GO_HOME_WIDE_MIN_WIDTH_PX = 560;
export const GO_HOME_COLUMN_GAP_PX = 12;
/** The grid's row: a window spans as many as its height and gap take. */
export const GO_HOME_ROW_UNIT_PX = 4;

export const goHomeColumnsFor = (widthPx: number) =>
  widthPx >= GO_HOME_WIDE_MIN_WIDTH_PX
    ? GO_HOME_WIDE_COLUMNS
    : GO_HOME_PHONE_COLUMNS;

/** One column's width in a grid `widthPx` wide. */
export const goHomeColumnPx = (widthPx: number, columns: number) =>
  Math.max(
    1,
    (widthPx - (columns - 1) * GO_HOME_COLUMN_GAP_PX) / Math.max(1, columns)
  );

/** The width of `span` columns. */
export const goHomeSpanPx = (span: number, columnPx: number) =>
  span * columnPx + Math.max(0, span - 1) * GO_HOME_COLUMN_GAP_PX;

/**
 * The least width each window's content fits in, in px (the Hub's window
 * minimums on its desktop grid). On a wide Home a window may be a part as
 * wide as this (WIDE_PART_WIDTHS).
 */
const GO_HOME_MIN_WIDTH_PX: Record<HomeWindowId, number> = {
  workspace: 213,
  account: 353,
  tools: 167,
  featured: 307,
  status: 213,
  wallet: 213,
  groupActivity: 307,
  feed: 307,
};
const GO_HOME_WIDGET_MIN_WIDTH_PX = 120;

/**
 * On a phone the widths are set by hand: Quick Tools half or whole, widget
 * windows any quarter (as on the Widgets screen), the rest whole.
 */
const PHONE_WIDTHS: Partial<Record<HomeWindowId, number[]>> = {
  tools: [2, 4],
};
const PHONE_WIDGET_WIDTHS = [1, 2, 3, 4];
const WHOLE = [GO_HOME_MAX_W];
/**
 * The part widths a wider Home offers, when the window fits them: halves
 * for most windows, quarters too for Quick Tools, any for widgets.
 */
const WIDE_PART_WIDTHS: Partial<Record<HomeWindowId, number[]>> = {
  tools: [1, 2],
};
const WIDE_PART_WIDTHS_DEFAULT = [2];
const WIDE_WIDGET_PART_WIDTHS = [1, 2, 3];

/** The widths a window may have, in quarters, smallest first. */
export const goHomeAllowedWidths = (
  id: GoHomeWindowId,
  columns: number,
  gridWidthPx: number
): number[] => {
  const widget = isGoHomeWidgetWindowId(id);
  if (columns <= GO_HOME_PHONE_COLUMNS) {
    if (widget) return PHONE_WIDGET_WIDTHS;
    return PHONE_WIDTHS[id as HomeWindowId] ?? WHOLE;
  }
  const minPx = widget
    ? GO_HOME_WIDGET_MIN_WIDTH_PX
    : (GO_HOME_MIN_WIDTH_PX[id as HomeWindowId] ?? Infinity);
  const columnPx = goHomeColumnPx(gridWidthPx, columns);
  const perQuarter = columns / GO_HOME_MAX_W;
  const parts = widget
    ? WIDE_WIDGET_PART_WIDTHS
    : (WIDE_PART_WIDTHS[id as HomeWindowId] ?? WIDE_PART_WIDTHS_DEFAULT);
  return [
    ...parts.filter(
      (w) =>
        w >= GO_HOME_MIN_W && goHomeSpanPx(w * perQuarter, columnPx) >= minPx
    ),
    GO_HOME_MAX_W,
  ];
};

/** The allowed width nearest `w` (the wider one between two). */
export const goHomeSnapWidth = (w: number, allowed: readonly number[]) =>
  allowed.reduce(
    (best, option) =>
      Math.abs(option - w) <= Math.abs(best - w) ? option : best,
    allowed[0] ?? GO_HOME_MAX_W
  );

/** Columns a window of `w` quarters spans. */
export const goHomeSpanFor = (w: number, columns: number) =>
  Math.max(1, Math.round((w * columns) / GO_HOME_MAX_W));

/** The height of `h` rows of the widgets' grid, in px. */
export const goHomeRowsPx = (h: number) =>
  h * GRID_ROW_PX + Math.max(0, h - 1) * GRID_GAP_PX;

/** The rows nearest a height in px. */
export const goHomeRowsNearest = (px: number) =>
  Math.round((px + GRID_GAP_PX) / (GRID_ROW_PX + GRID_GAP_PX));

/** Grid rows (4 px) a window `heightPx` tall takes, with the gap under it. */
export const goHomeRowSpan = (heightPx: number, gapPx: number) =>
  Math.max(1, Math.ceil((heightPx + gapPx) / GO_HOME_ROW_UNIT_PX));

export type GoHomeWindowLayout = {
  /** Its width now, in quarters (what the size says, or the default). */
  w: number;
  /** Columns it spans in the grid. */
  span: number;
  /** Widths it may have here, in quarters. */
  widths: number[];
  mode: GoHomeHeightMode;
  minH: number;
  maxH: number;
  /** Its set height in rows, null while it has its default height. */
  h: number | null;
  /** Its set height in px, null while it has its default height. */
  heightPx: number | null;
  /** The window itself is this tall (its content fills it). */
  boxHeightPx: number | null;
};

/** Where and how big a window is, on a grid this wide. */
export const goHomeWindowLayout = (
  arrangement: Pick<GoHomeArrangement, 'sizes' | 'widgetWindows'>,
  id: GoHomeWindowId,
  columns: number,
  gridWidthPx: number
): GoHomeWindowLayout => {
  const widths = goHomeAllowedWidths(id, columns, gridWidthPx);
  let w = GO_HOME_MAX_W;
  let h: number | null = null;
  let bounds: { mode: GoHomeHeightMode; minH: number; maxH: number };
  if (isGoHomeWidgetWindowId(id)) {
    bounds = GO_HOME_WIDGET_HEIGHTS;
    const widget = arrangement.widgetWindows.find(
      (window) => homeWidgetWindowId(window) === id
    );
    if (widget) {
      w = widget.w;
      h = widget.h;
    } else {
      h = GO_HOME_WIDGET_HEIGHTS.minH;
    }
  } else {
    bounds = GO_HOME_WINDOW_HEIGHTS[id as HomeWindowId] ?? {
      mode: 'content',
      minH: 0,
      maxH: 0,
    };
    const size = arrangement.sizes[id as HomeWindowId];
    if (size?.w !== undefined) w = size.w;
    if (size?.h !== undefined && bounds.mode !== 'content') h = size.h;
  }
  const snapped = goHomeSnapWidth(w, widths);
  const heightPx = h === null ? null : goHomeRowsPx(h);
  return {
    w: snapped,
    span: goHomeSpanFor(snapped, columns),
    widths,
    mode: bounds.mode,
    minH: bounds.minH,
    maxH: bounds.maxH,
    h,
    heightPx,
    boxHeightPx: bounds.mode === 'box' ? heightPx : null,
  };
};
