import { describe, expect, it, vi } from 'vitest';
import { restoredPrivateTabToReplace } from './privateAppTabIdentity';
import { openOrSelectTab, type OpenTab } from './useOpenTabs';

const sent = vi.hoisted(() => [] as { name: string; data: unknown }[]);
vi.mock('../../utils/events', () => ({
  executeEvent: (name: string, detail: { data?: unknown }) =>
    sent.push({ name, data: detail?.data }),
  subscribeToEvent: () => undefined,
  unsubscribeFromEvent: () => undefined,
}));

const SITE: OpenTab = {
  tabId: 's',
  service: 'WEBSITE',
  name: 'bob',
};
const PRIVATE_APP = {
  service: 'DOCUMENT',
  name: 'alice',
  identifier: 'secret-1',
  groupId: 7,
  appName: 'Secret notes',
};
/** As the session brings it back: without the decrypted app. */
const RESTORED: OpenTab = {
  tabId: 'p',
  service: 'DOCUMENT',
  name: 'alice',
  identifier: 'secret-1',
  isPrivate: true,
  privateAppProperties: PRIVATE_APP,
};

describe('a private app restored with the session', () => {
  it('keeps its tab while the app is fetched', () => {
    sent.length = 0;
    openOrSelectTab(RESTORED);
    expect(sent).toEqual([
      { name: 'openPrivateApp', data: expect.objectContaining(PRIVATE_APP) },
    ]);
  });

  it('opens in that tab, and beside an open window of it', () => {
    const opened = { ...RESTORED, tabId: undefined, url: 'https://app.test/' };
    expect(restoredPrivateTabToReplace([SITE, RESTORED], opened)).toBe(
      RESTORED
    );
    expect(
      restoredPrivateTabToReplace(
        [{ ...RESTORED, url: 'https://app.test/' }],
        opened
      )
    ).toBeNull();
    expect(restoredPrivateTabToReplace([RESTORED], SITE)).toBeNull();
  });
});
