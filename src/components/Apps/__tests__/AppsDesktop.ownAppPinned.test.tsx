import { ThemeProvider } from '@mui/material/styles';
import { act, render, screen, waitFor } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { forwardRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The shared i18n instance: AppsDesktop runs in the language chosen here.
import i18n, { ensureLanguageLoaded } from '../../../i18n/i18n';
import { availableQappsAtom } from '../../../atoms/appsAtoms';

const NODE = 'http://127.0.0.1:12391';

vi.mock('../../../App', () => ({ getBaseApiReact: () => NODE }));
vi.mock('../../../atoms/global', async () => {
  const { atom } = await import('jotai');
  return {
    isNewTabWindowAtom: atom(false),
    navigationControllerAtom: atom({}),
    rawWalletAtom: atom(null),
    userInfoAtom: atom({ address: 'Qaddress', name: 'Publisher' }),
  };
});
// The Apps home (tablet and wide layouts) shows what AppsDesktop picked as
// the account's own app and website, which its Pinned row puts first.
vi.mock('../AppsHomeDesktop', () => ({
  AppsHomeDesktop: ({
    availableQapps,
    myApp,
    myWebsite,
  }: {
    availableQapps: { name: string; service: string }[];
    myApp?: { name: string; service: string; metadata?: { title?: string } };
    myWebsite?: {
      name: string;
      service: string;
      metadata?: { title?: string };
    };
  }) => (
    <div data-testid="apps-home">
      <span data-testid="my-app">{myApp?.metadata?.title ?? ''}</span>
      <span data-testid="my-website">{myWebsite?.metadata?.title ?? ''}</span>
      <span data-testid="library">
        {availableQapps.map((app) => `${app.service}:${app.name}`).join(',')}
      </span>
    </div>
  ),
}));
vi.mock('../AppsDevModeHome', () => ({ AppsDevModeHome: () => null }));
vi.mock('../AppInfo', () => ({ AppInfo: () => null }));
vi.mock('../AppPublish', () => ({ AppPublish: () => null }));
vi.mock('../AppsLibraryDesktop', () => ({ AppsLibraryDesktop: () => null }));
vi.mock('../AppsCategoryDesktop', () => ({ AppsCategoryDesktop: () => null }));
vi.mock('../TabComponent', () => ({ default: () => null }));
vi.mock('../AppViewerContainer', () => ({
  default: forwardRef<HTMLDivElement>((_props, ref) => <div ref={ref} />),
}));
vi.mock('../appNodeStatus', () => ({
  invalidateAppNodeStatuses: vi.fn(),
  resetAppNodeStatuses: vi.fn(),
  watchAppNodeStatus: vi.fn(),
}));
vi.mock('../../../hooks/useAppRatings', () => ({
  RatingsCacheInitializer: () => null,
  useAppRatings: () => ({ refreshRatings: vi.fn() }),
}));
vi.mock('../../../hooks/useHandlePrivateApps', () => ({
  useHandlePrivateApps: () => ({ openApp: vi.fn() }),
}));
vi.mock('../../../qortal/qortal-requests', () => ({
  clearSessionPermissionsByTabId: vi.fn(),
}));
vi.mock('../../Chat/MessageDisplay', () => ({
  extractComponents: vi.fn(() => null),
}));
vi.mock('../../Mobile/mobileOpenTabsSession', () => ({
  loadMobileOpenTabsSession: vi.fn(async () => null),
  saveMobileOpenTabsSession: vi.fn(async () => undefined),
  serializeTabForSession: vi.fn(() => null),
}));
vi.mock('../../Mobile/mobileAppOpenCounts', () => ({
  incrementAppOpenCount: vi.fn((prev) => prev),
  loadAppOpenCounts: vi.fn(async () => ({})),
  saveAppOpenCounts: vi.fn(async () => undefined),
}));

import { lightTheme } from '../../../styles/theme-light';
import { AppsDesktop } from '../AppsDesktop';

const Harness = () => {
  const [mode, setMode] = useState('home');
  const [devMode, setDevMode] = useState('home');
  const [desktopViewMode, setDesktopViewMode] = useState('apps');
  return (
    <ThemeProvider theme={lightTheme}>
      <AppsDesktop
        desktopViewMode={desktopViewMode}
        devMode={devMode}
        mode={mode}
        setDesktopViewMode={setDesktopViewMode}
        setDevMode={setDevMode}
        setMode={setMode}
        show
      />
    </ThemeProvider>
  );
};

// What the node's search answers for service=APP and service=WEBSITE. The
// account's app was just updated, so Core's search cache lists it with the
// identifier "default"; Q-Mail also has a resource under an identifier of its
// own, which is not an app of the library.
const SEARCH = {
  APP: [
    { name: 'Q-Tube', service: 'APP', metadata: { title: 'Q-Tube' } },
    { name: 'Q-Mail', service: 'APP', metadata: { title: 'Q-Mail' } },
    {
      name: 'Q-Mail',
      service: 'APP',
      identifier: 'attachment',
      metadata: { title: 'Q-Mail attachment' },
    },
    {
      name: 'Publisher',
      service: 'APP',
      identifier: 'default',
      metadata: { title: 'Publisher App' },
    },
  ],
  WEBSITE: [
    {
      name: 'Publisher',
      service: 'WEBSITE',
      metadata: { title: 'Publisher Website' },
    },
  ],
};

/** The account's app once Core's cache has been refilled: no identifier. */
const REFILLED = {
  APP: [
    SEARCH.APP[0],
    SEARCH.APP[1],
    { name: 'Publisher', service: 'APP', metadata: { title: 'Publisher App' } },
  ],
  WEBSITE: SEARCH.WEBSITE,
};

let search: typeof SEARCH = SEARCH;
let store: ReturnType<typeof createStore>;

const renderApps = async () => {
  store = createStore();
  render(
    <Provider store={store}>
      <Harness />
    </Provider>
  );
  await act(async () => {});
};

beforeEach(() => {
  search = SEARCH;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const service = new URL(url).searchParams.get('service');
      if (
        url.includes('/arbitrary/resources/search') &&
        (service === 'APP' || service === 'WEBSITE')
      ) {
        return { ok: true, json: async () => search[service] };
      }
      return { ok: false, json: async () => [] };
    })
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});

afterEach(async () => {
  vi.unstubAllGlobals();
  await act(async () => {
    await i18n.changeLanguage('en');
  });
});

describe('the library on the Apps home', () => {
  it('lists an app Core reports with the identifier "default", without it', async () => {
    await renderApps();
    await waitFor(() =>
      expect(screen.getByTestId('library').textContent).toBe(
        'APP:Q-Tube,APP:Q-Mail,APP:Publisher,WEBSITE:Publisher'
      )
    );
    // The phone launcher and the top-bar search read the same list.
    const shared = store.get(availableQappsAtom);
    expect(shared.map((app) => `${app.service}:${app.name}`)).toEqual([
      'APP:Q-Tube',
      'APP:Q-Mail',
      'APP:Publisher',
      'WEBSITE:Publisher',
    ]);
    // Opened from here, it is the name's own app, not /render/...?identifier=default.
    expect(shared.some((app) => 'identifier' in app)).toBe(false);
    // And the account's own fresh publish is pinned first.
    expect(screen.getByTestId('my-app').textContent).toBe('Publisher App');
  });
});

// A service is APP or WEBSITE whatever GO's language is; the Apps home finds
// the account's own app and website by it.
describe('the account’s own app and website on the Apps home', () => {
  it.each(['en', 'es', 'de', 'ja'])(
    'are found with GO in %s',
    async (language) => {
      search = REFILLED;
      await ensureLanguageLoaded(language);
      await act(async () => {
        await i18n.changeLanguage(language);
      });
      // The language's own words for app and website are there to compare.
      expect(i18n.hasResourceBundle(language, 'core')).toBe(true);
      await renderApps();
      await waitFor(() =>
        expect(screen.getByTestId('my-app').textContent).toBe('Publisher App')
      );
      expect(screen.getByTestId('my-website').textContent).toBe(
        'Publisher Website'
      );
    }
  );
});
