import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { GO_WIDGET_LIMIT } from '../../Mobile/widgets/goWidgets';
import { goWidgetKey } from '../../Mobile/widgets/goWidgets';
import {
  type GoHomeArrangement,
  addGoHomeWidgetWindow,
  applyGoHomeWidgetAskedSize,
  goHomeLayoutStorageKey,
  goHomeModuleVisibility,
  goHomeWidgetsOnDevice,
  goWidgetsElsewhere,
  homeWidgetWindowId,
  isDefaultGoHomeArrangement,
  normalizeGoHomeArrangement,
  readGoHomeArrangement,
  removeGoHomeWidgetWindow,
  resetGoHomeArrangement,
  saveGoHomeArrangement,
  updateGoHomeArrangement,
  useGoHomeArrangement,
  useGoHomeHidden,
  useGoHomeModuleVisibility,
  useGoHomeWidgetsOnDevice,
  useGoHomeWidgetWindowNames,
  withGoHomeHidden,
  withGoHomeShownOrder,
  withGoHomeWindowSize,
} from './goHomeArrangement';
import {
  HOME_MODULE_STORAGE_KEYS,
  HOME_WINDOW_ORDER_DEFAULT,
  HOME_WINDOW_ORDER_STORAGE_KEY,
} from './homeLayout';

const ALICE = 'QAliceAddress';
const BOB = 'QBobAddress';

const clock = { name: 'Clock', identifier: 'go-widget-clock', title: 'Clock' };
const news = { name: 'News', identifier: null };

afterEach(() => {
  localStorage.clear();
});

describe('a new account', () => {
  it('starts with everything shown, in the default order', () => {
    const arrangement = readGoHomeArrangement(ALICE);
    expect(arrangement.order).toEqual([...HOME_WINDOW_ORDER_DEFAULT]);
    expect(arrangement.hidden).toEqual([]);
    expect(arrangement.sizes).toEqual({});
    expect(arrangement.widgetWindows).toEqual([]);
    expect(isDefaultGoHomeArrangement(arrangement)).toBe(true);
  });

  it('starts from the order and switches the device kept before', () => {
    const moved = [
      'wallet',
      ...HOME_WINDOW_ORDER_DEFAULT.filter((id) => id !== 'wallet'),
    ];
    localStorage.setItem(HOME_WINDOW_ORDER_STORAGE_KEY, JSON.stringify(moved));
    localStorage.setItem(HOME_MODULE_STORAGE_KEYS.status, 'false');
    localStorage.setItem(HOME_MODULE_STORAGE_KEYS.qortino, 'false');

    for (const address of [ALICE, BOB]) {
      const arrangement = readGoHomeArrangement(address);
      expect(arrangement.order).toEqual(moved);
      expect(arrangement.hidden).toEqual(['qortino', 'status']);
      expect(goHomeModuleVisibility(arrangement)).toEqual({
        qortino: false,
        featured: true,
        status: false,
        groupActivity: true,
        feed: true,
      });
    }
  });

  it('keeps each account’s changes to itself', () => {
    localStorage.setItem(HOME_MODULE_STORAGE_KEYS.feed, 'false');
    updateGoHomeArrangement(ALICE, (arrangement) =>
      withGoHomeHidden(arrangement, 'featured', true)
    );
    expect(readGoHomeArrangement(ALICE).hidden).toEqual(['featured', 'feed']);
    // Bob still starts from the device's switches.
    expect(readGoHomeArrangement(BOB).hidden).toEqual(['feed']);
    // Alice no longer follows them.
    localStorage.setItem(HOME_MODULE_STORAGE_KEYS.feed, 'true');
    expect(readGoHomeArrangement(ALICE).hidden).toEqual(['featured', 'feed']);
    expect(readGoHomeArrangement(BOB).hidden).toEqual([]);
  });

  it('saves nothing without an address, and nothing unchanged', () => {
    saveGoHomeArrangement(
      undefined,
      withGoHomeHidden(readGoHomeArrangement(undefined), 'feed', true)
    );
    expect(localStorage.length).toBe(0);
    saveGoHomeArrangement(ALICE, readGoHomeArrangement(ALICE));
    expect(localStorage.getItem(goHomeLayoutStorageKey(ALICE))).toBeNull();
  });
});

describe('normalize', () => {
  it('drops unknown and repeated ids and puts missing windows back', () => {
    const arrangement = normalizeGoHomeArrangement({
      order: ['feed', 'composer', 'feed', 'account', 42],
      hidden: ['status', 'status', 'nope', 'widget:x:'],
    });
    // The feed stays before the account card; windows it lacked go next to
    // the window they follow by default (the workspace first).
    expect(arrangement.order.indexOf('feed')).toBeLessThan(
      arrangement.order.indexOf('account')
    );
    expect(arrangement.order[0]).toBe('workspace');
    expect([...arrangement.order].sort()).toEqual(
      [...HOME_WINDOW_ORDER_DEFAULT].sort()
    );
    expect(arrangement.hidden).toEqual(['status']);
  });

  it('clamps sizes to what each window allows', () => {
    const arrangement = normalizeGoHomeArrangement({
      sizes: {
        tools: { w: 9, h: 99 },
        feed: { w: 0, h: 1 },
        account: { w: 2, h: 20 },
        nope: { w: 2 },
        wallet: { w: 'x' },
      },
    });
    expect(arrangement.sizes.tools).toEqual({ w: 4, h: 10, sizedBy: 'user' });
    expect(arrangement.sizes.feed).toEqual({ w: 1, h: 6, sizedBy: 'user' });
    // The account card follows its content: its width only.
    expect(arrangement.sizes.account).toEqual({ w: 2, sizedBy: 'user' });
    expect(arrangement.sizes).not.toHaveProperty('wallet');
    expect(arrangement.sizes).not.toHaveProperty('nope');
  });

  it('keeps widget windows after the window they followed', () => {
    const clockId = homeWidgetWindowId(clock);
    const newsId = homeWidgetWindowId(news);
    const arrangement = normalizeGoHomeArrangement({
      order: [newsId, 'account', clockId, 'widget:gone:', 'tools'],
      widgetWindows: [
        { ...clock, w: 7, h: 1 },
        { ...news, sizedBy: 'nope' },
        { ...news },
        { name: '  ' },
      ],
    });
    expect(arrangement.order.slice(0, 5)).toEqual([
      newsId,
      'workspace',
      'qortino',
      'account',
      clockId,
    ]);
    expect(arrangement.order).not.toContain('widget:gone:');
    expect(arrangement.widgetWindows).toEqual([
      { ...clock, w: 4, h: 2, sizedBy: 'default' },
      { ...news, w: 4, h: 5, sizedBy: 'default' },
    ]);
  });
});

describe('Qortino in a window of his own', () => {
  const store = (value: unknown) =>
    localStorage.setItem(goHomeLayoutStorageKey(ALICE), JSON.stringify(value));

  it('comes right after the workspace, and hides on his own', () => {
    const arrangement = readGoHomeArrangement(ALICE);
    expect(arrangement.order.slice(0, 2)).toEqual(['workspace', 'qortino']);
    const hidden = withGoHomeHidden(arrangement, 'qortino', true);
    expect(hidden.hidden).toEqual(['qortino']);
    expect(goHomeModuleVisibility(hidden).qortino).toBe(false);
    // The workspace window hidden now leaves him on Home.
    expect(withGoHomeHidden(arrangement, 'workspace', true).hidden).toEqual([
      'workspace',
    ]);
  });

  it('reads a layout saved with him in the workspace window as it showed', () => {
    const clockId = homeWidgetWindowId(clock);
    // The workspace window (him at its bottom) moved under Quick Tools,
    // half wide, hidden, and a widget window right after it.
    store({
      v: 1,
      order: [
        'account',
        'tools',
        'workspace',
        clockId,
        'featured',
        'status',
        'wallet',
        'groupActivity',
        'feed',
      ],
      hidden: ['workspace'],
      sizes: { workspace: { w: 2, sizedBy: 'user' } },
      widgetWindows: [{ ...clock, w: 4, h: 5, sizedBy: 'default' }],
      changedAt: 5,
    });
    const arrangement = readGoHomeArrangement(ALICE);
    // Hidden with the workspace window, as wide as it, and before what
    // followed it.
    expect(arrangement.hidden).toEqual(['workspace', 'qortino']);
    expect(arrangement.sizes.qortino).toEqual({ w: 2, sizedBy: 'user' });
    expect(arrangement.order.slice(0, 5)).toEqual([
      'account',
      'tools',
      'workspace',
      'qortino',
      clockId,
    ]);
    expect(arrangement.v).toBe(2);
    expect(arrangement.changedAt).toBe(5);
  });

  it('keeps him shown under hotkeys that were shown', () => {
    store({ v: 1, hidden: ['status'] });
    expect(readGoHomeArrangement(ALICE).hidden).toEqual(['status']);
    // Turned off in that layout: still off.
    store({ v: 1, hidden: ['qortino'] });
    expect(readGoHomeArrangement(ALICE).hidden).toEqual(['qortino']);
  });

  it('leaves a layout saved with his own window as it is', () => {
    const order = [
      'qortino',
      ...HOME_WINDOW_ORDER_DEFAULT.filter((id) => id !== 'qortino'),
    ];
    store({
      v: 2,
      order,
      hidden: ['workspace'],
      sizes: { workspace: { w: 2, sizedBy: 'user' } },
    });
    const arrangement = readGoHomeArrangement(ALICE);
    expect(arrangement.order).toEqual(order);
    expect(arrangement.hidden).toEqual(['workspace']);
    expect(arrangement.sizes).not.toHaveProperty('qortino');
  });

  it('saves a layout read from before in the new form', () => {
    store({ v: 1, hidden: ['workspace'] });
    updateGoHomeArrangement(ALICE, (current) =>
      withGoHomeHidden(current, 'feed', true)
    );
    const saved = JSON.parse(
      localStorage.getItem(goHomeLayoutStorageKey(ALICE)) ?? 'null'
    );
    expect(saved.v).toBe(2);
    expect(saved.hidden).toEqual(['workspace', 'qortino', 'feed']);
    // Read again, the workspace shown brings nothing else back.
    updateGoHomeArrangement(ALICE, (current) =>
      withGoHomeHidden(current, 'workspace', false)
    );
    expect(readGoHomeArrangement(ALICE).hidden).toEqual(['qortino', 'feed']);
  });
});

describe('order and hiding', () => {
  it('keeps a hidden window’s place when the shown ones move', () => {
    let arrangement = withGoHomeHidden(
      readGoHomeArrangement(ALICE),
      'tools',
      true
    );
    const shown = arrangement.order.filter((id) => id !== 'tools');
    arrangement = withGoHomeShownOrder(arrangement, [
      ...shown.slice(1),
      shown[0],
    ]);
    // Tools keeps its place, the workspace moved to the end.
    const toolsAt = HOME_WINDOW_ORDER_DEFAULT.indexOf('tools');
    expect(arrangement.order[toolsAt]).toBe('tools');
    expect(arrangement.order[arrangement.order.length - 1]).toBe('workspace');
    arrangement = withGoHomeHidden(arrangement, 'tools', false);
    expect(arrangement.hidden).toEqual([]);
    expect(arrangement.order[toolsAt]).toBe('tools');
  });

  it('never hides the account card: it holds the way to the settings', () => {
    const arrangement = readGoHomeArrangement(ALICE);
    expect(withGoHomeHidden(arrangement, 'account' as never, true)).toBe(
      arrangement
    );
    expect(
      normalizeGoHomeArrangement({ hidden: ['account', 'wallet'] }).hidden
    ).toEqual(['wallet']);
    // Not from a stored arrangement either.
    localStorage.setItem(
      goHomeLayoutStorageKey(ALICE),
      JSON.stringify({ v: 1, hidden: ['account'] })
    );
    expect(readGoHomeArrangement(ALICE).hidden).toEqual([]);
  });

  it('changes nothing for the same order or visibility', () => {
    const arrangement = readGoHomeArrangement(ALICE);
    expect(withGoHomeShownOrder(arrangement, arrangement.order)).toBe(
      arrangement
    );
    expect(withGoHomeHidden(arrangement, 'feed', false)).toBe(arrangement);
  });
});

describe('widget windows', () => {
  it('adds a widget once, at the end, full width and 5 rows', () => {
    let arrangement = addGoHomeWidgetWindow(
      readGoHomeArrangement(ALICE),
      clock
    );
    const again = addGoHomeWidgetWindow(arrangement, clock);
    expect(again).toBe(arrangement);
    expect(arrangement.order[arrangement.order.length - 1]).toBe(
      homeWidgetWindowId(clock)
    );
    expect(arrangement.widgetWindows).toEqual([
      { ...clock, w: 4, h: 5, sizedBy: 'default' },
    ]);
    arrangement = removeGoHomeWidgetWindow(
      arrangement,
      homeWidgetWindowId(clock)
    );
    expect(arrangement.widgetWindows).toEqual([]);
    expect(arrangement.order).toEqual([...HOME_WINDOW_ORDER_DEFAULT]);
  });

  it('shares the limit with the Widgets screen', () => {
    let arrangement = readGoHomeArrangement(ALICE);
    arrangement = addGoHomeWidgetWindow(
      arrangement,
      clock,
      GO_WIDGET_LIMIT - 1
    );
    expect(arrangement.widgetWindows).toHaveLength(1);
    expect(addGoHomeWidgetWindow(arrangement, news, GO_WIDGET_LIMIT - 1)).toBe(
      arrangement
    );
  });

  it('takes the size a widget asks for until the user resizes it', () => {
    const id = homeWidgetWindowId(clock);
    let arrangement = addGoHomeWidgetWindow(
      readGoHomeArrangement(ALICE),
      clock
    );
    arrangement = applyGoHomeWidgetAskedSize(arrangement, id, { w: 2, h: 3 });
    expect(arrangement.widgetWindows[0]).toMatchObject({
      w: 2,
      h: 3,
      sizedBy: 'widget',
    });
    // Asked again, the same: nothing to save.
    expect(applyGoHomeWidgetAskedSize(arrangement, id, { w: 2, h: 3 })).toBe(
      arrangement
    );
    arrangement = withGoHomeWindowSize(arrangement, id, { h: 8 });
    expect(arrangement.widgetWindows[0]).toMatchObject({
      w: 2,
      h: 8,
      sizedBy: 'user',
    });
    expect(applyGoHomeWidgetAskedSize(arrangement, id, { w: 4, h: 2 })).toBe(
      arrangement
    );
  });

  it('lists every account’s widget windows on the device, once each', () => {
    updateGoHomeArrangement(ALICE, (a) => addGoHomeWidgetWindow(a, clock));
    updateGoHomeArrangement(BOB, (a) =>
      addGoHomeWidgetWindow(addGoHomeWidgetWindow(a, news), clock)
    );
    localStorage.setItem(goHomeLayoutStorageKey('broken'), '{');
    expect(goHomeWidgetsOnDevice().map(goWidgetKey).sort()).toEqual(
      [goWidgetKey(clock), goWidgetKey(news)].sort()
    );
  });

  it('counts the widgets elsewhere on the phone for the one limit', () => {
    const screen = [
      { name: 'Weather', identifier: null },
      { name: 'Prices', identifier: 'go-widget-prices' },
    ];
    updateGoHomeArrangement(ALICE, (a) => addGoHomeWidgetWindow(a, clock));
    updateGoHomeArrangement(BOB, (a) => addGoHomeWidgetWindow(a, news));
    // The screen's two and Bob's news: not Alice's own clock.
    expect(goWidgetsElsewhere(ALICE, screen)).toBe(3);
    expect(goWidgetsElsewhere(BOB, screen)).toBe(3);
    // A widget on its way to this Home is not counted where it was.
    expect(goWidgetsElsewhere(ALICE, screen, screen[0])).toBe(2);
    // Another account's widgets fill the phone too.
    const full = Array.from({ length: GO_WIDGET_LIMIT - 2 }, (_, index) => ({
      name: `W${index}`,
      identifier: null,
    }));
    const elsewhere = goWidgetsElsewhere(ALICE, full);
    expect(elsewhere).toBe(GO_WIDGET_LIMIT - 1);
    const alice = readGoHomeArrangement(ALICE);
    expect(addGoHomeWidgetWindow(alice, screen[0], elsewhere)).toBe(alice);
  });
});

describe('sizes and reset', () => {
  it('sizes a window within its bounds', () => {
    let arrangement = withGoHomeWindowSize(
      readGoHomeArrangement(ALICE),
      'feed',
      { h: 40 }
    );
    expect(arrangement.sizes.feed).toEqual({ h: 16, sizedBy: 'user' });
    arrangement = withGoHomeWindowSize(arrangement, 'tools', { w: 2 });
    arrangement = withGoHomeWindowSize(arrangement, 'status', { h: 9 });
    expect(arrangement.sizes.tools).toEqual({ w: 2, sizedBy: 'user' });
    expect(arrangement.sizes.status).toEqual({ sizedBy: 'user' });
  });

  it('resets order, visibility and sizes, and keeps the widget windows', () => {
    const clockId = homeWidgetWindowId(clock);
    let arrangement: GoHomeArrangement = readGoHomeArrangement(ALICE);
    arrangement = addGoHomeWidgetWindow(arrangement, clock);
    arrangement = withGoHomeShownOrder(arrangement, [
      clockId,
      ...arrangement.order.filter((id) => id !== clockId),
    ]);
    arrangement = withGoHomeHidden(arrangement, 'wallet', true);
    arrangement = withGoHomeWindowSize(arrangement, 'tools', { w: 2, h: 4 });
    arrangement = withGoHomeWindowSize(arrangement, clockId, { w: 1, h: 3 });
    expect(isDefaultGoHomeArrangement(arrangement)).toBe(false);

    const reset = resetGoHomeArrangement(arrangement);
    expect(reset.order).toEqual([...HOME_WINDOW_ORDER_DEFAULT, clockId]);
    expect(reset.hidden).toEqual([]);
    expect(reset.sizes).toEqual({});
    expect(reset.widgetWindows).toEqual([
      { ...clock, w: 4, h: 5, sizedBy: 'default' },
    ]);
    expect(isDefaultGoHomeArrangement(reset)).toBe(true);
  });
});

describe('hooks', () => {
  it('follow the account’s changes, and only re-render for their part', () => {
    const visibility = renderHook(() => useGoHomeModuleVisibility(ALICE));
    const hidden = renderHook(() => useGoHomeHidden(ALICE));
    const whole = renderHook(() => useGoHomeArrangement(ALICE));
    const firstHidden = hidden.result.current;
    const firstWhole = whole.result.current;

    act(() => {
      updateGoHomeArrangement(ALICE, (a) =>
        withGoHomeWindowSize(a, 'feed', { h: 8 })
      );
    });
    expect(hidden.result.current).toBe(firstHidden);
    expect(whole.result.current).not.toBe(firstWhole);
    expect(whole.result.current.sizes.feed?.h).toBe(8);

    act(() => {
      updateGoHomeArrangement(ALICE, (a) => withGoHomeHidden(a, 'feed', true));
    });
    expect(hidden.result.current).toEqual(['feed']);
    expect(visibility.result.current.feed).toBe(false);

    // Another account's change is not this one's.
    const before = whole.result.current;
    act(() => {
      updateGoHomeArrangement(BOB, (a) => withGoHomeHidden(a, 'tools', true));
    });
    expect(whole.result.current).toBe(before);
  });

  it('list the widget windows by name, the same list while sizes change', () => {
    const names = renderHook(() => useGoHomeWidgetWindowNames(ALICE));
    const device = renderHook(() => useGoHomeWidgetsOnDevice());
    expect(names.result.current).toEqual([]);
    expect(device.result.current).toEqual([]);
    act(() => {
      updateGoHomeArrangement(ALICE, (a) => addGoHomeWidgetWindow(a, clock));
    });
    const list = names.result.current;
    expect(list).toEqual([
      {
        id: homeWidgetWindowId(clock),
        name: 'Clock',
        identifier: 'go-widget-clock',
        title: 'Clock',
      },
    ]);
    const onDevice = device.result.current;
    expect(onDevice).toEqual([
      { name: 'Clock', identifier: 'go-widget-clock' },
    ]);
    act(() => {
      updateGoHomeArrangement(ALICE, (a) =>
        withGoHomeWindowSize(a, homeWidgetWindowId(clock), { w: 2, h: 3 })
      );
    });
    expect(names.result.current).toBe(list);
    expect(device.result.current).toBe(onDevice);
    // Another account's widgets count on the device too.
    act(() => {
      updateGoHomeArrangement(BOB, (a) => addGoHomeWidgetWindow(a, news));
    });
    expect(device.result.current.map(goWidgetKey).sort()).toEqual(
      [goWidgetKey(clock), goWidgetKey(news)].sort()
    );
  });
});
