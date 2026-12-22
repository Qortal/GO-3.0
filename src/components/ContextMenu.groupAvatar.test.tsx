import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import { createInstance } from 'i18next';
import { Provider, createStore } from 'jotai';
import { createContext } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { darkTheme } from '../styles/theme-dark';

vi.mock('../App', () => ({
  getBaseApiReact: () => 'http://node',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));
vi.mock('../background/background.ts', () => ({ getFee: vi.fn() }));
vi.mock('./Snackbar/Snackbar', () => ({ CustomizedSnackbars: () => null }));
vi.mock('./Group/ReticulumGroupAbout', () => ({
  openReticulumGroupAbout: vi.fn(),
}));
vi.mock('./Group/reticulumGroupScore', () => ({
  useReticulumGroupScore: () => null,
}));
// No pins (the real module reads the encrypted store as it loads).
vi.mock('../utils/pinnedGroups', () => ({
  isGroupPinned: () => false,
  loadPinnedGroupIds: vi.fn(async () => []),
  subscribePinnedGroups: () => () => undefined,
  togglePinnedGroup: vi.fn(),
}));

import { ContextMenu } from './ContextMenu';

const i18n = createInstance();
void i18n.init({ lng: 'en', resources: { en: {} } });

// The open group's menu, as the chat header draws it.
const openMenu = (props: { isOwner: boolean; onChangeAvatar?: () => void }) => {
  render(
    <I18nextProvider i18n={i18n}>
      <Provider store={createStore()}>
        <ThemeProvider theme={darkTheme}>
          <ContextMenu
            getUserSettings={async () => null}
            groupId="7"
            myAddress="QMe"
            onChangeAvatar={props.onChangeAvatar}
            onCreateCategory={undefined}
            onCreateChannel={undefined}
            onMenuOpenChange={undefined}
            onOpenHiddenUsers={undefined}
            reticulumGroup={{
              groupId: '7',
              groupName: 'Admin Run',
              isOwner: props.isOwner,
            }}
          >
            <span>Admin Run</span>
          </ContextMenu>
        </ThemeProvider>
      </Provider>
    </I18nextProvider>
  );
  fireEvent.contextMenu(screen.getByText('Admin Run'));
};

describe("the open group's menu, Change group avatar", () => {
  afterEach(() => {
    cleanup();
  });

  it('is offered to an admin of a group owned by the null account', () => {
    // The chat gives the action only to whoever may change the avatar.
    const onChangeAvatar = vi.fn();
    openMenu({ isOwner: false, onChangeAvatar });

    fireEvent.click(screen.getByText(/context_menu\.change_group_avatar/));

    expect(onChangeAvatar).toHaveBeenCalledTimes(1);
  });

  it('is not offered without the action', () => {
    openMenu({ isOwner: false });

    expect(
      screen.queryByText(/context_menu\.change_group_avatar/)
    ).not.toBeInTheDocument();
  });
});
