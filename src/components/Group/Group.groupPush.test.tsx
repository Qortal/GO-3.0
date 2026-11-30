import { createContext, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

// Group on a phone with the rest of the window left out, as in
// Group.chatReturn.test.tsx: what it does with the group list the node's
// active-chats socket sends (SET_GROUPS).
const { none, wrap, groupCall, callSwitchGuard } = vi.hoisted(() => ({
  none: () => null,
  wrap: ({ children }: { children?: ReactNode }) => children ?? null,
  // The real providers hand out memoized values.
  groupCall: {
    joinGroupCall: () => undefined,
    leaveGroupCall: () => undefined,
    roomId: null,
    roomState: null,
  },
  callSwitchGuard: { confirmCallSwitch: async () => false },
}));

vi.mock('../../App', () => ({
  clearAllQueues: vi.fn(),
  getBaseApiReact: () => 'http://node',
  pauseAllQueues: vi.fn(),
  resumeAllQueues: vi.fn(),
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));
vi.mock('../../background/background.ts', () => ({ getFee: vi.fn() }));
vi.mock('../Chat/ChatGroup', () => ({ ChatGroup: none }));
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
vi.mock('../Apps/AppsDesktop', () => ({ AppsDesktop: none }));
vi.mock('../Desktop/DesktopLeftSideBar', () => ({ DesktopSideBar: none }));
vi.mock('../Save/LayoutRestoreOffer', () => ({ LayoutRestoreOffer: none }));
vi.mock('../Save/LayoutSavePrompt', () => ({ LayoutSavePrompt: none }));
vi.mock('../Save/QdnSettingsCard', () => ({ QdnCardDock: none }));
vi.mock('./WalletsAppWrapper', () => ({ WalletsAppWrapper: none }));
vi.mock('./GroupList', () => ({
  GroupList: none,
  ReticulumChatSettingsDialog: none,
}));
vi.mock('./MobileChatListHeader', () => ({ MobileChatListHeader: none }));
vi.mock('./DirectMessageSearchPanel', () => ({
  DirectMessageSearchPanel: none,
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
  useGroupCallContext: () => groupCall,
}));
vi.mock('../../contexts/CallSwitchGuardContext', () => ({
  useCallSwitchGuard: () => callSwitchGuard,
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
vi.mock('./Group.styles', async (importOriginal) => {
  const actual = await importOriginal<Record<string, unknown>>();
  return Object.fromEntries(Object.keys(actual).map((key) => [key, wrap]));
});
vi.mock('./AddGroup', () => ({ AddGroup: none }));
vi.mock('./FindGroupModal', () => ({
  FindGroupModal: none,
  FindGroupOverviewModal: none,
}));
vi.mock('./ManageMembers', () => ({ ManageMembers: none }));
vi.mock('./BlockedUsersModal', () => ({ BlockedUsersModal: none }));
vi.mock('../QortalLand/QortalLand', () => ({ QortalLand: none }));

import { groupsOwnerNamesAtom, groupsPropertiesAtom } from '../../atoms/global';
import { lightTheme } from '../../styles/theme-light';
import { Group } from './Group';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const ME = 'QtestAddressOfTheSignedInAccount00';
const OWNER = 'QownerAddressOfGroupSevenxxxxxxxxx';

// What GET /groups/member/{address} answers: the properties of each group.
const groupProperties = (groupId: number) => ({
  groupId,
  groupName: `Group ${groupId}`,
  owner: OWNER,
  ownerPrimaryName: 'Owner',
  isOpen: true,
});

// The list the active-chats socket sends on each message and each reopen.
const activeGroups = (stamp: number, ids = [5, 7]) =>
  ids.map((groupId) => ({
    groupId,
    groupName: `Group ${groupId}`,
    timestamp: stamp,
  }));

const pushGroups = (payload: unknown[]) =>
  act(async () => {
    window.dispatchEvent(
      new MessageEvent('message', {
        data: { action: 'SET_GROUPS', payload },
        origin: window.location.origin,
      })
    );
  });

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

describe('Group and the group list the node sends', () => {
  let memberGroupIds: number[] = [];
  let propertyFetches = 0;

  beforeEach(() => {
    memberGroupIds = [5, 7];
    propertyFetches = 0;
    (window as unknown as { reticulumChat: unknown }).reticulumChat = {
      isEnabled: async () => true,
    };
    (window as unknown as { sendMessage: unknown }).sendMessage = vi.fn(
      async () => ({})
    );
    global.fetch = vi.fn(async (input: RequestInfo | URL) => {
      const url = String(input);
      if (url === `http://node/groups/member/${ME}`) {
        propertyFetches += 1;
        return new Response(
          JSON.stringify(memberGroupIds.map(groupProperties))
        );
      }
      return new Response(JSON.stringify([]));
    }) as unknown as typeof fetch;
    // Phone width: MUI's down('md') is a max-width query.
    vi.stubGlobal(
      'matchMedia',
      vi.fn((query: string) => ({
        matches: query.includes('max-width'),
        media: query,
        addEventListener: () => undefined,
        removeEventListener: () => undefined,
        addListener: () => undefined,
        removeListener: () => undefined,
      }))
    );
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
    delete (window as unknown as { reticulumChat?: unknown }).reticulumChat;
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const renderGroup = async () => {
    const store = createStore();
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <I18nextProvider i18n={i18n}>
            <Group
              desktopViewMode="home"
              myAddress={ME}
              setDesktopViewMode={vi.fn()}
            />
          </I18nextProvider>
        </ThemeProvider>
      </Provider>
    );
    await pushGroups(activeGroups(1));
    await settle();
    expect(propertyFetches).toBe(1);
    expect(Object.keys(store.get(groupsPropertiesAtom))).toEqual(['5', '7']);
    return store;
  };

  it('fetches the group properties again only when the groups change', async () => {
    const store = await renderGroup();
    const properties = store.get(groupsPropertiesAtom);

    // The socket reopened and sent the same list; then a new message.
    await pushGroups(activeGroups(1));
    await settle();
    await pushGroups(activeGroups(2));
    await settle();
    expect(propertyFetches).toBe(1);
    expect(store.get(groupsPropertiesAtom)).toBe(properties);

    // Joined group 9: its properties are fetched.
    memberGroupIds = [5, 7, 9];
    await pushGroups(activeGroups(3, [5, 7, 9]));
    await settle();
    expect(propertyFetches).toBe(2);
    expect(Object.keys(store.get(groupsPropertiesAtom))).toEqual([
      '5',
      '7',
      '9',
    ]);
  });

  it('keeps the properties and owner names when an answer brings nothing new', async () => {
    // The node does not list group 7 among the account's groups yet, so each
    // list asks for the properties again.
    memberGroupIds = [5];
    const store = createStore();
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <I18nextProvider i18n={i18n}>
            <Group
              desktopViewMode="home"
              myAddress={ME}
              setDesktopViewMode={vi.fn()}
            />
          </I18nextProvider>
        </ThemeProvider>
      </Provider>
    );
    await pushGroups(activeGroups(1));
    await settle();
    const fetchesBefore = propertyFetches;
    const properties = store.get(groupsPropertiesAtom);
    const ownerNames = store.get(groupsOwnerNamesAtom);
    expect(ownerNames).toEqual({ '5': 'Owner' });

    await pushGroups(activeGroups(1));
    await settle();
    await pushGroups(activeGroups(1));
    await settle();

    expect(propertyFetches).toBe(fetchesBefore + 2);
    expect(store.get(groupsPropertiesAtom)).toBe(properties);
    expect(store.get(groupsOwnerNamesAtom)).toBe(ownerNames);
  });
});
