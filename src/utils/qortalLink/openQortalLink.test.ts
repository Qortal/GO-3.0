import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../events', () => ({ executeEvent: vi.fn() }));
vi.mock('../openExternalHttp', () => ({ openHttpUrlExternally: vi.fn() }));
vi.mock('../globalApi', () => ({
  getBaseApiReact: () => 'http://node.test',
}));
vi.mock('../openQortalUseGroupLink', () => ({
  openQortalUseGroupLink: vi.fn(async (link: string) =>
    link.startsWith('qortal://use-group/')
  ),
}));

import { getDefaultStore } from 'jotai';
import { availableQappsAtom } from '../../atoms/appsAtoms';
import { userInfoAtom } from '../../atoms/global';
import { appLockedAtom } from '../../atoms/presence';
import { executeEvent } from '../events';
import { stubNameNode, type NameTestNode } from '../nameTestNode';
import { openHttpUrlExternally } from '../openExternalHttp';
import { openQortalUseGroupLink } from '../openQortalUseGroupLink';
import { parseQortalLink } from './parseQortalLink';
import { openQortalLink, openTextLink } from './openQortalLink';

const events = () => vi.mocked(executeEvent).mock.calls;

beforeEach(() => {
  vi.clearAllMocks();
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('parseQortalLink', () => {
  it('reads a Q-App or website with its path and identifier', () => {
    expect(
      parseQortalLink('  qortal://APP/Q-Tube/video/abc?identifier=clip1&t=3 ')
    ).toEqual({
      kind: 'resource',
      link: 'qortal://APP/Q-Tube/video/abc?identifier=clip1&t=3',
      service: 'APP',
      name: 'Q-Tube',
      identifier: 'clip1',
      path: 'video/abc?t=3',
    });
    // A bare name is a website; the protocol may be in any case.
    expect(parseQortalLink('QORTAL://Publisher')).toMatchObject({
      kind: 'resource',
      service: 'WEBSITE',
      name: 'Publisher',
    });
  });

  it("reads an app's page", () => {
    expect(parseQortalLink('qortal://use-app-page/website/My%20Site')).toEqual({
      kind: 'page',
      link: 'qortal://use-app-page/website/My%20Site',
      service: 'WEBSITE',
      name: 'My Site',
    });
  });

  it("reads a group's join and calendar links whole", () => {
    expect(
      parseQortalLink('qortal://use-group/action-join/groupid-694')
    ).toEqual({
      kind: 'group',
      link: 'qortal://use-group/action-join/groupid-694',
    });
    expect(
      parseQortalLink(
        'qortal://use-group/action-calendar/groupid-5/eventid-123e4567-e89b-42d3-a456-426614174000'
      )
    ).toMatchObject({ kind: 'group' });
  });

  // Audit GO-21: GO's own reader stays in front of every kind of link.
  it.each([
    'qortal://APP/Q-Wallets/../../../render/APP/Evil',
    'qortal://APP/Q-Wallets/%2e%2e/%2e%2e/render/APP/Evil',
    'QORTAL://APP/Q-Wallets/..;/..;/render/APP/Evil',
    'qortal://%2e%2e',
    'qortal://use-app-page/APP/..',
    'qortal://use-app-page/APP/%2E%2E',
    'qortal://use-app-page/APP/a%2Fb',
    'qortal://use-app-page/APP/a%5Cb',
    'qortal://use-app-page/APP/a%252Fb',
    'qortal://use-app-page/APP/a%0Ab',
  ])('takes %s for no link', (link) => {
    expect(parseQortalLink(link)).toBeNull();
  });

  it('keeps a fragment right after the name as the path', () => {
    expect(parseQortalLink('qortal://APP/Q-Blog#/post/x')).toMatchObject({
      kind: 'resource',
      name: 'Q-Blog',
      path: '#/post/x',
    });
  });

  it('ends the query at the fragment after it', () => {
    expect(parseQortalLink('qortal://APP/Q-Blog/page?q=1#top')).toMatchObject({
      identifier: undefined,
      path: 'page?q=1#top',
    });
    expect(
      parseQortalLink('qortal://WEBSITE/Site/?identifier=blog-2#/threads')
    ).toMatchObject({
      service: 'WEBSITE',
      name: 'Site',
      identifier: 'blog-2',
      path: '#/threads',
    });
    expect(
      parseQortalLink('qortal://WEBSITE/Site?identifier=blog-2#/find?q=a?b')
    ).toMatchObject({
      name: 'Site',
      identifier: 'blog-2',
      path: '#/find?q=a?b',
    });
    // A hash route's own query: the identifier GO writes after the route.
    expect(
      parseQortalLink('qortal://WEBSITE/Site#/threads?identifier=blog-2')
    ).toMatchObject({ identifier: 'blog-2', path: '#/threads' });
  });

  // GO 0.0.21 and Hub 3.1 wrote a tab's identifier after its whole page,
  // fragment and all: "page?q=1#top" with v1 as "page?q=1#top&identifier=v1".
  it('reads the identifier older links put after the fragment', () => {
    expect(
      parseQortalLink('qortal://APP/Q-Blog/page?q=1#top&identifier=v1')
    ).toMatchObject({
      service: 'APP',
      name: 'Q-Blog',
      identifier: 'v1',
      path: 'page?q=1#top',
    });
    expect(
      parseQortalLink('qortal://APP/Q-Blog/page?q=1#a&b&identifier=v%2B1')
    ).toMatchObject({ identifier: 'v+1', path: 'page?q=1#a&b' });
    // A hash route's own query keeps what it holds, an identifier too.
    expect(
      parseQortalLink('qortal://APP/Q-Blog/page?q=1#/find?a=1&identifier=x')
    ).toMatchObject({
      identifier: undefined,
      path: 'page?q=1#/find?a=1&identifier=x',
    });
    // An identifier in the query is the link's.
    expect(
      parseQortalLink(
        'qortal://APP/Q-Blog/page?identifier=v2#top&identifier=v1'
      )
    ).toMatchObject({ identifier: 'v2', path: 'page#top&identifier=v1' });
  });

  it('takes nothing else for a link', () => {
    expect(parseQortalLink('qortal://use-embed/POLL?name=x')).toBeNull();
    expect(parseQortalLink('qortal://use-group/x')).toBeNull();
    expect(parseQortalLink('https://qortal.dev')).toBeNull();
    expect(parseQortalLink('q-tube videos')).toBeNull();
    expect(parseQortalLink('qortal://')).toBeNull();
    expect(parseQortalLink(null)).toBeNull();
  });
});

describe('openQortalLink', () => {
  it('opens a Q-App or website in a tab', async () => {
    expect(await openQortalLink('qortal://APP/Q-Mail/inbox')).toBe(true);
    expect(events()).toEqual([
      [
        'addTab',
        {
          data: {
            service: 'APP',
            name: 'Q-Mail',
            identifier: undefined,
            path: 'inbox',
          },
        },
      ],
      ['open-apps-mode', {}],
    ]);
  });

  it('lets an app that is open show the page, when asked to', async () => {
    await openQortalLink('qortal://APP/Q-Mail', {
      navigateIfAlreadyOpen: true,
    });
    expect(events()[0][1]).toEqual({
      data: expect.objectContaining({
        name: 'Q-Mail',
        navigateIfAlreadyOpen: true,
      }),
    });
  });

  it('hands a Q-App or website to the place that opens it its own way', async () => {
    const openResource = vi.fn();
    await openQortalLink('qortal://WEBSITE/Publisher/blog', { openResource });
    expect(openResource).toHaveBeenCalledWith(
      expect.objectContaining({ service: 'WEBSITE', name: 'Publisher' })
    );
    expect(events()).toEqual([]);
  });

  it("opens an app's page, not the app", async () => {
    expect(await openQortalLink('qortal://use-app-page/APP/Q-Shop')).toBe(true);
    vi.runAllTimers();
    // GO shows the app's info through its own event (AppsDesktop).
    expect(events()).toEqual([
      ['open-apps-mode', {}],
      ['openAppPage', { data: { name: 'Q-Shop', service: 'APP' } }],
    ]);
  });

  it("opens a group's link through GO's group handlers", async () => {
    const link = 'qortal://use-group/action-join/groupid-5';
    expect(await openQortalLink(link)).toBe(true);
    expect(openQortalUseGroupLink).toHaveBeenCalledWith(link);
    expect(events()).toEqual([]);
  });

  it("says a group's link came from a Q-App or a widget, when it did", async () => {
    const link = 'qortal://use-group/action-join/groupid-5';
    expect(await openQortalLink(link, { fromApp: true })).toBe(true);
    expect(openQortalUseGroupLink).toHaveBeenCalledWith(link, {
      fromApp: true,
    });
  });

  it("says so when a group's link couldn't open", async () => {
    vi.mocked(openQortalUseGroupLink).mockRejectedValueOnce(new Error('no'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(
      await openQortalLink('qortal://use-group/action-join/groupid-5')
    ).toBe(false);
  });

  it('opens nothing for what is no qortal:// link', async () => {
    expect(await openQortalLink('just words')).toBe(false);
    expect(await openQortalLink('qortal://use-embed/POLL?name=x')).toBe(false);
    expect(
      await openQortalLink('qortal://APP/Q-Wallets/../../render/APP/Evil')
    ).toBe(false);
    expect(await openQortalLink('qortal://use-app-page/APP/..')).toBe(false);
    vi.runAllTimers();
    expect(events()).toEqual([]);
  });
});

describe('openQortalLink, given a link with only a name', () => {
  const store = getDefaultStore();
  let node: NameTestNode;
  beforeEach(() => {
    node = stubNameNode();
    store.set(userInfoAtom, { address: 'Qme' } as never);
  });
  afterEach(() => {
    store.set(availableQappsAtom, []);
    store.set(appLockedAtom, false);
    vi.unstubAllGlobals();
  });
  const opened = () =>
    events()
      .filter(([name]) => name === 'addTab')
      .map(([, { data }]) => `${data.service} ${data.name}`);

  it("opens the name's app, or else its website", async () => {
    node.register('Torq', 'WEBSITE', 'APP');
    node.register('Only-Site', 'WEBSITE');
    await openQortalLink('qortal://torq');
    await openQortalLink('qortal://only-site');
    expect(opened()).toEqual(['APP Torq', 'WEBSITE Only-Site']);
  });

  it('asks nothing for a name in the library, or a link that names a service', async () => {
    store.set(availableQappsAtom, [{ service: 'APP', name: 'Torq' }] as never);
    await openQortalLink('qortal://torq');
    await openQortalLink('qortal://WEBSITE/Torq');
    expect(opened()).toEqual(['APP Torq', 'WEBSITE Torq']);
    expect(node.asked).toEqual([]);
  });

  it('keeps the page the link is to', async () => {
    node.register('Torq', 'APP');
    await openQortalLink('qortal://torq?post=1');
    expect(events()[0]).toEqual([
      'addTab',
      { data: expect.objectContaining({ service: 'APP', path: '?post=1' }) },
    ]);
  });

  it('never opens the Explorer or a question, but the website as before', async () => {
    node.register('wallet');
    await openQortalLink('qortal://wallet');
    await openQortalLink('qortal://nobody-yet');
    node.instead = { names: 'error', APP: 'error', WEBSITE: 'error' };
    await openQortalLink('qortal://torq');
    expect(opened()).toEqual([
      'WEBSITE wallet',
      'WEBSITE nobody-yet',
      'WEBSITE torq',
    ]);
    expect(events().map(([name]) => name)).not.toContain(
      'openUserLookupDrawer'
    );
  });

  describe('while the node is asked', () => {
    let answer: () => void;
    beforeEach(() => {
      node.register('Torq', 'APP');
      node.answersAfter = new Promise((resolve) => {
        answer = resolve;
      });
    });

    it('opens once when it is clicked twice', async () => {
      const clicks = [
        openQortalLink('qortal://torq'),
        openQortalLink('qortal://torq'),
      ];
      answer();
      await Promise.all(clicks);
      expect(opened()).toEqual(['APP Torq']);
      // And again later.
      await openQortalLink('qortal://torq');
      expect(opened()).toHaveLength(2);
    });

    it.each([
      ['GO is locked', () => store.set(appLockedAtom, true)],
      [
        'the account is changed',
        () => store.set(userInfoAtom, { address: 'Qother' } as never),
      ],
    ])('opens nothing once %s', async (_, happens) => {
      const click = openQortalLink('qortal://torq');
      happens();
      answer();
      await click;
      expect(opened()).toEqual([]);
    });

    it('opens with the login it waited for', async () => {
      store.set(userInfoAtom, null as never);
      const click = openQortalLink('qortal://torq');
      store.set(userInfoAtom, { address: 'Qme' } as never);
      answer();
      await click;
      expect(opened()).toEqual(['APP Torq']);
    });
  });
});

// A notification's link comes from the node, and a Q-App's from its request:
// either can be something other than text.
describe('openQortalLink, given a link that is not text', () => {
  it('opens a link GO has read, as it was read', async () => {
    const link = parseQortalLink('qortal://APP/Q-Mail/inbox?identifier=box');
    expect(await openQortalLink(link)).toBe(true);
    expect(events()[0]).toEqual([
      'addTab',
      {
        data: {
          service: 'APP',
          name: 'Q-Mail',
          identifier: 'box',
          path: 'inbox',
        },
      },
    ]);
  });

  // The top bar and the search hand over the link they read.
  it("opens an app's page and a group's link GO has read", async () => {
    const openPage = vi.fn();
    const page = parseQortalLink('qortal://use-app-page/website/My%20Site');
    expect(await openQortalLink(page, { openPage })).toBe(true);
    expect(openPage).toHaveBeenCalledWith({
      service: 'WEBSITE',
      name: 'My Site',
    });

    const group = parseQortalLink('QORTAL://use-group/action-join/groupid-5');
    expect(await openQortalLink(group)).toBe(true);
    expect(openQortalUseGroupLink).toHaveBeenCalledWith(
      'qortal://use-group/action-join/groupid-5'
    );
    expect(events()).toEqual([]);
  });

  it.each([
    ['an empty object', {}],
    ['a number', 5],
    ['a Q-App or website with no link text', { kind: 'resource' }],
    [
      'a Q-App or website made up field by field',
      { kind: 'resource', service: 'app', name: 7, path: '../x' },
    ],
    ["an app's page made up field by field", { kind: 'page', name: 'Q-Shop' }],
    ["a group's link that is no group link", { kind: 'group', link: 'x' }],
    [
      'a link whose text is a list',
      { kind: 'resource', link: ['qortal://APP/Q-Tube'] },
    ],
    [
      'a link whose text cannot be read as text',
      { kind: 'resource', link: { toString: 0 } },
    ],
  ])('opens nothing for %s', async (_what, input) => {
    expect(await openQortalLink(input as never)).toBe(false);
    expect(events()).toEqual([]);
    expect(openQortalUseGroupLink).not.toHaveBeenCalled();
  });

  it('opens what the link text says, whatever the other fields say', async () => {
    const forged = {
      kind: 'resource',
      link: 'qortal://APP/Q-Tube',
      service: 'WEBSITE',
      name: 'Another',
      path: 'elsewhere',
    };
    expect(await openQortalLink(forged as never)).toBe(true);
    expect(events()[0]).toEqual([
      'addTab',
      {
        data: {
          service: 'APP',
          name: 'Q-Tube',
          identifier: undefined,
          path: '',
        },
      },
    ]);
  });
});

describe('openTextLink', () => {
  it('opens qortal:// links in GO and web links in the browser', async () => {
    await openTextLink('https://example.com');
    expect(openHttpUrlExternally).toHaveBeenCalledWith('https://example.com');

    await openTextLink('qortal://APP/Q-Tube/channel/1?identifier=abc&x=1');
    expect(executeEvent).toHaveBeenCalledWith('addTab', {
      data: {
        service: 'APP',
        name: 'Q-Tube',
        identifier: 'abc',
        path: 'channel/1?x=1',
      },
    });

    vi.mocked(executeEvent).mockClear();
    await openTextLink('qortal://use-group/action-join/groupid-5');
    expect(executeEvent).not.toHaveBeenCalledWith('addTab', expect.anything());
    expect(openHttpUrlExternally).toHaveBeenCalledTimes(1);
  });
});
