import { ThemeProvider } from '@mui/material/styles';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { forwardRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const NODE = 'http://127.0.0.1:12391';

vi.mock('../../../App', () => ({ getBaseApiReact: () => NODE }));
vi.mock('../../../atoms/global', async () => {
  const { atom } = await import('jotai');
  return {
    isNewTabWindowAtom: atom(false),
    navigationControllerAtom: atom({}),
    rawWalletAtom: atom(null),
    userInfoAtom: atom(null),
  };
});
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ i18n: { language: 'en' }, t: (k: string) => k }),
}));
vi.mock('../AppsHomeDesktop', () => ({ AppsHomeDesktop: () => null }));
vi.mock('../AppsDevModeHome', () => ({ AppsDevModeHome: () => null }));
// GO's app info, as it is drawn for the app it is given.
vi.mock('../AppInfo', () => ({
  AppInfo: ({ app }: { app: Record<string, any> }) => (
    <div
      data-testid="app-info"
      data-name={String(app?.name)}
      data-service={String(app?.service)}
      data-title={String(app?.metadata?.title ?? '')}
    />
  ),
}));
vi.mock('../AppPublish', () => ({ AppPublish: () => null }));
vi.mock('../AppsLibraryDesktop', () => ({ AppsLibraryDesktop: () => null }));
vi.mock('../AppsCategoryDesktop', () => ({ AppsCategoryDesktop: () => null }));
vi.mock('../TabComponent', () => ({ default: () => null }));
vi.mock('../AppViewerContainer', () => ({
  default: forwardRef<HTMLDivElement, { app: Record<string, unknown> }>(
    ({ app }, ref) => (
      <div data-testid="app-viewer" data-name={String(app?.name)} ref={ref} />
    )
  ),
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
vi.mock('../../Snackbar/Snackbar', () => ({ CustomizedSnackbars: () => null }));

import { lightTheme } from '../../../styles/theme-light';
import { openQortalLink } from '../../../utils/qortalLink/openQortalLink';
import { AppsDesktop } from '../AppsDesktop';

/** The library: one app GO lists. */
const LIBRARY = [
  {
    name: 'Q-Blog',
    service: 'APP',
    identifier: 'default',
    metadata: { title: 'Q-Blog from the library' },
  },
];

/** What the node answers for one app's listing (useAppListing). */
let listings: Record<string, { ok: boolean; body: unknown }> = {};

const listingRequests = () =>
  vi
    .mocked(global.fetch)
    .mock.calls.map(([url]) => String(url))
    .filter((url) => url.includes('exactmatchnames=true'));

const Harness = () => {
  const [mode, setMode] = useState('home');
  const [devMode, setDevMode] = useState('home');
  const [desktopViewMode, setDesktopViewMode] = useState('apps');
  return (
    <ThemeProvider theme={lightTheme}>
      <div data-testid="mode">{mode}</div>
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

/** A page link opened from anywhere in GO, as chat or a deep link opens it. */
const openPageLink = async (link: string) => {
  await act(async () => {
    expect(await openQortalLink(link)).toBe(true);
    // openAppPage sends the page a moment after the apps view.
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
};

const appInfo = () => screen.queryByTestId('app-info');

/** GO's phone layout (MUI's breakpoint query matches), or the wider one. */
const mockViewport = (phone: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: phone,
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  }));
};

const originalMatchMedia = window.matchMedia;

/** AppsDesktop, its library read, with a Q-App on screen. */
const renderWithQAppOpen = async () => {
  listings = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const text = String(url);
      const name = new URL(text).searchParams.get('name');
      if (text.includes('exactmatchnames=true') && name) {
        const answer = listings[name] ?? { ok: true, body: [] };
        return { ok: answer.ok, status: 200, json: async () => answer.body };
      }
      if (text.includes('service=APP&default=true')) {
        return { ok: true, json: async () => LIBRARY };
      }
      return { ok: true, json: async () => [] };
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
  render(<Harness />);
  // The library is read, and a Q-App is on screen.
  await waitFor(() =>
    expect(vi.mocked(global.fetch)).toHaveBeenCalledWith(
      expect.stringContaining('service=WEBSITE&default=true'),
      expect.anything()
    )
  );
  await act(async () => {
    await openQortalLink('qortal://APP/Q-Wallets');
  });
  expect(screen.getAllByTestId('app-viewer')).toHaveLength(1);
  expect(appInfo()).toBeNull();
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  window.matchMedia = originalMatchMedia;
});

describe("AppsDesktop: an app's page from a link", () => {
  beforeEach(renderWithQAppOpen);

  it("shows the library's entry in front of the Q-App, without asking the node", async () => {
    await openPageLink('qortal://use-app-page/app/q-blog');

    expect(appInfo()).toHaveAttribute('data-name', 'Q-Blog');
    expect(appInfo()).toHaveAttribute('data-title', 'Q-Blog from the library');
    expect(screen.getByTestId('mode')).toHaveTextContent('appInfo');
    // The Q-App stays open behind it.
    expect(screen.getAllByTestId('app-viewer')).toHaveLength(1);
    expect(listingRequests()).toEqual([]);

    // Back goes to the library, as from a card.
    act(() => {
      document.dispatchEvent(new CustomEvent('navigateBack', { detail: {} }));
    });
    expect(screen.getByTestId('mode')).toHaveTextContent('library');
  });

  it('asks the node once for an app the library has not listed, with a spinner meanwhile', async () => {
    let answer: (value: unknown) => void = () => undefined;
    vi.mocked(global.fetch).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        }) as never
    );

    await openPageLink('qortal://use-app-page/APP/Q-Shop');

    expect(screen.getByRole('progressbar')).toBeInTheDocument();
    expect(appInfo()).toBeNull();
    expect(listingRequests()).toEqual([
      `${NODE}/arbitrary/resources/search?service=APP&name=Q-Shop&exactmatchnames=true&includemetadata=true&includestatus=true&mode=ALL&limit=20`,
    ]);

    await act(async () => {
      answer({
        ok: true,
        json: async () => [
          {
            name: 'Q-Shop',
            service: 'APP',
            identifier: 'default',
            metadata: { title: 'Q-Shop from the node' },
          },
        ],
      });
    });

    await waitFor(() =>
      expect(appInfo()).toHaveAttribute('data-title', 'Q-Shop from the node')
    );
    expect(screen.queryByRole('progressbar')).toBeNull();
    expect(listingRequests()).toHaveLength(1);
  });

  it("offers to open an app the node doesn't list", async () => {
    await openPageLink('qortal://use-app-page/WEBSITE/Gone%20Site');

    expect(
      await screen.findByText('core:app_detail.not_listed')
    ).toBeInTheDocument();
    expect(appInfo()).toBeNull();

    await act(async () => {
      fireEvent.click(screen.getByText('core:action.open'));
    });

    await waitFor(() =>
      expect(
        screen.getAllByTestId('app-viewer').map((el) => el.dataset.name)
      ).toEqual(['Q-Wallets', 'Gone Site'])
    );
  });

  it("asks again when the node didn't answer", async () => {
    listings['Q-Shop'] = { ok: false, body: null };
    await openPageLink('qortal://use-app-page/APP/Q-Shop');

    expect(
      await screen.findByText('core:app_detail.listing_failed')
    ).toBeInTheDocument();
    expect(listingRequests()).toHaveLength(1);

    listings['Q-Shop'] = {
      ok: true,
      body: [{ name: 'Q-Shop', service: 'APP', metadata: { title: 'back' } }],
    };
    await act(async () => {
      fireEvent.click(screen.getByText('core:retry'));
    });
    await waitFor(() =>
      expect(appInfo()).toHaveAttribute('data-title', 'back')
    );
    expect(listingRequests()).toHaveLength(2);
  });

  it('shows a card opened later as before, without asking the node', async () => {
    await openPageLink('qortal://use-app-page/APP/Q-Shop');
    await screen.findByText('core:app_detail.not_listed');

    act(() => {
      document.dispatchEvent(
        new CustomEvent('selectedAppInfo', {
          detail: { data: { name: 'Card', service: 'APP' } },
        })
      );
    });
    expect(appInfo()).toHaveAttribute('data-name', 'Card');
    expect(listingRequests()).toHaveLength(1);
  });
});

describe("AppsDesktop on a phone: an app's page from a link", () => {
  beforeEach(async () => {
    mockViewport(true);
    await renderWithQAppOpen();
  });

  it("shows the library's entry in front of the Q-App, and Back goes to the library", async () => {
    await openPageLink('qortal://use-app-page/APP/Q-Blog');

    expect(appInfo()).toHaveAttribute('data-name', 'Q-Blog');
    expect(appInfo()).toHaveAttribute('data-title', 'Q-Blog from the library');
    expect(screen.getByTestId('mode')).toHaveTextContent('appInfo');
    expect(screen.getAllByTestId('app-viewer')).toHaveLength(1);
    expect(listingRequests()).toEqual([]);

    act(() => {
      document.dispatchEvent(new CustomEvent('navigateBack', { detail: {} }));
    });
    expect(screen.getByTestId('mode')).toHaveTextContent('library');
  });
});
