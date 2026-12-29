import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The bar's other widgets are not under test here.
vi.mock('../QMailStatus', () => ({ QMailStatus: () => null }));
vi.mock('../GeneralNotifications', () => ({
  GeneralNotifications: () => null,
}));
vi.mock('../TaskManager/TaskManager', () => ({ TaskManager: () => null }));
vi.mock('./SubscriptionsStatus', () => ({ SubscriptionsStatus: () => null }));
vi.mock('../Apps/AppBookmarks', () => ({ AppBookmarksButton: () => null }));
vi.mock('../../utils/globalApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/globalApi')>()),
  getBaseApiReact: () => 'http://node.test',
  getBaseApiReactForAvatar: () => 'http://node.test',
}));
// src/test/setup.ts stubs asmcrypto out; addresses need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
vi.mock('../Mobile/goLauncher/useGoLauncher', () => ({
  useGoLauncher: () => ({ items: [] }),
}));

import i18n from '../../i18n/i18n';
import { availableQappsAtom } from '../../atoms/appsAtoms';
import { navigationControllerAtom } from '../../atoms/global';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import { lightTheme } from '../../styles/theme-light';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../utils/events';
import { describeNameSearch } from '../Mobile/appsSearch/nameSearchCases';
import { GlobalQortalNavBar } from './GlobalQortalNavBar';

describeNameSearch('The bar over the tablet’s pages', {
  renderBox: (store) => {
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <GlobalQortalNavBar desktopViewMode="apps" />
        </ThemeProvider>
      </Provider>
    );
  },
});

describe('The bar with the address on screen', () => {
  const LINK = 'qortal://APP/Q-Blog/post/1';
  const opened: string[] = [];
  const record = (event: CustomEvent) =>
    opened.push(`${event.detail.data.service} ${event.detail.data.name}`);
  let store: ReturnType<typeof createStore>;
  const field = () => screen.getByRole<HTMLInputElement>('textbox');
  const rows = () => document.querySelectorAll('[data-search-row]');

  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: false }))
    );
    opened.length = 0;
    subscribeToEvent('addTab', record);
    store = createStore();
    store.set(availableQappsAtom, [
      { name: 'Torq', service: 'APP' },
      { name: 'Q-Blog', service: 'APP' },
    ] as never);
    store.set(navigationControllerAtom, { t1: { currentLink: LINK } } as never);
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <GlobalQortalNavBar desktopViewMode="apps" />
        </ThemeProvider>
      </Provider>
    );
    const tab = { tabId: 't1', service: 'APP', name: 'Q-Blog' };
    act(() => {
      executeEvent('setTabsToNav', { data: { tabs: [tab], selectedTab: tab } });
    });
    act(() => field().focus());
    expect(field()).toHaveValue(LINK);
  });
  afterEach(() => {
    cleanup();
    unsubscribeFromEvent('addTab', record);
    vi.unstubAllGlobals();
  });

  it('has no results until something is typed', () => {
    expect(rows()).toHaveLength(0);
    fireEvent.change(field(), { target: { value: 'torq' } });
    expect(rows().length).toBeGreaterThan(0);
  });

  it('opens the address once more with Enter', async () => {
    fireEvent.keyDown(field(), { key: 'Enter' });
    await waitFor(() => expect(opened).toEqual(['APP Q-Blog']));
  });

  it('goes by the results again once something was typed', () => {
    fireEvent.change(field(), { target: { value: `${LINK}0` } });
    fireEvent.change(field(), { target: { value: LINK } });
    expect(rows()).toHaveLength(2);
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(opened).toEqual(['APP Q-Blog']);
    expect(rows()).toHaveLength(0);
  });

  it('opens the app on screen in a new tab when its name is typed', () => {
    fireEvent.change(field(), { target: { value: 'q-blog' } });
    fireEvent.keyDown(field(), { key: 'Enter' });
    expect(opened).toEqual(['APP Q-Blog']);
  });

  it('takes the results away when another address comes on screen', () => {
    fireEvent.change(field(), { target: { value: 'torq' } });
    act(() => field().blur());
    act(() =>
      store.set(navigationControllerAtom, {
        t1: { currentLink: 'qortal://APP/Q-Blog/post/2' },
      } as never)
    );
    expect(field()).toHaveValue('qortal://APP/Q-Blog/post/2');
    expect(rows()).toHaveLength(0);
  });

  it('puts the address back with Escape, and with Back', () => {
    fireEvent.change(field(), { target: { value: 'torq' } });
    fireEvent.keyDown(field(), { key: 'Escape' });
    expect(field()).toHaveValue(LINK);
    expect(rows()).toHaveLength(0);

    act(() => field().focus());
    fireEvent.change(field(), { target: { value: 'torq' } });
    act(() => {
      window.dispatchEvent(
        new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true })
      );
    });
    expect(field()).toHaveValue(LINK);
    expect(rows()).toHaveLength(0);
  });

  it('puts the results away when the app on screen is clicked', () => {
    fireEvent.change(field(), { target: { value: 'torq' } });
    const app = document.body.appendChild(document.createElement('iframe'));
    // Another window in front is no reason to.
    act(() => {
      window.dispatchEvent(new Event('blur'));
    });
    expect(rows().length).toBeGreaterThan(0);
    act(() => {
      app.focus();
      window.dispatchEvent(new Event('blur'));
    });
    expect(rows()).toHaveLength(0);
    app.remove();
  });

  it('keeps what was typed after a click elsewhere, and opens that', async () => {
    fireEvent.change(field(), { target: { value: 'torq' } });
    // The listener for clicks elsewhere starts a tick after it is drawn.
    await act(() => new Promise((done) => setTimeout(done, 0)));
    act(() => field().blur());
    fireEvent.click(document.body);
    expect(rows()).toHaveLength(0);
    expect(field()).toHaveValue('torq');

    fireEvent.click(screen.getByRole('button', { name: 'Open' }));
    expect(opened).toEqual(['APP Torq']);
    expect(field()).toHaveValue(LINK);
  });
});
