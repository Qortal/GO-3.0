import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n/i18n';
import {
  myGroupsWhereIAmAdminAtom,
  reticulumChatEnabledAtom,
  userInfoAtom,
} from '../../atoms/global';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import { lightTheme } from '../../styles/theme-light';
import { GroupsWidget } from './GroupsWidget';

vi.mock('../../App', async () => {
  const { createContext } = await import('react');
  return {
    QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
    getArbitraryEndpointReact: () => '/arbitrary/resources/search',
    getBaseApiReact: () => 'http://node',
  };
});
vi.mock('../../background/background', () => ({
  getFee: vi.fn(async () => ({ fee: '0.01' })),
}));
vi.mock('../Group/CachedAvatars', () => ({ CachedGroupAvatar: () => null }));

const ME = 'QmeAddress000000000000000000000000';

const pressBack = () => {
  const back = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(back);
  });
  return back.defaultPrevented;
};

describe("Android Back on Home's group activity window", () => {
  beforeEach(() => {
    localStorage.clear();
    // jsdom has no Web Animations (the caught-up illustration floats).
    Element.prototype.animate = vi.fn(
      () => ({ cancel: () => undefined }) as unknown as Animation
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ ok: true, json: async () => [] }))
    );
  });

  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('closes the promotion dialog (Reticulum chat off), and GO stays', async () => {
    const store = createStore();
    store.set(userInfoAtom, { address: ME });
    store.set(reticulumChatEnabledAtom, false);
    store.set(myGroupsWhereIAmAdminAtom, [{ groupId: 7, groupName: 'mine' }]);
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <GroupsWidget displayMode="expanded" myAddress={ME} />
        </ThemeProvider>
      </Provider>
    );
    const promoted = i18n.t('group:groups_widget.tab_promoted');
    fireEvent.click(await screen.findByText(promoted));
    const promote = i18n.t('group:groups_widget.promote_group');
    fireEvent.click(await screen.findByText(promote));
    await screen.findByRole('dialog');

    expect(pressBack()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect(pressBack()).toBe(false);
  });

  it('closes the group list over the promotion dialog first', async () => {
    const store = createStore();
    store.set(userInfoAtom, { address: ME });
    store.set(reticulumChatEnabledAtom, false);
    store.set(myGroupsWhereIAmAdminAtom, [
      { groupId: 7, groupName: 'mine' },
      { groupId: 8, groupName: 'other' },
    ]);
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <GroupsWidget displayMode="expanded" myAddress={ME} />
        </ThemeProvider>
      </Provider>
    );
    fireEvent.click(
      await screen.findByText(i18n.t('group:groups_widget.tab_promoted'))
    );
    fireEvent.click(
      await screen.findByText(i18n.t('group:groups_widget.promote_group'))
    );
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(dialog.querySelector('textarea') as HTMLTextAreaElement, {
      target: { value: 'come join us' },
    });
    fireEvent.mouseDown(screen.getByRole('combobox'));
    await screen.findByRole('listbox');

    expect(pressBack()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    expect(screen.getByDisplayValue('come join us')).toBeInTheDocument();

    // The next Back closes the dialog.
    expect(pressBack()).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('does not open the group list by itself when the dialog opens again', async () => {
    let publish: (value: unknown) => void = () => undefined;
    window.sendMessage = vi.fn(
      () =>
        new Promise((resolve) => {
          publish = resolve;
        })
    ) as typeof window.sendMessage;
    const store = createStore();
    store.set(userInfoAtom, { address: ME });
    store.set(reticulumChatEnabledAtom, false);
    store.set(myGroupsWhereIAmAdminAtom, [
      { groupId: 7, groupName: 'mine' },
      { groupId: 8, groupName: 'other' },
    ]);
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <GroupsWidget displayMode="expanded" myAddress={ME} />
        </ThemeProvider>
      </Provider>
    );
    fireEvent.click(
      await screen.findByText(i18n.t('group:groups_widget.tab_promoted'))
    );
    const promote = i18n.t('group:groups_widget.promote_group');
    fireEvent.click(await screen.findByText(promote));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(dialog.querySelector('textarea') as HTMLTextAreaElement, {
      target: { value: 'come join us' },
    });
    fireEvent.click(
      screen.getByRole('button', {
        name: i18n.t('group:groups_widget.publish'),
      })
    );
    // The list is opened while the promotion publishes, and the dialog
    // closes under it once it is published.
    fireEvent.mouseDown(screen.getByRole('combobox'));
    await screen.findByRole('listbox');
    await act(async () => {
      publish({});
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog', { hidden: true })).toBeNull()
    );
    expect(pressBack()).toBe(false);

    fireEvent.click(screen.getAllByText(promote)[0]);
    await screen.findByRole('dialog');
    expect(screen.queryByRole('listbox', { hidden: true })).toBeNull();
  });
});
