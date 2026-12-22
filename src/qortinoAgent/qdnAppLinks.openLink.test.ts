import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./qortinoSheetNav', () => ({ parkQortinoAgentSheet: vi.fn() }));

import { openQortalDeepLink } from './qdnAppLinks';
import { parkQortinoAgentSheet } from './qortinoSheetNav';

// A link in one of Qortino's answers opens the way any other link in GO
// opens (openQortalLink.ts).
describe("Qortino's qortal:// links", () => {
  const WATCHED = ['addTab', 'open-apps-mode', 'openAppPage'];
  let events: [string, unknown][] = [];
  const record = (e: Event) => events.push([e.type, (e as CustomEvent).detail]);

  beforeEach(() => {
    vi.useFakeTimers();
    events = [];
    WATCHED.forEach((name) => document.addEventListener(name, record));
  });

  afterEach(() => {
    WATCHED.forEach((name) => document.removeEventListener(name, record));
    vi.clearAllMocks();
    vi.useRealTimers();
  });

  it('opens a Q-App, and lets one that is open show the page', () => {
    openQortalDeepLink('qortal://APP/Q-Tube/video/abc.');
    expect(parkQortinoAgentSheet).toHaveBeenCalled();
    expect(events).toEqual([
      [
        'addTab',
        {
          data: {
            service: 'APP',
            name: 'Q-Tube',
            identifier: undefined,
            path: 'video/abc',
            navigateIfAlreadyOpen: true,
          },
        },
      ],
      ['open-apps-mode', {}],
    ]);
  });

  it("opens an app's page, not the app", () => {
    openQortalDeepLink('qortal://use-app-page/APP/Q-Blog');
    vi.runAllTimers();
    expect(events).toEqual([
      ['open-apps-mode', {}],
      ['openAppPage', { data: { name: 'Q-Blog', service: 'APP' } }],
    ]);
  });

  it('opens nothing for a link that climbs into another app (GO-21)', () => {
    openQortalDeepLink('qortal://APP/Q-Wallets/%2e%2e/%2e%2e/render/APP/Evil');
    vi.runAllTimers();
    expect(events).toEqual([]);
  });
});
