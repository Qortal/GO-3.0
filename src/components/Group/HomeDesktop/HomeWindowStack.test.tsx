import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import {
  BACK_PRIORITY,
  registerAndroidBackHandler,
} from '../../../utils/androidBack';
import { ThemeProvider, createTheme } from '@mui/material';
import { Provider as JotaiProvider, createStore } from 'jotai';
import {
  HOME_WINDOW_ATTR,
  HOME_WINDOW_LONG_PRESS_MS,
  HomeWindowStack,
  type HomeWindow,
  useHomeWindowHeight,
} from './HomeWindowStack';
import {
  type GoHomeWindowId,
  addGoHomeWidgetWindow,
  homeWidgetWindowId,
  readGoHomeArrangement,
  updateGoHomeArrangement,
  withGoHomeShownOrder,
  withGoHomeWindowSize,
} from './goHomeArrangement';
import {
  STRIP_GAP_PX,
  STRIP_HEIGHT_PX,
  arrangeWithHeld,
  compactStackLayout,
  heldTargetIndex,
} from './homeWindowStackLayout';
import type { HomeWindowId } from './homeLayout';
import { goHomeEditingAtom } from './goHomeEditing';
import {
  goWidgetsEnabledAtom,
  savedGoWidgetsAtom,
} from '../../Mobile/widgets/goWidgets';

// The English texts, with their values in.
vi.mock('react-i18next', async (importOriginal) => {
  const t = (key: string, options?: Record<string, unknown>) =>
    (typeof options?.defaultValue === 'string'
      ? options.defaultValue
      : key
    ).replace(/\{\{(\w+)\}\}/g, (_match, name: string) =>
      String(options?.[name] ?? '')
    );
  return {
    ...(await importOriginal<typeof import('react-i18next')>()),
    useTranslation: () => ({ t, i18n: { language: 'en' } }),
  };
});

describe('compact stack layout', () => {
  it('puts the held strip under the finger when there is room', () => {
    const layout = compactStackLayout({
      count: 5,
      heldIndex: 2,
      fingerY: 400,
      minTop: 0,
      maxBottom: 800,
    });
    expect(layout.tileHeight).toBe(STRIP_HEIGHT_PX);
    const heldTop = layout.stackTop + 2 * layout.pitch;
    expect(heldTop + layout.tileHeight / 2).toBe(400);
  });

  it('keeps the stack on screen and shrinks strips that do not fit', () => {
    const atTop = compactStackLayout({
      count: 5,
      heldIndex: 4,
      fingerY: 50,
      minTop: 20,
      maxBottom: 800,
    });
    expect(atTop.stackTop).toBe(20);
    const crowded = compactStackLayout({
      count: 9,
      heldIndex: 0,
      fingerY: 100,
      minTop: 0,
      maxBottom: 500,
    });
    expect(crowded.tileHeight).toBeLessThan(STRIP_HEIGHT_PX);
    expect(9 * crowded.tileHeight + 8 * STRIP_GAP_PX).toBeLessThanOrEqual(500);
  });

  it('finds the slot under the held strip and moves the held one there', () => {
    expect(heldTargetIndex(-80, 0, 64, 5)).toBe(0);
    expect(heldTargetIndex(140, 0, 64, 5)).toBe(2);
    expect(heldTargetIndex(9000, 0, 64, 5)).toBe(4);
    expect(arrangeWithHeld(['a', 'b', 'c', 'd'], 'd', 0)).toEqual([
      'd',
      'a',
      'b',
      'c',
    ]);
    expect(arrangeWithHeld(['a', 'b', 'c', 'd'], 'a', 2)).toEqual([
      'b',
      'c',
      'a',
      'd',
    ]);
  });
});

const IDS: HomeWindowId[] = ['workspace', 'account', 'status', 'wallet'];
const WINDOW_HEIGHT = 300;
const WINDOW_GAP = 20;

const windows = (ids = IDS): HomeWindow[] =>
  ids.map((id) => ({
    id,
    icon: null,
    label: id,
    node: (
      <div data-testid={`window-${id}`}>
        <span data-testid={`text-${id}`}>{id}</span>
        <button data-testid={`button-${id}`} type="button">
          open
        </button>
      </div>
    ),
  }));

/** Windows laid out one under the other (jsdom has no layout). */
const layOut = (container: HTMLElement) => {
  const elements = Array.from(
    container.querySelectorAll<HTMLElement>(`[${HOME_WINDOW_ATTR}]`)
  );
  elements.forEach((element, index) => {
    element.getBoundingClientRect = () =>
      ({
        top: index * (WINDOW_HEIGHT + WINDOW_GAP),
        bottom: index * (WINDOW_HEIGHT + WINDOW_GAP) + WINDOW_HEIGHT,
        height: WINDOW_HEIGHT,
        left: 12,
        right: 372,
        width: 360,
        x: 12,
        y: index * (WINDOW_HEIGHT + WINDOW_GAP),
        toJSON: () => null,
      }) as DOMRect;
  });
};

const touch = (
  type: string,
  target: EventTarget,
  y: number,
  remaining = type === 'touchend' ? 0 : 1
) => {
  const event = new Event(type, { bubbles: true, cancelable: true });
  const point = { clientX: 180, clientY: y, target };
  Object.defineProperty(event, 'touches', {
    value: Array.from({ length: remaining }, () => point),
  });
  Object.defineProperty(event, 'changedTouches', { value: [point] });
  act(() => {
    target.dispatchEvent(event);
  });
};

const strips = () =>
  Array.from(
    document.body.querySelectorAll<HTMLElement>(
      '[data-home-reorder-overlay] > *'
    )
  );

describe('HomeWindowStack', () => {
  let scroller: HTMLDivElement;
  let onReorder = vi.fn();

  beforeEach(() => {
    onReorder = vi.fn();
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'performance',
      ],
    });
    scroller = document.createElement('div');
    scroller.getBoundingClientRect = () =>
      ({ top: 0, bottom: 800, height: 800, left: 0, width: 384 }) as DOMRect;
    document.body.appendChild(scroller);
  });

  afterEach(() => {
    scroller.remove();
    vi.useRealTimers();
  });

  const renderStack = (ids = IDS) => {
    const utils = render(
      <ThemeProvider theme={createTheme()}>
        <HomeWindowStack
          gap={WINDOW_GAP}
          onReorder={onReorder}
          scroller={scroller}
          windows={windows(ids)}
        />
      </ThemeProvider>
    );
    layOut(utils.container);
    return utils;
  };

  const longPress = (target: Element, y: number) => {
    touch('touchstart', target, y);
    act(() => {
      vi.advanceTimersByTime(HOME_WINDOW_LONG_PRESS_MS + 10);
    });
  };

  const settle = () =>
    act(() => {
      vi.advanceTimersByTime(1000);
    });

  it('folds the windows into strips on a long press of a background', () => {
    const { getByTestId } = renderStack();
    longPress(getByTestId('text-status'), 760);
    expect(strips()).toHaveLength(IDS.length + 1);
    expect(scroller.style.overflowY).toBe('hidden');
    touch('touchend', getByTestId('text-status'), 760);
    settle();
    expect(strips()).toHaveLength(0);
    expect(scroller.style.overflowY).toBe('');
    // Let go where it lifted: nothing moved.
    expect(onReorder).not.toHaveBeenCalled();
  });

  it('leaves buttons and scrolls alone', () => {
    const { getByTestId } = renderStack();
    longPress(getByTestId('button-status'), 760);
    expect(strips()).toHaveLength(0);
    touch('touchend', getByTestId('button-status'), 760);

    // A press that moves before the long press is a scroll.
    const text = getByTestId('text-account');
    touch('touchstart', text, 400);
    touch('touchmove', text, 380);
    act(() => {
      vi.advanceTimersByTime(HOME_WINDOW_LONG_PRESS_MS + 10);
    });
    expect(strips()).toHaveLength(0);
    touch('touchend', text, 380);
  });

  it('moves the held window to where the finger takes it', () => {
    const { getByTestId } = renderStack();
    const text = getByTestId('text-wallet');
    longPress(text, 500);
    // Up past the others: to the top of the stack.
    for (let y = 480; y >= 0; y -= 40) {
      touch('touchmove', text, y);
      act(() => {
        vi.advanceTimersByTime(16);
      });
    }
    touch('touchend', text, 0);
    settle();
    expect(onReorder).toHaveBeenCalledWith([
      'wallet',
      'workspace',
      'account',
      'status',
    ]);
    expect(strips()).toHaveLength(0);
  });

  it('puts a window back where it was when a second finger lands', () => {
    const { getByTestId } = renderStack();
    const text = getByTestId('text-workspace');
    longPress(text, 100);
    for (let y = 120; y <= 700; y += 40) {
      touch('touchmove', text, y);
      act(() => {
        vi.advanceTimersByTime(16);
      });
    }
    touch('touchstart', text, 700, 2);
    settle();
    expect(onReorder).not.toHaveBeenCalled();
    expect(strips()).toHaveLength(0);
  });
});

describe('HomeWindowStack grid', () => {
  const ADDRESS = 'QGridTester';
  let observers: { callback: ResizeObserverCallback; targets: Element[] }[];
  let innerWidth: number;

  beforeEach(() => {
    observers = [];
    innerWidth = window.innerWidth;
    vi.stubGlobal(
      'ResizeObserver',
      class {
        entry: { callback: ResizeObserverCallback; targets: Element[] };
        constructor(callback: ResizeObserverCallback) {
          this.entry = { callback, targets: [] };
          observers.push(this.entry);
        }
        observe(target: Element) {
          this.entry.targets.push(target);
        }
        unobserve(target: Element) {
          this.entry.targets = this.entry.targets.filter((t) => t !== target);
        }
        disconnect() {
          this.entry.targets = [];
        }
      }
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: innerWidth,
    });
    localStorage.clear();
  });

  const setScreenWidth = (width: number) =>
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: width,
    });

  const HeightProbe = ({ id }: { id: string }) => {
    const height = useHomeWindowHeight();
    return <div data-testid={`height-${id}`}>{String(height)}</div>;
  };

  const renderGrid = (ids: GoHomeWindowId[]) =>
    render(
      <ThemeProvider theme={createTheme()}>
        <HomeWindowStack
          address={ADDRESS}
          gap={20}
          onReorder={vi.fn()}
          scroller={null}
          windows={ids.map((id) => ({
            id,
            icon: null,
            label: id,
            node: <HeightProbe id={id} />,
          }))}
        />
      </ThemeProvider>
    );

  const windowOf = (container: HTMLElement, id: string) =>
    container.querySelector<HTMLElement>(`[${HOME_WINDOW_ATTR}="${id}"]`)!;
  const grid = (container: HTMLElement) =>
    windowOf(container, 'workspace').parentElement as HTMLElement;

  it('has 4 columns on a phone and 8 on a tablet', () => {
    setScreenWidth(375);
    const phone = renderGrid(['workspace', 'tools']);
    expect(grid(phone.container).style.gridTemplateColumns).toBe(
      'repeat(4, minmax(0, 1fr))'
    );
    phone.unmount();
    setScreenWidth(760);
    const tablet = renderGrid(['workspace', 'tools']);
    expect(grid(tablet.container).style.gridTemplateColumns).toBe(
      'repeat(8, minmax(0, 1fr))'
    );
  });

  it('spans, orders and sizes the windows as the account’s arrangement says', () => {
    setScreenWidth(375);
    updateGoHomeArrangement(ADDRESS, (arrangement) =>
      withGoHomeWindowSize(
        withGoHomeShownOrder(arrangement, [
          'tools',
          ...arrangement.order.filter((id) => id !== 'tools'),
        ]),
        'tools',
        { w: 2, h: 4 }
      )
    );
    const { container, getByTestId } = renderGrid([
      'workspace',
      'tools',
      'feed',
    ]);
    const tools = windowOf(container, 'tools');
    expect(tools.style.gridColumnEnd).toBe('span 2');
    expect(tools.style.height).toBe('196px');
    expect(tools.hasAttribute('data-home-sized')).toBe(true);
    expect(tools.style.order).toBe('0');
    expect(getByTestId('height-tools').textContent).toBe('196');

    const workspace = windowOf(container, 'workspace');
    expect(workspace.style.gridColumnEnd).toBe('span 4');
    expect(workspace.style.height).toBe('');
    expect(workspace.hasAttribute('data-home-sized')).toBe(false);
    expect(getByTestId('height-workspace').textContent).toBe('null');

    // A feed's set height goes to its frame; the window follows it.
    act(() => {
      updateGoHomeArrangement(ADDRESS, (arrangement) =>
        withGoHomeWindowSize(arrangement, 'feed', { h: 8 })
      );
    });
    expect(getByTestId('height-feed').textContent).toBe('404');
    expect(windowOf(container, 'feed').style.height).toBe('');
  });

  it('gives each window the 4 px rows its measured height takes', () => {
    setScreenWidth(375);
    const { container } = renderGrid(['workspace', 'account']);
    const rows = observers.find((observer) =>
      observer.targets.includes(windowOf(container, 'account'))
    )!;
    expect(rows.targets).toHaveLength(2);
    const measure = (id: string, height: number) =>
      act(() => {
        rows.callback(
          [
            {
              target: windowOf(container, id),
              contentRect: { height } as DOMRectReadOnly,
            } as unknown as ResizeObserverEntry,
          ],
          {} as ResizeObserver
        );
      });
    measure('account', 300);
    // 300 px and the 20 px gap: 80 rows of 4 px.
    expect(windowOf(container, 'account').style.gridRowEnd).toBe('span 80');
    measure('account', 301);
    expect(windowOf(container, 'account').style.gridRowEnd).toBe('span 81');
    // Hidden with Home: it keeps its rows.
    measure('account', 0);
    expect(windowOf(container, 'account').style.gridRowEnd).toBe('span 81');
  });
});

describe('HomeWindowStack while Home is edited', () => {
  const ADDRESS = 'QEditTester';
  let scroller: HTMLDivElement;
  let onReorder = vi.fn();
  let innerWidth: number;
  let store: ReturnType<typeof createStore>;

  beforeEach(() => {
    onReorder = vi.fn();
    innerWidth = window.innerWidth;
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: 375,
    });
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'requestAnimationFrame',
        'cancelAnimationFrame',
        'performance',
      ],
    });
    scroller = document.createElement('div');
    scroller.getBoundingClientRect = () =>
      ({ top: 0, bottom: 800, height: 800, left: 0, width: 384 }) as DOMRect;
    document.body.appendChild(scroller);
    store = createStore();
    store.set(goHomeEditingAtom, true);
  });

  afterEach(() => {
    scroller.remove();
    vi.useRealTimers();
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: innerWidth,
    });
    localStorage.clear();
  });

  const renderEditing = (ids = IDS) => {
    const utils = render(
      <JotaiProvider store={store}>
        <ThemeProvider theme={createTheme()}>
          <HomeWindowStack
            address={ADDRESS}
            gap={WINDOW_GAP}
            onReorder={onReorder}
            scroller={scroller}
            windows={windows(ids)}
          />
        </ThemeProvider>
      </JotaiProvider>
    );
    layOut(utils.container);
    return utils;
  };

  const overlayOf = (container: HTMLElement, id: string) =>
    container.querySelector<HTMLElement>(
      `[${HOME_WINDOW_ATTR}="${id}"] > [data-home-edit-overlay]`
    );

  const pointer = (type: string, target: Element, x: number, y: number) => {
    const event = new MouseEvent(type, {
      bubbles: true,
      cancelable: true,
      button: 0,
      clientX: x,
      clientY: y,
    });
    Object.defineProperty(event, 'pointerId', { value: 7 });
    act(() => {
      target.dispatchEvent(event);
    });
  };

  it('covers each window with its handle, hide and resize', () => {
    const { container, getByLabelText } = renderEditing();
    IDS.forEach((id) => expect(overlayOf(container, id)).not.toBeNull());
    expect(getByLabelText('Move wallet')).toBeTruthy();
    expect(getByLabelText('Resize wallet')).toBeTruthy();
    // A window that follows its content has nothing to resize on a phone.
    expect(() => getByLabelText(/status\. Its height/)).toThrow();

    act(() => {
      store.set(goHomeEditingAtom, false);
    });
    IDS.forEach((id) => expect(overlayOf(container, id)).toBeNull());
  });

  it('hides a window from its eye', () => {
    const { getByLabelText } = renderEditing();
    act(() => {
      (getByLabelText('Hide status') as HTMLButtonElement).click();
    });
    expect(readGoHomeArrangement(ADDRESS).hidden).toEqual(['status']);
  });

  it('has no eye on the account card, which holds the settings', () => {
    const { getByLabelText, queryByLabelText } = renderEditing();
    expect(getByLabelText('Move account')).toBeTruthy();
    expect(queryByLabelText('Hide account')).toBeNull();
  });

  it('lifts a window at once from its handle', () => {
    const { getByLabelText } = renderEditing();
    const handle = getByLabelText('Move wallet');
    touch('touchstart', handle, 980);
    // No long press: the strips are out already.
    expect(strips()).toHaveLength(IDS.length + 1);
    for (let y = 960; y >= 0; y -= 40) {
      touch('touchmove', handle, y);
      act(() => {
        vi.advanceTimersByTime(16);
      });
    }
    touch('touchend', handle, 0);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onReorder).toHaveBeenCalledWith([
      'wallet',
      'workspace',
      'account',
      'status',
    ]);
  });

  it('resizes a window from its corner and saves it on release', () => {
    const { container, getByLabelText } = renderEditing();
    const handle = getByLabelText('Resize wallet');
    const wallet = container.querySelector<HTMLElement>(
      `[${HOME_WINDOW_ATTR}="wallet"]`
    )!;
    pointer('pointerdown', handle, 360, 1260);
    expect(wallet.style.zIndex).toBe('30');
    pointer('pointermove', handle, 360, 1310);
    pointer('pointermove', handle, 360, 1360);
    act(() => {
      vi.advanceTimersByTime(16);
    });
    // Nothing saved while the finger is down.
    expect(readGoHomeArrangement(ADDRESS).sizes.wallet).toBeUndefined();
    pointer('pointerup', handle, 360, 1360);
    // 300 px and 100 more: 8 rows.
    expect(readGoHomeArrangement(ADDRESS).sizes.wallet).toMatchObject({
      h: 8,
      sizedBy: 'user',
    });
    expect(wallet.style.zIndex).toBe('');
    expect(wallet.style.height).toBe(`${8 * 40 + 7 * 12}px`);
  });

  it('steps a size with the arrow keys', () => {
    const { getByLabelText } = renderEditing();
    const handle = getByLabelText('Resize wallet');
    act(() => {
      handle.dispatchEvent(
        new KeyboardEvent('keydown', { bubbles: true, key: 'ArrowDown' })
      );
    });
    // 300 px is about 6 rows: one more.
    expect(readGoHomeArrangement(ADDRESS).sizes.wallet?.h).toBe(7);
  });
});

describe('a widget window while Home is edited', () => {
  const ADDRESS = 'QWidgetMenuTester';
  const clock = { name: 'Clock', identifier: null, title: 'Clock' };
  const clockId = homeWidgetWindowId(clock);
  let store: ReturnType<typeof createStore>;

  beforeEach(() => {
    store = createStore();
    store.set(goHomeEditingAtom, true);
    updateGoHomeArrangement(ADDRESS, (arrangement) =>
      addGoHomeWidgetWindow(arrangement, clock)
    );
  });

  afterEach(() => {
    localStorage.clear();
  });

  const renderWithWidget = () =>
    render(
      <JotaiProvider store={store}>
        <ThemeProvider theme={createTheme()}>
          <HomeWindowStack
            address={ADDRESS}
            gap={WINDOW_GAP}
            onReorder={vi.fn()}
            scroller={null}
            windows={[
              ...windows(['workspace', 'account']),
              {
                id: clockId,
                icon: null,
                label: 'Clock',
                node: <div data-testid="clock" />,
              },
            ]}
          />
        </ThemeProvider>
      </JotaiProvider>
    );

  const openMenu = (container: HTMLElement) => {
    const overlay = container.querySelector<HTMLElement>(
      `[${HOME_WINDOW_ATTR}="${clockId}"] > [data-home-edit-overlay]`
    )!;
    act(() => {
      overlay.click();
    });
  };

  const menuItem = (name: string) =>
    Array.from(
      document.body.querySelectorAll<HTMLElement>('[role="menuitem"]')
    ).find((item) => item.textContent === name);

  it('removes it with its ×', () => {
    const { getByLabelText } = renderWithWidget();
    act(() => {
      (getByLabelText('Remove Clock') as HTMLButtonElement).click();
    });
    expect(readGoHomeArrangement(ADDRESS).widgetWindows).toEqual([]);
    expect(readGoHomeArrangement(ADDRESS).order).not.toContain(clockId);
  });

  it('opens its menu on a tap, and moves it to the widgets screen', () => {
    const { container } = renderWithWidget();
    openMenu(container);
    expect(menuItem('Open Clock')).toBeTruthy();
    expect(menuItem('Reload')).toBeTruthy();
    act(() => {
      menuItem('Move to the widgets screen')!.click();
    });
    expect(store.get(savedGoWidgetsAtom)).toMatchObject([
      { name: 'Clock', identifier: null, title: 'Clock' },
    ]);
    expect(readGoHomeArrangement(ADDRESS).widgetWindows).toEqual([]);
  });

  it('closes its menu on Back before editing ends', () => {
    // What the Edit Home bar does with Back: ends the editing.
    const endEditing = vi.fn(() => true);
    const unregister = registerAndroidBackHandler(
      endEditing,
      BACK_PRIORITY.overlay
    );
    const pressBack = () => {
      const back = new Event(ANDROID_BACK_EVENT, { cancelable: true });
      act(() => {
        window.dispatchEvent(back);
      });
      return back.defaultPrevented;
    };
    try {
      const { container } = renderWithWidget();
      openMenu(container);
      expect(menuItem('Reload')).toBeTruthy();

      expect(pressBack()).toBe(true);
      expect(endEditing).not.toHaveBeenCalled();

      // The menu is closed: the next Back ends the editing.
      pressBack();
      expect(endEditing).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
  });

  it('keeps it on Home while the widgets screen is full or off', () => {
    store.set(
      savedGoWidgetsAtom,
      Array.from({ length: 12 }, (_, index) => ({
        name: `W${index}`,
        identifier: null,
        x: 0,
        y: index * 2,
        w: 4,
        h: 2,
        sizedBy: 'default' as const,
      }))
    );
    const { container, unmount } = renderWithWidget();
    openMenu(container);
    act(() => {
      menuItem('Move to the widgets screen')!.click();
    });
    expect(readGoHomeArrangement(ADDRESS).widgetWindows).toHaveLength(1);
    unmount();

    store.set(goWidgetsEnabledAtom, false);
    const again = renderWithWidget();
    openMenu(again.container);
    expect(menuItem('Move to the widgets screen')).toBeUndefined();
    expect(menuItem('Remove')).toBeTruthy();
  });
});
