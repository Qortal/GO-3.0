import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, waitFor } from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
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
import {
  chooseName,
  rememberAccountNames,
  resetChosenNameMemory,
} from '../../utils/chosenName';
import { QuitterFeedWidget } from './QuitterFeedWidget';

const ADDRESS = 'QViewerAddress000000000000000000';

const renderWidget = () =>
  render(
    <ThemeProvider
      theme={createTheme({ palette: { border: { main: '#888' } } as any })}
    >
      <I18nextProvider i18n={i18n}>
        <QuitterFeedWidget />
      </I18nextProvider>
    </ThemeProvider>
  );

beforeEach(() => {
  localStorage.clear();
  resetChosenNameMemory();
  const store = getDefaultStore();
  store.set(quitterDashboardFeedCacheAtom, null);
  store.set(userInfoAtom, { address: ADDRESS, name: 'Publisher' } as any);
  api.fetchQuitterFollowedNames.mockResolvedValue([]);
  api.fetchQuitterFeedPage.mockResolvedValue({
    hasMore: false,
    items: [],
    nextOffset: 0,
  });
  api.fetchTorqHiddenUsers.mockResolvedValue([]);
});

afterEach(() => {
  vi.clearAllMocks();
  getDefaultStore().set(userInfoAtom, null as any);
});

const askedFor = (mock: ReturnType<typeof vi.fn>) =>
  mock.mock.calls.map(([name]) => name);

describe('Home Torq feed and the name chosen in the account panel', () => {
  it("reads the Following feed and hidden users of the account's primary name without a choice", async () => {
    renderWidget();
    await waitFor(() =>
      expect(askedFor(api.fetchQuitterFollowedNames)).toContain('Publisher')
    );
    expect(askedFor(api.fetchTorqHiddenUsers)).toContain('Publisher');
  });

  it('reads them for the chosen name', async () => {
    rememberAccountNames(ADDRESS, ['Publisher', 'Second Name']);
    chooseName(ADDRESS, 'Second Name', 'Publisher');
    renderWidget();
    await waitFor(() =>
      expect(askedFor(api.fetchQuitterFollowedNames)).toContain('Second Name')
    );
    expect(askedFor(api.fetchTorqHiddenUsers)).toContain('Second Name');
    expect(askedFor(api.fetchQuitterFollowedNames)).not.toContain('Publisher');
  });

  it('follows a switch made while it shows', async () => {
    rememberAccountNames(ADDRESS, ['Publisher', 'Second Name']);
    renderWidget();
    await waitFor(() =>
      expect(askedFor(api.fetchQuitterFollowedNames)).toContain('Publisher')
    );
    act(() => chooseName(ADDRESS, 'Second Name', 'Publisher'));
    await waitFor(() =>
      expect(askedFor(api.fetchQuitterFollowedNames)).toContain('Second Name')
    );
  });
});
