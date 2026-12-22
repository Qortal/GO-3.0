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

beforeEach(() => {
  vi.useFakeTimers({ shouldAdvanceTime: true });
  vi.clearAllMocks();
  localStorage.clear();
  const store = getDefaultStore();
  store.set(userInfoAtom, { name: 'Viewer', address: 'QViewer' } as any);
  store.set(quitterDashboardFeedCacheAtom, null as any);
  api.fetchQuitterFollowedNames.mockResolvedValue(['Alice']);
  // The accounts the reader follows haven't posted yet.
  api.fetchQuitterFeedPage.mockResolvedValue(feedPage([]));
  api.fetchTorqHiddenUsers.mockResolvedValue([]);
});

afterEach(() => {
  vi.useRealTimers();
});

describe('QuitterFeedWidget checking for new posts', () => {
  it('checks an empty feed too, and shows the first post that comes in', async () => {
    render(widget());
    await loadedEmpty();

    api.fetchQuitterFeedPage.mockResolvedValue(feedPage([post('Alice', 'p1')]));
    await waitPoll();

    expect(api.fetchQuitterFeedPage).toHaveBeenCalledTimes(2);
    // There is no list to show "1 new post" above: it is there at once.
    expect(shownIds()).toEqual(['Alice:p1']);
    expect(pendingIds()).toEqual([]);
  });

  it('shows a first post made while Home was hidden at its next check', async () => {
    const view = render(widget());
    await loadedEmpty();

    act(() => view.rerender(widget(0, false)));
    api.fetchQuitterFeedPage.mockResolvedValue(feedPage([post('Alice', 'p1')]));
    // Ten minutes in an app tab.
    await act(() => vi.advanceTimersByTimeAsync(10 * 60_000));
    act(() => view.rerender(widget(0, true)));
    await waitPoll();

    expect(shownIds()).toEqual(['Alice:p1']);
  });

  it('checks a feed whose posts all left as hidden in Torq', async () => {
    api.fetchQuitterFeedPage.mockResolvedValue(
      feedPage([post('Spammer', 'p2')])
    );
    render(widget());
    await waitFor(() => expect(shownIds()).toEqual(['Spammer:p2']));

    // Hidden in Torq since: a refresh picks the list up and the post leaves.
    api.fetchTorqHiddenUsers.mockResolvedValue(['Spammer']);
    api.fetchQuitterFeedPage.mockResolvedValue(feedPage([]));
    await waitPoll();
    await waitFor(() => expect(shownIds()).toEqual([]));

    api.fetchQuitterFeedPage.mockResolvedValue(feedPage([post('Alice', 'p1')]));
    await waitPoll();

    expect(shownIds()).toEqual(['Alice:p1']);
  });

  it('drops "not following anyone" once a followed post comes in', async () => {
    api.fetchQuitterFollowedNames.mockResolvedValue([]);
    render(widget());
    await loadedEmpty();
    expect(feedCache()?.followingEmptyReason).toBe('no-following');

    // The reader follows Alice in Torq; her post comes in at a check.
    api.fetchQuitterFollowedNames.mockResolvedValue(['Alice']);
    api.fetchQuitterFeedPage.mockResolvedValue(feedPage([post('Alice', 'p1')]));
    await waitPoll();

    expect(shownIds()).toEqual(['Alice:p1']);
    // If Alice's post leaves later (hidden in Torq), the feed has no posts;
    // the reader still follows someone.
    expect(feedCache()?.followingEmptyReason).toBeNull();
  });

  it('keeps "N new posts" above a feed that shows posts', async () => {
    api.fetchQuitterFeedPage.mockResolvedValue(feedPage([post('Alice', 'p1')]));
    render(widget());
    await waitFor(() => expect(shownIds()).toEqual(['Alice:p1']));

    api.fetchQuitterFeedPage.mockResolvedValue(
      feedPage([post('Alice', 'p2'), post('Alice', 'p1')])
    );
    await waitPoll();

    expect(shownIds()).toEqual(['Alice:p1']);
    expect(pendingIds()).toEqual(['Alice:p2']);
  });
});

describe('QuitterFeedWidget refreshing an empty feed', () => {
  it('loads it again and finds a first post made elsewhere', async () => {
    api.fetchQuitterFollowedNames.mockResolvedValue([]);
    const view = render(widget(0));
    await loadedEmpty();
    expect(feedCache()?.followingEmptyReason).toBe('no-following');

    // The account follows someone in Torq itself, then refreshes Home's feed.
    api.fetchQuitterFollowedNames.mockResolvedValue(['Alice']);
    api.fetchQuitterFeedPage.mockResolvedValue(feedPage([post('Alice', 'p1')]));
    view.rerender(widget(1));

    await waitFor(() => expect(shownIds()).toEqual(['Alice:p1']));
    expect(api.fetchQuitterFollowedNames).toHaveBeenCalledTimes(2);
    expect(feedCache()?.followingEmptyReason).toBeNull();
  });
});
