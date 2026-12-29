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
  PinnedHome: ({ isVisible }: { isVisible: boolean }) => (
    <div data-testid="pinned" data-visible={String(isVisible)} />
  ),
}));
vi.mock('../../Mobile/tabsHome/OpenTabsSection', () => ({
  OpenTabsSection: ({ isVisible }: { isVisible: boolean }) => (
    <div data-testid="open-tabs" data-visible={String(isVisible)} />
  ),
}));
vi.mock('../../Mobile/appsSearch/AppsBottomSearch', () => ({
  AppsBottomSearch: ({
    isVisible,
    canJump,
    filterPage,
    filterText,
    onFilterText,
  }: {
    isVisible: boolean;
    canJump: boolean;
    filterPage: string | null;
    filterText: string;
    onFilterText: (text: string) => void;
  }) => (
    <div
      data-can-jump={String(canJump)}
      data-testid="bottom-search"
      data-visible={String(isVisible)}
    >
      <input
        aria-label={`filter ${filterPage}`}
        onChange={(event) => onFilterText(event.target.value)}
        value={filterText}
      />
    </div>
  ),
}));
vi.mock('../../Mobile/appsTopBar/AppsTopBarActions', () => ({
  AppsTopBarActions: ({
    isShown,
    isMyAppsShown,
    onToggleMyApps,
  }: {
    isShown: boolean;
    isMyAppsShown: boolean;
    onToggleMyApps: () => void;
  }) => (
    <button
      aria-pressed={isMyAppsShown}
      data-shown={String(isShown)}
      onClick={onToggleMyApps}
    >
      top bar my apps
    </button>
  ),
}));
vi.mock('../AppsLibrary', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../AppsLibrary')>();
  const Stub = ({ name }: { name: string }) => <div data-testid={name} />;
  type Filtered = {
    searchValue: string;
    elsewhere: number;
    onShowElsewhere: () => void;
    categoryValue?: string;
    onCategoryChange?: (category: string) => void;
  };
  const FilteredStub = ({
    name,
    searchValue,
    elsewhere,
    onShowElsewhere,
    categoryValue,
    onCategoryChange,
  }: Filtered & { name: string }) => (
    <div
      data-category={categoryValue}
      data-filter={searchValue}
      data-testid={name}
    >
      <button onClick={onShowElsewhere}>{`${name}: ${elsewhere} there`}</button>
      <button onClick={() => onCategoryChange?.('GAMES')}>
        {`${name}: games only`}
      </button>
    </div>
  );
  return {
    ...actual,
    OfficialAppsTab: (props: Filtered) => (
      <FilteredStub {...props} name="official" />
    ),
    CommunityAppsTab: (props: Filtered) => (
      <FilteredStub {...props} name="community" />
    ),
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

import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import { executeEvent } from '../../../utils/events';
import { folderToOpenAtom } from '../../Mobile/tabsHome/folderToOpen';
import { AppsLibraryDesktop } from '../AppsLibraryDesktop';

type Props = {
  isShow: boolean;
  /** The window is up, on any of its pages (the library's own by default). */
  isWindowOpen?: boolean;
  isSectionActive?: boolean;
  externalSearchRequest?: { query: string; nonce: number } | null;
  availableQapps?: { name: string; service: string }[];
};

const LIBRARY = [
  { name: 'Q-Tube', service: 'APP' },
  { name: 'Jukebox', service: 'APP' },
];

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
    availableQapps = LIBRARY,
  }: Props) => (
    <Provider store={store}>
      <ThemeProvider theme={createTheme()}>
        <AppsLibraryDesktop
          availableQapps={availableQapps}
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
  return { rerender: (props: Props) => view.rerender(ui(props)), store };
};

/** The section on screen: its panel is the one not hidden. */
const shown = () => {
  for (const [id, name] of [
    ['open-tabs', 'home'],
    ['official', 'official'],
    ['community', 'community'],
    ['categories', 'categories'],
    ['my-apps', 'my-apps'],
    ['private', 'private'],
  ]) {
    const element = screen.queryByTestId(id);
    if (element && element.closest('[aria-hidden="false"]')) return name;
  }
  return screen.queryAllByTestId('result').length > 0 ? 'search' : null;
};

/** The library's scroller. */
const scroller = () => {
  const bar = screen.getByRole('tablist').parentElement;
  return bar?.parentElement as HTMLElement;
};
const scrollTo = (top: number) =>
  act(() => {
    scroller().scrollTop = top;
    scroller().dispatchEvent(new Event('scroll'));
  });

beforeEach(() => {
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  // The scroller is ten rows high.
  vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 400, 720)
  );
});
afterEach(() => {
  showTabs([]);
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('AppsLibraryDesktop on a phone: where the Apps window opens', () => {
  it('opens on the open tabs with the pinned apps under them', () => {
    showTabs([APP_TAB]);
    renderLibrary({ isShow: true });

    expect(shown()).toBe('home');
    const openTabs = screen.getByTestId('open-tabs');
    const pinned = screen.getByTestId('pinned');
    expect(openTabs.dataset.visible).toBe('true');
    expect(pinned.dataset.visible).toBe('true');
    expect(
      openTabs.compareDocumentPosition(pinned) &
        Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('goes to the pinned apps for a folder, without earlier results', () => {
    const { store } = renderLibrary({
      isShow: true,
      externalSearchRequest: { query: 'q-t', nonce: 1 },
    });
    expect(shown()).toBe('search');
    act(() => store.set(folderToOpenAtom, { id: 'f1', at: Date.now() }));
    expect(shown()).toBe('home');
    expect(screen.getByTestId('pinned').dataset.visible).toBe('true');
  });

  it('comes back at the top, on the open tabs, when tabs are open', () => {
    const view = renderLibrary({ isShow: true });
    scrollTo(700);

    view.rerender({ isShow: false });
    showTabs([APP_TAB]);
    view.rerender({ isShow: true });

    expect(shown()).toBe('home');
    expect(scroller().scrollTop).toBe(0);
  });

  it('comes back where the pinned apps were left when none is open', () => {
    const view = renderLibrary({ isShow: true });
    scrollTo(700);

    view.rerender({ isShow: false });
    // Q-Chat's tab does not count.
    showTabs([{ tabId: 'q', service: 'INTERNAL', internal: 'q-chat' }]);
    view.rerender({ isShow: true });

    expect(shown()).toBe('home');
    expect(scroller().scrollTop).toBe(700);
  });

  it('lands again each time it opens, after browsing another section', () => {
    const view = renderLibrary({ isShow: true });
    scrollTo(300);
    fireEvent.click(screen.getByText('core:tabs.official_apps'));
    expect(shown()).toBe('official');

    // An app is opened, then the window comes back.
    view.rerender({ isShow: false });
    showTabs([APP_TAB]);
    view.rerender({ isShow: true });

    expect(shown()).toBe('home');
    expect(scroller().scrollTop).toBe(0);
  });

  it('lands when Apps comes back on screen from another section too', () => {
    const view = renderLibrary({ isShow: true });
    fireEvent.click(screen.getByText('core:tabs.community_apps'));

    view.rerender({ isShow: true, isSectionActive: false });
    showTabs([APP_TAB]);
    view.rerender({ isShow: true, isSectionActive: true });

    expect(shown()).toBe('home');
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

  it('keeps My apps after a publish form and back', () => {
    const view = renderLibrary({ isShow: true });
    fireEvent.click(screen.getByText('top bar my apps'));

    view.rerender({ isShow: false, isWindowOpen: true });
    view.rerender({ isShow: true, isWindowOpen: true });

    expect(shown()).toBe('my-apps');
  });

  it("lands when the window opens on an app's info (from a link)", () => {
    const view = renderLibrary({ isShow: true });
    scrollTo(500);
    fireEvent.click(screen.getByText('core:tabs.community_apps'));

    // An app opens, then a link brings up another app's info page.
    view.rerender({ isShow: false, isWindowOpen: false });
    showTabs([APP_TAB]);
    view.rerender({ isShow: false, isWindowOpen: true });
    // Return goes to the library.
    view.rerender({ isShow: true, isWindowOpen: true });

    expect(shown()).toBe('home');
    expect(scroller().scrollTop).toBe(0);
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

  it('shows what was searched for, from the first result on, until Back', () => {
    const view = renderLibrary({ isShow: true });
    scrollTo(700);
    view.rerender({
      isShow: true,
      externalSearchRequest: { query: 'tube', nonce: 1 },
    });
    expect(shown()).toBe('search');
    expect(screen.getByText('tube (1)')).toBeInTheDocument();
    expect(scroller().scrollTop).toBe(0);

    const back = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
    act(() => {
      window.dispatchEvent(back);
    });
    expect(back.defaultPrevented).toBe(true);
    expect(shown()).toBe('home');
    expect(scroller().scrollTop).toBe(700);
  });

  it('says so when nothing matches what was searched for', () => {
    const search = { query: 'zzfreename', nonce: 1 };
    // Not before the library has its apps: then nobody knows yet.
    const view = renderLibrary({
      isShow: true,
      externalSearchRequest: search,
      availableQapps: [],
    });
    expect(screen.getByText('zzfreename (0)')).toBeInTheDocument();
    expect(screen.queryByRole('status')).toBeNull();

    view.rerender({ isShow: true, externalSearchRequest: search });
    expect(screen.getByText('zzfreename (0)')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent(
      'core:message.generic.no_results'
    );

    view.rerender({
      isShow: true,
      externalSearchRequest: { query: 'tube', nonce: 2 },
    });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('draws the results on screen, and the others while scrolling', () => {
    const results = () =>
      screen.getAllByTestId('result').map((row) => row.textContent);
    const search = {
      externalSearchRequest: { query: 'tool', nonce: 1 },
      availableQapps: Array.from({ length: 261 }, (_, index) => ({
        name: `tool-${String(index).padStart(3, '0')}`,
        service: 'APP',
      })),
    };
    const view = renderLibrary({ isShow: true, ...search });
    expect(screen.getByText('tool (261)')).toBeInTheDocument();
    expect(results()[0]).toBe('tool-000');
    expect(results()).toContain('tool-009');
    expect(results().length).toBeLessThan(20);

    scrollTo(100 * 72);
    expect(results()).toContain('tool-100');
    expect(results()).toContain('tool-109');
    expect(results()).not.toContain('tool-000');

    // An app's info and back: where the user was.
    view.rerender({ isShow: false, isWindowOpen: true, ...search });
    view.rerender({ isShow: true, isWindowOpen: true, ...search });
    expect(scroller().scrollTop).toBe(100 * 72);
    expect(results()).toContain('tool-100');
    expect(results()).not.toContain('tool-000');
  });

  it('shows no earlier results when it opens again', () => {
    const search = { query: 'tube', nonce: 1 };
    const view = renderLibrary({ isShow: true, externalSearchRequest: search });
    expect(shown()).toBe('search');
    view.rerender({ isShow: false, externalSearchRequest: search });
    view.rerender({ isShow: true, externalSearchRequest: search });
    expect(shown()).toBe('home');
  });

  it('has the search at the bottom on every page, with the jump on the first', () => {
    const view = renderLibrary({ isShow: true });
    const search = () => screen.getByTestId('bottom-search').dataset;
    expect(search()).toMatchObject({ visible: 'true', canJump: 'true' });

    fireEvent.click(screen.getByText('core:tabs.official_apps'));
    expect(search()).toMatchObject({ visible: 'true', canJump: 'false' });

    // An app over the window, or another section, takes it away.
    view.rerender({ isShow: false });
    expect(search().visible).toBe('false');
    view.rerender({ isShow: true, isSectionActive: false });
    expect(search().visible).toBe('false');
  });

  it('goes to My apps from the top bar, and back to the first page', () => {
    const view = renderLibrary({ isShow: true });
    const button = () => screen.getByText('top bar my apps');
    expect(button()).toHaveAttribute('aria-pressed', 'false');

    fireEvent.click(button());
    expect(shown()).toBe('my-apps');
    expect(button()).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(button());
    expect(shown()).toBe('home');

    // The top bar's small buttons go with the window.
    expect(button().dataset.shown).toBe('true');
    view.rerender({ isShow: false });
    expect(button().dataset.shown).toBe('false');
  });
});

describe('AppsLibraryDesktop on a phone: the search filters a page', () => {
  const filterOf = (page: string) =>
    screen.getByLabelText(`filter ${page}`) as HTMLInputElement;
  const type = async (page: string, value: string) => {
    fireEvent.change(filterOf(page), { target: { value } });
    await act(() => new Promise((done) => setTimeout(done, 200)));
  };
  const appliedTo = (page: string) => screen.getByTestId(page).dataset.filter;

  it('narrows the page on screen, from its first app on', async () => {
    renderLibrary({ isShow: true });
    expect(filterOf('null')).toBeInTheDocument();
    fireEvent.click(screen.getByText('core:tabs.official_apps'));
    scrollTo(300);
    await type('official', 'tube');
    expect(shown()).toBe('official');
    expect(appliedTo('official')).toBe('tube');
    expect(scroller().scrollTop).toBe(0);
  });

  it('leads to the other page with what was typed', async () => {
    renderLibrary({ isShow: true });
    fireEvent.click(screen.getByText('core:tabs.community_apps'));
    await type('community', 'tube');
    // Q-Tube is an official app.
    fireEvent.click(screen.getByText('community: 1 there'));
    expect(shown()).toBe('official');
    expect(appliedTo('official')).toBe('tube');
    expect(filterOf('official').value).toBe('tube');
  });

  it('shows all the matches it was offered for, from the first one on', async () => {
    renderLibrary({ isShow: true });
    fireEvent.click(screen.getByText('core:tabs.community_apps'));
    fireEvent.click(screen.getByText('community: games only'));
    scrollTo(500);
    fireEvent.click(screen.getByText('core:tabs.official_apps'));
    await type('official', 'juke');
    fireEvent.click(screen.getByText('official: 1 there'));
    expect(shown()).toBe('community');
    expect(screen.getByTestId('community').dataset.category).toBe('all');
    expect(scroller().scrollTop).toBe(0);
  });

  it('starts empty on another page, which keeps its place', async () => {
    renderLibrary({ isShow: true });
    fireEvent.click(screen.getByText('core:tabs.community_apps'));
    scrollTo(500);
    fireEvent.click(screen.getByText('core:tabs.official_apps'));
    await type('official', 'tube');
    fireEvent.click(screen.getByText('core:tabs.community_apps'));
    expect(filterOf('community').value).toBe('');
    expect(appliedTo('community')).toBe('');
    expect(scroller().scrollTop).toBe(500);
  });

  it("stays while an app's info is open, and is gone when the window opens again", async () => {
    const view = renderLibrary({ isShow: true });
    fireEvent.click(screen.getByText('core:tabs.official_apps'));
    await type('official', 'tube');
    view.rerender({ isShow: false, isWindowOpen: true });
    view.rerender({ isShow: true, isWindowOpen: true });
    expect(filterOf('official').value).toBe('tube');

    view.rerender({ isShow: false });
    view.rerender({ isShow: true });
    expect(shown()).toBe('home');
    fireEvent.click(screen.getByText('core:tabs.official_apps'));
    expect(filterOf('official').value).toBe('');
  });
});
