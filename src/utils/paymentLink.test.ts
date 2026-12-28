import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PENDING_DEEP_LINK_TTL_MS } from '../lib/appLock';
import {
  handleQortalDeepLink,
  parsePaymentTarget,
  startOpeningAppLinks,
} from './paymentLink';

// Audit GO-21: a deep link (Android intent, QR code or gateway URL) whose path
// climbs out of /render/APP/<name>/ must not open a tab.
const ATTACK_LINKS = [
  'qortal://APP/Q-Wallets/../../../render/APP/Evil',
  'qortal://APP/Q-Wallets/..\\..\\..\\render\\APP/Evil',
  'qortal://APP/Q-Wallets/%2e%2e/%2e%2e/%2e%2e/render/APP/Evil',
  'qortal://APP/Q-Wallets/..;/..;/render/APP/Evil',
  'qortal://APP/Q-Wallets/..%2f..%2frender%2fAPP%2fEvil',
  'https://qortal.link/APP/Q-Wallets/..%5C..%5Crender%5CAPP%5CEvil',
  'https://qortal.link/APP/Q-Wallets/..;/..;/render/APP/Evil',
];

describe('qortal:// deep links and path traversal', () => {
  let opened: unknown[] = [];
  let stopOpening: () => void;
  const onAddTab = (e: Event) => {
    opened.push((e as CustomEvent).detail?.data);
  };

  beforeEach(() => {
    opened = [];
    document.addEventListener('addTab', onAddTab);
    // As while somebody is signed in.
    stopOpening = startOpeningAppLinks();
  });

  afterEach(() => {
    document.removeEventListener('addTab', onAddTab);
    stopOpening();
  });

  it.each(ATTACK_LINKS)('refuses %s', (link) => {
    expect(parsePaymentTarget(link)).toEqual({ kind: 'none' });
    expect(handleQortalDeepLink(link)).toBe(false);
    expect(opened).toEqual([]);
  });

  it('opens an ordinary app link', () => {
    expect(handleQortalDeepLink('qortal://APP/Q-Tube/video/abc')).toBe(true);
    expect(opened).toEqual([
      {
        service: 'APP',
        name: 'Q-Tube',
        identifier: undefined,
        path: 'video/abc',
      },
    ]);
  });

  describe('one that waits for the login', () => {
    const START = 1_000_000;
    let phoneTime = START;
    let correction = 0;

    beforeEach(() => {
      phoneTime = START;
      correction = 0;
      const phoneNow = () => phoneTime;
      vi.spyOn(Date, 'now').mockImplementation(() => phoneNow() + correction);
      window.__goClock = { phoneNow, setOffset: () => {} };
      stopOpening();
      handleQortalDeepLink('qortal://APP/Q-Tube');
    });

    afterEach(() => {
      delete window.__goClock;
      vi.restoreAllMocks();
    });

    it("opens after GO's time was corrected by an hour", () => {
      correction = 60 * 60_000;
      stopOpening = startOpeningAppLinks();
      expect(opened).toHaveLength(1);
    });

    it('is dropped when it waited too long, whatever the correction', () => {
      phoneTime += PENDING_DEEP_LINK_TTL_MS + 1;
      correction = -60 * 60_000;
      stopOpening = startOpeningAppLinks();
      expect(opened).toEqual([]);
    });
  });

  it('opens an ordinary gateway link', () => {
    expect(handleQortalDeepLink('https://qortal.link/WEBSITE/REON')).toBe(true);
    expect(opened).toEqual([
      { service: 'WEBSITE', name: 'REON', identifier: undefined, path: '' },
    ]);
  });

  it('opens a web link GO wrote for people without it', () => {
    expect(handleQortalDeepLink('https://qortal.name/APP/Torq/post/1')).toBe(
      true
    );
    expect(opened).toEqual([
      { service: 'APP', name: 'Torq', identifier: undefined, path: 'post/1' },
    ]);
  });

  it('keeps payment links working', () => {
    expect(
      parsePaymentTarget('qortal://pay?recipient=Alice&amount=1.5')
    ).toEqual({ kind: 'payment', recipient: 'Alice', amount: 1.5 });
  });
});
