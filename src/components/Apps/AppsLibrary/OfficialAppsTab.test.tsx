import { describe, expect, it, vi } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';

const ratings = vi.hoisted(() => ({
  'app-q-mail': { averageRating: 5, totalVotes: 3 },
  'app-q-search': { averageRating: 4.5, totalVotes: 9 },
  'app-q-tube': { averageRating: 1, totalVotes: 1 },
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('../../../hooks/useAppRatings', async () => {
  const { atom } = await import('jotai');
  const ratingsAtom = atom(ratings);
  return {
    featuredRatingsMapAtomFamily: () => ratingsAtom,
    getCacheKey: (name: string, service: string) =>
      `${service.toLowerCase()}-${name.toLowerCase()}`,
    useAppRatings: () => ({ fetchRating: vi.fn() }),
  };
});

vi.mock('../AppCard', () => ({
  AppCardEnhanced: ({ app }: { app: { name: string } }) => (
    <span data-testid="official">{app.name}</span>
  ),
  AppCardListItem: ({ app }: { app: { name: string } }) => (
    <span data-testid="official">{app.name}</span>
  ),
  FeaturedAppBanner: ({
    featuredApps,
  }: {
    featuredApps: { name: string }[];
  }) => (
    <ol data-testid="featured">
      {featuredApps.map((app) => (
        <li key={app.name}>{app.name}</li>
      ))}
    </ol>
  ),
}));

import { OfficialAppsTab } from './OfficialAppsTab';

const qapp = (name: string) => ({ name, service: 'APP' });

const shown = [
  'Q-Search',
  'Q-Mail',
  'Q-Assets',
  'Q-Share',
  'SubWire',
  'Subscreen',
  'Q-Tube',
  'Torq',
  'Quitter',
  'Q-Blog',
];

describe.each([
  ['desktop', false],
  ['phone', true],
])('OfficialAppsTab, %s', (_layout, isMobile) => {
  const renderTab = () =>
    render(
      <ThemeProvider theme={createTheme()}>
        <OfficialAppsTab availableQapps={shown.map(qapp)} isMobile={isMobile} />
      </ThemeProvider>
    );

  it('leads Featured with Torq, Q-Tube, SubWire, Q-Share and Q-Assets, then the rest by rating', () => {
    renderTab();

    const featured = within(screen.getByTestId('featured'))
      .getAllByRole('listitem')
      .map((item) => item.textContent);
    // Q-Tube leads although rated lowest; Quitter is no longer official.
    expect(featured).toEqual([
      'Torq',
      'Q-Tube',
      'SubWire',
      'Q-Share',
      'Q-Assets',
      'Q-Mail',
      'Q-Search',
    ]);
  });

  it('lists Torq, SubWire and Subscreen as official apps, and Quitter no longer', () => {
    renderTab();

    const official = screen
      .getAllByTestId('official')
      .map((item) => item.textContent);
    expect(official).toEqual(shown.filter((name) => name !== 'Quitter'));
    expect(screen.getByText(`(${shown.length - 1})`)).toBeTruthy();
  });
});
