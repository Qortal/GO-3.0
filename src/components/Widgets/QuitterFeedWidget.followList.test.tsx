import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';

// The real feed API runs, with its 5-minute cache of follow lists; only the
// node is faked, through fetch.
vi.mock('../../utils/globalApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/globalApi')>()),
  getBaseApiReact: () => 'http://node.test',
  getBaseApiReactForAvatar: () => 'http://node.test',
}));

const hidden = vi.hoisted(() => ({ fetchTorqHiddenUsers: vi.fn() }));
vi.mock('./quitter/torqHiddenUsers', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./quitter/torqHiddenUsers')>()),
  fetchTorqHiddenUsers: hidden.fetchTorqHiddenUsers,
}));
vi.mock('../../plugins/ShareReceiver', () => ({
  ShareReceiver: { setShareTarget: vi.fn(async () => undefined) },
}));

// Keys stand in for the strings: the Try Again button is
// quitter_feed.retry_following.
i18n.init({ lng: 'en', resources: { en: { core: {} } } });

import { getDefaultStore } from 'jotai';
import {
  quitterDashboardFeedCacheAtom,
  userInfoAtom,
} from '../../atoms/global';
import { QuitterFeedWidget } from './QuitterFeedWidget';

const FOLLOW_PREFIX = 'gY.TWOeB25Co.7';
const POST_PREFIX = 'MhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-';
const TRY_AGAIN = 'quitter_feed.retry_following';

/**
 * A node where `reader` follows Alice, who has one post. While `down` is set,
 * the read of the follow data (POST /arbitrary/resources/onchain/data) gets
 * Core's answer for a repository problem: HTTP 500 with a JSON error body.
 */
const mockNode = (reader: string) => {
  const node = { down: true };
  const fetchMock = vi.fn(
    async (url: string, init?: { method?: string; body?: string }) => {
      if (init?.method === 'POST') {
        if (node.down) {
          return {
            ok: false,
            status: 500,
            json: async () => ({ error: 5, message: 'repository issue' }),
          };
        }
        const asked = JSON.parse(init.body as string) as {
          identifier: string;
        }[];
        return {
          ok: true,
          status: 200,
          json: async () =>
            asked.map(({ identifier }) => ({
              identifier,
              data: btoa(JSON.stringify({ followedName: 'Alice' })),
            })),
        };
      }
      if (String(url).includes('/arbitrary/DOCUMENT/')) {
        const body = JSON.stringify({
          name: 'Alice',
          text: 'hello from Alice',
          timestamp: 1_700_000_000_000,
        });
        return { ok: true, status: 200, text: async () => body };
      }
      const identifier = new URL(String(url)).searchParams.get('identifier');
      const results =
        identifier === FOLLOW_PREFIX
          ? [
              {
                created: 1_700_000_000_000,
                identifier: `${FOLLOW_PREFIX}alice`,
                latestSignature: 'follow-sig',
                name: reader,
                service: 'DOCUMENT',
                size: 96,
              },
            ]
          : identifier === POST_PREFIX
            ? [
                {
                  created: 1_700_000_000_000,
                  identifier: `${POST_PREFIX}post1`,
                  latestSignature: 'post-sig',
                  name: 'Alice',
                  service: 'DOCUMENT',
                  size: 500,
                },
              ]
            : [];
      return { ok: true, status: 200, json: async () => results };
    }
  );
  vi.stubGlobal('fetch', fetchMock);
  const followDataReads = () =>
    fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST').length;
  return { node, followDataReads };
};

const theme = createTheme({ palette: { border: { main: '#888' } } as any });
const widget = (refreshToken = 0) => (
  <ThemeProvider theme={theme}>
    <I18nextProvider i18n={i18n}>
      <QuitterFeedWidget refreshToken={refreshToken} />
    </I18nextProvider>
  </ThemeProvider>
);

const feedCache = () => getDefaultStore().get(quitterDashboardFeedCacheAtom);
const shownTexts = () => feedCache()?.items.map((entry) => entry.text);

const renderWidget = (reader: string) => {
  getDefaultStore().set(userInfoAtom, {
    address: `Q${reader}`,
    name: reader,
  } as any);
  const view = render(widget(0));
  // Home's refresh button for the Torq Feed window raises refreshToken.
  return { refresh: (token: number) => view.rerender(widget(token)) };
};

const failedWithTryAgain = async () => {
  expect(
    await screen.findByRole('button', { name: TRY_AGAIN })
  ).toBeInTheDocument();
  expect(feedCache()?.initialFeedState).toBe('error');
  expect(feedCache()?.followingEmptyReason).toBeNull();
};

describe('Torq Following feed when the node refuses the follow list', () => {
  beforeEach(() => {
    localStorage.clear();
    getDefaultStore().set(quitterDashboardFeedCacheAtom, null as any);
    hidden.fetchTorqHiddenUsers.mockReset();
    hidden.fetchTorqHiddenUsers.mockResolvedValue([]);
    vi.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('says the feed failed, with Try Again, not that the reader follows nobody', async () => {
    mockNode('Reader One');
    renderWidget('Reader One');

    await failedWithTryAgain();
  });

  it('shows the followed posts at Try Again once the node answers again', async () => {
    const { node, followDataReads } = mockNode('Reader Two');
    renderWidget('Reader Two');
    await failedWithTryAgain();

    node.down = false;
    fireEvent.click(screen.getByRole('button', { name: TRY_AGAIN }));

    await waitFor(() => expect(shownTexts()).toEqual(['hello from Alice']));
    expect(followDataReads()).toBe(2);
  });

  it('shows them at a refresh of the window too', async () => {
    const { node, followDataReads } = mockNode('Reader Three');
    const view = renderWidget('Reader Three');
    await failedWithTryAgain();

    node.down = false;
    view.refresh(1);

    await waitFor(() => expect(shownTexts()).toEqual(['hello from Alice']));
    expect(followDataReads()).toBe(2);
  });
});
