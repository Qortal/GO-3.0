import { act, render } from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { createRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const NODE = 'http://127.0.0.1:12391';

// The page Core reported last and the tab's history, as
// useQortalMessageListener keeps them.
const reported = vi.hoisted(() => ({
  path: '',
  history: { currentIndex: -1, customQDNHistoryPaths: [] as string[] },
}));

vi.mock('../../../App', () => ({ getBaseApiReact: () => NODE }));
vi.mock('react-frame-component', () => ({
  useFrame: () => ({ window }),
}));
vi.mock('../../../hooks/useQortalMessageListener', () => ({
  useQortalMessageListener: () => ({
    changeCurrentIndex: vi.fn(),
    history: reported.history,
    path: reported.path,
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

import {
  infoSnackGlobalAtom,
  openSnackGlobalAtom,
} from '../../../atoms/global';
import { AppViewer } from '../AppViewer';

const store = getDefaultStore();
const INVALID_LINK = 'auth:message.error.invalid_qortal_link';

beforeEach(() => {
  reported.path = '';
  reported.history = { currentIndex: -1, customQDNHistoryPaths: [] };
});

const renderViewer = (app: Record<string, unknown>, isDevMode = false) => {
  const ref = createRef<HTMLIFrameElement>();
  const view = render(
    <AppViewer
      app={{ tabId: 't1', ...app }}
      hide={false}
      isDevMode={isDevMode}
      ref={ref}
    />
  );
  return { ...view, iframe: () => ref.current as HTMLIFrameElement };
};

// Audit GO-21: AppViewer is where every tab becomes a node /render URL.
describe('AppViewer render URL', () => {
  beforeEach(() => {
    store.set(infoSnackGlobalAtom, null);
    store.set(openSnackGlobalAtom, false);
  });

  it('loads an ordinary app exactly as before', () => {
    const { iframe } = renderViewer({
      service: 'APP',
      name: 'Q-Tube',
      path: 'video/abc',
    });
    expect(iframe().getAttribute('src')).toBe(
      `${NODE}/render/APP/Q-Tube/video/abc?theme=dark&lang=en&identifier=`
    );
    expect(store.get(openSnackGlobalAtom)).toBe(false);
  });

  it('encodes the name and the identifier', () => {
    const { iframe } = renderViewer({
      service: 'APP',
      name: 'Q Tube',
      identifier: 'a&b',
    });
    expect(iframe().getAttribute('src')).toBe(
      `${NODE}/render/APP/Q%20Tube?theme=dark&lang=en&identifier=a%26b`
    );
  });

  it.each([
    '../../../render/APP/Evil',
    '..\\..\\..\\render\\APP/Evil',
    '%2e%2e/%2e%2e/%2e%2e/render/APP/Evil',
    '..;/..;/render/APP/Evil',
    '%c0%ae%c0%ae/render/APP/Evil',
    '%252e%252e/%252e%252e/render/APP/Evil',
  ])('does not load another app through the path %j', (path) => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { iframe } = renderViewer({
      service: 'APP',
      name: 'Q-Wallets',
      path,
    });
    expect(iframe().getAttribute('src') || '').not.toContain('/render/');
    expect(store.get(openSnackGlobalAtom)).toBe(true);
    expect(store.get(infoSnackGlobalAtom)).toEqual({
      type: 'error',
      message: INVALID_LINK,
    });
    warn.mockRestore();
  });

  it('does not load anything for a dot-segment name', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { iframe } = renderViewer({ service: 'APP', name: '..', path: 'x' });
    expect(iframe().getAttribute('src') || '').toBe('');
    expect(store.get(openSnackGlobalAtom)).toBe(true);
    expect(store.get(infoSnackGlobalAtom)).toMatchObject({
      message: INVALID_LINK,
    });
    warn.mockRestore();
  });

  it('refuses a traversal path when falling back from NAVIGATE_TO_PATH', async () => {
    vi.useFakeTimers();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { iframe } = renderViewer({ service: 'APP', name: 'Q-Wallets' });
    const before = iframe().getAttribute('src');
    const post = vi.spyOn(
      iframe().contentWindow as Window,
      'postMessage'
    ) as unknown as ReturnType<typeof vi.fn>;
    act(() => {
      document.dispatchEvent(
        new CustomEvent('navigateToPath-t1', {
          detail: { path: '../../render/APP/Evil' },
        })
      );
    });
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(iframe().getAttribute('src')).toBe(before);
    expect(post).not.toHaveBeenCalled();
    warn.mockRestore();
    vi.useRealTimers();
  });

  it('still navigates an open app to an ordinary path', async () => {
    vi.useFakeTimers();
    const { iframe } = renderViewer({ service: 'APP', name: 'Q-Tube' });
    const post = vi.spyOn(
      iframe().contentWindow as Window,
      'postMessage'
    ) as unknown as ReturnType<typeof vi.fn>;
    act(() => {
      document.dispatchEvent(
        new CustomEvent('navigateToPath-t1', {
          detail: { path: 'video/abc' },
        })
      );
    });
    expect(post).toHaveBeenCalledWith(
      { action: 'NAVIGATE_TO_PATH', path: 'video/abc', requestedHandler: 'UI' },
      NODE
    );
    await act(async () => {
      vi.advanceTimersByTime(300);
    });
    expect(iframe().getAttribute('src')).toMatch(
      new RegExp(`^${NODE}/render/APP/Q-Tube/video/abc\\?theme=dark&lang=en`)
    );
    vi.useRealTimers();
  });
});

// GO's parameters (theme, lang, identifier, ...) go after a page's own query
// and before its fragment, so the app gets them and its route stays whole.
describe("AppViewer keeps a page's own query and fragment", () => {
  const owner = { name: 'Q-Blog', service: 'APP' };
  const source = (iframe: () => HTMLIFrameElement) =>
    new URL(iframe().getAttribute('src') ?? '');
  const fire = (name: string, detail: Record<string, unknown>) =>
    document.dispatchEvent(new CustomEvent(name, { detail }));

  it("puts GO's parameters before a page's fragment when it first loads", () => {
    const { iframe } = renderViewer({ ...owner, path: 'page#top' });
    expect(iframe().getAttribute('src')).toBe(
      `${NODE}/render/APP/Q-Blog/page?theme=dark&lang=en&identifier=#top`
    );
    const url = source(iframe);
    expect(url.pathname).toBe('/render/APP/Q-Blog/page');
    expect(url.searchParams.get('theme')).toBe('dark');
    expect(url.searchParams.get('lang')).toBe('en');
    expect(url.hash).toBe('#top');
  });

  it("adds them after a first page's own query", () => {
    const { iframe } = renderViewer({ ...owner, path: 'search?q=a' });
    expect(iframe().getAttribute('src')).toBe(
      `${NODE}/render/APP/Q-Blog/search?q=a&theme=dark&lang=en&identifier=`
    );
  });

  it("adds GO's parameters after them when navigation falls back to loading the page", async () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(1_800_000_000_000));
      const { iframe } = renderViewer({ ...owner, identifier: 'beta' });
      // The app never answers NAVIGATE_TO_PATH, so GO loads the page itself.
      act(() => {
        fire('navigateToPath-t1', { path: 'search?q=hello#top' });
      });
      await act(async () => {
        vi.advanceTimersByTime(300);
      });

      const url = source(iframe);
      expect(url.pathname).toBe('/render/APP/Q-Blog/search');
      expect(url.searchParams.get('q')).toBe('hello');
      expect(url.searchParams.get('theme')).toBe('dark');
      expect(url.searchParams.get('lang')).toBe('en');
      expect(url.searchParams.get('identifier')).toBe('beta');
      expect(url.searchParams.get('isManualNavigation')).toBe('false');
      // The time itself, not its milliseconds within the second.
      expect(Number(url.searchParams.get('time'))).toBeGreaterThanOrEqual(
        1_800_000_000_000
      );
      expect(url.hash).toBe('#top');
    } finally {
      vi.useRealTimers();
    }
  });

  // Once the app has moved, Core reports a page as its path and fragment, so
  // a hash router's route and query are in the fragment. (The first page a
  // tab opens on is reported without its fragment or query.)
  it.each([
    {
      page: '/#/search?q=a',
      pathname: '/render/APP/Q-Blog/',
      hash: '#/search?q=a',
    },
    {
      page: '/page#top',
      pathname: '/render/APP/Q-Blog/page',
      hash: '#top',
    },
  ])(
    "puts GO's parameters before the fragment of $page when the tab is refreshed after the app moved there",
    ({ page, pathname, hash }) => {
      reported.path = page;
      const { iframe } = renderViewer({ ...owner, identifier: 'beta' });
      expect(iframe().getAttribute('src')).not.toContain('time=');

      act(() => {
        fire('refreshApp', { tabId: 't1' });
      });

      const url = source(iframe);
      expect(url.pathname).toBe(pathname);
      expect(url.searchParams.get('theme')).toBe('dark');
      expect(url.searchParams.get('lang')).toBe('en');
      expect(url.searchParams.get('identifier')).toBe('beta');
      expect(url.searchParams.get('time')).toMatch(/^\d+$/);
      expect(url.searchParams.get('q')).toBeNull();
      expect(url.hash).toBe(hash);
    }
  );

  it('sends no "null" identifier when the tab is refreshed', () => {
    reported.path = '/page';
    const { iframe } = renderViewer({ ...owner, identifier: 'null' });
    act(() => {
      fire('refreshApp', { tabId: 't1' });
    });
    const url = source(iframe);
    expect(url.pathname).toBe('/render/APP/Q-Blog/page');
    expect(url.searchParams.get('identifier')).toBe('');
    expect(url.searchParams.get('time')).toMatch(/^\d+$/);
  });

  it('gives every Refresh a new address, also exactly a second later', () => {
    vi.useFakeTimers();
    try {
      vi.setSystemTime(new Date(1_800_000_000_123));
      reported.path = '/page';
      const { iframe } = renderViewer(owner);
      act(() => {
        fire('refreshApp', { tabId: 't1' });
      });
      const first = iframe().getAttribute('src');
      // The same milliseconds within the second: an equal address would not
      // reload the page.
      vi.setSystemTime(new Date(1_800_000_001_123));
      act(() => {
        fire('refreshApp', { tabId: 't1' });
      });
      expect(iframe().getAttribute('src')).not.toBe(first);
      expect(source(iframe).pathname).toBe('/render/APP/Q-Blog/page');
    } finally {
      vi.useRealTimers();
    }
  });

  it("puts GO's parameters before the fragment of the page Back falls back to", async () => {
    vi.useFakeTimers();
    try {
      reported.history = {
        currentIndex: 1,
        customQDNHistoryPaths: ['/#/a?x=1', '/#/b'],
      };
      vi.setSystemTime(new Date(1_800_000_000_000));
      const { iframe } = renderViewer({ ...owner, identifier: 'beta' });
      const post = vi.spyOn(
        iframe().contentWindow as Window,
        'postMessage'
      ) as unknown as ReturnType<typeof vi.fn>;
      // The app never answers NAVIGATE_TO_PATH, so GO loads the page itself.
      act(() => {
        fire('navigateBackApp-t1', {});
      });
      expect(post).toHaveBeenCalledWith(
        {
          action: 'NAVIGATE_TO_PATH',
          path: '/#/a?x=1',
          requestedHandler: 'UI',
        },
        NODE
      );
      await act(async () => {
        vi.advanceTimersByTime(300);
      });

      const url = source(iframe);
      expect(url.pathname).toBe('/render/APP/Q-Blog/');
      expect(url.searchParams.get('theme')).toBe('dark');
      expect(url.searchParams.get('lang')).toBe('en');
      expect(url.searchParams.get('identifier')).toBe('beta');
      expect(url.searchParams.get('isManualNavigation')).toBe('false');
      // The time itself, not its milliseconds within the second.
      expect(Number(url.searchParams.get('time'))).toBeGreaterThanOrEqual(
        1_800_000_000_000
      );
      expect(url.searchParams.get('x')).toBeNull();
      expect(url.hash).toBe('#/a?x=1');
    } finally {
      vi.useRealTimers();
    }
  });
});

// A private app or a Dev Mode app is shown at its own address (app.url), not
// at /render/<service>/<name>. When it does not move to a page itself, GO
// loads no other address for it.
describe('AppViewer keeps a private or Dev Mode app at its own address', () => {
  const PREVIEW = `${NODE}/render/hash/abc`;
  const privateApp = {
    service: 'APP',
    name: 'Q-Blog',
    identifier: 'priv',
    isPreview: true,
    url: PREVIEW,
  };
  // A Dev Mode tab has no service (AppsDesktop's isLocalDevTab).
  const devApp = { isPreview: true, url: `${PREVIEW}?secret=s` };
  const DEV_SERVER = 'http://127.0.0.1:5173';
  const cases = [
    {
      kind: 'a private app',
      app: privateApp,
      isDevMode: false,
      shown: `${PREVIEW}?theme=dark&lang=en`,
      origin: NODE,
    },
    {
      kind: 'a Dev Mode app',
      app: devApp,
      isDevMode: true,
      shown: `${PREVIEW}?secret=s&theme=dark&lang=en`,
      origin: NODE,
    },
    {
      kind: 'a Dev Mode app on its own server',
      app: { isPreview: false, url: `${DEV_SERVER}/` },
      isDevMode: true,
      shown: `${DEV_SERVER}/?theme=dark&lang=en`,
      origin: DEV_SERVER,
    },
  ];
  const fire = (name: string, detail: Record<string, unknown>) =>
    document.dispatchEvent(new CustomEvent(name, { detail }));

  beforeEach(() => {
    store.set(infoSnackGlobalAtom, null);
    store.set(openSnackGlobalAtom, false);
  });

  it.each(cases)(
    'stays on the page it shows when $kind does not answer Back',
    async ({ app, isDevMode, shown, origin }) => {
      vi.useFakeTimers();
      try {
        reported.history = {
          currentIndex: 1,
          customQDNHistoryPaths: ['/a', '/b'],
        };
        const { iframe } = renderViewer(app, isDevMode);
        expect(iframe().getAttribute('src')).toBe(shown);
        const post = vi.spyOn(
          iframe().contentWindow as Window,
          'postMessage'
        ) as unknown as ReturnType<typeof vi.fn>;
        act(() => {
          fire('navigateBackApp-t1', {});
        });
        // The app is still asked to go back itself.
        expect(post).toHaveBeenCalledWith(
          { action: 'NAVIGATE_TO_PATH', path: '/a', requestedHandler: 'UI' },
          origin
        );
        await act(async () => {
          vi.advanceTimersByTime(300);
        });
        expect(iframe().getAttribute('src')).toBe(shown);
        expect(store.get(openSnackGlobalAtom)).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it.each(cases)(
    'stays on the page it shows when $kind does not answer a page link',
    async ({ app, isDevMode, shown, origin }) => {
      vi.useFakeTimers();
      try {
        const { iframe } = renderViewer(app, isDevMode);
        const post = vi.spyOn(
          iframe().contentWindow as Window,
          'postMessage'
        ) as unknown as ReturnType<typeof vi.fn>;
        act(() => {
          fire('navigateToPath-t1', { path: 'page#top' });
        });
        expect(post).toHaveBeenCalledWith(
          {
            action: 'NAVIGATE_TO_PATH',
            path: 'page#top',
            requestedHandler: 'UI',
          },
          origin
        );
        await act(async () => {
          vi.advanceTimersByTime(300);
        });
        expect(iframe().getAttribute('src')).toBe(shown);
        expect(store.get(openSnackGlobalAtom)).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    }
  );

  // A hash router's route is only in the fragment: no file is needed for it,
  // so the tab's own address with that fragment shows it.
  it.each(cases)(
    'loads a fragment route at its own address when $kind does not answer Back',
    async ({ app, isDevMode, origin }) => {
      vi.useFakeTimers();
      try {
        vi.setSystemTime(new Date(1_800_000_000_000));
        reported.history = {
          currentIndex: 1,
          customQDNHistoryPaths: ['/#/a?x=1', '/#/b'],
        };
        const { iframe } = renderViewer(app, isDevMode);
        const post = vi.spyOn(
          iframe().contentWindow as Window,
          'postMessage'
        ) as unknown as ReturnType<typeof vi.fn>;
        act(() => {
          fire('navigateBackApp-t1', {});
        });
        expect(post).toHaveBeenCalledWith(
          {
            action: 'NAVIGATE_TO_PATH',
            path: '/#/a?x=1',
            requestedHandler: 'UI',
          },
          origin
        );
        await act(async () => {
          vi.advanceTimersByTime(300);
        });

        const own = new URL(app.url);
        const url = new URL(iframe().getAttribute('src') as string);
        expect(url.origin).toBe(own.origin);
        expect(url.pathname).toBe(own.pathname);
        // A private or Dev Mode app's own query (its secret) stays.
        for (const [key, value] of own.searchParams) {
          expect(url.searchParams.get(key)).toBe(value);
        }
        expect(url.searchParams.get('theme')).toBe('dark');
        expect(url.searchParams.get('lang')).toBe('en');
        expect(url.searchParams.get('isManualNavigation')).toBe('false');
        expect(Number(url.searchParams.get('time'))).toBeGreaterThanOrEqual(
          1_800_000_000_000
        );
        expect(url.hash).toBe('#/a?x=1');
        expect(store.get(openSnackGlobalAtom)).toBe(false);
      } finally {
        vi.useRealTimers();
      }
    }
  );

  it.each(cases)(
    'loads a fragment route at its own address when $kind does not answer a link to it',
    async ({ app, isDevMode }) => {
      vi.useFakeTimers();
      try {
        const { iframe } = renderViewer(app, isDevMode);
        act(() => {
          fire('navigateToPath-t1', { path: '#/search?q=a' });
        });
        await act(async () => {
          vi.advanceTimersByTime(300);
        });

        const own = new URL(app.url);
        const url = new URL(iframe().getAttribute('src') as string);
        expect(`${url.origin}${url.pathname}`).toBe(
          `${own.origin}${own.pathname}`
        );
        expect(url.searchParams.get('theme')).toBe('dark');
        expect(url.hash).toBe('#/search?q=a');
      } finally {
        vi.useRealTimers();
      }
    }
  );
});
