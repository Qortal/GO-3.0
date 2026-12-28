import { createContext } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n/i18n';

vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://node',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));
vi.mock('../../background/background.ts', () => ({ getFee: vi.fn() }));
vi.mock('../Group/groupApi', () => ({ getNameInfo: vi.fn(async () => '') }));
vi.mock('../Chat/MessageDisplay', () => ({ extractComponents: vi.fn() }));

import { ensureLanguageLoaded } from '../../i18n/i18n';
import { lightTheme } from '../../styles/theme-light';
import { Embed } from './Embed';

const POLL = {
  pollName: 'Lunch',
  description: 'What do we eat?',
  owner: 'Qowner',
  pollOptions: [
    { optionName: 'Soup' },
    { optionName: 'Pasta' },
    { optionName: 'Rice' },
  ],
};
const COUNTS = [
  { optionName: 'Soup', voteCount: 1 },
  { optionName: 'Pasta', voteCount: 2 },
  { optionName: 'Rice', voteCount: 0 },
];
const VOTES = { votes: [], totalVotes: 3, voteCounts: COUNTS };
const NO_VOTES = {
  votes: [],
  totalVotes: 0,
  voteCounts: COUNTS.map((option) => ({ ...option, voteCount: 0 })),
};

/** The node answers the poll with `poll` and its votes with `votes`. */
const stubNode = (votes: unknown, poll: unknown = POLL) =>
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => ({
      json: async () => (url.includes('/polls/votes/') ? votes : await poll),
    }))
  );

const openPoll = async () => {
  render(
    <ThemeProvider theme={lightTheme}>
      <Embed embedLink="qortal://use-embed/POLL?name=Lunch" />
    </ThemeProvider>
  );
  await act(async () => {});
  fireEvent.click(screen.getByRole('button', { name: 'Show poll' }));
};
const showResults = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Show results' }));

describe('a poll in a chat', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('has a button that says it shows the results', async () => {
    stubNode(VOTES);
    await openPoll();
    expect(screen.getByText('3 votes')).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Close' })
    ).not.toBeInTheDocument();

    showResults();
    expect(screen.getByText('1. Pasta')).toBeInTheDocument();
    expect(screen.getByText('2 votes')).toBeInTheDocument();
    expect(screen.getByText('2. Soup')).toBeInTheDocument();
    expect(screen.getByText('1 vote')).toBeInTheDocument();
    expect(COUNTS.map((option) => option.optionName)).toEqual([
      'Soup',
      'Pasta',
      'Rice',
    ]);

    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.queryByText('1. Pasta')).not.toBeInTheDocument();
  });

  it('waits for a poll that is still loading', async () => {
    stubNode(VOTES, new Promise(() => {}));
    await openPoll();
    showResults();
    expect(screen.getByText('Loading...')).toBeInTheDocument();
  });

  it('says so when the votes could not be read', async () => {
    stubNode({ error: 501, message: 'poll does not exist' });
    await openPoll();
    expect(screen.getByText('Lunch')).toBeInTheDocument();
    expect(screen.queryByText(/^\d* ?votes?$/)).not.toBeInTheDocument();
    showResults();
    expect(
      screen.getByText(
        'The votes could not be loaded. Refresh the poll to try again.'
      )
    ).toBeInTheDocument();
  });

  it('draws empty bars while nobody has voted', async () => {
    stubNode(NO_VOTES);
    await openPoll();
    showResults();
    const row = screen.getByText('1. Soup').parentElement;
    const bar = row?.nextElementSibling?.firstElementChild;
    expect(getComputedStyle(bar as Element).width).toBe('0%');
  });

  it.each([
    ['ru', ['1 голос', '2 голоса', '5 голосов', '21 голос']],
    ['ar', ['صوت واحد (1)', 'صوتان (2)', '5 أصوات', '21 صوتًا']],
    ['de', ['1 Stimme', '2 Stimmen', '5 Stimmen', '21 Stimmen']],
  ])('counts votes in %s', async (language, texts) => {
    await ensureLanguageLoaded(language);
    const t = i18n.getFixedT(language);
    expect(
      [1, 2, 5, 21].map((count) => t('core:vote', { count }) as string)
    ).toEqual(texts);
  });
});
