import { createContext } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

// Group draws the whole signed-in window. Everything it only draws is left
// out here; its own state, its phone layout and the event bus are real. The
// group chat is a stand-in that keeps the props Group gives it.
const { chatGroupProps, none, wideScreen } = vi.hoisted(() => ({
  chatGroupProps: { current: null as null | Record<string, any> },
  none: () => null,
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
  ChatGroup: (props: Record<string, any>) => {
    chatGroupProps.current = props;
    return null;
  },
}));
vi.mock('../Chat/ChatDirect', () => ({ ChatDirect: none }));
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
vi.mock('./DirectsSidebar', () => ({ DirectsSidebar: none }));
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

import { selectedGroupIdAtom } from '../../atoms/global';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import { lightTheme } from '../../styles/theme-light';
import { executeEvent } from '../../utils/events';
import { Group } from './Group';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const ME = 'QtestAddressOfTheSignedInAccount00';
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

// The member list as Hub's background sends it to the window.
const receiveGroups = (groups: unknown[]) =>
  act(async () => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { action: 'SET_GROUPS', payload: groups },
        origin: window.location.origin,
      })
    );
  });

const setSection = vi.fn();
const renderChat = () => {
  const store = createStore();
  const at = (section: string) => (
    <Provider store={store}>
      <ThemeProvider theme={lightTheme}>
        <I18nextProvider i18n={i18n}>
          <Group
            desktopViewMode={section}
            myAddress={ME}
            setDesktopViewMode={setSection}
          />
        </I18nextProvider>
      </ThemeProvider>
    </Provider>
  );
  const { rerender } = render(at('chat'));
  showSection = async (section) => {
    await act(async () => rerender(at(section)));
  };
  return store;
};
let showSection: (section: string) => Promise<void>;

/** Presses Android Back; true when something in GO took it. */
const pressBack = async () => {
  const event = new Event(ANDROID_BACK_EVENT, { cancelable: true });
  await act(async () => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

const openGroupChat = async (groupId: number) => {
  await act(async () => {
    executeEvent('openGroupMessage', { from: String(groupId) });
  });
};

/** The props the open group chat got last. */
const groupChat = () => chatGroupProps.current;

describe('a phone panel over an open group chat', () => {
  beforeEach(() => {
    chatGroupProps.current = null;
    (window as unknown as { sendMessage: unknown }).sendMessage = vi.fn(
      async () => ({})
    );
    // Reticulum chat on, with nothing in it yet.
    (window as unknown as { reticulumChat: unknown }).reticulumChat = {
      isEnabled: vi.fn(async () => true),
      getReadinessStatus: vi.fn(async () => null),
      onReadinessChanged: vi.fn(() => () => undefined),
      getSummaries: vi.fn(async () => []),
      getDirectSummaries: vi.fn(async () => []),
      onSummaryChanged: vi.fn(() => () => undefined),
      onDirectSummaryChanged: vi.fn(() => () => undefined),
      onEvent: vi.fn(() => () => undefined),
      getSubscriptions: vi.fn(async () => []),
      subscribeGroup: vi.fn(async () => undefined),
      unsubscribeGroup: vi.fn(async () => undefined),
      setLocalGroupMemberships: vi.fn(async () => undefined),
      updateMentionBadge: vi.fn(async () => undefined),
      getHistory: vi.fn(async () => []),
      markRead: vi.fn(async () => undefined),
      markGroupsRead: vi.fn(async () => undefined),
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
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    delete (window as unknown as { reticulumChat?: unknown }).reticulumChat;
  });

  it('stops the chat underneath counting as read until it is in front again', async () => {
    const store = renderChat();
    await receiveGroups([{ groupId: 5, groupName: 'Five', timestamp: 1 }]);
    await openGroupChat(5);
    await waitFor(() => expect(store.get(selectedGroupIdAtom)).toBe(5), {
      timeout: 3_000,
    });
    // The chat is on screen: it reads its new messages.
    await waitFor(() => {
      expect(groupChat()?.selectedGroup).toBe(5);
      expect(groupChat()?.isActive).toBe(true);
    });
    expect(groupChat()?.onMobileBack).toEqual(expect.any(Function));

    // The header's back arrow slides the group list over the chat. The chat
    // stays open underneath, but nobody is reading it.
    await act(async () => {
      groupChat()?.onMobileBack();
    });
    expect(store.get(selectedGroupIdAtom)).toBe(5);
    expect(groupChat()?.selectedGroup).toBe(5);
    expect(groupChat()?.isActive).toBe(false);

    // Android back puts the list away: the same chat is read again.
    await act(async () => {
      window.dispatchEvent(new Event(ANDROID_BACK_EVENT, { cancelable: true }));
    });
    expect(groupChat()?.selectedGroup).toBe(5);
    expect(groupChat()?.isActive).toBe(true);
  });

  it('stops the chat counting as read while the Members panel covers it', async () => {
    const store = renderChat();
    await receiveGroups([{ groupId: 5, groupName: 'Five', timestamp: 1 }]);
    await openGroupChat(5);
    await waitFor(() => expect(store.get(selectedGroupIdAtom)).toBe(5), {
      timeout: 3_000,
    });
    await waitFor(() => {
      expect(groupChat()?.selectedGroup).toBe(5);
      expect(groupChat()?.isActive).toBe(true);
    });

    // The header's Members button opens the member list full-screen over the
    // chat. The chat stays open underneath, but nobody is reading it.
    await act(async () => {
      groupChat()?.onMembersClick();
    });
    expect(groupChat()?.membersPanelOpen).toBe(true);
    expect(groupChat()?.selectedGroup).toBe(5);
    expect(groupChat()?.isActive).toBe(false);

    // Android back closes the member list: the chat is read again.
    await act(async () => {
      window.dispatchEvent(new Event(ANDROID_BACK_EVENT, { cancelable: true }));
    });
    expect(groupChat()?.membersPanelOpen).toBe(false);
    expect(groupChat()?.isActive).toBe(true);
  });

  it.each(['apps', 'widgets'])(
    'leaves Back alone while %s is on screen, and takes it again in Chat',
    async (section) => {
      const store = renderChat();
      await receiveGroups([{ groupId: 5, groupName: 'Five', timestamp: 1 }]);
      await openGroupChat(5);
      await waitFor(() => expect(store.get(selectedGroupIdAtom)).toBe(5), {
        timeout: 3_000,
      });
      await waitFor(() => expect(groupChat()?.isActive).toBe(true));

      // The open chat stays open behind the other section.
      await showSection(section);
      expect(await pressBack()).toBe(false);
      expect(store.get(selectedGroupIdAtom)).toBe(5);

      // So do its Members panel and the slid-in list.
      await showSection('chat');
      await act(async () => groupChat()?.onMembersClick());
      expect(groupChat()?.membersPanelOpen).toBe(true);
      await showSection(section);
      expect(await pressBack()).toBe(false);
      await showSection('chat');
      expect(groupChat()?.membersPanelOpen).toBe(true);
      expect(await pressBack()).toBe(true);
      expect(groupChat()?.membersPanelOpen).toBe(false);

      await act(async () => groupChat()?.onMobileBack());
      expect(groupChat()?.isActive).toBe(false);
      await showSection(section);
      expect(await pressBack()).toBe(false);
      await showSection('chat');
      expect(await pressBack()).toBe(true);
      expect(groupChat()?.isActive).toBe(true);

      expect(await pressBack()).toBe(true);
      expect(store.get(selectedGroupIdAtom)).not.toBe(5);
    }
  );

  it('keeps the chat read on a wide screen, where Members is a rail beside it', async () => {
    stubScreen(false);
    const store = renderChat();
    await receiveGroups([{ groupId: 5, groupName: 'Five', timestamp: 1 }]);
    await openGroupChat(5);
    await waitFor(() => expect(store.get(selectedGroupIdAtom)).toBe(5), {
      timeout: 3_000,
    });
    await waitFor(() => {
      expect(groupChat()?.selectedGroup).toBe(5);
      expect(groupChat()?.isActive).toBe(true);
    });

    await act(async () => {
      groupChat()?.onMembersClick();
    });
    expect(groupChat()?.membersPanelOpen).toBe(true);
    expect(groupChat()?.isActive).toBe(true);
  });
});
