import { render } from '@testing-library/react';
import { createRef } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { QappPressReport } from './qappPressFrame';

// A link pressed in a Q-App or website, from the page's address on the node
// through "Copy link" and "Open link in new tab" to the address the new tab
// loads: GO's own reader and opener and the tab's viewer, nothing else stubbed
// between them.

const NODE = 'https://ext-node.qortal.link';

const mocks = vi.hoisted(() => ({ executeEvent: vi.fn() }));

vi.mock('../../../App', () => ({ getBaseApiReact: () => NODE }));
vi.mock('../../../utils/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/events')>()),
  executeEvent: mocks.executeEvent,
}));
vi.mock('react-frame-component', () => ({
  useFrame: () => ({ window }),
}));
vi.mock('../../../hooks/useQortalMessageListener', () => ({
  useQortalMessageListener: () => ({
    changeCurrentIndex: vi.fn(),
    history: { currentIndex: -1, customQDNHistoryPaths: [] },
    path: '',
    resetHistory: vi.fn(),
  }),
}));
vi.mock('../../Theme/ThemeContext', () => ({
  useThemeContext: () => ({ themeMode: 'dark' }),
}));
vi.mock('../../Desktop/CustomTitleBar', () => ({ appHeighOffsetPx: '0px' }));
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'en' }, t: (k: string) => k }),
}));
vi.mock('../../../atoms/global', async () => {
  const { atom } = await import('jotai');
  return {
    infoSnackGlobalAtom: atom(null),
    openSnackGlobalAtom: atom(false),
  };
});

import { AppViewer } from '../AppViewer';
import { runQAppMenuAction } from './qappMenuActions';

type Tab = {
  service: string;
  name: string;
  identifier?: string;
  path?: string;
};

/** The address GO's viewer loads a tab at. */
const tabAddress = (tab: Tab): string => {
  const ref = createRef<HTMLIFrameElement>();
  const view = render(
    <AppViewer
      app={{ tabId: `t-${Math.random()}`, ...tab }}
      hide={false}
      isDevMode={false}
      ref={ref}
    />
  );
  const src = ref.current?.getAttribute('src') ?? '';
  view.unmount();
  return src;
};

/** The menu for a press on a link: the page reports it as a.href does. */
const pressOn = (href: string, pageAddress: string) => {
  const report: QappPressReport = {
    x: 10,
    y: 20,
    link: new URL(href, pageAddress).href,
    download: null,
    picture: null,
    video: null,
    audio: null,
    name: null,
    selection: '',
  };
  return {
    menuId: 'menu-1',
    report,
    app: { nodeOrigin: NODE, appName: 'Pressed', service: 'WEBSITE' },
  };
};

let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
});

afterEach(() => {
  vi.clearAllMocks();
});

/** What "Copy link" copied and the tab "Open link in new tab" opened. */
const copyAndOpen = async (href: string, pageAddress: string) => {
  const menu = pressOn(href, pageAddress);
  await runQAppMenuAction('copyLink', menu);
  await runQAppMenuAction('openLink', menu);
  const added = mocks.executeEvent.mock.calls.find(
    ([name]) => name === 'addTab'
  );
  const tab = (added?.[1] as { data: Tab } | undefined)?.data;
  return {
    copied: writeText.mock.calls[0]?.[0],
    tab,
    opens: tab ? tabAddress(tab) : null,
  };
};

describe('a link pressed in a page opens where it points', () => {
  it('opens a hash route of a website at that route (the address Core serves)', async () => {
    const page = `${NODE}/render/WEBSITE/Powered-By-Qortal/?theme=dark&lang=en&identifier=`;
    const { copied, tab, opens } = await copyAndOpen('#/threads', page);
    expect(tab).toEqual({
      service: 'WEBSITE',
      name: 'Powered-By-Qortal',
      identifier: undefined,
      path: '#/threads',
    });
    expect(opens).toBe(
      `${NODE}/render/WEBSITE/Powered-By-Qortal/?theme=dark&lang=en&identifier=#/threads`
    );
    const url = new URL(opens as string);
    expect(url.pathname).toBe('/render/WEBSITE/Powered-By-Qortal/');
    expect(url.searchParams.get('identifier')).toBe('');
    expect(url.hash).toBe('#/threads');
    expect(copied).toBe('qortal://WEBSITE/Powered-By-Qortal/#/threads');
  });

  it('opens a hash route from the address GO first loads', async () => {
    const page = tabAddress({ service: 'WEBSITE', name: 'Powered-By-Qortal' });
    expect(page).toBe(
      `${NODE}/render/WEBSITE/Powered-By-Qortal?theme=dark&lang=en&identifier=`
    );
    const { copied, opens } = await copyAndOpen('#/threads', page);
    expect(copied).toBe('qortal://WEBSITE/Powered-By-Qortal#/threads');
    expect(opens).toBe(
      `${NODE}/render/WEBSITE/Powered-By-Qortal/?theme=dark&lang=en&identifier=#/threads`
    );
  });

  it('opens a page of the site', async () => {
    const page = tabAddress({ service: 'APP', name: 'Q-Blog', path: 'post/1' });
    const { copied, tab, opens } = await copyAndOpen(
      '/render/APP/Q-Blog/post/2',
      page
    );
    expect(copied).toBe('qortal://APP/Q-Blog/post/2');
    expect(tab).toMatchObject({ name: 'Q-Blog', path: 'post/2' });
    expect(opens).toBe(
      `${NODE}/render/APP/Q-Blog/post/2?theme=dark&lang=en&identifier=`
    );
  });

  it("opens a page with the page's own query", async () => {
    const page = tabAddress({ service: 'APP', name: 'Q-Blog', path: 'post/1' });
    const { copied, tab, opens } = await copyAndOpen('?page=2', page);
    expect(copied).toBe('qortal://APP/Q-Blog/post/1?page=2');
    expect(tab).toMatchObject({ path: 'post/1?page=2' });
    expect(opens).toBe(
      `${NODE}/render/APP/Q-Blog/post/1?page=2&theme=dark&lang=en&identifier=`
    );
  });

  it("keeps a link's own lang, as a site's language switch has it", async () => {
    const page = `${NODE}/render/WEBSITE/Site/?theme=dark&lang=en&identifier=`;
    const { copied, tab, opens } = await copyAndOpen('?lang=de', page);
    expect(copied).toBe('qortal://WEBSITE/Site/?lang=de');
    expect(tab).toMatchObject({ identifier: undefined, path: '?lang=de' });
    expect(opens).toBe(
      `${NODE}/render/WEBSITE/Site/?lang=de&theme=dark&lang=en&identifier=`
    );
    expect(new URL(opens as string).searchParams.get('lang')).toBe('de');
  });

  it("keeps a link's own time on a page of the app", async () => {
    const page = `${NODE}/render/APP/Q-Tube/video/abc?theme=dark&lang=en&identifier=`;
    const { copied, tab, opens } = await copyAndOpen('?time=90', page);
    expect(copied).toBe('qortal://APP/Q-Tube/video/abc?time=90');
    expect(tab).toMatchObject({ path: 'video/abc?time=90' });
    expect(opens).toBe(
      `${NODE}/render/APP/Q-Tube/video/abc?time=90&theme=dark&lang=en&identifier=`
    );
  });

  it("keeps a hash route's own query in the route", async () => {
    const page = `${NODE}/render/WEBSITE/Site/?theme=dark&lang=en&identifier=`;
    const { copied, tab, opens } = await copyAndOpen('#/search?q=qort', page);
    expect(copied).toBe('qortal://WEBSITE/Site/#/search?q=qort');
    expect(tab).toMatchObject({ identifier: undefined });
    expect(new URL(opens as string).hash).toBe('#/search?q=qort');
  });

  it("keeps a hash route's own identifier in the route", async () => {
    const page = `${NODE}/render/APP/Q-Blog/?theme=dark&lang=en&identifier=`;
    const { copied, tab, opens } = await copyAndOpen(
      '#/post?identifier=abc',
      page
    );
    expect(copied).toBe('qortal://APP/Q-Blog/?#/post?identifier=abc');
    expect(tab).toEqual({
      service: 'APP',
      name: 'Q-Blog',
      identifier: undefined,
      path: '#/post?identifier=abc',
    });
    expect(opens).toBe(
      `${NODE}/render/APP/Q-Blog/?theme=dark&lang=en&identifier=#/post?identifier=abc`
    );
    // The same resource the link opens in the page itself.
    const inPage = new URL('#/post?identifier=abc', page);
    expect(new URL(opens as string).searchParams.get('identifier')).toBe(
      inPage.searchParams.get('identifier')
    );
  });

  it("opens the page's own query and a fragment of it", async () => {
    const page = tabAddress({
      service: 'APP',
      name: 'Q-Blog',
      path: 'search?q=qort',
    });
    expect(page).toBe(
      `${NODE}/render/APP/Q-Blog/search?q=qort&theme=dark&lang=en&identifier=`
    );
    const { copied, tab, opens } = await copyAndOpen('#results', page);
    expect(copied).toBe('qortal://APP/Q-Blog/search?q=qort#results');
    expect(tab).toEqual({
      service: 'APP',
      name: 'Q-Blog',
      identifier: undefined,
      path: 'search?q=qort#results',
    });
    expect(opens).toBe(
      `${NODE}/render/APP/Q-Blog/search?q=qort&theme=dark&lang=en&identifier=#results`
    );
  });

  it('opens an older qortal:// link at its resource and page', async () => {
    // GO 0.0.21 and Hub 3.1 put the identifier after the fragment.
    const link = 'qortal://APP/Q-Blog/page?q=1#top&identifier=v1';
    const page = `${NODE}/render/APP/Q-Chat-Page/?theme=dark&lang=en&identifier=`;
    const { copied, tab, opens } = await copyAndOpen(link, page);
    expect(copied).toBe(link);
    expect(tab).toEqual({
      service: 'APP',
      name: 'Q-Blog',
      identifier: 'v1',
      path: 'page?q=1#top',
    });
    expect(opens).toBe(
      `${NODE}/render/APP/Q-Blog/page?q=1&theme=dark&lang=en&identifier=v1#top`
    );
  });

  it('opens a hash route of a website with a real identifier', async () => {
    const page = `${NODE}/render/WEBSITE/Site/?theme=dark&lang=en&identifier=blog-2`;
    expect(
      tabAddress({ service: 'WEBSITE', name: 'Site', identifier: 'blog-2' })
    ).toBe(`${NODE}/render/WEBSITE/Site?theme=dark&lang=en&identifier=blog-2`);
    const { copied, tab, opens } = await copyAndOpen('#/threads', page);
    expect(copied).toBe('qortal://WEBSITE/Site/?identifier=blog-2#/threads');
    expect(tab).toEqual({
      service: 'WEBSITE',
      name: 'Site',
      identifier: 'blog-2',
      path: '#/threads',
    });
    expect(opens).toBe(
      `${NODE}/render/WEBSITE/Site/?theme=dark&lang=en&identifier=blog-2#/threads`
    );
  });
});
