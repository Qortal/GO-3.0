import { afterEach, describe, expect, it, vi } from 'vitest';
import { subscribeToEvent, unsubscribeFromEvent } from '../../utils/events';
import { launchAppWindow, openOrSelectTab } from './useOpenTabs';

const listen = (name: string) => {
  const calls: unknown[] = [];
  const handler = (event: CustomEvent) => calls.push(event.detail?.data);
  subscribeToEvent(name, handler);
  return { calls, stop: () => unsubscribeFromEvent(name, handler) };
};

describe('launchAppWindow', () => {
  const stops: (() => void)[] = [];
  afterEach(() => {
    stops.splice(0).forEach((stop) => stop());
    vi.restoreAllMocks();
  });

  it('opens an open app again in a new window', () => {
    const addTab = listen('addTab');
    const select = listen('setSelectedTab');
    stops.push(addTab.stop, select.stop);
    launchAppWindow({
      tabId: 'abc',
      service: 'APP',
      name: 'Q-Tube',
      label: 'Q-Tube',
    });
    expect(select.calls).toHaveLength(0);
    expect(addTab.calls).toEqual([
      {
        service: 'APP',
        name: 'Q-Tube',
        identifier: undefined,
        label: 'Q-Tube',
      },
    ]);
  });

  it('opens a pinned app that is not open yet', () => {
    const addTab = listen('addTab');
    stops.push(addTab.stop);
    launchAppWindow({
      tabId: 'saved:APP|Q-Mail',
      service: 'APP',
      name: 'Q-Mail',
    });
    expect(addTab.calls).toHaveLength(1);
    expect(addTab.calls[0]).toMatchObject({
      name: 'Q-Mail',
      navigateIfAlreadyOpen: true,
    });
  });

  it('opens an app that has an identifier in a new window too', () => {
    const addTab = listen('addTab');
    const openPrivate = listen('openPrivateApp');
    stops.push(addTab.stop, openPrivate.stop);
    const tab = { service: 'APP', name: 'Q-Blog', identifier: 'post-1' };
    launchAppWindow({ ...tab, tabId: 'abc', label: 'Q-Blog' });
    expect(openPrivate.calls).toHaveLength(0);
    expect(addTab.calls).toEqual([{ ...tab, label: 'Q-Blog' }]);
  });
});

describe('openOrSelectTab', () => {
  const stops: (() => void)[] = [];
  afterEach(() => stops.splice(0).forEach((stop) => stop()));

  const pick = (tab: Parameters<typeof openOrSelectTab>[0]) => {
    const select = listen('setSelectedTab');
    const remove = listen('removeTab');
    const openPrivate = listen('openPrivateApp');
    stops.push(select.stop, remove.stop, openPrivate.stop);
    openOrSelectTab(tab);
    return {
      selected: select.calls,
      removed: remove.calls,
      openedPrivately: openPrivate.calls,
    };
  };

  it('shows an open public tab that has an identifier', () => {
    const tab = {
      tabId: 'abc',
      service: 'APP',
      name: 'Q-Blog',
      identifier: 'post-1',
    };
    expect(pick(tab)).toEqual({
      selected: [tab],
      removed: [],
      openedPrivately: [],
    });
  });

  it('opens a restored private app again through its group', () => {
    const privateAppProperties = {
      service: 'APP',
      name: 'Alice',
      identifier: 'private-1',
      groupId: 7,
      appName: 'Secret',
    };
    expect(
      pick({
        tabId: 'abc',
        service: 'APP',
        name: 'Alice',
        identifier: 'private-1',
        isPrivate: true,
        privateAppProperties,
      })
    ).toEqual({
      selected: [],
      removed: [{ tabId: 'abc' }],
      openedPrivately: [privateAppProperties],
    });
  });
});
