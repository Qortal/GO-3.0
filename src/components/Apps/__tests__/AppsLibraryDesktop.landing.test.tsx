import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { Provider, createStore } from 'jotai';

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../../../App', () => ({
  getBaseApiReact: () => 'http://localhost:12391',
}));
// The sections themselves are tested on their own; here only which shows.
vi.mock('../../Mobile/tabsHome/PinnedHome', () => ({
  PinnedHome: ({
    isVisible,
    onShowOpenTabs,
  }: {
    isVisible: boolean;
    onShowOpenTabs: () => void;
  }) => (
    <div data-testid="pinned" data-visible={String(isVisible)}>
      <button onClick={onShowOpenTabs}>to open tabs</button>
    </div>
  ),
}));
vi.mock('../../Mobile/tabsHome/OpenTabsSection', () => ({
  OpenTabsSection: ({
    isVisible,
    onEmpty,
    onShowPinned,
  }: {
    isVisible: boolean;
    onEmpty: () => void;
    onShowPinned: () => void;
  }) => (
    <div data-testid="open-tabs" data-visible={String(isVisible)}>
      <button onClick={onEmpty}>last tab closed</button>
      <button onClick={onShowPinned}>to pinned</button>
    </div>
  ),
}));
vi.mock('../AppsLibrary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../AppsLibrary')>();
  const Stub = ({ name }: { name: string }) => <div data-testid={name} />;
  return {
    ...actual,
    OfficialAppsTab: () => <Stub name="official" />,
    CommunityAppsTab: () => <Stub name="community" />,
    CategoriesTab: () => <Stub name="categories" />,
    MyAppsTab: () => <Stub name="my-apps" />,
    PrivateTab: () => <Stub name="private" />,
  };
});
vi.mock('../AppCard', () => ({
  AppCardEnhanced: ({ app }: { app: { name: string } }) => (
    <div data-testid="result">{app.name}</div>
  ),
  AppCardListItem: ({ app }: { app: { name: string } }) => (
    <div data-testid="result">{app.name}</div>
  ),
}));

import { executeEvent } from '../../../utils/events';
import { AppsLibraryDesktop } from '../AppsLibraryDesktop';

type Props = {
  isShow: boolean;
  /** The window is up, on any of its pages (the library's own by default). */
  isWindowOpen?: boolean;
  isSectionActive?: boolean;
  externalSearchRequest?: { query: string; nonce: number } | null;
};

const showTabs = (tabs: Record<string, unknown>[]) =>
  act(() => {
    executeEvent('setTabsToNav', { data: { tabs, selectedTab: null } });
  });
const APP_TAB = { tabId: 'a', service: 'APP', name: 'Q-Tube' };

const renderLibrary = (initial: Props) => {
  const store = createStore();
  const ui = ({
    isShow,
    isWindowOpen = isShow,
    isSectionActive = true,
    externalSearchRequest = null,
  }: Props) => (
    <Provider store={store}>
      <ThemeProvider theme={createTheme()}>
        <AppsLibraryDesktop
          availableQapps={[{ name: 'Q-Tube', service: 'APP' }]}
          categories={[]}
          contentHeight="100%"
          externalSearchRequest={externalSearchRequest}
          getQapps={vi.fn()}
          isMobile
          isSectionActive={isSectionActive}
          isShow={isShow}
          isWindowOpen={isWindowOpen}
          myAddress="QPhone"
          myName="alice"
          setMode={vi.fn()}
        />
      </ThemeProvider>
    </Provider>
  );
  const view = render(ui(initial));
  return { rerender: (props: Props) => view.rerender(ui(props)) };
};

/** The section on screen: its panel is the one not hidden. */
const shown = () => {
  for (const id of [
    'open-tabs',
    'pinned',
    'official',
    'community',
    'categories',
    'my-apps',
    'private',
  ]) {
    const element = screen.queryByTestId(id);
    if (element && element.closest('[aria-hidden="false"]')) return id;
  }
  return screen.queryAllByTestId('result').length > 0 ? 'search' : null;
};

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
});
afterEach(() => {
  showTabs([]);
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('AppsLibraryDesktop on a phone: where the Apps window opens', () => {
  it('opens on the open tabs when an app tab is open', () => {
    showTabs([APP_TAB]);
    renderLibrary({ isShow: true });

    expect(shown()).toBe('open-tabs');
    expect(screen.getByTestId('open-tabs').dataset.visible).toBe('true');
    expect(screen.getByTestId('pinned').dataset.visible).toBe('false');
  });

  it('opens on the pinned apps when none is (Q-Chat does not count)', () => {
    showTabs([{ tabId: 'q', service: 'INTERNAL', internal: 'q-chat' }]);
    renderLibrary({ isShow: true });

    expect(shown()).toBe('pinned');
  });

  it('lands again each time it opens, after browsing another section', () => {
    const view = renderLibrary({ isShow: true });
    expect(shown()).toBe('pinned');

    fireEvent.click(screen.getByText('core:tabs.official_apps'));
    expect(shown()).toBe('official');

    // An app is opened, then the window comes back.
    view.rerender({ isShow: false });
    showTabs([APP_TAB]);
    view.rerender({ isShow: true });
    expect(shown()).toBe('open-tabs');

    // Back to the app, its tab closed, the window again: the pinned apps.
    view.rerender({ isShow: false });
    showTabs([]);
    view.rerender({ isShow: true });
    expect(shown()).toBe('pinned');
  });

  it('lands when Apps comes back on screen from another section too', () => {
    const view = renderLibrary({ isShow: true });
    fireEvent.click(screen.getByText('core:tabs.community_apps'));

    view.rerender({ isShow: true, isSectionActive: false });
    showTabs([APP_TAB]);
    view.rerender({ isShow: true, isSectionActive: true });

    expect(shown()).toBe('open-tabs');
  });

  it("keeps the section when an app's info opens and closes", () => {
    const view = renderLibrary({ isShow: true });
    fireEvent.click(screen.getByText('core:tabs.official_apps'));

    // An app card: its info page replaces the library, the window stays.
    view.rerender({ isShow: false, isWindowOpen: true });
    showTabs([APP_TAB]);
    // Return.
    view.rerender({ isShow: true, isWindowOpen: true });

    expect(shown()).toBe('official');
  });

  it('keeps the section after a category and back', () => {
    const view = renderLibrary({ isShow: true });
    fireEvent.click(screen.getByText('core:tabs.categories'));

    view.rerender({ isShow: false, isWindowOpen: true });
    view.rerender({ isShow: true, isWindowOpen: true });

    expect(shown()).toBe('categories');
  });

  it("lands when the window opens on an app's info (from a link)", () => {
    const view = renderLibrary({ isShow: true });
    fireEvent.click(screen.getByText('core:tabs.community_apps'));

    // An app opens, then a link brings up another app's info page.
    view.rerender({ isShow: false, isWindowOpen: false });
    showTabs([APP_TAB]);
    view.rerender({ isShow: false, isWindowOpen: true });
    // Return goes to the library.
    view.rerender({ isShow: true, isWindowOpen: true });

    expect(shown()).toBe('open-tabs');
  });

  it('keeps the results of a search that opened it', () => {
    vi.useFakeTimers();
    const view = renderLibrary({ isShow: false });
    showTabs([APP_TAB]);

    view.rerender({
      isShow: true,
      externalSearchRequest: { query: 'tube', nonce: 1 },
    });
    act(() => {
      vi.advanceTimersByTime(400);
    });

    expect(shown()).toBe('search');
    expect(screen.getByText('Q-Tube')).toBeInTheDocument();
  });

  it('moves on to the pinned apps when the last tab closes', () => {
    showTabs([APP_TAB]);
    renderLibrary({ isShow: true });
    expect(shown()).toBe('open-tabs');

    fireEvent.click(screen.getByText('last tab closed'));

    expect(shown()).toBe('pinned');
  });

  it('leaves another section alone when the last tab closes', () => {
    showTabs([APP_TAB]);
    renderLibrary({ isShow: true });
    fireEvent.click(screen.getByText('core:tabs.categories'));

    fireEvent.click(screen.getByText('last tab closed'));

    expect(shown()).toBe('categories');
  });

  it('goes between the two from their links', () => {
    showTabs([APP_TAB]);
    renderLibrary({ isShow: true });

    fireEvent.click(screen.getByText('to pinned'));
    expect(shown()).toBe('pinned');
    fireEvent.click(screen.getByText('to open tabs'));
    expect(shown()).toBe('open-tabs');
  });
});
