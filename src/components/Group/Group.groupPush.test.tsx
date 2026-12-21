import { createContext, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

// Group on a phone with the rest of the window left out, as in
// Group.chatReturn.test.tsx: what it does with the group list the node's
// active-chats socket sends (SET_GROUPS). The open group chat is recorded
// instead of drawn.
const { none, wrap, chatRenders, groupCall, callSwitchGuard, primaryNames } =
  vi.hoisted(() => ({
    none: () => null,
    wrap: ({ children }: { children?: ReactNode }) => children ?? null,
    chatRenders: [] as Record<string, unknown>[],
    // The real providers hand out memoized values.
    groupCall: {
      joinGroupCall: () => undefined,
      leaveGroupCall: () => undefined,
      roomId: null,
      roomState: null,
    },
    callSwitchGuard: { confirmCallSwitch: async () => false },
    // POST /names/list: owner names by address.
    primaryNames: vi.fn(
      async (_addresses: string[]): Promise<Record<string, string>> => ({})
    ),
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
  ChatGroup: (props: Record<string, unknown>) => {
    chatRenders.push(props);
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
  getGroupAdmins: vi.fn(async () => ({ names: [], addresses: [], both: [] })),
  getGroupAdminsAddress: vi.fn(async () => []),
  getGroupMembers: vi.fn(async () => ({})),
  getNameInfo: vi.fn(async () => ''),
  getNames: vi.fn(async () => []),
  getNamesForAdmins: vi.fn(async () => []),
  getPrimaryNamesForAddresses: (addresses: string[]) => primaryNames(addresses),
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

import {
  groupsOwnerNamesAtom,
  groupsPropertiesAtom,
  selectedGroupIdAtom,
} from '../../atoms/global';
import { lightTheme } from '../../styles/theme-light';
import { executeEvent } from '../../utils/events';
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
    chatRenders.length = 0;
    primaryNames.mockReset();
    primaryNames.mockResolvedValue({});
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

  const renderGroup = async (desktopViewMode = 'home') => {
    const store = createStore();
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <I18nextProvider i18n={i18n}>
            <Group
              desktopViewMode={desktopViewMode}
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

  it('fetches the group properties again once they are 10 minutes old', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const store = await renderGroup();
      const properties = store.get(groupsPropertiesAtom);

      // Within 10 minutes neither a reopen nor a new message asks again.
      vi.setSystemTime(Date.now() + 9 * 60_000);
      await pushGroups(activeGroups(1));
      await settle();
      await pushGroups(activeGroups(2));
      await settle();
      expect(propertyFetches).toBe(1);

      // 10 minutes on, the next list the socket sends (here a reopen with the
      // same list) asks again. Nothing changed, so the record is kept.
      vi.setSystemTime(Date.now() + 60_000);
      await pushGroups(activeGroups(2));
      await settle();
      expect(propertyFetches).toBe(2);
      expect(
        (
          store.get(groupsPropertiesAtom) as Record<string, { isOpen: boolean }>
        )['7'].isOpen
      ).toBe(true);
      expect(store.get(groupsPropertiesAtom)).toBe(properties);

      // The admins closed group 7 (UPDATE_GROUP). A new message 10 minutes
      // later asks again too, and brings the change.
      vi.setSystemTime(Date.now() + 10 * 60_000);
      const previousAnswer = vi.mocked(global.fetch).getMockImplementation()!;
      vi.mocked(global.fetch).mockImplementation(async (input, init) => {
        if (String(input) === `http://node/groups/member/${ME}`) {
          propertyFetches += 1;
          return new Response(
            JSON.stringify([
              groupProperties(5),
              { ...groupProperties(7), isOpen: false },
            ])
          );
        }
        return previousAnswer(input, init);
      });
      await pushGroups(activeGroups(3));
      await settle();
      expect(propertyFetches).toBe(3);
      expect(
        (
          store.get(groupsPropertiesAtom) as Record<string, { isOpen: boolean }>
        )['7'].isOpen
      ).toBe(false);

      // Fresh again: the next list asks for nothing.
      await pushGroups(activeGroups(4));
      await settle();
      expect(propertyFetches).toBe(3);
    } finally {
      vi.useRealTimers();
    }
  });

  it('checks a group is still open when it is opened a minute or more on', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      const store = await renderGroup('chat');
      const openGroup = async (groupId: number) => {
        await act(async () => {
          executeEvent('openGroupMessage', { from: String(groupId) });
        });
        await waitFor(
          () => expect(store.get(selectedGroupIdAtom)).toBe(groupId),
          { timeout: 3_000 }
        );
        await settle();
      };
      const lastChat = () => chatRenders[chatRenders.length - 1];

      // Opened at once: the properties are fresh, nothing is fetched.
      await openGroup(5);
      expect(propertyFetches).toBe(1);
      expect(lastChat()).toMatchObject({ selectedGroup: 5, isPrivate: false });

      // Two minutes after the last fetch, the admins have closed group 7
      // (UPDATE_GROUP). Opening it asks again, and the chat reads it as
      // private.
      vi.setSystemTime(Date.now() + 2 * 60_000);
      const previousAnswer = vi.mocked(global.fetch).getMockImplementation()!;
      vi.mocked(global.fetch).mockImplementation(async (input, init) => {
        if (String(input) === `http://node/groups/member/${ME}`) {
          propertyFetches += 1;
          return new Response(
            JSON.stringify([
              groupProperties(5),
              { ...groupProperties(7), isOpen: false },
            ])
          );
        }
        return previousAnswer(input, init);
      });
      await openGroup(7);
      expect(propertyFetches).toBe(2);
      expect(
        (
          store.get(groupsPropertiesAtom) as Record<string, { isOpen: boolean }>
        )['7'].isOpen
      ).toBe(false);
      expect(lastChat()).toMatchObject({ selectedGroup: 7, isPrivate: true });

      // Back to group 5 within the minute: nothing is fetched.
      await openGroup(5);
      expect(propertyFetches).toBe(2);
      expect(lastChat()).toMatchObject({ selectedGroup: 5, isPrivate: false });
    } finally {
      vi.useRealTimers();
    }
  });

  it('asks for the owner names again after their lookup failed', async () => {
    // The node gives no primary name for the owner, so it is looked up by
    // address; the first lookup fails.
    const answerFor = vi.mocked(global.fetch).getMockImplementation()!;
    vi.mocked(global.fetch).mockImplementation(async (input, init) => {
      if (String(input) === `http://node/groups/member/${ME}`) {
        propertyFetches += 1;
        return new Response(
          JSON.stringify(
            memberGroupIds.map((groupId) => ({
              ...groupProperties(groupId),
              ownerPrimaryName: '',
            }))
          )
        );
      }
      return answerFor(input, init);
    });
    primaryNames
      .mockRejectedValueOnce(new Error('Request failed: 503'))
      .mockResolvedValue({ [OWNER]: 'Owner' });
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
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
      expect(primaryNames).toHaveBeenCalledTimes(1);
      expect(store.get(groupsOwnerNamesAtom)).toEqual({});

      // Within a minute of the failure, a new message asks for nothing: a
      // lookup that keeps failing is not tried again with every list.
      vi.setSystemTime(Date.now() + 30_000);
      await pushGroups(activeGroups(2));
      await settle();
      expect(propertyFetches).toBe(1);
      expect(primaryNames).toHaveBeenCalledTimes(1);

      // A minute on, the socket reopens with the same list: the names are
      // asked for again.
      vi.setSystemTime(Date.now() + 30_000);
      await pushGroups(activeGroups(2));
      await settle();
      expect(propertyFetches).toBe(2);
      expect(primaryNames).toHaveBeenCalledTimes(2);
      expect(store.get(groupsOwnerNamesAtom)).toEqual({
        '5': 'Owner',
        '7': 'Owner',
      });

      // With the names in, a new message a minute later asks for nothing.
      vi.setSystemTime(Date.now() + 60_000);
      await pushGroups(activeGroups(3));
      await settle();
      expect(propertyFetches).toBe(2);
      expect(primaryNames).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});
