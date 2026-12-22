import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { Provider, createStore } from 'jotai';
import type { ReactNode } from 'react';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import i18n from '../../i18n/i18n';
import { darkTheme } from '../../styles/theme-dark';

const contextMenuTouchStart = vi.hoisted(() => vi.fn());

// The real menu pulls in the whole app; a wrapper with the same long-press
// entry point (touchstart) is enough to see what reaches it.
vi.mock('../ContextMenu', () => ({
  ContextMenu: ({ children }: { children: ReactNode }) => (
    <div onTouchStart={contextMenuTouchStart}>{children}</div>
  ),
}));
vi.mock('./ReticulumGroupAbout', () => ({
  prefetchReticulumGroupAboutMetadata: vi.fn(),
}));
vi.mock('./QChatWhatsNewDialog', () => ({ QChatWhatsNewDialog: () => null }));

import { groupsPropertiesAtom, memberGroupsAtom } from '../../atoms/global';
import { GroupList } from './GroupList';

// The lock on a private group's row in the group list means a private
// group, not that its messages are encrypted ("End-to-end encrypted" in the
// chat says that, and only where they are). It says so: "Private group" in
// Q-Chat, as Hub's chat header calls the same lock.

const groups = [
  { groupId: '11', groupName: 'Hikers', timestamp: Date.now() - 60_000 },
  { groupId: '12', groupName: 'Painters', timestamp: Date.now() - 60_000 },
];

const renderList = (reticulumChatEnabled = true) => {
  const store = createStore();
  store.set(memberGroupsAtom, groups as any);
  store.set(groupsPropertiesAtom, {
    '11': { isOpen: true },
    '12': { isOpen: false },
  });
  const props = {
    selectGroupFunc: vi.fn(),
    setDesktopSideView: vi.fn(),
    desktopSideView: 'groups',
    directChatHasUnread: false,
    directChatUnreadCount: 0,
    chatMode: 'groups',
    selectedGroup: null,
    getUserSettings: vi.fn(async () => null),
    setOpenAddGroup: vi.fn(),
    setOpenFindGroup: vi.fn(),
    setIsOpenBlockedUserModal: vi.fn(),
    myAddress: 'QMe',
    reticulumChatEnabled,
  };
  render(
    <Provider store={store}>
      <ThemeProvider theme={darkTheme}>
        <GroupList {...props} />
      </ThemeProvider>
    </Provider>
  );
  return props;
};

const rowOf = (name: string) =>
  screen.getAllByText(name)[0].closest('li') as HTMLElement;

const finger = { touches: [{ clientX: 10, clientY: 10 }] };

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

describe("a private group's lock in the group list", () => {
  const originalMatchMedia = window.matchMedia;
  const originalSendMessage = (window as any).sendMessage;

  beforeEach(() => {
    // A phone.
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      matches: !query.includes('orientation'),
      media: query,
      onchange: null,
      addListener: vi.fn(),
      removeListener: vi.fn(),
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
      dispatchEvent: vi.fn(),
    }));
    (window as any).sendMessage = vi.fn(async () => null);
    contextMenuTouchStart.mockClear();
  });

  afterEach(() => {
    cleanup();
    window.matchMedia = originalMatchMedia;
    (window as any).sendMessage = originalSendMessage;
    vi.useRealTimers();
  });

  it('is named "Private group" in Q-Chat, and an open group has none', () => {
    renderList();
    expect(
      within(rowOf('Painters')).getByRole('img', { name: 'Private group' })
    ).toBeInTheDocument();
    expect(within(rowOf('Hikers')).queryByRole('img')).toBeNull();
    expect(screen.getAllByTestId('private-group-lock')).toHaveLength(1);
  });

  it('says "Private group" when held, and the row keeps out of the hold', () => {
    vi.useFakeTimers();
    const props = renderList();
    const lock = within(rowOf('Painters')).getByRole('img', {
      name: 'Private group',
    });
    fireEvent.touchStart(lock, finger);
    act(() => {
      vi.advanceTimersByTime(460);
    });
    expect(screen.getByRole('tooltip')).toHaveTextContent('Private group');
    fireEvent.contextMenu(lock);
    fireEvent.touchEnd(lock);
    fireEvent.click(lock);
    // Neither the group menu's long press nor the group's opening.
    expect(contextMenuTouchStart).not.toHaveBeenCalled();
    expect(props.selectGroupFunc).not.toHaveBeenCalled();
  });

  it('lets a tap open the group, as the rest of the row does', () => {
    const props = renderList();
    const lock = within(rowOf('Painters')).getByRole('img', {
      name: 'Private group',
    });
    fireEvent.touchStart(lock, finger);
    fireEvent.touchEnd(lock);
    fireEvent.click(lock);
    expect(props.selectGroupFunc).toHaveBeenCalledWith(
      expect.objectContaining({ groupId: '12' })
    );
  });

  it('says "Private Encrypted Group" in the legacy chat, which encrypts them', () => {
    renderList(false);
    expect(
      within(rowOf('Painters')).getByRole('img', {
        name: 'Private Encrypted Group',
      })
    ).toBeInTheDocument();
  });
});
