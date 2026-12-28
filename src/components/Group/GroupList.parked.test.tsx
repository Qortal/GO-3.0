import { act, cleanup, render } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import { createInstance } from 'i18next';
import { Provider, createStore } from 'jotai';
import { Activity, type ReactNode, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { darkTheme } from '../../styles/theme-dark';

// Renders counted through one hook each component calls once per render:
// the group rows' avatar hook and the list's draft-keys hook. The rows are
// the real sortable ones in the rail's DndContext: dnd-kit's own state does
// not render them on a show while nothing is dragged.
const { rowRenders, listRenders, pins } = vi.hoisted(() => ({
  rowRenders: [] as string[],
  listRenders: { count: 0 },
  // The real hook keeps the same array while the pins are the same.
  pins: { current: [] as string[] },
}));

vi.mock('./useGroupRowAvatar', async (importOriginal) => {
  const actual = await importOriginal<typeof import('./useGroupRowAvatar')>();
  return {
    ...actual,
    useGroupRowAvatar: (
      ...args: Parameters<typeof actual.useGroupRowAvatar>
    ) => {
      rowRenders.push(String(args[1]));
      return actual.useGroupRowAvatar(...args);
    },
  };
});
vi.mock('../../hooks/useChatDraftKeys', async (importOriginal) => {
  const actual =
    await importOriginal<typeof import('../../hooks/useChatDraftKeys')>();
  return {
    ...actual,
    useChatDraftKeys: (account?: string | null) => {
      listRenders.count += 1;
      return actual.useChatDraftKeys(account);
    },
  };
});
vi.mock('../ContextMenu', () => ({
  ContextMenu: ({ children }: { children: ReactNode }) => <div>{children}</div>,
}));
vi.mock('./ReticulumGroupAbout', () => ({
  prefetchReticulumGroupAboutMetadata: vi.fn(),
}));
vi.mock('./QChatWhatsNewDialog', () => ({ QChatWhatsNewDialog: () => null }));
vi.mock('../../utils/pinnedGroups', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/pinnedGroups')>()),
  usePinnedGroupIds: () => pins.current,
}));

import {
  groupsPropertiesAtom,
  memberGroupsAtom,
  notificationSettingsCacheAtom,
  reticulumChatSummariesAtom,
} from '../../atoms/global';
import { GroupList } from './GroupList';

const i18n = createInstance();
void i18n.init({ lng: 'en', resources: { en: {} } });

const groups = [
  { groupId: '11', groupName: 'Hikers', timestamp: Date.now() - 60_000 },
  { groupId: '12', groupName: 'Painters', timestamp: Date.now() - 60_000 },
  { groupId: '13', groupName: 'Readers', timestamp: Date.now() - 60_000 },
];

const props = {
  selectGroupFunc: () => undefined,
  setDesktopSideView: () => undefined,
  desktopSideView: 'groups',
  directChatHasUnread: false,
  directChatUnreadCount: 0,
  chatMode: 'groups',
  selectedGroup: null,
  getUserSettings: async () => null,
  setOpenAddGroup: () => undefined,
  setOpenFindGroup: () => undefined,
  setIsOpenBlockedUserModal: () => undefined,
  myAddress: 'QMe',
  reticulumChatEnabled: true,
};

// Only the <Activity> renders on a hide or show, with the same list element,
// as Group's FreezeWhenHidden hands it in; the providers above stay put.
const renderParked = () => {
  const store = createStore();
  store.set(memberGroupsAtom, groups as any);
  store.set(reticulumChatSummariesAtom, {
    '11': { groupId: 11, unreadCount: 2 },
  });
  const list = <GroupList {...props} />;
  let setVisible: (visible: boolean) => void = () => undefined;
  const Section = () => {
    const [visible, setVisibleState] = useState(true);
    setVisible = setVisibleState;
    return <Activity mode={visible ? 'visible' : 'hidden'}>{list}</Activity>;
  };
  render(
    <I18nextProvider i18n={i18n}>
      <Provider store={store}>
        <ThemeProvider theme={darkTheme}>
          <Section />
        </ThemeProvider>
      </Provider>
    </I18nextProvider>
  );
  return {
    store,
    hide: () => act(() => setVisible(false)),
    show: () => act(() => setVisible(true)),
  };
};

describe('GroupList parked in the Chat section', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    // A phone: the rail and the list panel.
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
    rowRenders.length = 0;
    listRenders.count = 0;
    pins.current = [];
  });

  afterEach(() => {
    cleanup();
    window.matchMedia = originalMatchMedia;
  });

  it('renders neither the list nor a row again on a show with nothing changed', () => {
    const { hide, show } = renderParked();
    expect(rowRenders.length).toBeGreaterThan(0);

    hide();
    const rowsWhileHidden = rowRenders.length;
    const listWhileHidden = listRenders.count;
    show();

    expect(rowRenders.slice(rowsWhileHidden)).toEqual([]);
    expect(listRenders.count).toBe(listWhileHidden);
  });

  it('renders only the row whose data changed while hidden', () => {
    const { hide, show, store } = renderParked();

    hide();
    act(() => store.set(groupsPropertiesAtom, { '12': { isOpen: false } }));
    const rowsWhileHidden = rowRenders.length;
    show();

    const rendered = rowRenders.slice(rowsWhileHidden);
    expect(rendered.length).toBeGreaterThan(0);
    expect(new Set(rendered)).toEqual(new Set(['12']));
  });

  // A new message or a read in one group brings the groups as a new sorted
  // list, with the same ids in the same order.
  const newUnreadIn12 = (store: ReturnType<typeof createStore>) =>
    act(() =>
      store.set(reticulumChatSummariesAtom, (previous) => ({
        ...previous,
        '12': { groupId: 12, unreadCount: 5 },
      }))
    );

  it('renders only the row whose group changed while the list is shown', () => {
    const { store } = renderParked();
    const rowsBefore = rowRenders.length;

    newUnreadIn12(store);

    // Group 12's rail row and its list-panel row.
    const rendered = rowRenders.slice(rowsBefore);
    expect(rendered.length).toBeGreaterThan(0);
    expect(new Set(rendered)).toEqual(new Set(['12']));
  });

  it('renders no pinned row when another group changes', () => {
    pins.current = ['11'];
    const { store } = renderParked();
    const rowsBefore = rowRenders.length;

    newUnreadIn12(store);

    const rendered = rowRenders.slice(rowsBefore);
    expect(rendered.length).toBeGreaterThan(0);
    expect(new Set(rendered)).toEqual(new Set(['12']));
  });

  it("renders only the muted group's rows when the notification settings load", () => {
    const { store } = renderParked();
    const rowsBefore = rowRenders.length;

    act(() =>
      store.set(notificationSettingsCacheAtom, {
        '11': { channels: {} },
        '12': { channels: { general: { mutedUntil: null } } },
        '13': { channels: { general: { pushLevel: 'all', mutedUntil: 0 } } },
      })
    );

    const rendered = rowRenders.slice(rowsBefore);
    expect(rendered.length).toBeGreaterThan(0);
    expect(new Set(rendered)).toEqual(new Set(['12']));
  });

  it('renders no row when the list renders for something the rows do not show', () => {
    const store = createStore();
    store.set(memberGroupsAtom, groups as any);
    let setUnread: (count: number) => void = () => undefined;
    const Shell = () => {
      const [count, setCount] = useState(0);
      setUnread = setCount;
      return <GroupList {...props} directChatUnreadCount={count} />;
    };
    render(
      <I18nextProvider i18n={i18n}>
        <Provider store={store}>
          <ThemeProvider theme={darkTheme}>
            <Shell />
          </ThemeProvider>
        </Provider>
      </I18nextProvider>
    );
    expect(rowRenders.length).toBeGreaterThan(0);
    const rowsBefore = rowRenders.length;
    const listBefore = listRenders.count;

    // A new DM unread count: the list renders, its dnd-kit sensors and so
    // the rows' listeners stay the same, and no row renders.
    act(() => setUnread(1));

    expect(listRenders.count).toBeGreaterThan(listBefore);
    expect(rowRenders.slice(rowsBefore)).toEqual([]);
  });
});
