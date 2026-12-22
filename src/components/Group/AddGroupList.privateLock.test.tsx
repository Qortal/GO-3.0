import { createContext, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';

vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://node',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));
vi.mock('../../background/background.ts', () => ({ getFee: vi.fn() }));
vi.mock('./reticulumGroupScore', () => ({
  ensureReticulumGroupScore: vi.fn(),
  useReticulumGroupScoreSnapshot: () => ({ groups: {}, holdings: {} }),
}));
vi.mock('./ReticulumGroupLevel', () => ({ GroupScoreBadge: () => null }));
vi.mock('./CachedAvatars', () => ({
  CachedGroupAvatar: () => null,
  CachedUserAvatar: () => null,
}));
// jsdom lays nothing out: the list of groups gets a size to show its rows.
vi.mock('react-virtualized', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-virtualized')>();
  return {
    ...actual,
    AutoSizer: ({
      children,
    }: {
      children: (size: { height: number; width: number }) => ReactNode;
    }) => children({ height: 900, width: 400 }),
  };
});

import { memberGroupsAtom, txListAtom, userInfoAtom } from '../../atoms/global';
import { groupE2eKeyStatesAtom } from '../../atoms/groupE2eKeys';
import i18n from '../../i18n/i18n';
import { lightTheme } from '../../styles/theme-light';
import { AddGroupList } from './AddGroupList';

// The lock on a private group's row in Find groups says "Private group",
// as in the group list and the chat header; "end-to-end encrypted" only for
// a group the signed-in account is in that is known here to encrypt.

const ME = `Q${'M'.repeat(33)}`;
const groups = [
  { groupId: 1224, groupName: 'Painters', isOpen: false, memberCount: 4 },
  { groupId: 55, groupName: 'Sculptors', isOpen: false, memberCount: 9 },
];

/** Find groups, signed in as ME, whose key states say Painters encrypts. */
const renderFindGroups = async () => {
  const store = createStore();
  store.set(memberGroupsAtom, [{ groupId: 1224 }] as never);
  store.set(txListAtom, [] as never);
  store.set(userInfoAtom, { address: ME } as never);
  store.set(groupE2eKeyStatesAtom, {
    account: ME,
    states: { '1224': { g: { state: 'covered', marked: true } } },
  } as never);
  render(
    <Provider store={store}>
      <ThemeProvider theme={lightTheme}>
        <AddGroupList
          onJoinedGroupOpen={vi.fn()}
          onOverviewClose={vi.fn()}
          setInfoSnack={vi.fn()}
          setOpenSnack={vi.fn()}
        />
      </ThemeProvider>
    </Provider>
  );
  // Top and Active list open groups only.
  fireEvent.click(await screen.findByText('Newest'));
  await screen.findByText('Sculptors');
};

/** The lock on the row of the group named `name`. */
const lockOf = (name: string) =>
  screen
    .getByText(name)
    .parentElement?.querySelector('[data-testid="LockIcon"]') as Element;

beforeEach(async () => {
  await i18n.changeLanguage('en');
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) =>
      Response.json(String(url).includes('/groups/?') ? groups : {})
    )
  );
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("Find groups' lock on a private group", () => {
  it('says "Private group" for a group not known to encrypt', async () => {
    await renderFindGroups();
    expect(lockOf('Sculptors').getAttribute('aria-label')).toBe(
      'Private group'
    );
  });

  it('says "end-to-end encrypted" only for a group known to encrypt', async () => {
    await renderFindGroups();
    expect(lockOf('Painters').getAttribute('aria-label')).toBe(
      'Private group, end-to-end encrypted'
    );
  });
});
