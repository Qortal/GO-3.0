import React, { createContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';

// --- Mocks ---

vi.mock('../../../utils/globalApi', () => ({
  getBaseApiReactForAvatar: () => 'http://localhost:12391',
}));

vi.mock('../../../App', () => ({
  getBaseApiReact: () => 'http://localhost:12391',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
  extStates: {},
}));

vi.mock('../../../background/background', () => ({
  groupApi: 'http://localhost:12391',
  groupApiSocket: 'ws://localhost:12391',
  cleanUrl: vi.fn((url: string) => url),
  getProtocol: vi.fn(() => 'http'),
  performPowTask: vi.fn(async () => ({ success: true, nonce: 0, hash: '00' })),
}));

const mockExecuteEvent = vi.fn();
vi.mock('../../../utils/events', () => ({
  executeEvent: (...args: any[]) => mockExecuteEvent(...args),
  subscribeToEvent: vi.fn(),
  unsubscribeFromEvent: vi.fn(),
}));

// --- i18n ---

i18n.init({
  lng: 'en',
  fallbackLng: 'en',
  resources: {
    en: {
      group: {
        dashboard: {
          explore_all_q_apps: 'Explore All Q-Apps',
          featured_q_apps: 'Featured Q-Apps',
          featured_q_apps_subtitle:
            'Launch trusted community apps directly from your dashboard.',
          featured_q_chat_eyebrow: 'NATIVE',
          featured_q_chat_keyword_connect: 'connect.',
          featured_q_chat_keyword_freely: 'freely.',
          featured_q_chat_keyword_talk: 'talk.',
          featured_q_chat_subtitle:
            'Your conversations, your groups, your network.\nPowered by Reticulum\nValidated on Qortal Blockchain',
          featured_q_tube_eyebrow: 'Always on',
          featured_q_tube_keyword_share: 'share.',
          featured_q_tube_keyword_watch: 'watch.',
          featured_q_tube_keyword_own: 'own it.',
          featured_q_tube_subtitle:
            'Network-hosted video drops, weird clips, and creator rabbit holes.',
          open_q_app: 'Open Q-App',
          open_q_chat: 'Open Q-Chat',
          reduce_motion: 'Reduce motion',
        },
      },
    },
  },
  interpolation: { escapeValue: false },
});

// --- Component ---

import {
  FEATURED_PREVIEW_EXPAND_DELAY_MS,
  HomeFeaturedApps,
} from '../HomeFeaturedApps';
import { featuredMoreApps } from '../featuredMoreApps';
import {
  HUB_ONBOARDING_QCHAT_CARD_LOCK_ATTRIBUTE,
  HUB_ONBOARDING_QCHAT_CARD_LOCK_EVENT,
} from '../../Onboarding/hubOnboarding';

const FEATURED_APP_NAMES = [
  'Q-Tube',
  'Torq',
  'Q-Mail',
  'SubWire',
  'Q-Trade',
  'Q-Chat',
];

const theme = createTheme({
  palette: {
    background: {
      surface: '#f8fafc',
    },
    border: {
      subtle: 'rgba(15, 23, 42, 0.12)',
    },
  } as any,
});

const renderComponent = (props = {}) =>
  render(
    <ThemeProvider theme={theme}>
      <I18nextProvider i18n={i18n}>
        <HomeFeaturedApps {...props} />
      </I18nextProvider>
    </ThemeProvider>
  );

describe('HomeFeaturedApps', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    document.body.removeAttribute(HUB_ONBOARDING_QCHAT_CARD_LOCK_ATTRIBUTE);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('renders the section title', () => {
    renderComponent();
    expect(screen.getByText('Featured Q-Apps')).toBeInTheDocument();
  });

  it('renders a tile for every featured app', () => {
    renderComponent();
    for (const appName of FEATURED_APP_NAMES) {
      expect(screen.getAllByText(appName).length).toBeGreaterThan(0);
    }
    expect(screen.queryByText('Q-Blog')).not.toBeInTheDocument();
  });

  it('shows Torq, where Home posts, in place of Quitter', () => {
    renderComponent();
    expect(screen.getByRole('button', { name: 'Torq' })).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Quitter' })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Torq' }));
    expect(mockExecuteEvent).toHaveBeenCalledWith('addTab', {
      data: { service: 'APP', name: 'Torq' },
    });
  });

  it('renders a clickable tile for each featured app', () => {
    renderComponent();
    for (const appName of FEATURED_APP_NAMES) {
      expect(screen.getByRole('button', { name: appName })).toBeInTheDocument();
    }
  });

  it('fires addTab and open-apps-mode events when an app is opened', () => {
    renderComponent();
    const firstAppName = FEATURED_APP_NAMES[0];
    fireEvent.click(screen.getByRole('button', { name: firstAppName }));

    expect(mockExecuteEvent).toHaveBeenCalledWith('addTab', {
      data: { service: 'APP', name: firstAppName },
    });
    expect(mockExecuteEvent).toHaveBeenCalledWith('open-apps-mode', {});
  });

  it('opens Q-Chat as a Hub-owned internal tab', () => {
    // jsdom has no matchMedia; a desktop-width viewport keeps the tab path.
    vi.stubGlobal(
      'matchMedia',
      vi.fn(() => ({ matches: false }) as unknown as MediaQueryList)
    );
    renderComponent();
    fireEvent.click(screen.getByRole('button', { name: 'Q-Chat' }));

    expect(mockExecuteEvent).toHaveBeenCalledWith('addTab', {
      data: {
        internal: 'q-chat',
        name: 'Q-Chat',
        service: 'INTERNAL',
      },
    });
    expect(mockExecuteEvent).toHaveBeenCalledWith('open-apps-mode', {});
  });

  it('keeps Q-Chat collapsed and restores hover expansion after the tour unlocks it', () => {
    vi.useFakeTimers();
    window.sessionStorage.setItem('dashboard-featured-qchat-preview-seen', '1');
    document.body.setAttribute(HUB_ONBOARDING_QCHAT_CARD_LOCK_ATTRIBUTE, '');
    renderComponent();

    const qChatCard = screen.getByRole('button', { name: 'Q-Chat' });
    fireEvent.mouseEnter(qChatCard);
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(
      screen.queryByRole('button', { name: 'Open Q-Chat' })
    ).not.toBeInTheDocument();

    document.body.removeAttribute(HUB_ONBOARDING_QCHAT_CARD_LOCK_ATTRIBUTE);
    act(() => {
      window.dispatchEvent(
        new CustomEvent(HUB_ONBOARDING_QCHAT_CARD_LOCK_EVENT)
      );
    });

    fireEvent.mouseEnter(qChatCard);
    act(() => {
      vi.advanceTimersByTime(FEATURED_PREVIEW_EXPAND_DELAY_MS + 1);
    });
    expect(
      screen.getByRole('button', { name: 'Open Q-Chat' })
    ).toBeInTheDocument();
  });

  it('expands both animated cards during normal hover', () => {
    vi.useFakeTimers();
    window.sessionStorage.setItem('dashboard-featured-qchat-preview-seen', '1');
    renderComponent();

    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Q-Chat' }));
    act(() => {
      vi.advanceTimersByTime(FEATURED_PREVIEW_EXPAND_DELAY_MS + 1);
    });
    expect(
      screen.getByRole('button', { name: 'Open Q-Chat' })
    ).toBeInTheDocument();

    fireEvent.mouseLeave(screen.getByRole('button', { name: 'Open Q-Chat' }));
    act(() => {
      vi.advanceTimersByTime(100);
    });
    fireEvent.mouseEnter(screen.getByRole('button', { name: 'Q-Tube' }));
    act(() => {
      vi.advanceTimersByTime(FEATURED_PREVIEW_EXPAND_DELAY_MS + 1);
    });
    expect(
      screen.getByRole('button', { name: 'Open Q-App' })
    ).toBeInTheDocument();
  });

  it('opens the app library from the footer CTA', () => {
    renderComponent();
    fireEvent.click(
      screen.getByRole('button', { name: /Explore All Q-Apps/i })
    );

    expect(mockExecuteEvent).toHaveBeenCalledWith('openAppsLibrarySearch', {
      data: { query: '' },
    });
    expect(mockExecuteEvent).toHaveBeenCalledWith('open-apps-mode', {});
  });

  it('runs the intro preview timer without throwing', () => {
    vi.useFakeTimers();

    renderComponent();

    act(() => {
      vi.runOnlyPendingTimers();
    });

    expect(screen.getByText('Featured Q-Apps')).toBeInTheDocument();
  });

  it('shows a tile tagline only when it fits beside the icon', () => {
    // jsdom has no layout: give the Q-Tube tagline a slot narrower than its
    // text, and the Q-Chat one enough room.
    const rect = (width: number) =>
      ({
        width,
        height: 0,
        top: 0,
        left: 0,
        right: width,
        bottom: 0,
        x: 0,
        y: 0,
        toJSON: () => ({}),
      }) as DOMRect;
    const spy = vi
      .spyOn(HTMLElement.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: HTMLElement) {
        const text = this.textContent || '';
        const isTagline = this.getAttribute('aria-hidden') === 'true';
        if (text.startsWith('watch.')) return rect(isTagline ? 40 : 52);
        if (text.startsWith('talk.')) return rect(isTagline ? 80 : 65);
        return rect(0);
      });
    try {
      renderComponent();

      const tagline = (first: string) =>
        screen.getByText(first).closest('[aria-hidden="true"]') as HTMLElement;
      expect(tagline('watch.')).toHaveStyle({ visibility: 'hidden' });
      expect(tagline('talk.')).toHaveStyle({ visibility: 'visible' });
    } finally {
      spy.mockRestore();
    }
  });

  describe('in a bigger Home window', () => {
    const MORE_APPS = featuredMoreApps(FEATURED_APP_NAMES);
    type StubObserver = {
      callback: ResizeObserverCallback;
      targets: Element[];
      disconnected: boolean;
    };
    let observers: StubObserver[];

    beforeEach(() => {
      observers = [];
      // jsdom has no layout: this stands in for the tiles area's size. Its
      // grid still has 4 columns of rows up to 124 px (from its styles).
      // The tile taglines measure themselves with observers too.
      vi.stubGlobal(
        'ResizeObserver',
        class {
          entry: StubObserver;
          constructor(callback: ResizeObserverCallback) {
            this.entry = { callback, targets: [], disconnected: false };
            observers.push(this.entry);
          }
          observe(target: Element) {
            this.entry.targets.push(target);
          }
          unobserve() {}
          disconnect() {
            this.entry.disconnected = true;
          }
        }
      );
    });

    afterEach(() => {
      vi.unstubAllGlobals();
    });

    /** The observer of the tiles area: the one box around the tiles. */
    const tilesObserver = () => {
      const found = observers.filter((observer) =>
        observer.targets.some(
          (target) =>
            target.querySelector('button') !== null &&
            target.closest('button') === null
        )
      );
      expect(found).toHaveLength(1);
      return found[0];
    };

    const resizeTiles = (height: number) => {
      const observer = tilesObserver();
      act(() => {
        observer.callback(
          [{ contentRect: { height } } as ResizeObserverEntry],
          {} as ResizeObserver
        );
      });
    };

    const moreAppShown = (appName: string) =>
      screen.queryByRole('button', { name: appName }) !== null;

    it('shows no more apps at the default size', () => {
      window.sessionStorage.setItem(
        'dashboard-featured-qchat-preview-seen',
        '1'
      );
      renderComponent();

      // Two rows of 124 px and a 12 px gap, in about 262 px.
      resizeTiles(262);
      expect(MORE_APPS.some(moreAppShown)).toBe(false);
    });

    it('shows more official apps in whole rows, after its own', () => {
      window.sessionStorage.setItem(
        'dashboard-featured-qchat-preview-seen',
        '1'
      );
      const { unmount } = renderComponent();
      const observer = tilesObserver();

      // A third row fits: four more apps.
      resizeTiles(396);
      for (const appName of MORE_APPS.slice(0, 4)) {
        expect(
          screen.getByRole('button', { name: appName })
        ).toBeInTheDocument();
      }
      expect(moreAppShown(MORE_APPS[4])).toBe(false);
      // In reading order, after the window's own tiles.
      const tiles = ['Q-Chat', ...MORE_APPS.slice(0, 4)].map((name) =>
        screen.getByRole('button', { name })
      );
      for (let index = 1; index < tiles.length; index += 1) {
        expect(
          tiles[index - 1].compareDocumentPosition(tiles[index]) &
            Node.DOCUMENT_POSITION_FOLLOWING
        ).toBeTruthy();
      }

      // A row and a bit is still one row.
      resizeTiles(531);
      expect(MORE_APPS.slice(0, 4).every(moreAppShown)).toBe(true);
      expect(moreAppShown(MORE_APPS[4])).toBe(false);

      // Smaller again: they go.
      resizeTiles(395);
      expect(MORE_APPS.some(moreAppShown)).toBe(false);

      unmount();
      expect(observer.disconnected).toBe(true);
    });

    it('keeps them while Home is hidden (no size)', () => {
      window.sessionStorage.setItem(
        'dashboard-featured-qchat-preview-seen',
        '1'
      );
      renderComponent();
      resizeTiles(396);
      resizeTiles(0);
      expect(MORE_APPS.slice(0, 4).every(moreAppShown)).toBe(true);
    });

    it('opens a further app like the others', () => {
      window.sessionStorage.setItem(
        'dashboard-featured-qchat-preview-seen',
        '1'
      );
      renderComponent();
      resizeTiles(396);

      fireEvent.click(screen.getByRole('button', { name: MORE_APPS[0] }));
      expect(mockExecuteEvent).toHaveBeenCalledWith('addTab', {
        data: { service: 'APP', name: MORE_APPS[0] },
      });
    });
  });
});
