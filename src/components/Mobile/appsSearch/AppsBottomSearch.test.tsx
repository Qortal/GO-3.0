import { createRef } from 'react';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock('../../../utils/globalApi', () => ({
  getBaseApiReact: () => 'http://node.test',
}));
vi.mock('../goLauncher/useGoLauncher', () => ({
  useGoLauncher: () => ({
    items: [
      {
        type: 'app',
        key: 'APP-Q-Mail',
        pin: {
          key: 'APP-Q-Mail',
          app: { name: 'Q-Mail', service: 'APP' },
          isMine: false,
        },
      },
      {
        type: 'folder',
        key: 'folder:f1',
        folder: { id: 'f1', name: 'Media' },
        children: [
          {
            type: 'bookmark',
            key: 'bookmark:b1',
            bookmark: {
              id: 'b1',
              name: 'Playlists',
              service: 'APP',
              appName: 'Q-Tube',
              path: 'playlists',
            },
          },
        ],
      },
    ],
  }),
}));

import { availableQappsAtom } from '../../../atoms/appsAtoms';
import { navigationControllerAtom } from '../../../atoms/global';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../../utils/events';
import { AppsBottomSearch } from './AppsBottomSearch';
import { appsBottomSearchShownAtom } from './bottomSearchState';

const Q_TUBE = { tabId: 'a', service: 'APP', name: 'Q-Tube' };
const Q_SHOP = { tabId: 'b', service: 'APP', name: 'Q-Shop' };
const PRIVATE = {
  tabId: 'p',
  isPrivate: true,
  privateAppProperties: {
    service: 'DOCUMENT_PRIVATE',
    name: 'alice',
    identifier: 'secret-1',
    appName: 'Secret notes',
  },
};

const showTabs = (tabs: unknown[]) =>
  act(() => {
    executeEvent('setTabsToNav', { data: { tabs, selectedTab: null } });
  });

const WATCHED = [
  'addTab',
  'setSelectedTab',
  'open-apps-mode',
  'openUserLookupDrawer',
];
let events: { name: string; data: any }[] = [];
const listeners = WATCHED.map((name) => ({
  name,
  listener: (event: CustomEvent) =>
    events.push({
      name,
      data: name === 'openUserLookupDrawer' ? event.detail : event.detail?.data,
    }),
}));

/** Reports, for the page's two parts, whether they are on screen. */
let reportShown: (shown: { tabs: boolean; pinned: boolean }) => void;

const renderBar = () => {
  const store = createStore();
  store.set(availableQappsAtom, [
    { name: 'Q-Tube', service: 'APP' },
    { name: 'Q-Shop', service: 'APP' },
    { name: 'Q-Mail', service: 'APP' },
    { name: 'Torq', service: 'WEBSITE' },
  ] as never);
  const scroller = document.createElement('div');
  scroller.scrollTo = vi.fn() as never;
  const openTabsRef = createRef<HTMLDivElement>();
  const pinnedRef = createRef<HTMLDivElement>();
  const onFilterText = vi.fn();
  const ui = (
    isVisible: boolean,
    isInTopBar = false,
    canJump = true,
    filterPage: 'official' | 'community' | null = null,
    filterText = ''
  ) => (
    <Provider store={store}>
      <ThemeProvider theme={createTheme()}>
        <div ref={openTabsRef} />
        <div ref={pinnedRef} />
        <AppsBottomSearch
          canJump={canJump}
          filterPage={filterPage}
          filterText={filterText}
          isInTopBar={isInTopBar}
          isVisible={isVisible}
          onFilterText={onFilterText}
          openTabsRef={openTabsRef}
          pinnedRef={pinnedRef}
          scrollParent={scroller}
        />
      </ThemeProvider>
    </Provider>
  );
  vi.stubGlobal(
    'IntersectionObserver',
    class {
      constructor(callback: (entries: unknown[]) => void) {
        reportShown = ({ tabs, pinned }) =>
          act(() =>
            callback([
              { target: openTabsRef.current, isIntersecting: tabs },
              { target: pinnedRef.current, isIntersecting: pinned },
            ])
          );
      }
      observe() {}
      disconnect() {}
    }
  );
  const view = render(ui(true));
  return {
    scroller,
    store,
    setVisible: (visible: boolean) => view.rerender(ui(visible)),
    turn: (toLandscape: boolean) => view.rerender(ui(true, toLandscape)),
    toOtherPage: () => view.rerender(ui(true, false, false)),
    onFilterText,
    toFilteredPage: (
      page: 'official' | 'community',
      text = '',
      isInTopBar = false
    ) => view.rerender(ui(true, isInTopBar, false, page, text)),
  };
};

const field = () => screen.getByLabelText('core:search.apps_and_tabs');
const type = (value: string) => {
  fireEvent.focus(field());
  fireEvent.change(field(), { target: { value } });
};
const rows = () =>
  Array.from(document.querySelectorAll('[data-search-row]')).map((row) =>
    row.getAttribute('data-search-row')
  );
const pressBack = () => {
  const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event;
};

beforeEach(() => {
  events = [];
  listeners.forEach(({ name, listener }) => subscribeToEvent(name, listener));
});
afterEach(() => {
  showTabs([]);
  cleanup();
  listeners.forEach(({ name, listener }) =>
    unsubscribeFromEvent(name, listener)
  );
  vi.unstubAllGlobals();
});

describe('AppsBottomSearch', () => {
  it('has results only once the field is tapped', () => {
    renderBar();
    expect(rows()).toEqual([]);
    fireEvent.focus(field());
    expect(rows()).toContain('app');
  });

  it('goes to an open tab, even one opened before the search was', () => {
    renderBar();
    showTabs([Q_TUBE, Q_SHOP]);
    type('shop');
    expect(rows()).toEqual(['name', 'tab']);

    fireEvent.click(document.querySelector('[data-search-row="tab"]')!);

    expect(events).toEqual([
      { name: 'setSelectedTab', data: Q_SHOP },
      { name: 'open-apps-mode', data: undefined },
    ]);
    // Done: the search closes, empty.
    expect(rows()).toEqual([]);
    expect(field()).toHaveValue('');
  });

  it('opens an open app once more with its +', () => {
    renderBar();
    showTabs([Q_SHOP]);
    type('shop');
    fireEvent.click(screen.getByLabelText('core:search.new_tab'));

    expect(events[0].name).toBe('addTab');
    expect(events[0].data).toMatchObject({ name: 'Q-Shop', service: 'APP' });
    expect(events[0].data).not.toHaveProperty('navigateIfAlreadyOpen');
  });

  it('has no + for an app opened in Dev Mode', () => {
    renderBar();
    showTabs([
      {
        tabId: 'd',
        service: 'APP',
        name: 'Dev: myapp',
        label: 'myapp',
        isDevZip: true,
        isPreview: true,
        url: 'https://dev.test/',
      },
    ]);
    type('myapp');
    expect(rows().pop()).toBe('tab');
    expect(screen.queryByLabelText('core:search.new_tab')).toBeNull();
  });

  it('tells two windows of one app apart by the page each shows', () => {
    const { store } = renderBar();
    store.set(navigationControllerAtom, {
      a: { currentLink: 'qortal://APP/Q-Tube/video/cats' },
      a2: { currentLink: 'qortal://APP/Q-Tube/channel/dogs' },
    } as never);
    showTabs([Q_TUBE, { ...Q_TUBE, tabId: 'a2' }]);
    type('q-tube');
    expect(screen.getByText('video/cats')).toBeInTheDocument();
    expect(screen.getByText('channel/dogs')).toBeInTheDocument();
  });

  it('reads from the least match down to the best, next to the field', () => {
    renderBar();
    showTabs([Q_SHOP]);
    type('shop');
    const order = Array.from(
      document.querySelectorAll('[data-search-row], input')
    ).map((element) => element.getAttribute('data-search-row') ?? 'field');
    expect(order).toEqual(['name', 'tab', 'field']);
  });

  it('finds a private app by its own name, without a +', () => {
    renderBar();
    showTabs([PRIVATE]);
    type('secret');
    expect(rows().pop()).toBe('tab');
    expect(screen.queryByLabelText('core:search.new_tab')).toBeNull();
  });

  it('opens pinned apps and the bookmarks in folders', () => {
    renderBar();
    type('playlists');
    fireEvent.click(document.querySelector('[data-search-row="saved"]')!);
    expect(events[0]).toEqual({
      name: 'addTab',
      data: expect.objectContaining({ name: 'Q-Tube', path: 'playlists' }),
    });
  });

  it('opens the best match with Go, and the one above it after ↑', () => {
    renderBar();
    showTabs([Q_TUBE, { ...Q_TUBE, tabId: 'a2' }]);
    type('q-tube');
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(events[0].data.tabId).toBe('a');

    events = [];
    type('q-tube');
    fireEvent.keyDown(field(), { key: 'ArrowUp' });
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(events[0].data.tabId).toBe('a2');
  });

  describe('a name with no app or website in the library', () => {
    /** What the node has: name → what it published. */
    let node: Record<string, { app?: boolean; website?: boolean }> | null;
    beforeEach(() => {
      node = {};
      vi.stubGlobal(
        'fetch',
        vi.fn(async (url: string) => {
          if (!node) throw new TypeError('Failed to fetch');
          const { pathname, searchParams } = new URL(url, 'http://node');
          const answer = (status: number, body: unknown) =>
            ({
              ok: status === 200,
              status,
              json: async () => body,
            }) as Response;
          if (pathname.startsWith('/names/')) {
            const name = decodeURIComponent(pathname.slice('/names/'.length));
            return node[name]
              ? answer(200, { name, owner: 'Qowner' })
              : answer(404, { error: 401 });
          }
          const name = String(searchParams.get('name'));
          const service = String(searchParams.get('service'));
          const has = node[name]?.[service === 'APP' ? 'app' : 'website'];
          return answer(200, has ? [{ name, service }] : []);
        })
      );
    });
    const go = async () => {
      fireEvent.keyDown(field(), { key: 'Enter' });
      await act(() => new Promise((done) => setTimeout(done, 20)));
    };

    it('opens its app, not its website', async () => {
      node = { newcomer: { app: true, website: true } };
      renderBar();
      type('newcomer');
      expect(rows()).toEqual(['name']);
      await go();
      expect(
        events.filter(({ name }) => name === 'addTab').map(({ data }) => data)
      ).toEqual([
        expect.objectContaining({ name: 'newcomer', service: 'APP' }),
      ]);
      expect(events.map(({ name }) => name)).not.toContain(
        'openUserLookupDrawer'
      );
    });

    it('opens its website without an app', async () => {
      node = { newcomer: { website: true } };
      renderBar();
      type('newcomer');
      await go();
      expect(events.find(({ name }) => name === 'addTab')?.data).toEqual(
        expect.objectContaining({ name: 'newcomer', service: 'WEBSITE' })
      );
    });

    it('opens the name in the Explorer when it has published neither', async () => {
      node = { simon: {} };
      renderBar();
      type('simon');
      await go();
      expect(events).toEqual([
        { name: 'openUserLookupDrawer', data: { addressOrName: 'simon' } },
      ]);
    });

    it('says when nobody has the name, and opens nothing', async () => {
      renderBar();
      type('nobody-yet');
      expect(screen.getByText('core:search.name_hint')).toBeInTheDocument();
      await go();
      expect(screen.getByText('core:search.name_free')).toBeInTheDocument();
      expect(events).toEqual([]);
      // Typed on: that was about another name.
      type('nobody-yet2');
      expect(screen.queryByText('core:search.name_free')).toBeNull();
    });

    it('does not call a name free when the node does not answer', async () => {
      node = null;
      renderBar();
      type('simon');
      await go();
      expect(screen.getByText('core:search.name_failed')).toBeInTheDocument();
      node = { simon: {} };
      await go();
      expect(events).toHaveLength(1);
    });

    it('opens nothing once something else is typed', async () => {
      node = { newcomer: { app: true } };
      renderBar();
      type('newcomer');
      fireEvent.keyDown(field(), { key: 'Enter' });
      expect(screen.getByText('core:search.name_looking')).toBeInTheDocument();
      type('newcomers');
      // Back to the same name: nobody is looking it up any more.
      type('newcomer');
      expect(screen.getByText('core:search.name_hint')).toBeInTheDocument();
      await act(() => new Promise((done) => setTimeout(done, 20)));
      expect(events).toEqual([]);
    });

    it('opens its app without waiting for the rest', async () => {
      node = { newcomer: { app: true } };
      const answers = globalThis.fetch;
      vi.stubGlobal(
        'fetch',
        vi.fn((url: string) =>
          String(url).includes('service=APP')
            ? answers(url)
            : new Promise(() => undefined)
        )
      );
      renderBar();
      type('newcomer');
      await go();
      expect(events.map(({ name }) => name)).toContain('addTab');
    });
  });

  it('closes with Back, which then goes on to the window', () => {
    renderBar();
    type('q');
    expect(pressBack().defaultPrevented).toBe(true);
    expect(rows()).toEqual([]);
    expect(pressBack().defaultPrevented).toBe(false);
  });

  it('closes when the page leaves the screen, and tells the top bar', () => {
    const { store, setVisible } = renderBar();
    expect(store.get(appsBottomSearchShownAtom)).toBe(true);
    type('q');

    setVisible(false);
    expect(store.get(appsBottomSearchShownAtom)).toBe(false);
    setVisible(true);
    expect(rows()).toEqual([]);
    expect(field()).toHaveValue('');
  });

  it('closes with its own Open button, without the field coming back', () => {
    renderBar();
    showTabs([Q_SHOP]);
    type('shop');
    fireEvent.click(screen.getByLabelText('core:action.open'));
    expect(events[0].name).toBe('setSelectedTab');
    expect(rows()).toEqual([]);
    expect(field()).not.toHaveFocus();
  });

  it('closes on the click beside it, not on the touch before', async () => {
    renderBar();
    type('q');
    // The listener for clicks beside it starts a tick after it is drawn.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));
    fireEvent.touchEnd(document.body);
    expect(rows().length).toBeGreaterThan(0);
    fireEvent.click(document.body);
    expect(rows()).toEqual([]);
  });

  it('keeps the page behind out of reach while it is open', () => {
    const { scroller } = renderBar();
    type('q');
    expect(scroller.inert).toBe(true);
    pressBack();
    expect(scroller.inert).toBe(false);
  });

  it('keeps an open search and its text when the phone is turned', () => {
    const { store, turn } = renderBar();
    type('shop');
    turn(true);
    expect(field()).toHaveValue('shop');
    expect(store.get(appsBottomSearchShownAtom)).toBe(true);

    // Closed there, the top bar has the search.
    pressBack();
    expect(screen.queryByLabelText('core:search.apps_and_tabs')).toBeNull();
    expect(store.get(appsBottomSearchShownAtom)).toBe(false);
    turn(false);
    expect(field()).toHaveValue('');
  });

  it('has a button to the part of the page that is out of view', async () => {
    const { scroller } = renderBar();
    // No tabs open: the pinned apps are all there is.
    expect(screen.queryByLabelText('core:tabs_home.go_to_pinned')).toBeNull();

    showTabs([Q_TUBE]);
    reportShown({ tabs: true, pinned: false });
    fireEvent.click(
      await screen.findByLabelText('core:tabs_home.go_to_pinned')
    );
    expect(scroller.scrollTo).toHaveBeenCalledTimes(1);

    reportShown({ tabs: false, pinned: true });
    fireEvent.click(screen.getByLabelText('core:tabs_home.go_to_open_tabs'));
    expect(scroller.scrollTo).toHaveBeenLastCalledWith(
      expect.objectContaining({ top: 0 })
    );

    reportShown({ tabs: true, pinned: true });
    await waitFor(() =>
      expect(
        screen.queryByLabelText('core:tabs_home.go_to_open_tabs')
      ).toBeNull()
    );

    // While the search is open it closes the search.
    fireEvent.focus(field());
    fireEvent.click(screen.getByLabelText('core:search.close'));
    expect(rows()).toEqual([]);
  });

  it('searches on the other pages too, without that button', async () => {
    const { toOtherPage } = renderBar();
    showTabs([Q_SHOP]);
    reportShown({ tabs: true, pinned: false });
    await screen.findByLabelText('core:tabs_home.go_to_pinned');

    toOtherPage();
    await waitFor(() =>
      expect(screen.queryByLabelText('core:tabs_home.go_to_pinned')).toBeNull()
    );
    type('shop');
    expect(rows()).toEqual(['name', 'tab']);
  });

  describe('on a page it filters', () => {
    const filterField = (page = 'official') =>
      screen.getByLabelText(`core:search.${page}_apps`) as HTMLInputElement;

    it('hands what is typed to the page and covers nothing', () => {
      const { onFilterText, scroller, toFilteredPage } = renderBar();
      toFilteredPage('official');
      fireEvent.focus(filterField());
      fireEvent.change(filterField(), { target: { value: 'tube' } });
      expect(onFilterText).toHaveBeenCalledWith('tube');
      toFilteredPage('official', 'tube');
      expect(filterField().value).toBe('tube');
      expect(rows()).toEqual([]);
      expect(screen.queryByLabelText('core:search.close')).toBeNull();
      expect(scroller.inert).toBeFalsy();

      toFilteredPage('community');
      expect(filterField('community').value).toBe('');
    });

    it('opens nothing with Enter, which only closes the keyboard', () => {
      const { toFilteredPage } = renderBar();
      toFilteredPage('official', 'q-tube');
      filterField().focus();
      fireEvent.keyDown(filterField(), { key: 'Enter' });
      expect(events).toEqual([]);
      expect(document.activeElement).not.toBe(filterField());
    });

    it('shows the whole page again with Back or the clear button', () => {
      const { onFilterText, toFilteredPage } = renderBar();
      toFilteredPage('official', 'tube');
      expect(pressBack().defaultPrevented).toBe(true);
      expect(onFilterText).toHaveBeenLastCalledWith('');
      fireEvent.click(screen.getByLabelText('core:search.clear'));
      expect(onFilterText).toHaveBeenCalledTimes(2);
      toFilteredPage('official');
      expect(pressBack().defaultPrevented).toBe(false);
    });

    it('stays with its text when the phone is turned', () => {
      const { toFilteredPage } = renderBar();
      toFilteredPage('official', 'tube', true);
      expect(filterField().value).toBe('tube');
      toFilteredPage('official', '', true);
      expect(screen.queryByLabelText('core:search.official_apps')).toBeNull();
    });
  });
});
