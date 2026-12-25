import { ThemeProvider } from '@mui/material/styles';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { darkTheme } from '../../styles/theme-dark';
import { getDefaultStore } from 'jotai';
import { ChatDirect } from './ChatDirect';
import { dmFriendsByAccountAtom, userInfoAtom } from '../../atoms/global';
import { resetChatWarmCacheForTests } from '../../reticulumChat/chatWarmCache';

// Adding a DM friend while the account's info is late: friends are saved under
// its address, so an add before it is in must not be sent and then lost.

function none() {
  return null;
}

const chain: any = {
  focus: () => chain,
  clearContent: () => chain,
  insertContent: () => chain,
  run: () => true,
};
const fakeEditor = {
  getHTML: () => '<p>see you soon</p>',
  getText: () => 'see you soon',
  on: () => undefined,
  off: () => undefined,
  chain: () => chain,
  // GO's ChatDirect also restores and clears drafts through these.
  commands: {
    blur: () => true,
    clearContent: () => true,
    setContent: () => true,
  },
};

vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://127.0.0.1:12391',
  getBaseApiReactSocket: () => 'ws://127.0.0.1:12391',
  pauseAllQueues: vi.fn(),
  resumeAllQueues: vi.fn(),
}));
vi.mock('../../background/background.ts', () => ({
  getPublicKey: vi.fn(async () => 'public-key'),
}));
vi.mock('../Group/Group', () => ({ getNameInfo: vi.fn(async () => '') }));
vi.mock('../Group/groupApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../Group/groupApi')>()),
  getPrimaryNamesForAddresses: vi.fn(async () => ({})),
}));
vi.mock('../../messaging/MessageQueueContext.tsx', () => ({
  useMessageQueue: () => ({
    queueChats: {},
    addToQueue: vi.fn(),
    processWithNewMessages: vi.fn(),
  }),
}));
vi.mock('../../context/VoiceCallContext', () => ({
  useVoiceCallContext: () => ({
    callState: 'idle',
    activeCallChatId: null,
    initiateCall: vi.fn(),
    hangUp: vi.fn(),
  }),
}));
vi.mock('../../contexts/CallSwitchGuardContext', () => ({
  useCallSwitchGuard: () => ({ confirmCallSwitch: vi.fn(async () => true) }),
}));
vi.mock('../../hooks/usePresence', () => ({ useIsOnline: () => false }));
vi.mock('../../hooks/useNameSearch', () => ({
  useNameSearch: () => ({ results: [], isLoading: false }),
}));
vi.mock('./ChatList', () => ({
  ChatList: none,
}));
vi.mock('./TipTap', () => ({
  default: (props: any) => {
    props.setEditorRef(fakeEditor);
    return null;
  },
}));
vi.mock('./SpellCheckContextMenu', () => ({
  SpellCheckContextMenu: ({ children }: any) => children,
}));
vi.mock('./MessageItem', () => ({ ReplyPreview: none }));
vi.mock('../ReactionPicker', () => ({ ReactionPicker: none }));
vi.mock('./ReticulumLargeImageDialog', () => ({
  ReticulumLargeImageDialog: none,
}));
vi.mock('./ReticulumMessageExpiryButton', () => ({
  ReticulumMessageExpiryButton: none,
}));
vi.mock('./ReticulumGifCompressionStatus', () => ({
  ReticulumGifCompressionStatus: none,
}));
vi.mock('./MessageSizeLimitLip', () => ({ MessageSizeLimitLip: none }));
vi.mock('../Snackbar/LoadingSnackbar', () => ({ LoadingSnackbar: none }));
vi.mock('../Snackbar/Snackbar', () => ({ CustomizedSnackbars: none }));

const ADD_FRIEND = /add.?friend/i;
const REMOVE_FRIEND = /remove.?friend/i;

const ME = 'QaU2XUB6iMgM9YUJnYRkxwVKJd322hJh91';
const PEER = 'QeLB8NZBjQkWYkRdw3renvRgB63DWR9E5E';
const MY_INFO = { address: ME, publicKey: 'my-key', name: 'me' };
const store = getDefaultStore();
let events: any[] = [];

beforeEach(() => {
  resetChatWarmCacheForTests();
  events = [];
  localStorage.clear();
  store.set(dmFriendsByAccountAtom, {});
  store.set(userInfoAtom, null);
  const handlers = new Set<(update: unknown) => void>();
  const subscribe = () => () => undefined;
  (window as any).reticulumChat = {
    isEnabled: async () => true,
    getDirectHistory: async () => [...events],
    getOwnDirectFriendEvents: async () =>
      events.filter((event) => event.senderAddress === ME),
    getDirectCallHistory: async () => [],
    markDirectRead: vi.fn(),
    dismissNotifications: vi.fn(),
    publishDirectEvent: async (event: any) => {
      const stored = { ...event, payloadState: 'plain' };
      events.push(stored);
      handlers.forEach((handler) => handler({ event: stored }));
      return { success: true };
    },
    onDirectEvent: (handler: (update: unknown) => void) => {
      handlers.add(handler);
      return () => handlers.delete(handler);
    },
    onDirectTyping: subscribe,
    onDirectSummaryChanged: subscribe,
    onSilenceChanged: subscribe,
    onDirectCallHistory: subscribe,
    getSilence: async () => null,
    getDirectExpiryPreference: async () => null,
    setActiveDirectChat: vi.fn(),
    sendDirectTyping: async () => ({ success: true }),
    getDirectAuthorStreamId: async () => 'a'.repeat(32),
    setLocalDmAddresses: vi.fn(),
  };
  (window as any).sendMessage = vi.fn(async (action: string) =>
    action === 'signReticulumChatEvent'
      ? { authorAddress: ME, authorPublicKey: 'my-key', signature: 'sig' }
      : {}
  );
});

afterEach(() => {
  cleanup();
  delete (window as any).reticulumChat;
  store.set(userInfoAtom, null);
  store.set(dmFriendsByAccountAtom, {});
});

const openDm = () => {
  const props: any = {
    myAddress: ME,
    isNewChat: false,
    selectedDirect: { address: PEER, name: 'peer' },
    setSelectedDirect: vi.fn(),
    setNewChat: vi.fn(),
    getTimestampEnterChat: vi.fn(),
    close: vi.fn(),
    setMobileViewModeKeepOpen: vi.fn(),
    isActive: true,
    reticulumChatEnabled: true,
  };
  return render(
    <ThemeProvider theme={darkTheme}>
      <ChatDirect {...props} />
    </ThemeProvider>
  );
};
const settle = () =>
  act(async () => {
    await new Promise((done) => setTimeout(done, 300));
  });
const savedFriend = () =>
  (store.get(dmFriendsByAccountAtom) as any)[ME]?.[PEER];

it('sends no friend add that cannot be saved', async () => {
  openDm();
  await settle();

  fireEvent.click(await screen.findByRole('button', { name: ADD_FRIEND }));
  await settle();
  expect(events).toEqual([]);
  expect(savedFriend()).toBeUndefined();

  act(() => store.set(userInfoAtom, MY_INFO));
  fireEvent.click(await screen.findByRole('button', { name: ADD_FRIEND }));
  await waitFor(() => expect(savedFriend()?.publicKey).toBe('public-key'));
  await waitFor(() => expect(events).toHaveLength(1));
  expect(
    await screen.findByRole('button', { name: REMOVE_FRIEND })
  ).toBeTruthy();
}, 30_000);

it('adds a friend with only the wallet part of the info', async () => {
  store.set(userInfoAtom, {
    address: ME,
    publicKey: 'my-key',
    nameKnown: false,
  });
  openDm();
  await settle();

  fireEvent.click(await screen.findByRole('button', { name: ADD_FRIEND }));
  await waitFor(() => expect(savedFriend()?.publicKey).toBe('public-key'));
}, 30_000);

it('brings back a friend added earlier once the info is in', async () => {
  store.set(userInfoAtom, MY_INFO);
  openDm();
  await settle();
  fireEvent.click(await screen.findByRole('button', { name: ADD_FRIEND }));
  await waitFor(() => expect(savedFriend()?.eventId).toBeTruthy());
  cleanup();
  store.set(dmFriendsByAccountAtom, {});
  store.set(userInfoAtom, null);

  openDm();
  await settle();
  expect(savedFriend()).toBeUndefined();
  act(() => store.set(userInfoAtom, MY_INFO));
  await waitFor(() => expect(savedFriend()?.eventId).toBe(events[0].eventId));
}, 30_000);
