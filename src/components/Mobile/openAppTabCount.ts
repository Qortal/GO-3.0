import { useSyncExternalStore } from 'react';
import { subscribeToEvent } from '../../utils/events';
import { filterAppTabsForMobile } from '../../utils/openQChatTab';
import type { OpenTab } from './useOpenTabs';

/**
 * The open app tabs (Q-Chat's tab left out), as AppsDesktop last broadcast
 * them with `setTabsToNav`. Kept from the start, so what opens later (the
 * search) has them at once instead of at the next broadcast.
 *
 * How many there are is a store of its own: the Apps button, the Apps
 * window's first button and its landing render when the number changes, not
 * for every broadcast (one comes 100 ms after each switch).
 */
let source: OpenTab[] | null = null;
let openTabs: OpenTab[] = [];
let count = 0;
const tabListeners = new Set<() => void>();
const countListeners = new Set<() => void>();

const onTabs = (event: CustomEvent) => {
  const data = event.detail?.data;
  if (!data) return;
  const tabs: OpenTab[] = Array.isArray(data.tabs) ? data.tabs : [];
  if (tabs === source) return;
  source = tabs;
  openTabs = filterAppTabsForMobile(tabs);
  tabListeners.forEach((listener) => listener());
  if (openTabs.length === count) return;
  count = openTabs.length;
  countListeners.forEach((listener) => listener());
};

// From the start: AppsDesktop imports this (through the library) before it
// sends its first list, so none is missed.
if (typeof document !== 'undefined') {
  subscribeToEvent('setTabsToNav', onTabs);
}

const subscribeTo = (listeners: Set<() => void>) => (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const subscribeTabs = subscribeTo(tabListeners);
const subscribeCount = subscribeTo(countListeners);

/** The number now, without rendering for it. */
export const getOpenAppTabCount = (): number => count;

/** The number, rendering only when it changes. */
export const useOpenAppTabCount = (): number =>
  useSyncExternalStore(subscribeCount, getOpenAppTabCount, getOpenAppTabCount);

const getOpenAppTabs = (): OpenTab[] => openTabs;

/** The open app tabs themselves. */
export const useOpenAppTabs = (): OpenTab[] =>
  useSyncExternalStore(subscribeTabs, getOpenAppTabs, getOpenAppTabs);
