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
