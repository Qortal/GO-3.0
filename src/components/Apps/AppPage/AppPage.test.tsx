import React, { createContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';
import { createStore, Provider } from 'jotai';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const show = vi.fn();
const getFee = vi.fn();
vi.mock('../../../App', () => ({
  getBaseApiReact: () => 'http://node',
  QORTAL_APP_CONTEXT: createContext({
    show: (...args: unknown[]) => show(...args),
  }),
}));
// Listeners are real, so a test can close GO's windows; nothing else sends.
vi.mock('../../../utils/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/events')>()),
  executeEvent: vi.fn(),
}));
vi.mock('../../../background/background', () => ({
  getFee: (...args: unknown[]) => getFee(...args),
  createEndpoint: vi.fn(async (path: string) => `http://node${path}`),
}));
vi.mock('../AppsNavBarDesktop', () => ({ saveToLocalStorage: vi.fn() }));
vi.mock('../../../hooks/useAppRatings', () => ({
  useAppRating: () => ({ refresh: vi.fn() }),
}));
vi.mock('../../Group/groupApi', () => ({
  getPrimaryNamesForAddresses: vi.fn(async (addresses: string[]) =>
    Object.fromEntries(
      addresses.map((address) => [address, `name-of-${address}`])
    )
  ),
}));
// Addresses from public keys: the key itself, so the test can tell them apart.
vi.mock('../../../utils/generateWallet/publicKeyToAddress', () => ({
  default: (bytes: Uint8Array) => `Q${Array.from(bytes).join('.')}`,
}));
vi.mock('../../../encryption/Base58', () => ({
  default: {
    decode: (key: string) => new Uint8Array([key.length, key.charCodeAt(0)]),
  },
}));
vi.mock('../../Snackbar/Snackbar', () => ({
  CustomizedSnackbars: ({ open, info }: any) =>
    open && info ? <div role="status">{info.message}</div> : null,
}));

import { AppInfo } from '../AppInfo';
import { userInfoAtom } from '../../../atoms/global';
import { executeEvent } from '../../../utils/events';
import { resetAppNodeStatusForTests } from '../appNodeStatus';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import { CLOSE_GO_WINDOWS_EVENT } from '../../../utils/closeGoWindows';
import { appReviewKey, replyIdentifier, replyPrefixOf } from './appPageIds';
import { AppReviewsSection } from './AppReviewsSection';
import type { ReviewThread } from './appReviews';
import { clearAppPageEdits } from './appPageEdits';
import { clearSavedAppPages } from './savedAppPage';
import { clearAppPageCache } from './useAppPage';
import { clearReviewRecordCache } from './useAppReviews';

const KEY = appReviewKey('APP', 'Q-Blog');
/** The search for the signed-in user's own review. */
const OWN_SEARCH = `identifier=${KEY}&prefix=true&includemetadata=true&name=Me&`;
const REPLY = replyIdentifier(KEY, 'abcdef');
const addressOf = (key: string) => `Q${key.length}.${key.charCodeAt(0)}`;
const CREATOR_KEY = 'CREATORKEY';

type Handler = (url: string, init?: RequestInit) => unknown;

/** A fetch that never answers, until the request is aborted. */
const never: Handler = (_url, init) =>
  new Promise((_resolve, reject) =>
    init?.signal?.addEventListener('abort', () =>
      reject(new DOMException('Aborted', 'AbortError'))
    )
  );

/** Core's answer for a poll it doesn't have. */
const noPoll: Handler = () =>
  new Response(
    JSON.stringify({ error: 501, message: '!!en:ApiError.POLL_NO_EXISTS!!' }),
    { status: 404 }
  );

const RATING_POLL = {
  pollName: 'app-library-APP-rating-Q-Blog',
  owner: 'QOwner',
  creatorPublicKey: CREATOR_KEY,
  pollOptions: ['1', '2', '3', '4', '5', 'initialValue-5'].map(
    (optionName) => ({ optionName })
  ),
};

const routes = (overrides: Record<string, unknown> = {}) => {
  const table: Record<string, unknown> = {
    'service=APP&name=Q-Blog': [
      {
        name: 'Q-Blog',
        service: 'APP',
        identifier: 'default',
        latestSignature: 'SIG',
        size: 4096,
        created: 1_600_000_000_000,
        updated: 1_700_000_000_000,
        status: { status: 'READY' },
        metadata: {
          title: 'Q-Blog',
          description: 'Your blog on Qortal',
          categoryName: 'Social',
          tags: ['blog'],
        },
      },
    ],
    'identifier=qhub_app_': [
      {
        name: 'Q-Blog',
        service: 'JSON',
        identifier: 'qhub_app_page_v1_APP',
        latestSignature: 'P1',
      },
      {
        name: 'Q-Blog',
        service: 'IMAGE',
        identifier: 'qhub_app_shots_v1_APP',
        latestSignature: 'S1',
      },
    ],
    '/arbitrary/resource/status/': { status: 'READY' },
    '/arbitrary/JSON/Q-Blog/qhub_app_page_v1_APP': {
      v: 1,
      about: 'A longer story about Q-Blog.',
      whatsNew: 'Comments are faster.',
      version: '2.1.0',
      links: { website: 'https://blog.example/' },
      updated: 1_700_000_000_000,
    },
    'filepath=shots.json': {
      v: 1,
      shots: [
        { file: '1.webp', caption: 'Home' },
        { file: '2.webp', caption: 'Editor' },
      ],
      updated: 5,
    },
    '/polls/votes/app-library-APP-rating-Q-Blog': {
      votes: [
        { optionIndex: 4, voterPublicKey: 'AAAA' },
        { optionIndex: 2, voterPublicKey: 'BB' },
      ],
      voteCounts: [
        { optionName: '1', voteCount: 0 },
        { optionName: '2', voteCount: 0 },
        { optionName: '3', voteCount: 1 },
        { optionName: '4', voteCount: 0 },
        { optionName: '5', voteCount: 1 },
        { optionName: 'initialValue-5', voteCount: 0 },
      ],
    },
    '/polls/app-library-APP-rating-Q-Blog': RATING_POLL,
    [`identifier=${KEY}&`]: [
      {
        name: 'Alice',
        identifier: KEY,
        created: 1_700_000_100_000,
        metadata: { description: 'Great for writing' },
      },
    ],
    [`identifier=${replyPrefixOf(KEY)}&`]: [
      {
        name: 'Q-Blog',
        identifier: REPLY,
        created: 1_700_000_200_000,
        metadata: { title: 'Alice', description: 'Thank you!' },
      },
    ],
    [`/arbitrary/COMMENT/Alice/${KEY}`]: {
      v: 1,
      kind: 'review',
      text: 'Great for writing, and fast.',
      created: 1,
    },
    [`/arbitrary/COMMENT/Q-Blog/${REPLY}`]: {
      v: 1,
      kind: 'reply',
      text: 'Thank you!',
      parent: { name: 'Alice', identifier: KEY },
      created: 2,
    },
    '/names/address/': [{ name: 'Me' }],
    '/names/Alice': { name: 'Alice', owner: addressOf('AAAA') },
    '/names/Q-Blog': { name: 'Q-Blog', owner: 'QOwner' },
    ...overrides,
  };
  return vi
    .spyOn(globalThis, 'fetch')
    .mockImplementation(async (input, init) => {
      const url = String(input);
      // Core keeps one resource per name and service without mode=ALL.
      if (url.includes('/resources/search') && !url.includes('mode=ALL')) {
        return new Response('', { status: 404 });
      }
      const key = Object.keys(table)
        .sort((a, b) => b.length - a.length)
        .find((pattern) => url.includes(pattern));
      if (!key) return new Response('', { status: 404 });
      const value =
        typeof table[key] === 'function'
          ? await (table[key] as Handler)(url, init)
          : table[key];
      if (value instanceof Response) return value;
      return new Response(JSON.stringify(value));
    });
};

const renderPage = (me = { name: 'Me', address: 'QMe' }) => {
  const store = createStore();
  store.set(userInfoAtom, me);
  return render(
    <Provider store={store}>
      <ThemeProvider theme={createTheme()}>
        <I18nextProvider i18n={i18n}>
          <AppInfo app={{ name: 'Q-Blog', service: 'APP' }} myName={me.name} />
        </I18nextProvider>
      </ThemeProvider>
    </Provider>
  );
};

beforeEach(() => {
  clearAppPageCache();
  clearSavedAppPages();
  clearAppPageEdits();
  clearReviewRecordCache();
  resetAppNodeStatusForTests();
  vi.mocked(executeEvent).mockClear();
  getFee.mockReset().mockResolvedValue({ fee: '0.01' });
  show.mockReset().mockResolvedValue(undefined);
  window.sendMessage = vi.fn().mockResolvedValue({ signature: 'TX' });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the app page', () => {
  it('shows the listing, the page, screenshots, ratings and reviews', async () => {
    routes();
    renderPage();
    expect(
      await screen.findByRole('heading', { level: 1, name: 'Q-Blog' })
    ).toBeInTheDocument();
    expect(await screen.findByText('Your blog on Qortal')).toBeInTheDocument();
    expect(
      await screen.findByText('A longer story about Q-Blog.')
    ).toBeInTheDocument();
    expect(screen.getByText('Comments are faster.')).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'Home' })
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Editor' })).toBeInTheDocument();
    // 3 + 5 + the creator's initial 5: 13 / 3.
    expect(await screen.findByText('4.3')).toBeInTheDocument();
    expect(
      await screen.findByText('Great for writing, and fast.')
    ).toBeInTheDocument();
    expect(await screen.findByText('Thank you!')).toBeInTheDocument();
    // Alice's stars are her vote in the poll (5).
    const review = screen
      .getByText('Great for writing, and fast.')
      .closest('article')!;
    expect(
      await within(review).findByRole('img', {
        name: 'app_page.rating.stars_label',
      })
    ).toBeInTheDocument();
  });

  it("keeps Write a review off until it knows whether you've written one", async () => {
    routes({ [OWN_SEARCH]: never });
    renderPage();
    expect(
      await screen.findByRole('button', { name: 'app_page.reviews.write' })
    ).toBeDisabled();
  });

  it("offers Retry, not an empty review, when your own couldn't be checked", async () => {
    let own: Handler = () => new Response('', { status: 500 });
    routes({
      [OWN_SEARCH]: (url: string, init?: RequestInit) => own(url, init),
      [`/arbitrary/COMMENT/Me/${KEY}`]: {
        v: 1,
        kind: 'review',
        text: 'My review, in full.',
        created: 3,
      },
    });
    renderPage();
    expect(
      await screen.findByText('app_page.reviews.yours_failed')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'app_page.reviews.write' })
    ).toBeDisabled();

    // After a vote, the review box doesn't start empty over the unknown one.
    await screen.findByText('4.3');
    await act(async () => {
      fireEvent.click(screen.getAllByRole('radio')[4]);
    });
    expect(
      await screen.findByText('app_page.reviews.prompt_title')
    ).toBeInTheDocument();
    const alert = screen.getByText('app_page.reviews.yours_failed');
    expect(alert).toHaveAttribute('role', 'alert');
    expect(
      screen.queryByPlaceholderText('app_page.reviews.placeholder')
    ).toBeNull();

    own = () => [
      {
        name: 'Me',
        identifier: KEY,
        created: 1_700_000_300_000,
        metadata: { description: 'My review' },
      },
    ];
    fireEvent.click(within(alert).getByRole('button', { name: 'retry' }));
    expect(
      await screen.findByDisplayValue(
        'My review, in full.',
        {},
        { timeout: 10_000 }
      )
    ).toBeInTheDocument();
  });

  it('tries your review again when the page is opened again, after giving up', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      let served = false;
      routes({
        [OWN_SEARCH]: [
          {
            name: 'Me',
            identifier: KEY,
            created: 1_700_000_400_000,
            metadata: { description: 'My review' },
          },
        ],
        [`/arbitrary/COMMENT/Me/${KEY}`]: () =>
          served
            ? { v: 1, kind: 'review', text: 'My review, in full.', created: 4 }
            : new Response('Data unavailable. Please try again later.', {
                status: 404,
              }),
      });
      const recordFetches = () =>
        vi
          .mocked(fetch)
          .mock.calls.filter(([url]) =>
            String(url).includes(`/arbitrary/COMMENT/Me/${KEY}`)
          ).length;
      const first = renderPage();
      // Three tries, 20 s apart, then Retry.
      await waitFor(() => expect(recordFetches()).toBe(1));
      for (const tries of [2, 3]) {
        await act(async () => vi.advanceTimersByTimeAsync(21_000));
        await waitFor(() => expect(recordFetches()).toBe(tries));
      }
      expect(
        await screen.findByText('app_page.reviews.yours_failed')
      ).toBeInTheDocument();

      // Closed, the node recovers, and the page is opened again.
      first.unmount();
      served = true;
      renderPage();
      const edit = await screen.findByRole('button', {
        name: 'app_page.reviews.edit_yours',
      });
      await waitFor(() => expect(edit).toBeEnabled());
      expect(screen.queryByText('app_page.reviews.yours_failed')).toBeNull();
      expect(recordFetches()).toBe(4);
    } finally {
      vi.useRealTimers();
    }
  });

  it('keeps Load more off while its page loads', async () => {
    const page = Array.from({ length: 50 }, (_, index) => ({
      name: `Fan ${index}`,
      identifier: KEY,
      created: 1_700_000_000_000 - index,
      metadata: { description: `Review ${index}` },
    }));
    routes({
      [`identifier=${KEY}&`]: (url: string, init?: RequestInit) =>
        url.includes('offset=50') ? never(url, init) : page,
    });
    renderPage();
    const more = await screen.findByRole('button', {
      name: 'app_page.reviews.load_more',
    });
    fireEvent.click(more);
    await waitFor(() => expect(more).toBeDisabled());
    fireEvent.click(more);
    const secondPage = vi
      .mocked(fetch)
      .mock.calls.filter(
        ([url]) =>
          String(url).includes(`identifier=${KEY}&`) &&
          String(url).includes('offset=50')
      );
    expect(secondPage).toHaveLength(1);
  });

  it("gives a review its writer's vote, also when they created the poll", async () => {
    // Alice created the poll with 1 star, then voted 5.
    routes({
      '/polls/app-library-APP-rating-Q-Blog': {
        ...RATING_POLL,
        creatorPublicKey: 'AAAA',
        pollOptions: ['1', '2', '3', '4', '5', 'initialValue-1'].map(
          (optionName) => ({ optionName })
        ),
      },
    });
    renderPage();
    const review = (
      await screen.findByText('Great for writing, and fast.')
    ).closest('article')!;
    const stars = await within(review).findByRole('img', {
      name: 'app_page.rating.stars_label',
    });
    await waitFor(() =>
      expect(
        stars.querySelectorAll('[data-testid="StarRoundedIcon"]')
      ).toHaveLength(5)
    );
  });

  it('lists who voted, with their names and stars', async () => {
    routes();
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'app_page.voters.open' })
    );
    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findByText(`name-of-${addressOf('AAAA')}`)
    ).toBeInTheDocument();
    expect(
      within(dialog).getByText(`name-of-${addressOf('BB')}`)
    ).toBeInTheDocument();
    // The first rating is the creator's, read from the creator's key.
    expect(
      within(dialog).getByText(`name-of-${addressOf(CREATOR_KEY)}`)
    ).toBeInTheDocument();
    expect(within(dialog).queryByText('name-of-QOwner')).toBeNull();
    expect(
      within(dialog).getByText('app_page.voters.first_rating')
    ).toBeInTheDocument();
  });

  it('counts a vote at once and asks for a review', async () => {
    routes();
    renderPage();
    await screen.findByText('4.3');
    const stars = screen.getAllByRole('radio');
    await act(async () => {
      fireEvent.click(stars[0]);
    });
    await waitFor(() =>
      expect(window.sendMessage).toHaveBeenCalledWith(
        'voteOnPoll',
        { pollName: 'app-library-APP-rating-Q-Blog', optionIndex: 0 },
        expect.any(Number)
      )
    );
    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({ publishFee: '0.01 QORT' })
    );
    // (13 + 1) / 4, before the node has the vote.
    expect(await screen.findByText('3.5')).toBeInTheDocument();
    expect(screen.getByText('app_page.rating.pending')).toBeInTheDocument();
    expect(
      await screen.findByText('app_page.reviews.prompt_title')
    ).toBeInTheDocument();

    const box = screen.getAllByPlaceholderText(
      'app_page.reviews.placeholder'
    )[0];
    fireEvent.change(box, { target: { value: 'Clean and quick' } });
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'app_page.reviews.post' })
      );
    });
    await waitFor(() =>
      expect(window.sendMessage).toHaveBeenCalledWith(
        'publishOnQDN',
        expect.objectContaining({
          service: 'COMMENT',
          identifier: KEY,
          name: 'Me',
        })
      )
    );
    expect(await screen.findByText('Clean and quick')).toBeInTheDocument();
    expect(
      screen.getAllByText('app_page.reviews.pending').length
    ).toBeGreaterThan(0);
  });

  it("doesn't vote when the fee is declined", async () => {
    routes();
    show.mockRejectedValue({ isCanceled: true });
    renderPage();
    await screen.findByText('4.3');
    await act(async () => {
      fireEvent.click(screen.getAllByRole('radio')[0]);
    });
    expect(window.sendMessage).not.toHaveBeenCalled();
    expect(screen.queryByText('app_page.reviews.prompt_title')).toBeNull();
  });

  it('works without a page, screenshots or poll yet', async () => {
    routes({
      'identifier=qhub_app_': [],
      '/polls/app-library-APP-rating-Q-Blog': noPoll,
      '/polls/votes/app-library-APP-rating-Q-Blog': noPoll,
      [`identifier=${KEY}&`]: [],
      [`identifier=${replyPrefixOf(KEY)}&`]: [],
    });
    renderPage();
    expect(await screen.findByText('Your blog on Qortal')).toBeInTheDocument();
    expect(
      await screen.findByText('app_page.reviews.empty_invite')
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('heading', { name: 'app_page.screenshots.title' })
    ).toBeNull();
  });

  it("opens the app without the search cache's 'default' identifier", async () => {
    routes();
    renderPage();
    const open = await screen.findByRole('button', { name: 'action.open' });
    fireEvent.click(open);
    const [, payload] = vi
      .mocked(executeEvent)
      .mock.calls.find(([name]) => name === 'addTab') as any;
    expect(payload.data).toMatchObject({ name: 'Q-Blog', service: 'APP' });
    expect(payload.data.identifier).toBeUndefined();
  });
});

describe('ratings on the page', () => {
  it('opens the voters list at the star clicked, every time', async () => {
    routes();
    renderPage();
    await screen.findByText('4.3');
    const fiveStars = () =>
      screen.getAllByRole('button', { name: 'app_page.voters.show_star' })[0];
    await waitFor(() => expect(fiveStars()).toBeEnabled());
    fireEvent.click(fiveStars());
    let dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(`name-of-${addressOf('AAAA')}`);
    expect(within(dialog).queryByText(`name-of-${addressOf('BB')}`)).toBeNull();

    fireEvent.click(within(dialog).getByText('app_page.voters.all'));
    expect(
      within(dialog).getByText(`name-of-${addressOf('BB')}`)
    ).toBeInTheDocument();
    fireEvent.click(
      within(dialog).getByRole('button', { name: 'action.close' })
    );
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(fiveStars());
    dialog = await screen.findByRole('dialog');
    await within(dialog).findByText(`name-of-${addressOf('AAAA')}`);
    expect(within(dialog).queryByText(`name-of-${addressOf('BB')}`)).toBeNull();
  });

  it("doesn't create the poll twice while the first rating is on its way", async () => {
    routes({
      '/polls/app-library-APP-rating-Q-Blog': noPoll,
      '/polls/votes/app-library-APP-rating-Q-Blog': noPoll,
    });
    renderPage();
    const stars = await screen.findAllByRole('radio');
    await waitFor(() => expect(stars[3]).toBeEnabled());
    await act(async () => {
      fireEvent.click(stars[3]);
    });
    await waitFor(() =>
      expect(window.sendMessage).toHaveBeenCalledWith(
        'createPoll',
        expect.objectContaining({
          pollOptions: ['1, 2, 3, 4, 5, initialValue-4'],
        }),
        expect.any(Number)
      )
    );
    expect(
      await screen.findByText('app_page.rating.pending_first')
    ).toBeInTheDocument();
    expect(screen.getAllByRole('radio')[4]).toBeDisabled();
    await act(async () => {
      fireEvent.click(screen.getAllByRole('radio')[4]);
    });
    const createPolls = vi
      .mocked(window.sendMessage)
      .mock.calls.filter(([action]) => action === 'createPoll');
    expect(createPolls).toHaveLength(1);
  });

  it("keeps the stars off until it knows whether there's a poll", async () => {
    routes({ '/polls/app-library-APP-rating-Q-Blog': never });
    renderPage();
    const stars = await screen.findAllByRole('radio');
    stars.forEach((star) => expect(star).toBeDisabled());
    await act(async () => {
      fireEvent.click(stars[3]);
    });
    expect(window.sendMessage).not.toHaveBeenCalled();
  });

  it("says when the poll couldn't be read, and votes in it after Retry", async () => {
    let poll: Handler = () => new Response('', { status: 500 });
    routes({
      '/polls/app-library-APP-rating-Q-Blog': (
        url: string,
        init?: RequestInit
      ) => poll(url, init),
    });
    renderPage();
    const alert = await screen.findByText('app_page.rating.load_failed');
    expect(alert).toHaveAttribute('role', 'alert');
    screen.getAllByRole('radio').forEach((star) => expect(star).toBeDisabled());
    // Not read isn't missing: nothing offers to create the poll.
    await act(async () => {
      fireEvent.click(screen.getAllByRole('radio')[3]);
    });
    expect(window.sendMessage).not.toHaveBeenCalled();

    poll = () => RATING_POLL;
    fireEvent.click(within(alert).getByRole('button', { name: 'retry' }));
    await screen.findByText('4.3');
    await waitFor(() => expect(screen.getAllByRole('radio')[0]).toBeEnabled());
    expect(screen.queryByText('app_page.rating.load_failed')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getAllByRole('radio')[0]);
    });
    await waitFor(() =>
      expect(window.sendMessage).toHaveBeenCalledWith(
        'voteOnPoll',
        { pollName: 'app-library-APP-rating-Q-Blog', optionIndex: 0 },
        expect.any(Number)
      )
    );
    expect(
      vi
        .mocked(window.sendMessage)
        .mock.calls.filter(([action]) => action === 'createPoll')
    ).toHaveLength(0);
  });

  it('counts a creator who rated again as the library does', async () => {
    routes({
      '/polls/votes/app-library-APP-rating-Q-Blog': {
        votes: [
          { optionIndex: 0, voterPublicKey: CREATOR_KEY },
          { optionIndex: 2, voterPublicKey: 'BB' },
        ],
        voteCounts: [
          { optionName: '1', voteCount: 1 },
          { optionName: '2', voteCount: 0 },
          { optionName: '3', voteCount: 1 },
          { optionName: '4', voteCount: 0 },
          { optionName: '5', voteCount: 0 },
          { optionName: 'initialValue-5', voteCount: 0 },
        ],
      },
    });
    renderPage();
    // The creator's first 5, their later 1, and a 3: 3.0 from 3, as the
    // library's card counts the same poll.
    expect(await screen.findByText('3.0')).toBeInTheDocument();
    fireEvent.click(
      await screen.findByRole('button', { name: 'app_page.voters.open' })
    );
    const dialog = await screen.findByRole('dialog');
    expect(
      await within(dialog).findAllByText(`name-of-${addressOf(CREATOR_KEY)}`)
    ).toHaveLength(2);
    expect(
      within(dialog).getByText('app_page.voters.first_rating')
    ).toBeInTheDocument();
  });

  it("says so when a vote's fee cannot be looked up", async () => {
    routes();
    renderPage();
    await screen.findByText('4.3');
    getFee.mockRejectedValue(new Error('Node unreachable'));
    await act(async () => {
      fireEvent.click(screen.getAllByRole('radio')[0]);
    });
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Node unreachable'
    );
    expect(show).not.toHaveBeenCalled();
  });

  it('says so when the fee cannot be looked up, instead of doing nothing', async () => {
    routes();
    renderPage();
    await screen.findByText('Great for writing, and fast.');
    getFee.mockRejectedValue(new Error('Node unreachable'));
    fireEvent.click(
      screen.getAllByRole('button', { name: 'app_page.reviews.reply' })[0]
    );
    fireEvent.change(
      screen.getByPlaceholderText('app_page.reviews.reply_placeholder'),
      { target: { value: 'Agreed' } }
    );
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'app_page.reviews.post_reply' })
      );
    });
    expect(await screen.findByRole('status')).toHaveTextContent(
      'Node unreachable'
    );
    expect(show).not.toHaveBeenCalled();
  });
});

describe('your own review', () => {
  const withMine = (record: unknown) =>
    routes({
      [`identifier=${KEY}&`]: (url: string) =>
        url.includes('name=Me&')
          ? [
              {
                name: 'Me',
                identifier: KEY,
                created: 1_700_000_050_000,
                metadata: { description: 'My first take' },
              },
            ]
          : [
              {
                name: 'Alice',
                identifier: KEY,
                created: 1_700_000_100_000,
                metadata: { description: 'Great for writing' },
              },
            ],
      [`/arbitrary/COMMENT/Me/${KEY}`]: record,
    });

  it('is found even when it is not on the first page', async () => {
    withMine({ v: 1, kind: 'review', text: 'My first take, in full.' });
    renderPage();
    expect(
      await screen.findByText('My first take, in full.')
    ).toBeInTheDocument();
    expect(
      await screen.findByRole('button', { name: 'app_page.reviews.edit_yours' })
    ).toBeEnabled();
    // Two reviews: the sort menu shows, named for screen readers.
    expect(
      screen.getByRole('combobox', { name: 'app_page.reviews.sort' })
    ).toBeInTheDocument();
  });

  it("can't be edited from the cut-short snippet while it loads", async () => {
    withMine(new Response('Data unavailable', { status: 404 }));
    renderPage();
    expect(await screen.findByText('My first take')).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: 'app_page.reviews.edit_yours' })
    ).toBeDisabled();
    const card = screen.getByText('My first take').closest('article')!;
    expect(
      within(card).getByRole('button', { name: 'action.edit' })
    ).toBeDisabled();
  });

  it('is offered for an update after a vote, labelled as one', async () => {
    withMine({ v: 1, kind: 'review', text: 'My first take, in full.' });
    renderPage();
    await screen.findByText('My first take, in full.');
    await screen.findByText('4.3');
    await act(async () => {
      fireEvent.click(screen.getAllByRole('radio')[1]);
    });
    expect(
      await screen.findByText('app_page.reviews.prompt_update')
    ).toBeInTheDocument();
    expect(
      screen.getAllByPlaceholderText('app_page.reviews.placeholder')[0]
    ).toHaveValue('My first take, in full.');
    expect(
      screen.getByRole('button', { name: 'app_page.reviews.update' })
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'app_page.reviews.post' })
    ).toBeNull();
  });
});

describe('across page widths', () => {
  // jsdom lays nothing out: the page's width and its observer are faked.
  let width = 1200;
  const observers: (() => void)[] = [];
  const realResizeObserver = globalThis.ResizeObserver;
  beforeEach(() => {
    width = 1200;
    observers.length = 0;
    Object.defineProperty(HTMLElement.prototype, 'clientWidth', {
      configurable: true,
      get: () => width,
    });
    globalThis.ResizeObserver = class {
      constructor(private callback: () => void) {}
      observe() {
        observers.push(this.callback);
      }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
  });
  afterEach(() => {
    delete (HTMLElement.prototype as any).clientWidth;
    globalThis.ResizeObserver = realResizeObserver;
  });
  const resize = (next: number) =>
    act(() => {
      width = next;
      observers.forEach((callback) => callback());
    });
  /** Two columns put the ratings beside the reviews, after them in the page. */
  const ratingsAfterReviews = () => {
    const ratings = document.getElementById('app-page-ratings-card')!;
    const reviews = document.querySelector(
      '[aria-labelledby="app-page-reviews"]'
    )!;
    return !!(
      reviews.compareDocumentPosition(ratings) &
      Node.DOCUMENT_POSITION_FOLLOWING
    );
  };

  it('keeps a review being written when the page gets narrower or wider', async () => {
    routes();
    renderPage();
    await screen.findByText('Great for writing, and fast.');
    const write = await screen.findByRole('button', {
      name: 'app_page.reviews.write',
    });
    await waitFor(() => expect(write).toBeEnabled());
    fireEvent.click(write);
    const box = (await screen.findAllByRole('textbox')).find(
      (element) => element.tagName === 'TEXTAREA'
    )!;
    fireEvent.change(box, { target: { value: 'My half-written review' } });

    // One column, then two again.
    resize(800);
    expect(ratingsAfterReviews()).toBe(false);
    expect(screen.getByDisplayValue('My half-written review')).toBe(box);
    resize(1200);
    expect(ratingsAfterReviews()).toBe(true);
    expect(screen.getByDisplayValue('My half-written review')).toBe(box);
  });

  it('keeps its layout while it measures 0 wide (hidden or collapsed)', async () => {
    routes();
    renderPage();
    await screen.findByText('Great for writing, and fast.');
    expect(ratingsAfterReviews()).toBe(true);

    resize(0);
    expect(ratingsAfterReviews()).toBe(true);
    resize(1200);
    expect(ratingsAfterReviews()).toBe(true);
  });
});

describe("GO's own parts", () => {
  const realMatchMedia = window.matchMedia;
  /** useMediaQuery's answer: a phone, or a wide screen. */
  const viewport = (phone: boolean) => {
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: phone,
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
  };
  afterEach(() => {
    window.matchMedia = realMatchMedia;
  });

  it('goes back with Return', async () => {
    routes();
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'action.return' })
    );
    expect(executeEvent).toHaveBeenCalledWith('navigateBack', {});
  });

  it('loads the page again when it was closed before it had loaded', async () => {
    // The node is still fetching the page's record when the page closes.
    let ready = false;
    const status =
      '/arbitrary/resource/status/JSON/Q-Blog/qhub_app_page_v1_APP';
    routes({
      [status]: (url: string, init?: RequestInit) =>
        ready ? { status: 'READY' } : never(url, init),
    });
    const asked = () =>
      vi
        .mocked(fetch)
        .mock.calls.filter(([url]) => String(url).includes(status)).length;
    const first = renderPage();
    await waitFor(() => expect(asked()).toBe(1));
    first.unmount();
    // The cut-short load has settled before the page opens again.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });

    ready = true;
    renderPage();
    expect(
      await screen.findByText('A longer story about Q-Blog.')
    ).toBeInTheDocument();
    expect(asked()).toBe(2);
  });

  it('says on Open how far the node has fetched the app', async () => {
    routes({
      // The node's own answer about the app, not the listing's old status.
      '/arbitrary/resource/status/APP/Q-Blog': {
        status: 'DOWNLOADING',
        localChunkCount: 1,
        totalChunkCount: 4,
      },
    });
    renderPage();
    const open = await screen.findByRole('button', { name: '25%' });
    const details = screen
      .getByText('app_detail.status_downloading')
      .closest('section')!;
    expect(details).toHaveAttribute('aria-labelledby', 'app-page-details');
    fireEvent.click(open);
    const [, payload] = vi
      .mocked(executeEvent)
      .mock.calls.find(([name]) => name === 'addTab') as any;
    expect(payload.data).toMatchObject({ name: 'Q-Blog', service: 'APP' });
  });

  it('pins to the Pinned tab on a phone, to the dashboard when wide', async () => {
    routes();
    viewport(true);
    const view = renderPage();
    // Q-Blog is one of GO's default pins.
    fireEvent.click(
      await screen.findByRole('button', { name: 'action.unpin' })
    );
    expect(
      await screen.findByRole('button', { name: 'action.pin' })
    ).toHaveAttribute('aria-pressed', 'false');
    view.unmount();

    viewport(false);
    renderPage();
    expect(
      await screen.findByRole('button', {
        name: 'action.unpin_from_dashboard',
      })
    ).toHaveAttribute('aria-pressed', 'true');
  });

  it('lists who voted on the whole screen of a phone', async () => {
    routes();
    viewport(true);
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'app_page.voters.open' })
    );
    const dialog = await screen.findByRole('dialog');
    expect(dialog.className).toContain('MuiDialog-paperFullScreen');
    expect(
      within(dialog).getByRole('button', { name: 'action.close' })
    ).toBeInTheDocument();
  });

  it("asks for a review after a vote without opening a phone's keyboard", async () => {
    /** A touch screen (coarse pointer), or one with a mouse. */
    const pointer = (fine: boolean) => {
      window.matchMedia = vi.fn().mockImplementation((query: string) => ({
        matches: query.includes('pointer: fine') ? fine : false,
        media: query,
        onchange: null,
        addListener: vi.fn(),
        removeListener: vi.fn(),
        addEventListener: vi.fn(),
        removeEventListener: vi.fn(),
        dispatchEvent: vi.fn(),
      }));
    };
    const voteAndFindPrompt = async () => {
      await screen.findByText('4.3');
      await act(async () => {
        fireEvent.click(screen.getAllByRole('radio')[0]);
      });
      await screen.findByText('app_page.reviews.prompt_title');
      return screen.getAllByPlaceholderText('app_page.reviews.placeholder')[0];
    };
    routes();
    pointer(false);
    const view = renderPage();
    expect(await voteAndFindPrompt()).not.toHaveFocus();
    view.unmount();

    clearAppPageCache();
    pointer(true);
    renderPage();
    expect(await voteAndFindPrompt()).toHaveFocus();
  });

  /** Two reviews, so the reviews can be sorted; none of them the user's. */
  const twoReviews = {
    [`identifier=${KEY}&`]: (url: string) =>
      url.includes('name=Me&')
        ? []
        : [
            {
              name: 'Alice',
              identifier: KEY,
              created: 1_700_000_100_000,
              metadata: { description: 'Great for writing' },
            },
            {
              name: 'Bob',
              identifier: KEY,
              created: 1_700_000_000_000,
              metadata: { description: 'Slow to load' },
            },
          ],
  };
  const sortMenu = () =>
    screen.findByRole('combobox', { name: 'app_page.reviews.sort' });
  /** Android's Back; true when something on the page took it. */
  const pressBack = () => {
    const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
    act(() => {
      window.dispatchEvent(event);
    });
    return event.defaultPrevented;
  };
  /** GO's windows close, as a share from another app closes them. */
  const closeGoWindows = () =>
    act(() => {
      document.dispatchEvent(new CustomEvent(CLOSE_GO_WINDOWS_EVENT));
    });

  it('lets the sort menu and the review button take two lines on a narrow phone', async () => {
    routes(twoReviews);
    renderPage();
    const sort = await sortMenu();
    const write = await screen.findByRole('button', {
      name: 'app_page.reviews.write',
    });
    // In German both need about 450 px; a 360 px phone's card has 294.
    const group = sort.closest('.MuiInputBase-root')!.parentElement!;
    expect(group).toContainElement(write);
    expect(group).toHaveStyle({ flexWrap: 'wrap' });
  });

  it("closes the screenshot, the voters list and Share with Android's Back", async () => {
    routes();
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Home' }));
    await screen.findByRole('dialog');
    expect(pressBack()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(
      await screen.findByRole('button', { name: 'app_page.voters.open' })
    );
    await screen.findByRole('dialog');
    expect(pressBack()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    fireEvent.click(
      screen.getByRole('button', { name: 'app_page.share.title' })
    );
    await screen.findByRole('menu');
    expect(pressBack()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    // With nothing open, Back is left to the rest of GO.
    expect(pressBack()).toBe(false);
  });

  it("closes Share with GO's other windows", async () => {
    routes();
    renderPage();
    fireEvent.click(
      await screen.findByRole('button', { name: 'app_page.share.title' })
    );
    await screen.findByRole('menu');
    closeGoWindows();
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
  });

  it("closes the reviews' sort menu with Android's Back and GO's other windows", async () => {
    routes(twoReviews);
    renderPage();
    fireEvent.mouseDown(await sortMenu());
    await screen.findByRole('listbox');
    expect(pressBack()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(pressBack()).toBe(false);

    fireEvent.mouseDown(await sortMenu());
    await screen.findByRole('listbox');
    closeGoWindows();
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
  });

  it("doesn't open the reviews' sort menu by itself when it shows again", async () => {
    routes();
    const thread = (name: string, created: number): ReviewThread => ({
      review: {
        name,
        identifier: KEY,
        kind: 'review',
        created,
        updated: created,
        signature: '',
        snippet: `${name}'s review`,
        parentName: null,
        text: `${name}'s review`,
        complete: true,
        deleted: false,
        pending: false,
      },
      replies: [],
    });
    const section = (threads: ReviewThread[]) => (
      <ThemeProvider theme={createTheme()}>
        <I18nextProvider i18n={i18n}>
          <AppReviewsSection
            appName="Q-Blog"
            appTitle="Q-Blog"
            failed={false}
            hasMore={false}
            loading={false}
            loadingMore={false}
            myRating={null}
            myReview={null}
            myReviewStatus="ready"
            onDismissPrompt={vi.fn()}
            onLoadMore={vi.fn()}
            onResult={vi.fn()}
            onRetry={vi.fn()}
            onRetryMyReview={vi.fn()}
            prompt={null}
            ratingByAddress={new Map()}
            removeItem={vi.fn()}
            submitReply={vi.fn()}
            submitReview={vi.fn()}
            threads={threads}
          />
        </I18nextProvider>
      </ThemeProvider>
    );
    const two = [thread('Alice', 2), thread('Bob', 1)];
    const view = render(section(two));
    fireEvent.mouseDown(await sortMenu());
    await screen.findByRole('listbox');
    // One review is left, so there is nothing to sort and the menu goes.
    view.rerender(section(two.slice(0, 1)));
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());

    // Two again: the menu shows closed, and Back is left to the rest of GO.
    view.rerender(section(two));
    await act(async () => undefined);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(await sortMenu()).toBeInTheDocument();
    expect(pressBack()).toBe(false);
  });

  it('shows the next screenshot when swiped', async () => {
    routes();
    renderPage();
    fireEvent.click(await screen.findByRole('button', { name: 'Home' }));
    const dialog = await screen.findByRole('dialog');
    const picture = () =>
      within(dialog).getByRole('img', { name: /Home|Editor/ });
    expect(picture().getAttribute('src')).toContain('filepath=1.webp');
    const frame = picture().parentElement!;
    fireEvent.touchStart(frame, { touches: [{ clientX: 300, clientY: 200 }] });
    fireEvent.touchEnd(frame, {
      changedTouches: [{ clientX: 120, clientY: 215 }],
    });
    expect(picture().getAttribute('src')).toContain('filepath=2.webp');
    expect(picture()).toHaveAttribute('alt', 'Editor');
    // A mostly vertical move scrolls; it doesn't change the picture.
    fireEvent.touchStart(frame, { touches: [{ clientX: 300, clientY: 100 }] });
    fireEvent.touchEnd(frame, {
      changedTouches: [{ clientX: 220, clientY: 400 }],
    });
    expect(picture().getAttribute('src')).toContain('filepath=2.webp');
  });
});

describe("the publisher's buttons", () => {
  // Q-Blog is one of several names of the account.
  const publisher = { name: 'Me', address: 'QPublisher' };
  const ownerRoutes = (overrides: Record<string, unknown> = {}) =>
    routes({
      '/names/address/QPublisher': [{ name: 'Me' }, { name: 'Q-Blog' }],
      ...overrides,
    });
  const editButton = () =>
    screen.findByRole('button', { name: 'app_page.edit.open' });

  it("aren't there for anyone else", async () => {
    ownerRoutes();
    renderPage();
    await screen.findByText('A longer story about Q-Blog.');
    expect(
      screen.queryByRole('button', { name: 'app_page.edit.open' })
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'developer.update' })
    ).toBeNull();
    expect(
      screen.queryByRole('button', { name: 'app_page.screenshots.add' })
    ).toBeNull();
  });

  it('open the publish form for this app', async () => {
    ownerRoutes();
    renderPage(publisher);
    fireEvent.click(
      await screen.findByRole('button', { name: 'developer.update' })
    );
    expect(executeEvent).toHaveBeenCalledWith('updatePublishedApp', {
      data: { name: 'Q-Blog', service: 'APP' },
    });
  });

  it('wait for the page before they edit it', async () => {
    let asked = false;
    let answer: (value: unknown) => void = () => {};
    ownerRoutes({
      '/arbitrary/JSON/Q-Blog/qhub_app_page_v1_APP': () =>
        new Promise((resolve) => {
          asked = true;
          answer = resolve;
        }),
    });
    renderPage(publisher);
    expect(await editButton()).toBeDisabled();
    await waitFor(() => expect(asked).toBe(true));
    await act(async () => answer({ v: 1, about: 'The story.', updated: 5 }));
    await waitFor(async () => expect(await editButton()).toBeEnabled());
    fireEvent.click(await editButton());
    expect(screen.getByLabelText('app_page.edit.about')).toHaveValue(
      'The story.'
    );
  });

  it("don't edit a page the node couldn't read", async () => {
    ownerRoutes({
      '/arbitrary/JSON/Q-Blog/qhub_app_page_v1_APP': () =>
        new Response('', { status: 500 }),
    });
    renderPage(publisher);
    await waitFor(async () => expect(await editButton()).toBeEnabled());
    fireEvent.click(await editButton());
    expect(
      screen.getByText('app_page.edit.page_unreadable')
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('app_page.edit.about')).toBeNull();
  });

  it('show what was published until the node has it, also on a page opened again', async () => {
    ownerRoutes();
    const view = renderPage(publisher);
    await waitFor(async () => expect(await editButton()).toBeEnabled());
    fireEvent.click(await editButton());
    fireEvent.change(screen.getByLabelText('app_page.edit.about'), {
      target: { value: 'The new story.' },
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'app_page.edit.publish' })
      );
    });
    expect(await screen.findByText('The new story.')).toBeInTheDocument();
    expect(screen.queryByText('A longer story about Q-Blog.')).toBeNull();
    expect(vi.mocked(window.sendMessage).mock.calls).toHaveLength(1);

    view.unmount();
    renderPage(publisher);
    expect(await screen.findByText('The new story.')).toBeInTheDocument();
    // The editor starts from it, not from the node's old text.
    await waitFor(async () => expect(await editButton()).toBeEnabled());
    fireEvent.click(await editButton());
    expect(screen.getByLabelText('app_page.edit.about')).toHaveValue(
      'The new story.'
    );
  });

  const editAbout = async (value: string) => {
    await waitFor(async () => expect(await editButton()).toBeEnabled());
    fireEvent.click(await editButton());
    fireEvent.change(screen.getByLabelText('app_page.edit.about'), {
      target: { value },
    });
  };
  const publishEdit = () =>
    act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'app_page.edit.publish' })
      );
    });

  it("don't edit again while an edit goes out, and have it back when it failed", async () => {
    ownerRoutes();
    let answer: (value: unknown) => void = () => {};
    window.sendMessage = vi.fn(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    ) as unknown as typeof window.sendMessage;
    const view = renderPage(publisher);
    await editAbout('The new story.');
    await publishEdit();
    expect(window.sendMessage).toHaveBeenCalledTimes(1);

    // Another app was opened, and this page again.
    view.unmount();
    renderPage(publisher);
    await screen.findByText('A longer story about Q-Blog.');
    expect(await editButton()).toBeDisabled();
    expect(
      screen.getByRole('button', { name: 'app_page.screenshots.add' })
    ).toBeDisabled();

    await act(async () => answer({ error: 'Insufficient balance' }));
    await waitFor(async () => expect(await editButton()).toBeEnabled());
    fireEvent.click(await editButton());
    expect(screen.getByLabelText('app_page.edit.about')).toHaveValue(
      'The new story.'
    );
    expect(window.sendMessage).toHaveBeenCalledTimes(1);
  });

  it('read the page again after a publish, but not under an open editor', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    try {
      ownerRoutes();
      renderPage(publisher);
      await editAbout('The new story.');
      await publishEdit();
      await waitFor(() =>
        expect(screen.queryByLabelText('app_page.edit.about')).toBeNull()
      );
      const reads = () =>
        vi
          .mocked(globalThis.fetch)
          .mock.calls.filter(([url]) =>
            String(url).includes('identifier=qhub_app_')
          ).length;
      const before = reads();

      // A typo: the editor is open again when the 90 s are over.
      await editAbout('The new story, corrected.');
      await act(async () => {
        await vi.advanceTimersByTimeAsync(95_000);
      });
      expect(reads()).toBe(before);
      expect(screen.getByLabelText('app_page.edit.about')).toHaveValue(
        'The new story, corrected.'
      );

      fireEvent.click(screen.getByRole('button', { name: 'action.close' }));
      fireEvent.click(
        screen.getByRole('button', { name: 'publish_form.discard' })
      );
      await waitFor(() => expect(reads()).toBe(before + 1));
    } finally {
      vi.useRealTimers();
    }
  });
});
