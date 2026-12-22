import { act, render } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material';
import { Provider as JotaiProvider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type FrameProps = {
  widget: { name: string; w: number; h: number; sizedBy: string };
  visible: boolean;
  interactive: boolean;
  reloadKey: number;
  isOnScreen: () => boolean;
  onAskSize: (key: string, size: { w: number | null; h: number }) => void;
  onReload: (key: string) => void;
};
const frames = vi.hoisted(() => ({ last: null as FrameProps | null }));
vi.mock('../../Mobile/widgets/GoWidgetFrame', () => ({
  GoWidgetFrame: (props: FrameProps) => {
    frames.last = props;
    return (
      <div
        data-testid="frame"
        data-visible={String(props.visible)}
        data-interactive={String(props.interactive)}
      />
    );
  },
}));
vi.mock('../../Apps/AppThumbnailAvatar', () => ({
  AppThumbnailAvatar: () => <span />,
}));

import {
  GoHomeWidgetWindowSlot,
  reloadGoHomeWidgetWindow,
} from './GoHomeWidgetWindow';
import {
  addGoHomeWidgetWindow,
  homeWidgetWindowId,
  readGoHomeArrangement,
  updateGoHomeArrangement,
  withGoHomeWindowSize,
} from './goHomeArrangement';
import { goHomeEditingAtom } from './goHomeEditing';

const ADDRESS = 'QWidgetWindowTester';
const clock = { name: 'Clock', identifier: null, title: 'Clock' };
const ID = homeWidgetWindowId(clock);

describe('a widget window on Home', () => {
  let observed: IntersectionObserverCallback[];
  let store: ReturnType<typeof createStore>;

  beforeEach(() => {
    vi.useFakeTimers();
    frames.last = null;
    observed = [];
    vi.stubGlobal(
      'IntersectionObserver',
      class {
        constructor(callback: IntersectionObserverCallback) {
          observed.push(callback);
        }
        observe() {}
        disconnect() {}
      }
    );
    store = createStore();
    updateGoHomeArrangement(ADDRESS, (arrangement) =>
      addGoHomeWidgetWindow(arrangement, clock)
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    localStorage.clear();
  });

  const renderWindow = () =>
    render(
      <JotaiProvider store={store}>
        <ThemeProvider theme={createTheme()}>
          <GoHomeWidgetWindowSlot address={ADDRESS} id={ID} />
        </ThemeProvider>
      </JotaiProvider>
    );

  const inView = (isIntersecting: boolean, width = 336) =>
    act(() => {
      observed.forEach((callback) =>
        callback(
          [
            {
              isIntersecting,
              boundingClientRect: { width } as DOMRectReadOnly,
            } as unknown as IntersectionObserverEntry,
          ],
          {} as IntersectionObserver
        )
      );
    });

  const warmUp = () =>
    act(() => {
      vi.advanceTimersByTime(6_000);
    });

  it('loads its widget once it is in view, not before', () => {
    const { queryByTestId, getByRole } = renderWindow();
    expect(getByRole('group', { name: 'Clock' })).toBeTruthy();
    warmUp();
    expect(queryByTestId('frame')).toBeNull();
    inView(true);
    warmUp();
    expect(queryByTestId('frame')).not.toBeNull();
    expect(frames.last?.widget).toMatchObject({ name: 'Clock', w: 4, h: 5 });
  });

  it('tells the widget it is seen only on screen and not while editing', () => {
    const { getByTestId } = renderWindow();
    inView(true);
    warmUp();
    expect(getByTestId('frame').dataset.visible).toBe('true');
    expect(frames.last?.isOnScreen()).toBe(true);

    act(() => {
      store.set(goHomeEditingAtom, true);
    });
    expect(getByTestId('frame').dataset.visible).toBe('false');
    expect(getByTestId('frame').dataset.interactive).toBe('false');
    expect(frames.last?.isOnScreen()).toBe(false);
    act(() => {
      store.set(goHomeEditingAtom, false);
    });

    inView(false);
    expect(getByTestId('frame').dataset.visible).toBe('false');
    expect(frames.last?.isOnScreen()).toBe(false);
    // Hidden with Home (no size): left as it was.
    inView(true);
    inView(false, 0);
    expect(getByTestId('frame').dataset.visible).toBe('true');
  });

  it('takes the size the widget asks for until the user sizes it', () => {
    renderWindow();
    inView(true);
    warmUp();
    act(() => {
      frames.last?.onAskSize('Clock', { w: 2, h: 3 });
    });
    expect(readGoHomeArrangement(ADDRESS).widgetWindows[0]).toMatchObject({
      w: 2,
      h: 3,
      sizedBy: 'widget',
    });
    expect(frames.last?.widget).toMatchObject({ w: 2, h: 3 });

    act(() => {
      updateGoHomeArrangement(ADDRESS, (arrangement) =>
        withGoHomeWindowSize(arrangement, ID, { h: 6 })
      );
    });
    act(() => {
      frames.last?.onAskSize('Clock', { w: 1, h: 2 });
    });
    expect(readGoHomeArrangement(ADDRESS).widgetWindows[0]).toMatchObject({
      w: 2,
      h: 6,
      sizedBy: 'user',
    });
  });

  it('loads its widget again when asked', () => {
    renderWindow();
    inView(true);
    warmUp();
    expect(frames.last?.reloadKey).toBe(0);
    act(() => {
      reloadGoHomeWidgetWindow(ID);
    });
    expect(frames.last?.reloadKey).toBe(1);
  });

  it('loads its widget again when its frame asks (after a name switch)', () => {
    renderWindow();
    inView(true);
    warmUp();
    expect(frames.last?.reloadKey).toBe(0);
    act(() => {
      frames.last?.onReload('Clock');
    });
    expect(frames.last?.reloadKey).toBe(1);
  });

  it('is gone with its entry', () => {
    const { queryByRole } = renderWindow();
    act(() => {
      updateGoHomeArrangement(ADDRESS, (arrangement) => ({
        ...arrangement,
        widgetWindows: [],
        order: arrangement.order.filter((id) => id !== ID),
      }));
    });
    expect(queryByRole('group', { name: 'Clock' })).toBeNull();
  });
});
