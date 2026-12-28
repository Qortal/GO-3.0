import { act, cleanup, render, screen, within } from '@testing-library/react';
import { Provider, atom, createStore } from 'jotai';
import { type ComponentProps, Profiler } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { executeEvent } from '../../utils/events';
import { MAX_APPS_DOTS } from './appsButton/appsDotsLayout';
import { MobileTabBar } from './MobileTabBar';

vi.mock('../../atoms/global', () => ({
  directChatHasUnreadAtom: atom(false),
  groupChatHasUnreadExcludingMutedAtom: atom(false),
}));
vi.mock('./useMobileTabNavigation', () => ({
  useMobileTabNavigation: () => ({ active: 'home', go: vi.fn() }),
}));

const Q_TUBE = { tabId: 'a', service: 'APP', name: 'Q-Tube' };
const Q_SHOP = { tabId: 'b', service: 'APP', name: 'Q-Shop' };
const Q_CHAT = { tabId: 'q', service: 'INTERNAL', internal: 'q-chat' };

const showTabs = (tabs: unknown[], selectedTab: unknown = null) =>
  act(() => {
    executeEvent('setTabsToNav', { data: { tabs, selectedTab } });
  });

const apps = () => within(screen.getByRole('button', { name: 'Apps' }));
const dots = () => [
  ...apps().getByTestId('apps-dots').querySelectorAll('circle'),
];
const staying = () => dots().filter((dot) => !dot.hasAttribute('data-leaving'));
const leaving = () => dots().filter((dot) => dot.hasAttribute('data-leaving'));
const placeOf = (dot: SVGCircleElement) => dot.style.transform;
const MIDDLE = 'translate(12px, 12px) scale(0)';
const isTabsAndPinned = () =>
  getComputedStyle(apps().getByTestId('apps-tabs-and-pinned')).opacity === '1';
const openApps = (count: number) =>
  showTabs(
    Array.from({ length: count }, (_, index) => ({
      tabId: `t${index}`,
      service: 'APP',
      name: `App ${index}`,
    }))
  );
const renderBar = (
  props: Partial<ComponentProps<typeof MobileTabBar>> = {},
  onRender: () => void = () => {}
) =>
  render(
    <Provider store={createStore()}>
      <Profiler id="bar" onRender={onRender}>
        <MobileTabBar
          desktopViewMode="home"
          setDesktopViewMode={vi.fn()}
          {...props}
        />
      </Profiler>
    </Provider>
  );

describe('MobileTabBar Apps button', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    showTabs([]);
    cleanup();
    vi.useRealTimers();
  });

  it.each([
    ['bottom', false],
    ['bottom', true],
    ['inline', false],
  ] as const)(
    'has a dot for each open app, else the icon of Tabs & pinned (%s, floating %s)',
    (variant, floating) => {
      renderBar({ variant, floating });
      expect(dots()).toHaveLength(0);
      expect(isTabsAndPinned()).toBe(true);

      // Q-Chat's tab is the Chat button's.
      showTabs([Q_TUBE, Q_SHOP, Q_CHAT], Q_TUBE);
      expect(dots()).toHaveLength(2);
      expect(isTabsAndPinned()).toBe(false);
      expect(
        screen.getByRole('button', { name: 'Apps' })
      ).not.toHaveTextContent(/\d/);

      showTabs([Q_CHAT]);
      act(() => vi.advanceTimersByTime(1_000));
      expect(dots()).toHaveLength(0);
      expect(isTabsAndPinned()).toBe(true);
    }
  );

  it('lets the dot of a closed app go into the middle, and the others close up', () => {
    renderBar();
    showTabs([Q_TUBE, Q_SHOP]);
    const [tube, shop] = dots();
    const besideTube = placeOf(shop);

    showTabs([Q_SHOP]);
    expect(leaving()).toEqual([tube]);
    expect(placeOf(tube)).toBe(MIDDLE);
    // The same dot moves: it is not drawn anew.
    expect(staying()).toEqual([shop]);
    expect(placeOf(shop)).not.toBe(besideTube);

    act(() => vi.advanceTimersByTime(1_000));
    expect(dots()).toEqual([shop]);
  });

  it('takes a dot back that is opened again on its way out', () => {
    renderBar();
    showTabs([Q_TUBE, Q_SHOP]);
    showTabs([Q_TUBE]);
    expect(leaving()).toHaveLength(1);
    showTabs([Q_TUBE, Q_SHOP]);
    expect(leaving()).toHaveLength(0);
    act(() => vi.advanceTimersByTime(1_000));
    expect(staying()).toHaveLength(2);
  });

  it('lets only new dots come out of the middle, those that come together in turn', () => {
    openApps(2);
    renderBar();
    // Open before the bar was drawn (a turned phone): they are just there.
    const comesOut = () =>
      dots().map((dot) => getComputedStyle(dot).animation || 'none');
    expect(comesOut()).toEqual(['none', 'none']);

    openApps(5);
    expect(comesOut().slice(0, 2)).toEqual(['none', 'none']);
    expect(comesOut().slice(2)).not.toContain('none');
    const delays = dots().map((dot) => parseInt(dot.style.animationDelay) || 0);
    expect(delays[2]).toBe(0);
    expect(delays[3]).toBeGreaterThan(0);
    expect(delays[4]).toBeGreaterThan(delays[3]);
  });

  it('keeps each dot in its place when the tabs change their order', () => {
    renderBar();
    showTabs([Q_TUBE, Q_SHOP]);
    const before = dots().map(placeOf);
    showTabs([Q_SHOP, Q_TUBE]);
    expect(dots().map(placeOf)).toEqual(before);
  });

  it('shows no more dots than fit, and the next one once there is room', () => {
    renderBar();
    openApps(40);
    expect(staying()).toHaveLength(MAX_APPS_DOTS);
    showTabs(
      Array.from({ length: MAX_APPS_DOTS }, (_, index) => ({
        tabId: `t${index + 1}`,
        service: 'APP',
        name: `App ${index + 1}`,
      }))
    );
    expect(staying()).toHaveLength(MAX_APPS_DOTS);
    expect(leaving()).toHaveLength(1);
  });

  it('does not render for a broadcast with the same tabs', () => {
    const onRender = vi.fn();
    renderBar({}, onRender);
    showTabs([Q_TUBE], Q_TUBE);
    const renders = onRender.mock.calls.length;

    // Switching tabs, and the 100 ms catch-up after it.
    showTabs([Q_TUBE, Q_CHAT], Q_CHAT);
    showTabs([Q_TUBE, Q_CHAT], Q_TUBE);
    expect(onRender).toHaveBeenCalledTimes(renders);

    showTabs([Q_TUBE, Q_SHOP], Q_SHOP);
    expect(onRender.mock.calls.length).toBeGreaterThan(renders);
  });
});
