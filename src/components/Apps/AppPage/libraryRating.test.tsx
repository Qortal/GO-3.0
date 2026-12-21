import { beforeEach, describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';

const ratingState: { rating: any } = { rating: null };

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, options?: Record<string, unknown>) =>
      options?.count !== undefined ? `${key}|${options.count}` : key,
    i18n: { language: 'en' },
  }),
}));

vi.mock('../../../hooks/useAppRatings', () => ({
  useAppRating: () => ({
    rating: ratingState.rating,
    containerRef: { current: null },
    refresh: vi.fn(),
  }),
}));

import { createStore, Provider } from 'jotai';
import { userInfoAtom } from '../../../atoms/global';
import { FeaturedAppStars } from '../AppCard/FeaturedAppStars';
import { pendingVotesAtom } from './appPageStore';

/** GO's Featured banner stars for Q-Tube, with a vote sent by `voter`. */
const renderStars = (voter: string | null, createdPoll = false) => {
  const store = createStore();
  store.set(userInfoAtom, { address: 'QMe' });
  if (voter) {
    store.set(pendingVotesAtom, {
      sent: {
        voter,
        rating: 5,
        createdPoll,
        sentAt: 1,
        name: 'q-tube',
        service: 'APP',
      },
    });
  }
  return render(
    <Provider store={store}>
      <ThemeProvider theme={createTheme()}>
        <FeaturedAppStars app={{ name: 'Q-Tube', service: 'APP' }} />
      </ThemeProvider>
    </Provider>
  );
};

/** The score and the number of votes, as the banner shows them. */
const shown = () =>
  `${screen.queryByText(/^\d\.\d$/)?.textContent ?? ''}` +
  `${screen.getByLabelText(/app_detail\.ratings_count/).textContent}`;

describe("the library's stars, with a vote on its way", () => {
  beforeEach(() => {
    // The creator's 3 and one 4: 3.5 from 2.
    ratingState.rating = {
      averageRating: 3.5,
      totalVotes: 2,
      voteCounts: [
        { optionName: 'initialValue-3', voteCount: 0 },
        { optionName: '4', voteCount: 1 },
      ],
      hasPublishedRating: true,
      pollInfo: null,
      lastFetched: 0,
    };
  });

  it('show the stored rating without one', () => {
    renderStars(null);
    expect(shown()).toBe('3.5(2)');
  });

  it("count the account's own vote at once", () => {
    renderStars('QMe');
    expect(shown()).toBe('4.0(3)');
  });

  it("leave another account's vote to that account", () => {
    renderStars('QOther');
    expect(shown()).toBe('3.5(2)');
  });

  it('show the first rating of a poll the vote creates', () => {
    ratingState.rating = {
      averageRating: 0,
      totalVotes: 0,
      voteCounts: [],
      hasPublishedRating: false,
      pollInfo: null,
      lastFetched: 0,
    };
    renderStars('QMe', true);
    expect(shown()).toBe('5.0(1)');
  });
});
