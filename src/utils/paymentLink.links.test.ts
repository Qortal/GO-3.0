import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// src/test/setup.ts stubs asmcrypto out; address checks need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);

import { Sha256 } from 'asmcrypto.js';
import Base58Untyped from '../encryption/Base58';
import { createAppLockEventGate } from '../lib/appLockEventGate';
import {
  clearPendingJoinGroupRequest,
  getPendingJoinGroupRequest,
  getPendingPaymentRequest,
  clearPendingPaymentRequest,
  handleQortalDeepLink,
  parsePaymentTarget,
  startOpeningAppLinks,
} from './paymentLink';

const Base58 = Base58Untyped as any;

/** 25 address bytes with `version` and a correct checksum, in Base58. */
function addressWithVersion(version: number, fill = 5): string {
  const body = new Uint8Array(21).fill(fill);
  body[0] = version;
  const first = new Sha256().process(body).finish().result;
  const checksum = new Sha256().process(first).finish().result.slice(0, 4);
  const bytes = new Uint8Array(25);
  bytes.set(body);
  bytes.set(checksum, 21);
  return Base58.encode(bytes) as string;
}

const account = addressWithVersion(58);
const EVENT_ID = '06a3daa0-938c-40df-a7fe-a3cec373d992';
const WATCHED = [
  'addTab',
  'open-apps-mode',
  'openAppPage',
  'openPaymentInternal',
  'globalActionJoinGroup',
  'openGroupMessage',
];

// Links from other apps, QR codes and gateway pages (Android intents): GO
// reads a payment first, then every qortal:// link the rest of GO opens.
describe('deep links of every kind', () => {
  let events: [string, unknown][] = [];
  let stopOpening: () => void;
  const record = (e: Event) => events.push([e.type, (e as CustomEvent).detail]);

  beforeEach(() => {
    vi.useFakeTimers();
    events = [];
    WATCHED.forEach((name) => document.addEventListener(name, record));
    // As while somebody is signed in.
    stopOpening = startOpeningAppLinks();
  });

  afterEach(() => {
    WATCHED.forEach((name) => document.removeEventListener(name, record));
    stopOpening();
    clearPendingJoinGroupRequest();
    clearPendingPaymentRequest();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it.each([`qortal://${account}`, `QORTAL://${account}?amount=2`])(
    'keeps %s a payment, never a website',
    (link) => {
      expect(parsePaymentTarget(link)).toMatchObject({
        kind: 'payment',
        recipient: account,
      });
      expect(handleQortalDeepLink(link)).toBe(true);
      vi.runAllTimers();
      expect(events.map(([name]) => name)).toEqual(['openPaymentInternal']);
      expect(getPendingPaymentRequest()).toMatchObject({ recipient: account });
    }
  );

  it("opens an app's page, not the app", () => {
    const link = 'qortal://use-app-page/APP/Q-Blog';
    expect(parsePaymentTarget(link)).toEqual({ kind: 'appLink', link });
    expect(handleQortalDeepLink(link)).toBe(true);
    vi.runAllTimers();
    expect(events).toEqual([
      ['open-apps-mode', {}],
      ['openAppPage', { data: { name: 'Q-Blog', service: 'APP' } }],
    ]);
  });

  it("opens an app's page from a gateway's web link", () => {
    expect(
      handleQortalDeepLink('https://qortal.link/use-app-page/WEBSITE/My%20Site')
    ).toBe(true);
    vi.runAllTimers();
    expect(events).toContainEqual([
      'openAppPage',
      { data: { name: 'My Site', service: 'WEBSITE' } },
    ]);
  });

  it('opens a link whose protocol is in capitals', () => {
    expect(handleQortalDeepLink('QORTAL://APP/Q-Tube/video/abc')).toBe(true);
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

  it("takes a calendar event's link the way of its group's join link", async () => {
    const getCalendarEvent = vi.fn(async () => ({
      occurrenceStart: 1700000000000,
      timezone: 'UTC',
    }));
    vi.stubGlobal('reticulumChat', { getCalendarEvent });
    const link = `qortal://use-group/action-calendar/groupid-1143/eventid-${EVENT_ID}`;
    expect(parsePaymentTarget(link)).toEqual({ kind: 'appLink', link });
    expect(handleQortalDeepLink(link)).toBe(true);
    await vi.runAllTimersAsync();
    expect(events).toEqual([['globalActionJoinGroup', { groupId: '1143' }]]);
    expect(getPendingJoinGroupRequest()).toBe('1143');
    expect(getCalendarEvent).not.toHaveBeenCalled();
  });

  it("holds a calendar event's link behind the lock screen until unlock", async () => {
    let locked = true;
    const gate = createAppLockEventGate({ isLocked: () => locked });
    const uninstall = gate.install();
    try {
      const link = `QORTAL://use-group/action-calendar/groupid-1143/eventid-${EVENT_ID}`;
      expect(handleQortalDeepLink(link)).toBe(true);
      await vi.runAllTimersAsync();
      // Nothing opened under the lock screen: not the chat, not the calendar.
      expect(events).toEqual([]);
      expect(gate.size()).toBe(1);

      locked = false;
      expect(gate.flush()).toBe(1);
      await vi.runAllTimersAsync();
      expect(events).toEqual([['globalActionJoinGroup', { groupId: '1143' }]]);
    } finally {
      uninstall();
    }
  });

  it('keeps a join link waiting for a cold launch', () => {
    expect(
      handleQortalDeepLink('qortal://use-group/action-join/groupid-810')
    ).toBe(true);
    expect(getPendingJoinGroupRequest()).toBe('810');
    expect(events).toEqual([['globalActionJoinGroup', { groupId: '810' }]]);
  });

  it.each([
    'qortal://use-app-page/APP/..',
    'qortal://use-app-page/APP/a%2Fb',
    'qortal://use-app-page/IMAGE/x',
    'qortal://use-group/action-calendar/groupid-1/eventid-x',
  ])('opens nothing for %s', (link) => {
    expect(parsePaymentTarget(link)).toEqual({ kind: 'none' });
    expect(handleQortalDeepLink(link)).toBe(false);
    vi.runAllTimers();
    expect(events).toEqual([]);
  });
});
