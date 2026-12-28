import { useSyncExternalStore } from 'react';
import { subscribeToEvent } from '../../utils/events';
import { filterAppTabsForMobile } from '../../utils/openQChatTab';
import type { OpenTab } from './useOpenTabs';

/**
 * The open app tabs (Q-Chat's tab left out), as AppsDesktop last broadcast
 * them with `setTabsToNav`. Kept from the start, so what opens later (the
 * search) has them at once instead of at the next broadcast.
 *
 * How many there are is a store of its own: the Apps window's first button
 * and its landing render when the number changes, not for every broadcast
 * (one comes 100 ms after each switch).
 */
let source: OpenTab[] | null = null;
let openTabs: OpenTab[] = [];
let count = 0;
let tabIds: readonly string[] = [];
const tabListeners = new Set<() => void>();
const countListeners = new Set<() => void>();
const idListeners = new Set<() => void>();

const onTabs = (event: CustomEvent) => {
  const data = event.detail?.data;
  if (!data) return;
  const tabs: OpenTab[] = Array.isArray(data.tabs) ? data.tabs : [];
  if (tabs === source) return;
  source = tabs;
  openTabs = filterAppTabsForMobile(tabs);
  tabListeners.forEach((listener) => listener());
  const ids = openTabs.map((tab, index) => tab.tabId || `${index}`);
  if (ids.length !== tabIds.length || ids.some((id) => !tabIds.includes(id))) {
    tabIds = ids;
    idListeners.forEach((listener) => listener());
  }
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
const subscribeIds = subscribeTo(idListeners);

/** The number now, without rendering for it. */
export const getOpenAppTabCount = (): number => count;

/** The number, rendering only when it changes. */
export const useOpenAppTabCount = (): number =>
  useSyncExternalStore(subscribeCount, getOpenAppTabCount, getOpenAppTabCount);

const getOpenAppTabIds = (): readonly string[] => tabIds;

/** The ids of the open app tabs: a new list only when one came or went. */
export const useOpenAppTabIds = (): readonly string[] =>
  useSyncExternalStore(subscribeIds, getOpenAppTabIds, getOpenAppTabIds);

const getOpenAppTabs = (): OpenTab[] => openTabs;

/** The open app tabs themselves. */
export const useOpenAppTabs = (): OpenTab[] =>
  useSyncExternalStore(subscribeTabs, getOpenAppTabs, getOpenAppTabs);
