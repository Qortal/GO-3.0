import { describe, expect, it } from 'vitest';
import { splitTextLinks } from '../Apps/AppPage/appPageLink';
import { buildQortalResourceLink } from '../../utils/qortalLink';
import { parseQortalLink } from '../../utils/qortalLink/parseQortalLink';
import {
  buildTabQortalUrl,
  liveTabQortalUrl,
  openTabPage,
} from './tabQortalLink';
import type { OpenTab } from './useOpenTabs';

const tab = {
  tabId: 'tab-1',
  service: 'APP',
  name: 'Torq',
} as OpenTab;

describe('tabQortalLink', () => {
  it('builds the root app link from the tab identity', () => {
    expect(buildTabQortalUrl(tab)).toBe('qortal://APP/Torq');
  });

  it('prefers the live QDN_RESOURCE_DISPLAYED post path', () => {
    expect(liveTabQortalUrl(tab, 'qortal://APP/Torq/post/alice/POST_9')).toBe(
      'qortal://APP/Torq/post/alice/POST_9'
    );
  });

  it('falls back to the tab root when Hub has not reported a path yet', () => {
    expect(liveTabQortalUrl(tab, '')).toBe('qortal://APP/Torq');
  });

  // A tab opened from a link keeps the path as the link reader gives it,
  // with no leading '/'.
  it('puts a / between the name and the path a tab keeps', () => {
    const opened = { ...tab, name: 'Q-Tube', path: 'video/abc' } as OpenTab;
    const link = buildTabQortalUrl(opened);
    expect(link).toBe('qortal://APP/Q-Tube/video/abc');
    expect(parseQortalLink(link)).toMatchObject({
      kind: 'resource',
      service: 'APP',
      name: 'Q-Tube',
    });
  });

  // The tab's details, its preview card and the top bar before the app
  // reports its path: one spelling with the live address, which reads back
  // whole even after a sentence's ")" or "." is cut off it.
  it.each([
    ['Publisher (QORT)', 'v2.', undefined],
    ["Bob's app!", 'a b', '/post/1'],
  ])('spells %s as the live address does', (name, identifier, path) => {
    const named = { ...tab, name, identifier, path } as OpenTab;
    const link = buildTabQortalUrl(named);
    expect(link).toBe(
      buildQortalResourceLink({
        service: 'APP',
        name,
        identifier,
        path: path ?? '',
      })
    );
    expect(link).not.toMatch(/[ !'()]|\.$/);
    const [inText] = splitTextLinks(`Open ${link}.`).filter(
      (part) => part.kind === 'link'
    );
    expect(parseQortalLink(inText.value)).toMatchObject({
      kind: 'resource',
      service: 'APP',
      name,
      identifier,
    });
  });
});

describe('openTabPage', () => {
  it('is the page inside the app, from its live address', () => {
    expect(openTabPage(tab, 'qortal://APP/Torq/post/abc')).toBe('post/abc');
    expect(openTabPage(tab, 'qortal://app/torq/?q=a%20b')).toBe('q=a b');
    expect(openTabPage({ ...tab, path: 'home' })).toBe('home');
  });

  it('leaves the identifier out and reads any name', () => {
    expect(
      openTabPage({
        tabId: 'w',
        service: 'WEBSITE',
        name: 'bob',
        identifier: 'v2',
      })
    ).toBe('');
    expect(
      openTabPage({
        tabId: 'w',
        service: 'WEBSITE',
        name: "Bob's site",
        path: 'about',
      })
    ).toBe('about');
  });

  it('is empty at the start page and for a tab without a name', () => {
    expect(openTabPage(tab)).toBe('');
    expect(openTabPage(tab, 'qortal://APP/Torq/')).toBe('');
    // Another app whose name begins the same.
    expect(openTabPage(tab, 'qortal://APP/Torque/post')).toBe('');
    expect(openTabPage({ tabId: 'q', internal: 'q-chat' })).toBe('');
  });
});
