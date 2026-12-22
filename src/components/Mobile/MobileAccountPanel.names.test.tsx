import { act, fireEvent, render, screen, within } from '@testing-library/react';
import LogoutRoundedIcon from '@mui/icons-material/LogoutRounded';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// The real strings, so the tile reads as it does in GO.
import '../../i18n/i18n';
import i18n from 'i18next';
import {
  MobileAccountPanel,
  type AccountPanelNames,
} from './MobileAccountPanel';
import {
  chooseName,
  chosenNameFor,
  noteNameGivenToTab,
  rememberAccountNames,
  resetChosenNameMemory,
} from '../../utils/chosenName';
import {
  resetAppsOutsideStrip,
  showAppOutsideStrip,
} from '../../hooks/useAppsOutsideStrip';
import { useAndroidBack } from '../../utils/androidBack';
import { executeEvent } from '../../utils/events';

vi.mock('../../utils/androidBack', () => ({
  BACK_PRIORITY: { overlay: 70, root: 10 },
  useAndroidBack: vi.fn(),
}));
vi.mock('../../utils/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/events')>()),
  executeEvent: vi.fn(),
}));
vi.mock('../QortalUserAvatar', () => ({
  QortalUserAvatar: ({ primaryName }: { primaryName?: string }) => (
    <div data-testid="header-avatar" data-name={primaryName} />
  ),
}));
vi.mock('../Group/CachedAvatars', () => ({
  CachedUserAvatar: ({ children }: { children?: unknown }) => (
    <span>{children as string}</span>
  ),
}));

const ADDRESS = 'QfX9KhXn1234567890YcyQyH';

const names = (
  overrides: Partial<AccountPanelNames> = {}
): AccountPanelNames => ({
  names: ['Simon James', 'Second Name'],
  status: 'ready',
  onRetry: vi.fn(),
  openTabIds: [],
  ...overrides,
});

const renderPanel = (
  props: Partial<Parameters<typeof MobileAccountPanel>[0]> = {}
) =>
  render(
    <MobileAccountPanel
      open
      anchor={{ top: 52, right: 10 }}
      actions={[{ icon: LogoutRoundedIcon, label: 'Logout', onClick: vi.fn() }]}
      address={ADDRESS}
      primaryName="Simon James"
      accountNames={names()}
      cachedAvatarEntry={null}
      onClose={vi.fn()}
      onLockNow={null}
      {...props}
    />
  );

const switchButton = () =>
  screen.getByRole('menuitem', { name: 'Switch name' });

describe('the account panel name tile', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    window.localStorage.setItem('hub_ui_animations_enabled', 'false');
    resetChosenNameMemory();
    rememberAccountNames(ADDRESS, ['Simon James', 'Second Name']);
  });
  afterEach(() => {
    window.localStorage.clear();
    resetChosenNameMemory();
    resetAppsOutsideStrip();
    vi.clearAllMocks();
  });

  it('shows the name in use, marked primary, with a switch', () => {
    renderPanel();
    const tile = screen.getByTestId('account-names');
    expect(within(tile).getByText('Name')).toBeTruthy();
    expect(within(tile).getByText('Primary')).toBeTruthy();
    expect(switchButton().getAttribute('aria-expanded')).toBe('false');
    expect(switchButton().textContent).toContain('Simon James');
  });

  it('is left out for an account with one name', () => {
    renderPanel({ accountNames: names({ names: ['Simon James'] }) });
    expect(screen.queryByTestId('account-names')).toBeNull();
    expect(screen.queryByRole('menuitem', { name: 'Switch name' })).toBeNull();
  });

  it('is left out without the account names', () => {
    renderPanel({ accountNames: null });
    expect(screen.queryByTestId('account-names')).toBeNull();
  });

  it("lists the account's names and keeps the one chosen on this device", () => {
    renderPanel();
    fireEvent.click(switchButton());
    const list = screen.getByRole('group', { name: 'Your names' });
    const options = within(list).getAllByRole('menuitemradio');
    expect(options.map((option) => option.textContent)).toEqual([
      'SSimon JamesPrimary',
      'SSecond Name',
    ]);
    expect(options[0].getAttribute('aria-checked')).toBe('true');
    expect(
      screen.getByText(
        'Q-Apps that ask GO for your name get the one chosen here. Anyone can see that these names belong to one account.'
      )
    ).toBeTruthy();

    fireEvent.click(within(list).getByText('Second Name'));

    expect(chosenNameFor(ADDRESS)).toBe('Second Name');
    // The list closes; the panel stays open.
    expect(screen.queryByRole('group', { name: 'Your names' })).toBeNull();
    expect(screen.getByRole('menu')).toBeTruthy();
  });

  it('shows the chosen name in the header, with the primary name under it', () => {
    renderPanel({ shownName: 'Second Name' });
    expect(screen.getByTestId('header-avatar').getAttribute('data-name')).toBe(
      'Second Name'
    );
    expect(screen.getByTestId('account-menu-primary-name').textContent).toBe(
      'Primary name: Simon James'
    );
    expect(switchButton().textContent).toContain('Second Name');
    expect(switchButton().textContent).not.toContain('Primary');
  });

  it('goes back to the primary name when it is chosen', () => {
    chooseName(ADDRESS, 'Second Name', 'Simon James');
    renderPanel({ shownName: 'Second Name' });
    fireEvent.click(switchButton());
    fireEvent.click(
      within(screen.getByRole('group', { name: 'Your names' })).getByText(
        'Simon James'
      )
    );
    expect(chosenNameFor(ADDRESS)).toBeNull();
  });

  it('gives the list a search past 20 names', () => {
    const many = Array.from(
      { length: 21 },
      (_, index) => `Name ${String(index).padStart(2, '0')}`
    );
    rememberAccountNames(ADDRESS, many);
    renderPanel({
      primaryName: 'Name 00',
      accountNames: names({ names: many }),
    });
    fireEvent.click(switchButton());
    const search = screen.getByRole('textbox', { name: 'Search your names' });
    fireEvent.change(search, { target: { value: 'name 2' } });
    const list = screen.getByRole('group', { name: 'Your names' });
    expect(
      within(list)
        .getAllByRole('menuitemradio')
        .map((option) => option.textContent)
    ).toEqual(['NName 20']);
    fireEvent.change(search, { target: { value: 'nobody' } });
    expect(within(list).getByText('No name matches your search.')).toBeTruthy();
  });

  it('has no search with 20 names or fewer', () => {
    renderPanel();
    fireEvent.click(switchButton());
    expect(
      screen.queryByRole('textbox', { name: 'Search your names' })
    ).toBeNull();
  });

  it('offers a retry when the names could not be read', () => {
    const onRetry = vi.fn();
    renderPanel({
      accountNames: names({ names: [], status: 'failed', onRetry }),
    });
    expect(screen.getByText("Couldn't load your names.")).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });

  it('closes the list on Android back before the panel', () => {
    renderPanel();
    const listBack = () =>
      vi
        .mocked(useAndroidBack)
        .mock.calls.filter(([, options]) => options?.priority === 71);
    expect(listBack().every(([, options]) => !options?.enabled)).toBe(true);

    fireEvent.click(switchButton());
    const calls = listBack();
    const [handler, options] = calls[calls.length - 1];
    expect(options?.enabled).toBe(true);
    act(() => {
      expect(handler()).toBe(true);
    });
    expect(screen.queryByRole('group', { name: 'Your names' })).toBeNull();
  });

  it('offers to reload the open Q-Apps given an earlier name', () => {
    noteNameGivenToTab(ADDRESS, 'tab-1', 'Simon James');
    noteNameGivenToTab(ADDRESS, 'tab-2', 'Second Name');
    noteNameGivenToTab(ADDRESS, 'wallets', 'Simon James');
    const reloadWallets = vi.fn();
    showAppOutsideStrip('wallets', reloadWallets);
    chooseName(ADDRESS, 'Second Name', 'Simon James');
    renderPanel({
      shownName: 'Second Name',
      accountNames: names({ openTabIds: ['tab-1', 'tab-2'] }),
    });

    const offer = screen.getByRole('status');
    expect(offer.textContent).toContain(
      "Some open Q-Apps don't use your current name yet."
    );
    fireEvent.click(within(offer).getByRole('button', { name: 'Reload them' }));

    expect(executeEvent).toHaveBeenCalledWith('refreshApp', { tabId: 'tab-1' });
    expect(executeEvent).not.toHaveBeenCalledWith('refreshApp', {
      tabId: 'tab-2',
    });
    expect(reloadWallets).toHaveBeenCalledTimes(1);
    // Reloaded apps ask for the name again: the offer goes.
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('shows the tile for the reload offer alone, for an account with one name', () => {
    noteNameGivenToTab(ADDRESS, 'tab-1', 'Old Name');
    renderPanel({
      accountNames: names({ names: ['Simon James'], openTabIds: ['tab-1'] }),
    });
    expect(screen.getByRole('status')).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: 'Switch name' })).toBeNull();
  });
});
