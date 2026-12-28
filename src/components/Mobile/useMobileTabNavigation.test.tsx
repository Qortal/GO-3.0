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
// The picture of the page before the Apps window covers it.
const snapshot = vi.hoisted(() => ({
  resolve: null as null | (() => void),
}));
vi.mock('./tabsHome/TabSnapshotScheduler', () => ({
  captureVisibleTabSnapshot: vi.fn(
    () =>
      new Promise<void>((resolve) => {
        snapshot.resolve = resolve;
      })
  ),
}));

import { isNewTabWindowAtom } from '../../atoms/global';
import { captureVisibleTabSnapshot } from './tabsHome/TabSnapshotScheduler';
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

// A second user of the hook, as Group's sideways swipe is.
let swipeGo: (tab: 'home' | 'apps' | 'chat') => void = () => {};
const Swipe = ({ viewMode }: { viewMode: string }) => {
  ({ go: swipeGo } = useMobileTabNavigation(viewMode, setDesktopViewMode));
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
    vi.mocked(captureVisibleTabSnapshot).mockClear();
    snapshot.resolve = null;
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

  it('goes to an app from the library shown after a restart', () => {
    render(<Nav viewMode="apps" />);
    // The tabs are back, none of them picked; nobody opened the window.
    broadcast([Q_TUBE, Q_MAIL], null);
    act(() => go('apps'));
    expect(fired).toEqual([{ type: 'setSelectedTab', data: Q_MAIL }]);
  });

  it('opens the library from an app on screen, after a picture of it', async () => {
    render(<Nav viewMode="apps" />);
    broadcast([Q_TUBE], Q_TUBE);
    act(() => go('apps'));

    // The window waits for the picture (160 ms at most), so the app's card
    // shows the page as it was.
    expect(captureVisibleTabSnapshot).toHaveBeenCalledWith(160);
    expect(fired).toEqual([]);
    await act(async () => {
      snapshot.resolve?.();
    });
    expect(fired.map((e) => e.type)).toEqual(['newTabWindow']);
  });

  it('opens the window once for a second tap while the picture is taken', async () => {
    render(<Nav viewMode="apps" />);
    broadcast([Q_TUBE], Q_TUBE);
    act(() => go('apps'));
    act(() => go('apps'));
    await act(async () => {
      snapshot.resolve?.();
    });

    expect(captureVisibleTabSnapshot).toHaveBeenCalledTimes(1);
    expect(fired.map((e) => e.type)).toEqual(['newTabWindow']);
  });

  it('stays on another section tapped while the picture is taken', async () => {
    render(<Nav viewMode="apps" />);
    broadcast([Q_TUBE], Q_TUBE);
    act(() => go('apps'));
    act(() => go('home'));
    await act(async () => {
      snapshot.resolve?.();
    });

    expect(fired).toEqual([]);
  });

  it('stays on a section swiped to while the picture is taken', async () => {
    render(
      <>
        <Nav viewMode="apps" />
        <Swipe viewMode="apps" />
      </>
    );
    broadcast([Q_TUBE], Q_TUBE);
    act(() => go('apps'));
    act(() => swipeGo('chat'));
    await act(async () => {
      snapshot.resolve?.();
    });

    expect(fired).toEqual([]);
  });

  it('stays when the section changed some other way meanwhile', async () => {
    const view = render(<Nav viewMode="apps" />);
    broadcast([Q_TUBE], Q_TUBE);
    act(() => go('apps'));
    view.rerender(<Nav viewMode="chat" />);
    await act(async () => {
      snapshot.resolve?.();
    });

    expect(fired).toEqual([]);
  });

  it('does not cover another app that came up meanwhile', async () => {
    render(<Nav viewMode="apps" />);
    broadcast([Q_TUBE, Q_MAIL], Q_TUBE);
    act(() => go('apps'));
    broadcast([Q_TUBE, Q_MAIL], Q_MAIL);
    await act(async () => {
      snapshot.resolve?.();
    });

    expect(fired).toEqual([]);
  });

  it('takes no picture when the library opens with nothing open', () => {
    render(<Nav viewMode="home" />);
    broadcast([], null);
    act(() => go('apps'));
    expect(captureVisibleTabSnapshot).not.toHaveBeenCalled();
  });
});
