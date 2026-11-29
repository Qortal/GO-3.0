import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { openNavBarInput } from './navBarInput';

const WATCHED = [
  'addTab',
  'open-apps-mode',
  'openAppPage',
  'openAppsLibrarySearch',
  'globalActionJoinGroup',
  'openGroupMessage',
];

// The tablet top bar (GlobalQortalNavBar): what Enter or its open button does
// with the text typed in it.
describe('openNavBarInput', () => {
  let events: [string, unknown][] = [];
  const record = (e: Event) => events.push([e.type, (e as CustomEvent).detail]);

  beforeEach(() => {
    vi.useFakeTimers();
    events = [];
    WATCHED.forEach((name) => document.addEventListener(name, record));
  });

  afterEach(() => {
    WATCHED.forEach((name) => document.removeEventListener(name, record));
    vi.useRealTimers();
  });

  it("opens an app's page, not a library search", async () => {
    openNavBarInput('  qortal://use-app-page/APP/Q-Blog ');
    await vi.runAllTimersAsync();
    expect(events).toEqual([
      ['open-apps-mode', {}],
      ['openAppPage', { data: { name: 'Q-Blog', service: 'APP' } }],
    ]);
  });

  it("opens a group's join window", async () => {
    openNavBarInput('qortal://use-group/action-join/groupid-810');
    await vi.runAllTimersAsync();
    expect(events).toEqual([['globalActionJoinGroup', { groupId: '810' }]]);
  });

  it('opens a Q-App whose link is in capitals', async () => {
    openNavBarInput('QORTAL://APP/Q-Tube/video/abc');
    await vi.runAllTimersAsync();
    expect(events).toEqual([
      [
        'addTab',
        {
          data: {
            service: 'APP',
            name: 'Q-Tube',
            identifier: undefined,
            path: 'video/abc',
          },
        },
      ],
      ['open-apps-mode', {}],
    ]);
  });

  it.each(['qortal://use-app-page/APP/..', 'Q-Blog'])(
    'searches the library for %s',
    async (text) => {
      openNavBarInput(text);
      await vi.runAllTimersAsync();
      expect(events).toEqual([
        ['openAppsLibrarySearch', { data: { query: text } }],
        ['open-apps-mode', {}],
      ]);
    }
  );

  it('does nothing for empty text', async () => {
    openNavBarInput('   ');
    await vi.runAllTimersAsync();
    expect(events).toEqual([]);
  });
});
