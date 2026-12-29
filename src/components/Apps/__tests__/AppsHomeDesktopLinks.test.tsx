import { ThemeProvider } from '@mui/material/styles';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  // GO's i18n setup registers itself when a module it reaches loads it.
  initReactI18next: { type: '3rdParty', init: () => undefined },
  useTranslation: () => ({ i18n: { language: 'en' }, t: (k: string) => k }),
}));
vi.mock('../SortablePinnedApps', () => ({ SortablePinnedApps: () => null }));
vi.mock('../AppThumbnailAvatar', () => ({ AppThumbnailAvatar: () => null }));

import { availableQappsAtom } from '../../../atoms/appsAtoms';
import { lightTheme } from '../../../styles/theme-light';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import { AppsHomeDesktop } from '../AppsHomeDesktop';

vi.mock('../../Mobile/goLauncher/useGoLauncher', () => ({
  useGoLauncher: () => ({ items: [] }),
}));

// The tablet apps home's search opens every kind of qortal:// link GO
// opens (openQortalLink.ts).
describe("AppsHomeDesktop's search, given a qortal:// link", () => {
  const WATCHED = ['addTab', 'open-apps-mode', 'openAppPage'];
  let events: [string, unknown][] = [];
  const record = (e: Event) => events.push([e.type, (e as CustomEvent).detail]);

  beforeEach(() => {
    vi.useFakeTimers();
    events = [];
    WATCHED.forEach((name) => document.addEventListener(name, record));
    const store = createStore();
    store.set(availableQappsAtom, [
      { service: 'APP', name: 'Q-Tube' },
      { service: 'APP', name: 'Q-Mail' },
    ] as never);
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <AppsHomeDesktop setMode={vi.fn()} myApp={null} myWebsite={null} />
        </ThemeProvider>
      </Provider>
    );
  });

  afterEach(() => {
    WATCHED.forEach((name) => document.removeEventListener(name, record));
    cleanup();
    vi.useRealTimers();
  });

  const search = (text: string) => {
    const input = screen.getByRole('textbox');
    act(() => {
      fireEvent.change(input, { target: { value: text } });
    });
    act(() => {
      fireEvent.keyDown(input, { key: 'Enter' });
      vi.runAllTimers();
    });
  };

  it("opens an app's page, not the app", () => {
    search('qortal://use-app-page/APP/Q-Blog');
    expect(events).toEqual([
      ['open-apps-mode', {}],
      ['openAppPage', { data: { name: 'Q-Blog', service: 'APP' } }],
    ]);
  });

  it('opens a Q-App in a tab', () => {
    search('APP/Q-Tube/video/abc');
    expect(events).toEqual([
      [
        'addTab',
        {
          data: {
            service: 'APP',
            name: 'Q-Tube',
            identifier: undefined,
            path: 'video/abc',
          },
        },
      ],
      ['open-apps-mode', {}],
    ]);
  });

  it('opens what is typed also after the list was put away', () => {
    const input = screen.getByRole('textbox');
    fireEvent.change(input, { target: { value: 'APP/Q-Tube' } });
    fireEvent.keyDown(input, { key: 'Escape' });
    expect(document.querySelector('[data-search-row]')).toBeNull();
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(events[0]).toEqual([
      'addTab',
      { data: expect.objectContaining({ service: 'APP', name: 'Q-Tube' }) },
    ]);
  });

  it('opens a suggestion only when it was picked', () => {
    const input = screen.getByRole('textbox');
    act(() => input.focus());
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(events).toEqual([]);
    fireEvent.keyDown(input, { key: 'ArrowDown' });
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(events.map(([name]) => name)).toContain('addTab');
  });

  it('leaves the field with what it opened', () => {
    const input = screen.getByRole('textbox');
    act(() => input.focus());
    search('q-tube');
    expect(events[0]).toEqual([
      'addTab',
      { data: { service: 'APP', name: 'Q-Tube' } },
    ]);
    expect(input).not.toHaveFocus();
  });

  it('puts the list away with Back', () => {
    const back = () =>
      act(() =>
        window.dispatchEvent(
          new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true })
        )
      );
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'q' } });
    expect(document.querySelector('[data-search-row]')).not.toBeNull();
    back();
    expect(document.querySelector('[data-search-row]')).toBeNull();
  });

  it('opens nothing for a link that climbs into another app (GO-21)', () => {
    search('qortal://APP/Q-Wallets/../../render/APP/Evil');
    // Words like any other: the library is searched for them.
    expect(events).toEqual([['open-apps-mode', {}]]);
  });
});
