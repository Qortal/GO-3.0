import { ThemeProvider } from '@mui/material/styles';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  // GO's i18n setup registers itself when a module it reaches loads it.
  initReactI18next: { type: '3rdParty', init: () => undefined },
  useTranslation: () => ({ i18n: { language: 'en' }, t: (k: string) => k }),
}));
vi.mock('../SortablePinnedApps', () => ({ SortablePinnedApps: () => null }));
vi.mock('../AppThumbnailAvatar', () => ({ AppThumbnailAvatar: () => null }));

import { lightTheme } from '../../../styles/theme-light';
import { AppsHomeDesktop } from '../AppsHomeDesktop';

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
    render(
      <ThemeProvider theme={lightTheme}>
        <AppsHomeDesktop setMode={vi.fn()} myApp={null} myWebsite={null} />
      </ThemeProvider>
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

  it('opens nothing for a link that climbs into another app (GO-21)', () => {
    search('qortal://APP/Q-Wallets/../../render/APP/Evil');
    expect(events).toEqual([]);
  });
});
