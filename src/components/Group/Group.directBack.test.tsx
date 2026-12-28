import { createContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

// Group draws the whole signed-in window. Everything it only draws is left
// out here; its own state, its phone layout and the event bus are real. The
// chats and lists are stand-ins with the buttons that open and leave a chat.
const { none, swipe, wideScreen } = vi.hoisted(() => ({
  none: () => null,
  swipe: {
    current: null as null | { enabled: boolean; onBack: () => void },
  },
  wideScreen: { current: false },
}));

vi.mock('../../App', () => ({
  clearAllQueues: vi.fn(),
  getBaseApiReact: () => 'http://node',
  pauseAllQueues: vi.fn(),
  resumeAllQueues: vi.fn(),
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));
vi.mock('../../background/background.ts', () => ({ getFee: vi.fn() }));
vi.mock('../Chat/ChatGroup', () => ({
  ChatGroup: (props: Record<string, any>) => (
    <div
      data-testid="group"
      data-id={props.selectedGroup}
      data-active={props.isActive}
      data-calendar={props.reticulumCalendarTarget?.eventId}
    >
      <button onClick={() => props.onReticulumCalendarTargetOpened()}>
        calendar opened
      </button>
      <button onClick={props.onMobileBack}>group back</button>
      <button onClick={props.onThreadsClick}>threads</button>
    </div>
  ),
}));
vi.mock('../Chat/ChatDirect', () => ({
  ChatDirect: (props: Record<string, any>) => (
    <div
      data-testid="dm"
      data-id={props.isNewChat ? 'new' : props.selectedDirect?.address}
      data-name={props.selectedDirect?.name}
    >
      <button onClick={props.close}>dm back</button>
    </div>
  ),
}));
vi.mock('../Chat/GroupAnnouncements', () => ({ GroupAnnouncements: none }));
vi.mock('../Chat/GroupForum', () => ({ GroupForum: none }));
vi.mock('../Chat/AdminSpace', () => ({ AdminSpace: none }));
vi.mock('../Chat/reticulumJoinUnreadBaseline', () => ({
  applyReticulumJoinUnreadBaseline: vi.fn(),
  resolveReticulumMembershipJoinedAt: vi.fn(async () => null),
}));
vi.mock('../common/ReticulumUnreadCountBadge', () => ({
  ReticulumUnreadCountBadge: none,
}));
vi.mock('./ReticulumModePill', () => ({ ReticulumModePill: none }));
vi.mock('../Snackbar/Snackbar', () => ({ CustomizedSnackbars: none }));
vi.mock('../Snackbar/LoadingSnackbar', () => ({ LoadingSnackbar: none }));
vi.mock('./WebsocketActive', () => ({ WebSocketActive: none }));
vi.mock('./WebsocketNotifications', () => ({ WebSocketNotifications: none }));
vi.mock('./groupApi', () => ({
  getAllPublishesFromAdmins: vi.fn(async () => []),
  getGroupAdmins: vi.fn(async () => ({})),
  getGroupAdminsAddress: vi.fn(async () => []),
  getGroupMembers: vi.fn(async () => ({})),
  getNameInfo: vi.fn(async () => ''),
  getNames: vi.fn(async () => []),
  getNamesForAdmins: vi.fn(async () => []),
  getPublishesFromAdmins: vi.fn(async () => []),
}));
vi.mock('./groupDataPublishes', () => ({
  addDataPublishesFunc: vi.fn(),
  decryptResource: vi.fn(),
  getDataPublishesFunc: vi.fn(),
}));
vi.mock('./groupQueues', () => ({
  requestQueueAdminMemberNames: { enqueue: vi.fn() },
  requestQueueMemberNames: { enqueue: vi.fn() },
}));
vi.mock('../../qdn/encryption/group-encryption', () => ({
  base64ToUint8Array: vi.fn(),
}));
vi.mock('../../encryption/encryption', () => ({
  uint8ArrayToObject: vi.fn(),
}));
vi.mock('../../messaging/MessageQueueContext', () => ({
  useMessageQueue: () => ({ clearStatesMessageQueueProvider: vi.fn() }),
}));
vi.mock('./HomeDesktop', () => ({ HomeDesktop: none }));
vi.mock('../Desktop/DesktopHeader', () => ({ DesktopHeader: none }));
// Wide screens show Q-Chat as a tab of the Apps window.
vi.mock('../Apps/AppsDesktop', () => ({
  AppsDesktop: (props: Record<string, any>) =>
    wideScreen.current
      ? props.renderInternalTab({
          hide: false,
          isSelected: true,
          tab: { internal: 'q-chat' },
        })
      : null,
}));
vi.mock('../Desktop/DesktopLeftSideBar', () => ({ DesktopSideBar: none }));
vi.mock('../Save/LayoutRestoreOffer', () => ({ LayoutRestoreOffer: none }));
vi.mock('../Save/LayoutSavePrompt', () => ({ LayoutSavePrompt: none }));
vi.mock('../Save/QdnSettingsCard', () => ({ QdnCardDock: none }));
vi.mock('./WalletsAppWrapper', () => ({ WalletsAppWrapper: none }));
vi.mock('./GroupList', () => ({
  GroupList: none,
  ReticulumChatSettingsDialog: none,
}));
vi.mock('./ReticulumGroupAbout', () => ({ ReticulumGroupAboutModal: none }));
vi.mock('./FirstTimeQChatEmptyState', () => ({
  FirstTimeQChatEmptyState: none,
}));
vi.mock('./ReturningUserActivityDashboard', () => ({
  ReturningUserActivityDashboard: none,
}));
vi.mock('./ReturningUserCaughtUpState', () => ({
  ReturningUserCaughtUpState: none,
}));
vi.mock('./reticulumGroupScore', () => ({
  startReticulumGroupScoreScheduler: vi.fn(() => () => undefined),
}));
vi.mock('../../contexts/GroupCallContext', () => ({
  useGroupCallContext: () => ({
    joinGroupCall: vi.fn(),
    leaveGroupCall: vi.fn(),
    roomId: null,
    roomState: null,
  }),
}));
vi.mock('../../contexts/CallSwitchGuardContext', () => ({
  useCallSwitchGuard: () => ({ confirmCallSwitch: vi.fn(async () => true) }),
}));
vi.mock('../../lib/group-call/gcallAudioSurfaceTrace', () => ({
  traceGcallAudioSurface: vi.fn(),
}));
vi.mock('./useWebsocketStatus', () => ({ useWebsocketStatus: vi.fn() }));
vi.mock('./DirectsSidebar', () => ({
  DirectsSidebar: (props: Record<string, any>) => (
    <button
      onClick={() => {
        props.setSelectedDirect(props.directs[0]);
        props.setNewChat(false);
      }}
    >
      dm row
    </button>
  ),
}));
// The header above both lists: which one shows, its switch and "new chat".
vi.mock('./MobileChatListHeader', () => ({
  MobileChatListHeader: (props: Record<string, any>) => (
    <div data-testid="lists" data-scope={props.scope}>
      <button onClick={() => props.onScopeChange('directs')}>DMs</button>
      <button onClick={() => props.onScopeChange('groups')}>Groups</button>
      <button onClick={props.onNewChat}>new chat</button>
    </div>
  ),
}));
// The sideways swipe's own gesture is covered by its tests; here only what
// Group does at its end.
vi.mock('./useSwipeBackToList', () => ({
  useSwipeBackToList: (
    _chat: unknown,
    _list: unknown,
    options: { enabled: boolean; onBack: () => void }
  ) => {
    swipe.current = options;
  },
}));
vi.mock('./GlobalChatWidget', () => ({ GlobalChatWidget: none }));
vi.mock('../Onboarding/HubOnboardingTour', () => ({ HubOnboardingTour: none }));
vi.mock('../Onboarding/OnboardingQChatPreview', () => ({
  OnboardingQChatPreview: none,
}));
vi.mock('./AddGroup', () => ({ AddGroup: none }));
vi.mock('./FindGroupModal', () => ({
  FindGroupModal: none,
  FindGroupOverviewModal: none,
}));
vi.mock('./ManageMembers', () => ({ ManageMembers: none }));
vi.mock('./BlockedUsersModal', () => ({ BlockedUsersModal: none }));
vi.mock('../QortalLand/QortalLand', () => ({ QortalLand: none }));

import {
  dmFriendsByAccountAtom,
  selectedGroupIdAtom,
  userInfoAtom,
} from '../../atoms/global';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import { __setGoLayoutForTests } from '../../layout/goLayout';
import { lightTheme } from '../../styles/theme-light';
import { getLastOpenChat } from '../../utils/chatPersistence';
import { executeEvent } from '../../utils/events';
import { Group } from './Group';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

// A made-up address of the right length: the DM list then has a row, the
// account's Saved Messages.
const ME = 'QLhKCGi5ZvnS9amYgdA353vzbdbWYBoxD8';
const DM = `dm ${ME}`;
// The query behind Group's isMobile (theme.breakpoints.down('md')).
const PHONE_QUERY = lightTheme.breakpoints.down('md').replace(/^@media\s*/, '');

const stubScreen = (phone: boolean) => {
  wideScreen.current = !phone;
  vi.stubGlobal(
    'matchMedia',
    vi.fn((query: string) => ({
      matches: phone && query === PHONE_QUERY,
      media: query,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      addListener: () => undefined,
      removeListener: () => undefined,
    }))
  );
};

let store: ReturnType<typeof createStore>;

const renderChat = async () => {
  store = createStore();
  render(
    <Provider store={store}>
      <ThemeProvider theme={lightTheme}>
        <I18nextProvider i18n={i18n}>
          <Group
            desktopViewMode="chat"
            myAddress={ME}
            setDesktopViewMode={vi.fn()}
          />
        </I18nextProvider>
      </ThemeProvider>
    </Provider>
  );
  // The member list as the background sends it to the window.
  await act(async () => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          action: 'SET_GROUPS',
          payload: [{ groupId: 5, groupName: 'Five', timestamp: 1 }],
        },
        origin: window.location.origin,
      })
    );
  });
};

const emit = (name: string, detail: unknown) =>
  act(async () => executeEvent(name, detail));
const tap = (label: string) =>
  act(async () => {
    fireEvent.click(screen.getByText(label));
  });
const androidBack = () =>
  act(async () => {
    window.dispatchEvent(new Event(ANDROID_BACK_EVENT, { cancelable: true }));
  });

const list = () => screen.getByTestId('lists').dataset.scope;
/** What fills the phone screen: a chat, or a list when none is open. */
const onScreen = () => {
  const dm = screen.queryByTestId('dm');
  if (dm) return `dm ${dm.dataset.id}`;
  const group = screen.queryByTestId('group');
  if (group?.dataset.active === 'true') return `group ${group.dataset.id}`;
  if (document.querySelector('[data-chat-list-pager="swipe"]')) return list();
  return group ? `${list()} over group ${group.dataset.id}` : 'nothing';
};

const openGroup = async () => {
  await emit('openGroupMessage', { from: '5' });
  await waitFor(() => expect(onScreen()).toBe('group 5'), { timeout: 3_000 });
};
/** From the group chat, through the list its header slides over it. */
const openDmOverGroup = async () => {
  await openGroup();
  await tap('group back');
  expect(onScreen()).toBe('groups over group 5');
  await tap('DMs');
  await tap('dm row');
  expect(onScreen()).toBe(DM);
};
const showDmList = () =>
  emit('mobile-chat-side-view', { data: { view: 'directs' } });

const leave = {
  'the header arrow': () => tap('dm back'),
  'Android Back': androidBack,
  'the swipe back': () =>
    act(async () => {
      expect(swipe.current?.enabled).toBe(true);
      swipe.current?.onBack();
    }),
};
const ways = Object.entries(leave);

beforeEach(() => {
  localStorage.clear();
  (window as unknown as { sendMessage: unknown }).sendMessage = vi.fn(
    async () => ({})
  );
  // Reticulum chat on, with nothing in it yet.
  (window as unknown as { reticulumChat: unknown }).reticulumChat = {
    isEnabled: vi.fn(async () => true),
  };
  global.fetch = vi.fn(
    async () => new Response(JSON.stringify([]))
  ) as unknown as typeof fetch;
  stubScreen(true);
  vi.stubGlobal(
    'ResizeObserver',
    class {
      observe() {}
      unobserve() {}
      disconnect() {}
    }
  );
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});

afterEach(() => {
  cleanup();
  __setGoLayoutForTests(null);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (window as unknown as { reticulumChat?: unknown }).reticulumChat;
});

describe('leaving a DM on a phone', () => {
  it.each(ways)(
    'opened over a group: %s goes to the DM list',
    async (_, go) => {
      await renderChat();
      await openDmOverGroup();
      await go();
      expect(onScreen()).toBe('directs');
      expect(store.get(selectedGroupIdAtom)).toBeUndefined();
    }
  );

  it.each(ways)('with no group open: %s goes to the DM list', async (_, go) => {
    await renderChat();
    await showDmList();
    await tap('dm row');
    expect(onScreen()).toBe(DM);
    await go();
    expect(onScreen()).toBe('directs');
  });

  it.each(ways.slice(0, 2))(
    "opened by an event over the group's Threads page: %s goes to the DM list",
    async (_, go) => {
      await renderChat();
      await openGroup();
      await tap('threads');
      await emit('openDirectMessageInternal', { address: ME });
      await waitFor(() => expect(onScreen()).toBe(DM));
      await go();
      expect(onScreen()).toBe('directs');

      // The Threads page left with its group: it takes no Back press now.
      const back = new Event(ANDROID_BACK_EVENT, { cancelable: true });
      act(() => void window.dispatchEvent(back));
      expect(back.defaultPrevented).toBe(false);
    }
  );

  it.each(ways.slice(0, 2))(
    'a new chat started over a group: %s goes to the DM list',
    async (_, go) => {
      await renderChat();
      await openGroup();
      await tap('group back');
      await tap('DMs');
      await tap('new chat');
      expect(onScreen()).toBe('dm new');
      // Also after the list slid in over it was turned to Groups.
      await tap('Groups');
      await go();
      expect(onScreen()).toBe('directs');
    }
  );

  it('a tap on Chat shows the DM list, and the next one the DM again', async () => {
    await renderChat();
    await openDmOverGroup();
    expect(getLastOpenChat(ME)).toEqual({ kind: 'direct', id: ME });
    await emit('mobile-chat-tab', { data: { reEntry: true } });
    expect(onScreen()).toBe('directs');
    await emit('mobile-chat-tab', { data: { reEntry: true } });
    expect(onScreen()).toBe(DM);
  });

  it("the group's notification brings the group back over the DM", async () => {
    await renderChat();
    await openDmOverGroup();
    await openGroup();
    await androidBack();
    expect(onScreen()).toBe('groups');
  });
});

describe('leaving a group on a phone', () => {
  it('Android Back goes to the Groups list', async () => {
    await renderChat();
    await openGroup();
    await androidBack();
    expect(onScreen()).toBe('groups');
  });

  it('the header arrow slides the Groups list over it, and Back closes that', async () => {
    await renderChat();
    await openGroup();
    await tap('group back');
    expect(onScreen()).toBe('groups over group 5');
    // Also with the list turned to the DMs meanwhile.
    await tap('DMs');
    await androidBack();
    expect(onScreen()).toBe('group 5');
    await androidBack();
    expect(onScreen()).toBe('groups');
  });
});

describe('a tapped calendar reminder', () => {
  it('opens the calendar once, not each time its group is opened', async () => {
    await renderChat();
    await emit('openGroupMessage', {
      from: 5,
      eventId: 'event-1',
      openCalendar: true,
    });
    await waitFor(() => expect(onScreen()).toBe('group 5'), { timeout: 3_000 });
    expect(screen.getByTestId('group').dataset.calendar).toBe('event-1');
    await tap('calendar opened');

    await androidBack();
    expect(onScreen()).toBe('groups');
    await openGroup();
    expect(screen.getByTestId('group').dataset.calendar).toBeUndefined();
  });
});

describe('a chat opened from outside while the list lies over another', () => {
  const FRIEND = 'QMF9FvAuZHvq9URopaBNakHGU5NgotERLV';
  /** The list panel slides out of sight and lets taps through. */
  const listShown = () => {
    let el: HTMLElement | null = screen.getByTestId('lists');
    for (; el; el = el.parentElement) {
      if (getComputedStyle(el).pointerEvents === 'none') return false;
    }
    return true;
  };

  it.each([
    ['openGroupMessage', { from: '5', channelId: 'news' }],
    ['openGroupAnnouncement', { from: '5' }],
    ['openThreadNewPost', { data: { groupId: '5' } }],
    ['openDirectMessage', { from: FRIEND }],
    ['openDirectMessageInternal', { address: FRIEND }],
  ])('%s closes the list', async (event, detail) => {
    await renderChat();
    await openGroup();
    expect(listShown()).toBe(false);
    await tap('group back');
    expect(listShown()).toBe(true);
    await emit(event, detail);
    // Also once the chat is in.
    await act(() => new Promise((done) => setTimeout(done, 600)));
    expect(listShown()).toBe(false);
  });
});

describe('with the list and the chat side by side', () => {
  const openDmBesideGroup = async () => {
    await openGroup();
    await tap('dm row');
    expect(onScreen()).toBe(DM);
    expect(store.get(selectedGroupIdAtom)).toBe(5);
  };

  it('two-pane: a DM keeps the group, and closing it shows the group', async () => {
    __setGoLayoutForTests({ go: true, width: 1280, stableHeight: 800 });
    await renderChat();
    await openDmBesideGroup();
    await tap('dm back');
    expect(onScreen()).toBe('group 5');
    expect(list()).toBe('groups');
  });

  it('two-pane: Android Back closes both and leaves the list', async () => {
    __setGoLayoutForTests({ go: true, width: 1280, stableHeight: 800 });
    await renderChat();
    await openDmBesideGroup();
    await androidBack();
    expect(onScreen()).toBe('groups');
    expect(store.get(selectedGroupIdAtom)).toBeUndefined();
  });

  it('two-pane turned to one column: leaving the DM goes to the DM list', async () => {
    __setGoLayoutForTests({ go: true, width: 1280, stableHeight: 800 });
    await renderChat();
    await openDmBesideGroup();
    act(() =>
      __setGoLayoutForTests({ go: true, width: 700, stableHeight: 1100 })
    );
    expect(onScreen()).toBe(DM);
    await tap('dm back');
    expect(onScreen()).toBe('directs');
  });

  it('wide desktop: a DM keeps the group', async () => {
    stubScreen(false);
    await renderChat();
    await openGroup();
    await emit('openDirectMessageInternal', { address: ME });
    await waitFor(() => expect(onScreen()).toBe(DM));
    expect(store.get(selectedGroupIdAtom)).toBe(5);
  });
});

describe('a tapped DM alert', () => {
  const FRIEND = 'QMF9FvAuZHvq9URopaBNakHGU5NgotERLV';
  const alertFrom = (from: string | undefined) =>
    emit('openDirectMessage', { from });
  const friendOpens = async () => {
    await waitFor(() => expect(onScreen()).toBe(`dm ${FRIEND}`), {
      timeout: 3_000,
    });
    // The next alert must meet the listeners of the open chat.
    await act(async () => {});
  };

  it('opens the chat while the DM list is still empty', async () => {
    await renderChat();
    expect(onScreen()).toBe('groups');
    await alertFrom(FRIEND);
    await friendOpens();
    expect(screen.getByTestId('dm').dataset.name).toBe(FRIEND);

    // The account's info and friends come in: the chat gets its name.
    await act(async () => {
      store.set(userInfoAtom, { address: ME, name: 'me' } as never);
      store.set(dmFriendsByAccountAtom, {
        [ME]: { [FRIEND]: { address: FRIEND, name: 'Friend' } },
      } as never);
    });
    expect(onScreen()).toBe(`dm ${FRIEND}`);
    expect(screen.getByTestId('dm').dataset.name).toBe('Friend');
  });

  it('leaves the chat alone that is already open', async () => {
    await renderChat();
    await alertFrom(FRIEND);
    await friendOpens();
    await alertFrom(FRIEND);
    expect(onScreen()).toBe(`dm ${FRIEND}`);
  });

  it('opens no chat without an address', async () => {
    await renderChat();
    await alertFrom(undefined);
    expect(onScreen()).toBe('groups');
    // The next alert still opens.
    await alertFrom(FRIEND);
    await friendOpens();
  });
});
