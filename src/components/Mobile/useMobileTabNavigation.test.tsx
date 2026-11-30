import { act, render } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../atoms/global', async () => {
  const { atom } = await import('jotai');
  return {
    isNewTabWindowAtom: atom(false),
    qortinoAgentOpenAtom: atom(false),
    qortinoAgentParkedAtom: atom(false),
  };
});
vi.mock('../../qortinoAgent/qortinoSheetNav', () => ({
  closeQortinoAgentSheet: vi.fn(),
  restoreQortinoAgentSheet: vi.fn(),
}));

import { isNewTabWindowAtom } from '../../atoms/global';
import { useMobileTabNavigation } from './useMobileTabNavigation';

const store = getDefaultStore();

let renders = 0;
let go: (tab: 'home' | 'apps' | 'chat') => void = () => {};
const setDesktopViewMode = vi.fn();

const Nav = ({ viewMode }: { viewMode: string }) => {
  renders += 1;
  ({ go } = useMobileTabNavigation(viewMode, setDesktopViewMode));
  return null;
};

const broadcast = (tabs: unknown[], selectedTab: unknown = null) => {
  act(() => {
    document.dispatchEvent(
      new CustomEvent('setTabsToNav', {
        detail: { data: { tabs, selectedTab, isNewTabWindow: false } },
      })
    );
  });
};

const Q_TUBE = { tabId: 't1', service: 'APP', name: 'Q-Tube' };
const Q_MAIL = { tabId: 't2', service: 'APP', name: 'Q-Mail' };

describe('useMobileTabNavigation', () => {
  let fired: { type: string; data: unknown }[];
  const record = (e: Event) =>
    fired.push({ type: e.type, data: (e as CustomEvent).detail?.data });

  beforeEach(() => {
    renders = 0;
    fired = [];
    setDesktopViewMode.mockClear();
    store.set(isNewTabWindowAtom, false);
    document.addEventListener('newTabWindow', record);
    document.addEventListener('setSelectedTab', record);
  });

  afterEach(() => {
    document.removeEventListener('newTabWindow', record);
    document.removeEventListener('setSelectedTab', record);
  });

  // Group and the tab bar read the tabs only when a button is tapped; a
  // broadcast (one comes 100 ms after a Q-App opens) must not render them.
  it('does not render for a tab broadcast', () => {
    render(<Nav viewMode="home" />);
    const mounted = renders;
    broadcast([Q_TUBE], Q_TUBE);
    broadcast([Q_TUBE, Q_MAIL], Q_MAIL);
    expect(renders).toBe(mounted);
  });

  it('brings back the open app from another section', () => {
    render(<Nav viewMode="home" />);
    broadcast([Q_TUBE], Q_TUBE);
    act(() => go('apps'));
    expect(setDesktopViewMode).toHaveBeenCalledWith('apps');
    expect(fired).toEqual([]);
  });

  it('opens the library from another section when no app is open', () => {
    render(<Nav viewMode="home" />);
    broadcast([], null);
    act(() => go('apps'));
    expect(setDesktopViewMode).toHaveBeenCalledWith('apps');
    expect(fired.map((e) => e.type)).toEqual(['newTabWindow']);
  });

  it('goes from the library back to the last app viewed', () => {
    render(<Nav viewMode="apps" />);
    broadcast([Q_TUBE, Q_MAIL], Q_TUBE);
    // The library: nothing selected, the last app is remembered.
    broadcast([Q_TUBE, Q_MAIL], null);
    act(() => store.set(isNewTabWindowAtom, true));
    act(() => go('apps'));
    expect(fired).toEqual([{ type: 'setSelectedTab', data: Q_TUBE }]);
  });

  it('opens the library from an app on screen', () => {
    render(<Nav viewMode="apps" />);
    broadcast([Q_TUBE], Q_TUBE);
    act(() => go('apps'));
    expect(fired.map((e) => e.type)).toEqual(['newTabWindow']);
  });
});
