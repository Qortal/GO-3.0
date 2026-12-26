import { beforeEach, describe, expect, it, vi } from 'vitest';

const stored = vi.hoisted(() => new Map<string, unknown>());
vi.mock('../../utils/chromeStorage', () => ({
  getData: vi.fn(async (key: string) => stored.get(key) ?? null),
  storeData: vi.fn(async (key: string, value: unknown) => {
    stored.set(key, value);
  }),
}));

import {
  loadMobileOpenTabsSession,
  saveMobileOpenTabsSession,
  serializeTabForSession,
} from './mobileOpenTabsSession';

const ADDRESS = 'QAlice';
const KEY = `hub_mobile_open_tabs_${ADDRESS}`;

const linked = {
  tabId: 'linked',
  service: 'WEBSITE',
  name: 'Alice',
  identifier: 'blog',
  label: 'Alice',
};
const privateApp = {
  tabId: 'private',
  service: 'APP',
  name: 'Alice',
  identifier: 'private-1',
  isPrivate: true,
  privateAppProperties: {
    service: 'APP',
    name: 'Alice',
    identifier: 'private-1',
    groupId: 7,
    appName: 'Secret',
  },
};

const loadTabs = async (...tabs: unknown[]) => {
  stored.set(KEY, { tabs, selectedTabId: null, viewerTabOrder: [] });
  return (await loadMobileOpenTabsSession(ADDRESS))?.tabs;
};

beforeEach(() => stored.clear());

describe('saved open tabs', () => {
  it('saves a public tab with an identifier as public', async () => {
    const saved = serializeTabForSession(linked);
    expect(saved).toMatchObject(linked);
    expect(saved?.isPrivate).toBeUndefined();
    expect(saved?.privateAppProperties).toBeUndefined();

    await saveMobileOpenTabsSession(ADDRESS, {
      tabs: [saved!],
      selectedTabId: null,
      viewerTabOrder: [],
    });
    const session = await loadMobileOpenTabsSession(ADDRESS);
    expect(session?.tabs).toEqual([saved]);
  });

  it('repairs a public tab that was saved as a private app', async () => {
    const tabs = await loadTabs({
      ...linked,
      isPrivate: true,
      privateAppProperties: {
        service: 'WEBSITE',
        name: 'Alice',
        identifier: 'blog',
        appName: 'Alice',
      },
    });
    expect(tabs).toHaveLength(1);
    expect(tabs?.[0]).toMatchObject(linked);
    expect(tabs?.[0].isPrivate).toBeUndefined();
    expect(tabs?.[0].privateAppProperties).toBeUndefined();
  });

  it('keeps what a private app needs to open again', async () => {
    const tabs = await loadTabs(privateApp);
    expect(tabs?.[0]).toMatchObject(privateApp);
  });
});
