import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { Provider, createStore } from 'jotai';
import { createContext } from 'react';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n/i18n';
import { darkTheme } from '../../styles/theme-dark';

// "End-to-end encrypted" under the group's name in the phone drawer sits
// inside the group menu, which opens on a long press. Holding the label
// explains it instead, and holding the group name still opens the menu.
vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://node',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));
vi.mock('../../background/background.ts', () => ({ getFee: vi.fn() }));
vi.mock('../Snackbar/Snackbar', () => ({ CustomizedSnackbars: () => null }));
vi.mock('../Group/ReticulumGroupAbout', () => ({
  openReticulumGroupAbout: vi.fn(),
}));
vi.mock('../Group/reticulumGroupScore', () => ({
  useReticulumGroupScore: () => null,
}));

import { ContextMenu } from '../ContextMenu';
import { E2eEncryptedLabel } from './E2eEncryptedLabel';

const GROUP_TOOLTIP =
  "Messages in this group are encrypted on your device. Only its members can read them. Photos and files aren't encrypted yet.";

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const renderGroupHeader = () => {
  const menuOpen = vi.fn();
  render(
    <Provider store={createStore()}>
      <ThemeProvider theme={darkTheme}>
        <ContextMenu
          getUserSettings={() => Promise.resolve()}
          groupId={7}
          myAddress="QMe"
          onChangeAvatar={undefined}
          onCreateCategory={undefined}
          onCreateChannel={undefined}
          onMenuOpenChange={menuOpen}
          onOpenHiddenUsers={undefined}
          openOnClick
          reticulumGroup={{ groupId: 7, groupName: 'Painters', isOwner: false }}
          showGroupInfo={false}
          showStandardActions={false}
        >
          <div>
            <span>Painters</span>
            <E2eEncryptedLabel conversation="group" variant="line" />
          </div>
        </ContextMenu>
      </ThemeProvider>
    </Provider>
  );
  return { menuOpen };
};

describe('"End-to-end encrypted" in the group menu header', () => {
  it('holding it says who can read the messages, not the group menu', () => {
    vi.useFakeTimers();
    const { menuOpen } = renderGroupHeader();
    const label = screen.getByTestId('e2e-encrypted-label');
    fireEvent.touchStart(label, { touches: [{ clientX: 30, clientY: 30 }] });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByRole('tooltip')).toHaveTextContent(GROUP_TOOLTIP);
    fireEvent.contextMenu(label, { clientX: 30, clientY: 30 });
    fireEvent.touchEnd(label);
    fireEvent.click(label);
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(menuOpen).not.toHaveBeenCalledWith(true);
  });

  it('holding the group name still opens the menu', () => {
    vi.useFakeTimers();
    const { menuOpen } = renderGroupHeader();
    fireEvent.touchStart(screen.getByText('Painters'), {
      touches: [{ clientX: 30, clientY: 10 }],
    });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(menuOpen).toHaveBeenCalledWith(true);
  });
});
