import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { Activity } from 'react';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';

const api = vi.hoisted(() => ({
  fetchQuitterFeedPage: vi.fn(),
  fetchQuitterFollowedNames: vi.fn(),
  fetchTorqHiddenUsers: vi.fn(),
}));

vi.mock('./quitter/quitterFeedApi', () => ({
  fetchQuitterFeedPage: api.fetchQuitterFeedPage,
  fetchQuitterFollowedNames: api.fetchQuitterFollowedNames,
}));
vi.mock('./quitter/torqHiddenUsers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./quitter/torqHiddenUsers')>()),
  fetchTorqHiddenUsers: api.fetchTorqHiddenUsers,
}));
vi.mock('../../plugins/ShareReceiver', () => ({
  ShareReceiver: { setShareTarget: vi.fn(async () => undefined) },
}));

i18n.init({ lng: 'en', resources: { en: { core: {} } } });

import { getDefaultStore } from 'jotai';
import {
  quitterDashboardFeedCacheAtom,
  userInfoAtom,
} from '../../atoms/global';
import { QuitterFeedWidget } from './QuitterFeedWidget';
import type { QuitterFeedItem } from './quitter/quitterFeedTypes';

// FEED_POLL_INTERVAL_MS in QuitterFeedWidget.tsx.
const POLL_MS = 90_000;
const waitPoll = () => act(() => vi.advanceTimersByTimeAsync(POLL_MS + 1_000));

const post = (author: string, identifier: string): QuitterFeedItem => ({
  author,
  avatarUrl: '',
  hasVideo: false,
  id: `${author}:${identifier}`,
  identifier,
  images: [],
  latestSignature: 's',
  publishedAt: 1,
  searchCreatedAt: 1,
  service: 'DOCUMENT',
  text: `post ${identifier} by ${author}`,
});

const feedPage = (items: QuitterFeedItem[]) => ({
  hasMore: false,
  items,
  nextOffset: items.length,
});

const theme = createTheme({ palette: { border: { main: '#888' } } as any });
const widget = (refreshToken = 0, homeShown = true) => (
  <ThemeProvider theme={theme}>
    <I18nextProvider i18n={i18n}>
      {/* Home keeps its windows mounted inside <Activity>, hidden while an
          app tab is on screen. */}
      <Activity mode={homeShown ? 'visible' : 'hidden'}>
        <QuitterFeedWidget refreshToken={refreshToken} />
      </Activity>
    </I18nextProvider>
  </ThemeProvider>
);

const feedCache = () => getDefaultStore().get(quitterDashboardFeedCacheAtom);
const shownIds = () => feedCache()?.items.map((entry) => entry.id);
const pendingIds = () => feedCache()?.pendingItems.map((entry) => entry.id);

const loadedEmpty = async () => {
  await waitFor(() => {
    expect(feedCache()?.initialFeedState).toBe('success');
    expect(shownIds()).toEqual([]);
  });
  expect(api.fetchQuitterFeedPage).toHaveBeenCalledTimes(1);
};

let hidden = false;
const setPageHidden = (next: boolean) => {
  hidden = next;
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.clearAllMocks();
  localStorage.clear();
  hidden = false;
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });
  const store = getDefaultStore();
  store.set(userInfoAtom, { name: 'Viewer', address: 'QViewer' } as any);
  store.set(quitterDashboardFeedCacheAtom, null as any);
  api.fetchQuitterFollowedNames.mockResolvedValue(['Alice']);
  api.fetchQuitterFeedPage.mockResolvedValue(feedPage([]));
  api.fetchTorqHiddenUsers.mockResolvedValue([]);
});

afterEach(() => {
  delete (document as { hidden?: boolean }).hidden;
  vi.useRealTimers();
});

describe('QuitterFeedWidget while GO is in the background', () => {
  it('does not check for new posts in the background, and checks once right after the return', async () => {
    render(widget());
    await loadedEmpty();

    act(() => setPageHidden(true));
    api.fetchQuitterFeedPage.mockResolvedValue(feedPage([post('Alice', 'p1')]));
    // Ten minutes in the background.
    await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
    expect(api.fetchQuitterFeedPage).toHaveBeenCalledTimes(1);

    act(() => setPageHidden(false));
    // The first frame back, then the check.
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(api.fetchQuitterFeedPage).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(shownIds()).toEqual(['Alice:p1']));

    // Then every 90 s again while on screen.
    await waitPoll();
    expect(api.fetchQuitterFeedPage).toHaveBeenCalledTimes(3);
  });

  it('checks as soon as Home shows when GO came back to another section', async () => {
    const view = render(widget());
    await loadedEmpty();

    // Past the first check's time in the background, then back into a chat.
    act(() => setPageHidden(true));
    await act(() => vi.advanceTimersByTimeAsync(2 * 60_000));
    view.rerender(widget(0, false));
    act(() => setPageHidden(false));
    await act(() => vi.advanceTimersByTimeAsync(5_000));
    expect(api.fetchQuitterFeedPage).toHaveBeenCalledTimes(1);

    api.fetchQuitterFeedPage.mockResolvedValue(feedPage([post('Alice', 'p1')]));
    view.rerender(widget(0, true));
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(api.fetchQuitterFeedPage).toHaveBeenCalledTimes(2);
    await waitFor(() => expect(shownIds()).toEqual(['Alice:p1']));

    // Then every 90 s again.
    await waitPoll();
    expect(api.fetchQuitterFeedPage).toHaveBeenCalledTimes(3);
  });

  it('does not check on a return when the next check is not due yet', async () => {
    render(widget());
    await loadedEmpty();

    act(() => setPageHidden(true));
    await act(() => vi.advanceTimersByTimeAsync(20_000));
    act(() => setPageHidden(false));
    await act(() => vi.advanceTimersByTimeAsync(1_000));
    expect(api.fetchQuitterFeedPage).toHaveBeenCalledTimes(1);

    await waitPoll();
    expect(api.fetchQuitterFeedPage).toHaveBeenCalledTimes(2);
  });
});
