import { useSyncExternalStore } from 'react';
import { subscribeToEvent } from '../../utils/events';
import { filterAppTabsForMobile } from '../../utils/openQChatTab';

/**
 * How many app tabs are open (Q-Chat's tab left out), as AppsDesktop last
 * broadcast them with `setTabsToNav`. Only the number is kept, so the Apps
 * button, the Apps window's Open tabs button and its landing render when it
 * changes, not for every broadcast (one comes 100 ms after each switch).
 */
let count = 0;
const listeners = new Set<() => void>();

const onTabs = (event: CustomEvent) => {
  const data = event.detail?.data;
  if (!data) return;
  const tabs = Array.isArray(data.tabs) ? data.tabs : [];
  const next = filterAppTabsForMobile(tabs).length;
  if (next === count) return;
  count = next;
  listeners.forEach((listener) => listener());
};

// From the start: AppsDesktop imports this (through the library) before it
// sends its first list, so none is missed.
if (typeof document !== 'undefined') {
  subscribeToEvent('setTabsToNav', onTabs);
}

/** The number now, without rendering for it. */
export const getOpenAppTabCount = (): number => count;

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};

/** The number, rendering only when it changes. */
export const useOpenAppTabCount = (): number =>
  useSyncExternalStore(subscribe, getOpenAppTabCount, getOpenAppTabCount);
