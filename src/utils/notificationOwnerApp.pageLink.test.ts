import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const resolveRegisteredName = vi.hoisted(() => vi.fn());
vi.mock('./qdnNameDisplay', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./qdnNameDisplay')>()),
  resolveRegisteredName,
}));

import { pinNotificationToOwnerAppSpelled } from './notificationOwnerApp';
import { openQortalLink } from './qortalLink/openQortalLink';

/** A Q-App's notification, as Core sends it for the app's rule. */
const qappNotification = (link: string) => ({
  type: 'notification',
  event: 'RESOURCE_PUBLISHED',
  data: { service: 'DOCUMENT', name: 'Alice', identifier: 'post-1' },
  appName: 'torq',
  appService: 'APP',
  link,
  message: { en: 'Alice posted' },
});

/**
 * What a tap on a notification does in the bell list (GeneralNotifications)
 * and in the tray (the link WebsocketNotifications pinned before posting it):
 * the link tied to the Q-App that asked, then opened like any other link.
 */
const tap = async (notification: Record<string, unknown>) => {
  const owned = await pinNotificationToOwnerAppSpelled(notification);
  return openQortalLink(owned?.link as string, { navigateIfAlreadyOpen: true });
};

describe("a page link in a notification (GO keeps the owner's app)", () => {
  const WATCHED = ['addTab', 'open-apps-mode', 'openAppPage'];
  let events: [string, unknown][] = [];
  const record = (e: Event) => events.push([e.type, (e as CustomEvent).detail]);

  beforeEach(() => {
    vi.useFakeTimers();
    events = [];
    resolveRegisteredName.mockResolvedValue('Torq');
    WATCHED.forEach((name) => document.addEventListener(name, record));
  });

  afterEach(() => {
    WATCHED.forEach((name) => document.removeEventListener(name, record));
    resolveRegisteredName.mockReset();
    vi.useRealTimers();
  });

  it.each([
    'qortal://use-app-page/APP/Torq',
    'qortal://use-app-page/APP/Quitter',
  ])("opens the Q-App's own start page for %s", async (link) => {
    expect(await tap(qappNotification(link))).toBe(true);
    vi.runAllTimers();
    expect(events).toEqual([
      [
        'addTab',
        {
          data: {
            service: 'APP',
            name: 'Torq',
            identifier: undefined,
            path: '',
            navigateIfAlreadyOpen: true,
          },
        },
      ],
      ['open-apps-mode', {}],
    ]);
  });

  it("opens the page from a notification that isn't a Q-App's", async () => {
    expect(
      await tap({
        type: 'notification',
        link: 'qortal://use-app-page/APP/Torq',
      })
    ).toBe(true);
    vi.runAllTimers();
    expect(events).toEqual([
      ['open-apps-mode', {}],
      ['openAppPage', { data: { name: 'Torq', service: 'APP' } }],
    ]);
  });
});
