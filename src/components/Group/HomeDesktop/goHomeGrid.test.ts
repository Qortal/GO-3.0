import { describe, expect, it } from 'vitest';
import {
  addGoHomeWidgetWindow,
  homeWidgetWindowId,
  normalizeGoHomeArrangement,
  withGoHomeWindowSize,
} from './goHomeArrangement';
import {
  GO_HOME_PHONE_COLUMNS,
  GO_HOME_WIDE_COLUMNS,
  goHomeAllowedWidths,
  goHomeColumnPx,
  goHomeColumnsFor,
  goHomeRowSpan,
  goHomeRowsNearest,
  goHomeRowsPx,
  goHomeSnapWidth,
  goHomeSpanPx,
  goHomeWindowLayout,
} from './goHomeGrid';

/** Home's grid width on a screen this wide (its sides: 12 px, 20 from 600). */
const homeWidth = (screen: number) =>
  Math.min(screen, 760) - (screen >= 600 ? 40 : 24);

const clock = { name: 'Clock', identifier: null };

describe('columns', () => {
  it('has 4 columns on a phone and 8 on a screen of 600 px', () => {
    expect(goHomeColumnsFor(homeWidth(360))).toBe(GO_HOME_PHONE_COLUMNS);
    expect(goHomeColumnsFor(homeWidth(375))).toBe(GO_HOME_PHONE_COLUMNS);
    expect(goHomeColumnsFor(homeWidth(580))).toBe(GO_HOME_PHONE_COLUMNS);
    expect(goHomeColumnsFor(homeWidth(600))).toBe(GO_HOME_WIDE_COLUMNS);
    expect(goHomeColumnsFor(homeWidth(760))).toBe(GO_HOME_WIDE_COLUMNS);
    expect(goHomeColumnsFor(homeWidth(1280))).toBe(GO_HOME_WIDE_COLUMNS);
  });

  it('works out column and span widths with 12 px between', () => {
    const column = goHomeColumnPx(336, 4);
    expect(column).toBe(75);
    expect(goHomeSpanPx(2, column)).toBe(162);
    expect(goHomeSpanPx(4, column)).toBe(336);
  });
});

describe('widths', () => {
  it('lets a phone make Quick Tools half and widgets any quarter', () => {
    const width = homeWidth(375);
    expect(goHomeAllowedWidths('tools', 4, width)).toEqual([2, 4]);
    expect(goHomeAllowedWidths(homeWidgetWindowId(clock), 4, width)).toEqual([
      1, 2, 3, 4,
    ]);
    for (const id of [
      'workspace',
      'account',
      'featured',
      'status',
      'wallet',
      'groupActivity',
      'feed',
    ] as const) {
      expect(goHomeAllowedWidths(id, 4, width)).toEqual([4]);
    }
  });

  it('allows the widths a window fits on a wider Home', () => {
    const narrow = homeWidth(600);
    const wide = homeWidth(760);
    // Half of a 560 px Home is too narrow for the feeds, not of a 720 one.
    expect(goHomeAllowedWidths('feed', 8, narrow)).toEqual([4]);
    expect(goHomeAllowedWidths('feed', 8, wide)).toEqual([2, 4]);
    expect(goHomeAllowedWidths('wallet', 8, narrow)).toEqual([2, 4]);
    expect(goHomeAllowedWidths('tools', 8, wide)).toEqual([1, 2, 4]);
    expect(goHomeAllowedWidths(homeWidgetWindowId(clock), 8, narrow)).toEqual([
      1, 2, 3, 4,
    ]);
  });

  it('snaps a width to the nearest allowed one', () => {
    expect(goHomeSnapWidth(1, [2, 4])).toBe(2);
    expect(goHomeSnapWidth(3, [2, 4])).toBe(4);
    expect(goHomeSnapWidth(3, [4])).toBe(4);
  });
});

describe('heights', () => {
  it('measures rows as the widgets do', () => {
    // The feeds' 612 px default is 12 rows.
    expect(goHomeRowsPx(12)).toBe(612);
    expect(goHomeRowsPx(5)).toBe(248);
    expect(goHomeRowsNearest(612)).toBe(12);
    expect(goHomeRowsNearest(640)).toBe(13);
  });

  it('spans 4 px grid rows for a window and its gap', () => {
    expect(goHomeRowSpan(100, 20)).toBe(30);
    expect(goHomeRowSpan(101, 20)).toBe(31);
    expect(goHomeRowSpan(0, 0)).toBe(1);
  });
});

describe('a window’s layout', () => {
  it('is full width at its default height until sized', () => {
    const arrangement = normalizeGoHomeArrangement(null);
    const tools = goHomeWindowLayout(arrangement, 'tools', 4, 336);
    expect(tools).toMatchObject({
      w: 4,
      span: 4,
      h: null,
      heightPx: null,
      boxHeightPx: null,
      mode: 'box',
    });
    expect(goHomeWindowLayout(arrangement, 'tools', 8, 720).span).toBe(8);
  });

  it('follows the sizes the user set', () => {
    let arrangement = normalizeGoHomeArrangement(null);
    arrangement = withGoHomeWindowSize(arrangement, 'tools', { w: 2, h: 4 });
    arrangement = withGoHomeWindowSize(arrangement, 'feed', { h: 8 });
    const tools = goHomeWindowLayout(arrangement, 'tools', 4, 336);
    expect(tools).toMatchObject({ w: 2, span: 2, h: 4, boxHeightPx: 196 });
    expect(goHomeWindowLayout(arrangement, 'tools', 8, 720).span).toBe(4);
    // The feed's set height is its frame's: the window follows the frame.
    const feed = goHomeWindowLayout(arrangement, 'feed', 4, 336);
    expect(feed).toMatchObject({ heightPx: 404, boxHeightPx: null });
  });

  it('widens a width a phone does not allow', () => {
    let arrangement = normalizeGoHomeArrangement(null);
    // Half, as made on a tablet: whole on a phone.
    arrangement = withGoHomeWindowSize(arrangement, 'featured', { w: 2 });
    expect(goHomeWindowLayout(arrangement, 'featured', 4, 336).span).toBe(4);
    expect(goHomeWindowLayout(arrangement, 'featured', 8, 720).span).toBe(4);
  });

  it('sizes a widget window from its entry', () => {
    let arrangement = addGoHomeWidgetWindow(
      normalizeGoHomeArrangement(null),
      clock
    );
    const id = homeWidgetWindowId(clock);
    expect(goHomeWindowLayout(arrangement, id, 4, 336)).toMatchObject({
      w: 4,
      span: 4,
      h: 5,
      boxHeightPx: 248,
    });
    arrangement = withGoHomeWindowSize(arrangement, id, { w: 1, h: 2 });
    expect(goHomeWindowLayout(arrangement, id, 4, 336)).toMatchObject({
      span: 1,
      boxHeightPx: 92,
    });
    expect(goHomeWindowLayout(arrangement, id, 8, 720).span).toBe(2);
  });
});
