import { subscribeToEvent } from '../../utils/events';
import type { OpenTab } from './useOpenTabs';

/**
 * The open tabs as AppsDesktop last sent them (`setTabsToNav`), for what
 * comes on screen after that: useOpenTabs knows them from the next time on.
 */
let latest: { tabs: OpenTab[]; selectedTab: OpenTab | null } = {
  tabs: [],
  selectedTab: null,
};

subscribeToEvent('setTabsToNav', (event: CustomEvent) => {
  const data = event.detail?.data;
  if (!data) return;
  latest = {
    tabs: Array.isArray(data.tabs) ? data.tabs : [],
    selectedTab: data.selectedTab ?? null,
  };
});

export const latestOpenTabs = () => latest;
