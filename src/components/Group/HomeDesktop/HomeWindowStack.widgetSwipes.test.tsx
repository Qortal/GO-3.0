import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider, createTheme } from '@mui/material';
import { Provider as JotaiProvider, createStore } from 'jotai';

// Android's half of the swipes over widgets (SectionSwipePlugin), faked.
const native = vi.hoisted(() => {
  type Listener = (event: Record<string, unknown>) => void;
  const listeners = new Map<string, Set<Listener>>();
  return {
    listeners,
    setZone: vi.fn(async (_options: Record<string, unknown>) => undefined),
    confirm: vi.fn(async (_options: { id: number; ok: boolean }) => undefined),
    addListener: vi.fn(async (name: string, listener: Listener) => {
      if (!listeners.has(name)) listeners.set(name, new Set());
      listeners.get(name)!.add(listener);
      return {
        remove: async () => {
          listeners.get(name)?.delete(listener);
        },
      };
    }),
    send(name: string, event: Record<string, unknown>) {
      listeners.get(name)?.forEach((listener) => listener(event));
    },
  };
});
vi.mock('@capacitor/core', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@capacitor/core')>()),
  Capacitor: { getPlatform: () => 'android', isNativePlatform: () => true },
  registerPlugin: () => native,
}));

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

import { HOME_WINDOW_ATTR, HomeWindowStack } from './HomeWindowStack';
import {
  addGoHomeWidgetWindow,
  homeWidgetWindowId,
  updateGoHomeArrangement,
} from './goHomeArrangement';
import { goHomeEditingAtom } from './goHomeEditing';
import {
  nativeSwipeZoneAtom,
  widgetHoldFeed,
} from '../../Mobile/widgets/widgetSwipeZone';

const ADDRESS = 'QHomeSwipeTester';
const clock = { name: 'Clock', identifier: null };
const clockId = homeWidgetWindowId(clock);
const HEIGHT = 300;
const GAP = 20;

const flush = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

const strips = () =>
  Array.from(
    document.body.querySelectorAll<HTMLElement>(
      '[data-home-reorder-overlay] > *'
    )
  );

describe("Android's swipes and long presses over Home's widget windows", () => {
  let scroller: HTMLDivElement;
  let store: ReturnType<typeof createStore>;
  let onReorder = vi.fn();
  const elementFromPoint = document.elementFromPoint;

  beforeEach(() => {
    native.listeners.clear();
    native.setZone.mockClear();
    native.confirm.mockClear();
    onReorder = vi.fn();
    store = createStore();
    scroller = document.createElement('div');
    scroller.getBoundingClientRect = () =>
      ({
        top: 0,
        bottom: 800,
        height: 800,
        left: 0,
        right: 384,
        width: 384,
      }) as DOMRect;
    document.body.appendChild(scroller);
    updateGoHomeArrangement(ADDRESS, (arrangement) =>
      addGoHomeWidgetWindow(arrangement, clock)
    );
  });

  afterEach(() => {
    scroller.remove();
    localStorage.clear();
    document.elementFromPoint = elementFromPoint;
    vi.useRealTimers();
  });

  const renderHome = (withWidget = true) => {
    // Inside Home's scroller, as in GO.
    const host = document.createElement('div');
    scroller.appendChild(host);
    const utils = render(
      <JotaiProvider store={store}>
        <ThemeProvider theme={createTheme()}>
          <HomeWindowStack
            address={ADDRESS}
            gap={GAP}
            onReorder={onReorder}
            scroller={scroller}
            windows={[
              {
                id: 'account',
                icon: null,
                label: 'account',
                node: <div data-testid="account" />,
              },
              {
                id: 'wallet',
                icon: null,
                label: 'wallet',
                node: <div data-testid="wallet" />,
              },
              ...(withWidget
                ? [
                    {
                      id: clockId,
                      icon: null,
                      label: 'Clock',
                      node: <iframe data-testid="clock" title="Clock" />,
                    },
                  ]
                : []),
            ]}
          />
        </ThemeProvider>
      </JotaiProvider>,
      { container: host }
    );
    // One under the other (jsdom has no layout).
    utils.container
      .querySelectorAll<HTMLElement>(`[${HOME_WINDOW_ATTR}]`)
      .forEach((element) => {
        const index = Number(element.style.order);
        element.getBoundingClientRect = () =>
          ({
            top: index * (HEIGHT + GAP),
            bottom: index * (HEIGHT + GAP) + HEIGHT,
            height: HEIGHT,
            left: 12,
            right: 372,
            width: 360,
          }) as DOMRect;
      });
    return utils;
  };

  /** The page's answer when Android asks about a touch over `element`. */
  const probe = (element: Element | null, id: number) => {
    document.elementFromPoint = () => element;
    act(() => {
      native.send('probe', { id, x: 100, y: 100 });
    });
    return native.confirm.mock.calls.find(([call]) => call.id === id)?.[0].ok;
  };

  it('lets Android take them over the widget windows only', async () => {
    const { getByTestId } = renderHome();
    await flush();
    expect(native.setZone).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true, top: 0, bottom: 800 })
    );
    expect(probe(getByTestId('clock'), 1)).toBe(true);
    // Home's own windows keep the page's swipe.
    expect(probe(getByTestId('wallet'), 2)).toBe(false);
    // Something over Home (a dialog): not a widget's.
    const dialog = document.createElement('div');
    document.body.appendChild(dialog);
    expect(probe(dialog, 3)).toBe(false);
    dialog.remove();
    // The page's swipe leaves the widget windows' touches to Android.
    const zone = store.get(nativeSwipeZoneAtom);
    expect(zone?.contains(getByTestId('clock'))).toBe(true);
    expect(zone?.contains(getByTestId('wallet'))).toBe(false);
  });

  it('steps aside while Home is edited, and without widget windows', async () => {
    const first = renderHome();
    await flush();
    act(() => {
      store.set(goHomeEditingAtom, true);
    });
    expect(native.setZone).toHaveBeenLastCalledWith({ enabled: false });
    expect(store.get(nativeSwipeZoneAtom)).toBeNull();
    act(() => {
      store.set(goHomeEditingAtom, false);
    });
    await flush();
    expect(native.setZone).toHaveBeenLastCalledWith(
      expect.objectContaining({ enabled: true })
    );
    first.unmount();
    expect(native.setZone).toHaveBeenLastCalledWith({ enabled: false });

    native.setZone.mockClear();
    renderHome(false);
    await flush();
    expect(native.setZone).not.toHaveBeenCalled();
  });

  it('lifts a widget window on a long press and moves it', async () => {
    const { getByTestId } = renderHome();
    await flush();
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'requestAnimationFrame',
        'cancelAnimationFrame',
      ],
    });
    const screenHold = vi.fn();
    const unsubscribe = widgetHoldFeed.subscribe(screenHold);
    expect(probe(getByTestId('clock'), 4)).toBe(true);
    document.elementFromPoint = () => getByTestId('clock');
    act(() => {
      native.send('swipe', { phase: 'hold', x: 180, y: 760, t: 0, now: 0 });
    });
    expect(strips()).toHaveLength(4);
    // Not the widgets screen's.
    expect(screenHold).not.toHaveBeenCalled();
    unsubscribe();
    // The page's own cancel for that touch doesn't let it go.
    const cancel = new Event('touchcancel', { bubbles: true });
    Object.defineProperty(cancel, 'touches', { value: [] });
    act(() => {
      getByTestId('wallet').dispatchEvent(cancel);
    });
    for (let y = 740; y >= 0; y -= 40) {
      act(() => {
        native.send('swipe', { phase: 'move', x: 180, y, t: 0, now: 0 });
        vi.advanceTimersByTime(16);
      });
    }
    act(() => {
      native.send('swipe', { phase: 'end', x: 180, y: 0, t: 0, now: 0 });
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(onReorder).toHaveBeenCalledWith([clockId, 'account', 'wallet']);
    expect(strips()).toHaveLength(0);
  });

  it("puts the window back if Android's end never comes", async () => {
    const { getByTestId } = renderHome();
    await flush();
    vi.useFakeTimers({
      toFake: [
        'setTimeout',
        'clearTimeout',
        'requestAnimationFrame',
        'cancelAnimationFrame',
      ],
    });
    document.elementFromPoint = () => getByTestId('clock');
    act(() => {
      native.send('swipe', { phase: 'hold', x: 180, y: 760, t: 0, now: 0 });
    });
    expect(strips()).toHaveLength(4);
    // A new touch on the page: Android has let go.
    const start = new Event('touchstart', { bubbles: true });
    Object.defineProperty(start, 'touches', {
      value: [{ clientX: 100, clientY: 100 }],
    });
    act(() => {
      getByTestId('wallet').dispatchEvent(start);
    });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(strips()).toHaveLength(0);
    expect(onReorder).not.toHaveBeenCalled();
  });

  it('takes no swipe while a window is lifted', async () => {
    const { getByTestId } = renderHome();
    await flush();
    document.elementFromPoint = () => getByTestId('clock');
    act(() => {
      native.send('swipe', { phase: 'hold', x: 180, y: 760, t: 0, now: 0 });
    });
    expect(strips()).toHaveLength(4);
    expect(probe(getByTestId('clock'), 5)).toBe(false);
  });
});
