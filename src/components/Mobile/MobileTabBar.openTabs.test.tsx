import { act, cleanup, render, screen, within } from '@testing-library/react';
import { Provider, atom, createStore } from 'jotai';
import { Profiler } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { executeEvent } from '../../utils/events';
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

const badge = () =>
  within(screen.getByRole('button', { name: 'Apps' })).queryByTestId(
    'apps-open-tab-count'
  );

describe('MobileTabBar open tab count', () => {
  afterEach(() => {
    showTabs([]);
    cleanup();
  });

  it.each([
    ['bottom', false],
    ['bottom', true],
    ['inline', false],
  ] as const)(
    'shows the open app tabs on Apps (%s, floating %s)',
    (variant, floating) => {
      render(
        <Provider store={createStore()}>
          <MobileTabBar
            desktopViewMode="home"
            floating={floating}
            setDesktopViewMode={vi.fn()}
            variant={variant}
          />
        </Provider>
      );
      expect(badge()).toBeNull();

      // Q-Chat's tab is the Chat button's, not counted.
      showTabs([Q_TUBE, Q_SHOP, Q_CHAT], Q_TUBE);
      expect(badge()).toHaveTextContent('2');
      expect(badge()).toHaveAttribute('aria-hidden', 'true');

      showTabs([Q_SHOP]);
      expect(badge()).toHaveTextContent('1');

      showTabs([Q_CHAT]);
      expect(badge()).toBeNull();
      // Only Apps has one.
      expect(screen.queryAllByTestId('apps-open-tab-count')).toHaveLength(0);
    }
  );

  it.each([
    ['bottom', false],
    ['bottom', true],
    ['inline', false],
  ] as const)(
    'shows the number in the middle of the Apps icon, between its dots (%s, floating %s)',
    (variant, floating) => {
      render(
        <Provider store={createStore()}>
          <MobileTabBar
            desktopViewMode="home"
            floating={floating}
            setDesktopViewMode={vi.fn()}
            variant={variant}
          />
        </Provider>
      );
      const apps = screen.getByRole('button', { name: 'Apps' });
      const dots = () => Array.from(apps.querySelectorAll('circle'));
      const rows = () =>
        new Set(dots().map((dot) => dot.getAttribute('cy'))).size;
      // No apps open: the 3 × 3 dots alone.
      expect(dots()).toHaveLength(9);
      expect(rows()).toBe(3);

      showTabs([Q_TUBE], Q_TUBE);
      const number = badge();
      // Inside the icon, centred on it, in its colour (no badge of its own).
      expect(number?.tagName.toLowerCase()).toBe('text');
      const icon = number?.closest('svg');
      expect(icon).not.toBeNull();
      expect(apps.querySelectorAll('svg')).toHaveLength(1);
      expect(number).toHaveAttribute('x', '12');
      expect(number).toHaveAttribute('text-anchor', 'middle');
      expect(number?.getAttribute('fill')).toBeNull();
      // The middle row makes way; the top and bottom rows frame it.
      expect(dots()).toHaveLength(6);
      expect(rows()).toBe(2);
      const one = Number(number?.getAttribute('font-size'));

      // Two figures fit between the dots, a little smaller.
      showTabs(
        Array.from({ length: 12 }, (_, index) => ({
          tabId: `t${index}`,
          service: 'APP',
          name: `App ${index}`,
        }))
      );
      expect(badge()).toHaveTextContent('12');
      expect(Number(badge()?.getAttribute('font-size'))).toBeLessThan(one);
      expect(dots()).toHaveLength(6);

      showTabs(
        Array.from({ length: 120 }, (_, index) => ({
          tabId: `t${index}`,
          service: 'APP',
          name: `App ${index}`,
        }))
      );
      expect(badge()).toHaveTextContent('99+');
    }
  );

  it('does not render for a broadcast with the same number of tabs', () => {
    let renders = 0;
    render(
      <Provider store={createStore()}>
        <Profiler id="bar" onRender={() => (renders += 1)}>
          <MobileTabBar desktopViewMode="home" setDesktopViewMode={vi.fn()} />
        </Profiler>
      </Provider>
    );
    showTabs([Q_TUBE], Q_TUBE);
    const counted = renders;

    // Switching tabs, and the 100 ms catch-up after it: same count.
    showTabs([Q_TUBE, Q_CHAT], Q_CHAT);
    showTabs([Q_TUBE, Q_CHAT], Q_TUBE);
    expect(renders).toBe(counted);

    showTabs([Q_TUBE, Q_SHOP], Q_SHOP);
    expect(renders).toBe(counted + 1);
  });
});
