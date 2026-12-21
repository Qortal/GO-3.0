import { act, render } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const prune = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock('./widgetAppOnDevice', () => ({ pruneWidgetAppsOnDevice: prune }));

import {
  addGoHomeWidgetWindow,
  homeWidgetWindowId,
  removeGoHomeWidgetWindow,
  updateGoHomeArrangement,
  withGoHomeWindowSize,
} from '../../Group/HomeDesktop/goHomeArrangement';
import { GoWidgetAppsKeeper } from './GoWidgetAppsKeeper';
import {
  goWidgetKey,
  goWidgetsEnabledAtom,
  savedGoWidgetsAtom,
} from './goWidgets';

const clock = { name: 'Clock', identifier: null };
const news = { name: 'Torq', identifier: 'go-widget-news' };
const weather = { name: 'Weather', identifier: null };

describe('GoWidgetAppsKeeper', () => {
  beforeEach(() => {
    prune.mockClear();
  });

  afterEach(() => {
    localStorage.clear();
  });

  const lastKept = () =>
    [
      ...(
        prune.mock.calls[prune.mock.calls.length - 1] as unknown as [string[]]
      )[0],
    ].sort();

  it("keeps the apps of the screen's widgets and of every account's Home windows, the screen switched off too", () => {
    updateGoHomeArrangement('QAlice', (arrangement) =>
      addGoHomeWidgetWindow(arrangement, clock)
    );
    updateGoHomeArrangement('QBob', (arrangement) =>
      addGoHomeWidgetWindow(arrangement, news)
    );
    const store = createStore();
    store.set(goWidgetsEnabledAtom, false);
    store.set(savedGoWidgetsAtom, [
      { ...weather, x: 0, y: 0, w: 4, h: 2, sizedBy: 'default' },
    ]);
    render(
      <Provider store={store}>
        <GoWidgetAppsKeeper />
      </Provider>
    );
    expect(lastKept()).toEqual([clock, news, weather].map(goWidgetKey).sort());

    // A resize changes nothing it keeps.
    const calls = prune.mock.calls.length;
    act(() => {
      updateGoHomeArrangement('QAlice', (arrangement) =>
        withGoHomeWindowSize(arrangement, homeWidgetWindowId(clock), { h: 3 })
      );
    });
    expect(prune).toHaveBeenCalledTimes(calls);

    // A Home widget taken away leaves the phone.
    act(() => {
      updateGoHomeArrangement('QAlice', (arrangement) =>
        removeGoHomeWidgetWindow(arrangement, homeWidgetWindowId(clock))
      );
    });
    expect(lastKept()).toEqual([news, weather].map(goWidgetKey).sort());
  });
});
