import { createContext, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

// Group on a phone, with the open group chat recorded instead of drawn. The
// rest of the window is left out as in Group.joinLink.test.tsx.
const { none, wrap, chatRenders, groupCall, callSwitchGuard } = vi.hoisted(
  () => ({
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
  })
);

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

import { selectedGroupIdAtom } from '../../atoms/global';
import { traceGcallAudioSurface } from '../../lib/group-call/gcallAudioSurfaceTrace';
import { lightTheme } from '../../styles/theme-light';
import { executeEvent } from '../../utils/events';
import { Group } from './Group';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const ME = 'QtestAddressOfTheSignedInAccount00';

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 50));
  });

describe('the open group chat on a return to Chat (phone)', () => {
  beforeEach(() => {
    chatRenders.length = 0;
    // Reticulum chat on (the bridge answers that it is).
    (window as unknown as { reticulumChat: unknown }).reticulumChat = {
      isEnabled: async () => true,
    };
    (window as unknown as { sendMessage: unknown }).sendMessage = vi.fn(
      async () => ({})
    );
    global.fetch = vi.fn(
      async () => new Response(JSON.stringify([]))
    ) as unknown as typeof fetch;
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

  it('keeps every prop of the chat, so it does not render again', async () => {
    const store = createStore();
    const setDesktopViewMode = vi.fn();
    const shell = (desktopViewMode: string) => (
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <I18nextProvider i18n={i18n}>
            <Group
              desktopViewMode={desktopViewMode}
              myAddress={ME}
              setDesktopViewMode={setDesktopViewMode}
            />
          </I18nextProvider>
        </ThemeProvider>
      </Provider>
    );
    const view = render(shell('chat'));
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
    await act(async () => {
      executeEvent('openGroupMessage', { from: '5' });
    });
    await waitFor(() => expect(store.get(selectedGroupIdAtom)).toBe(5), {
      timeout: 3_000,
    });
    await waitFor(() => expect(chatRenders.length).toBeGreaterThan(0), {
      timeout: 3_000,
    });
    await settle();
    const rendersBefore = chatRenders.length;
    const propsBefore = chatRenders[rendersBefore - 1];
    expect(propsBefore.onGroupCallClick).toBeTypeOf('function');

    // Chat -> Apps -> Chat.
    act(() => view.rerender(shell('apps')));
    act(() => view.rerender(shell('chat')));
    await settle();

    const changed = chatRenders
      .slice(rendersBefore)
      .flatMap((props) =>
        Object.keys({ ...propsBefore, ...props }).filter(
          (key) => !Object.is(props[key], propsBefore[key])
        )
      );
    expect(changed).toEqual([]);
    expect(chatRenders.length).toBe(rendersBefore);

    // The call icon still traces the section it was tapped in.
    vi.mocked(traceGcallAudioSurface).mockClear();
    await act(async () => {
      await (propsBefore.onGroupCallClick as () => Promise<void>)();
    });
    expect(traceGcallAudioSurface).toHaveBeenCalledWith(
      'ui.Group: header call icon clicked',
      expect.objectContaining({ desktopViewMode: 'chat' })
    );
  });
});
