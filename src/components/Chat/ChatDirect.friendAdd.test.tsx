import { ThemeProvider } from '@mui/material/styles';
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { darkTheme } from '../../styles/theme-dark';
import { getDefaultStore } from 'jotai';
import '../../i18n/i18n';
import { ChatDirect } from './ChatDirect';
import { dmFriendsByAccountAtom, userInfoAtom } from '../../atoms/global';
import { reticulumDmConversationIdFor } from '../../lib/reticulum/dmConversationId';
import { resetChatWarmCacheForTests } from '../../reticulumChat/chatWarmCache';
import { getPublicKey } from '../../background/background.ts';
import { getNameInfo } from '../Group/groupApi';
import Base58Untyped from '../../encryption/Base58';
import publicKeyToAddressUntyped from '../../utils/generateWallet/publicKeyToAddress';

// Adding a DM friend: the add is saved here and told to the other side, or
// neither, also while the account's info is late (friends are saved under its
// address) and for an account whose key no node knows.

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
vi.mock('../../background/background.ts', () => ({ getPublicKey: vi.fn() }));
// src/test/setup.ts stubs asmcrypto out; address checks need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
vi.mock('../Group/groupApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../Group/groupApi')>()),
  getNameInfo: vi.fn(),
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
vi.mock('../Snackbar/Snackbar', () => ({
  CustomizedSnackbars: ({ open, info }: any) =>
    open ? <p>{info?.message}</p> : null,
}));

// Finding a button by role takes a while in a chat this big.
configure({ asyncUtilTimeout: 10_000 });

const ADD_FRIEND = /add.?friend/i;
const REMOVE_FRIEND = /remove.?friend/i;
const NOT_TOLD = /the message that tells them couldn't be sent/;

const ME = 'QaU2XUB6iMgM9YUJnYRkxwVKJd322hJh91';
const peerKeyBytes = new Uint8Array(32).fill(7);
const PEER_KEY = (Base58Untyped as any).encode(peerKeyBytes) as string;
const PEER = String((publicKeyToAddressUntyped as any)(peerKeyBytes));
const askNode = vi.mocked(getPublicKey);
const askName = vi.mocked(getNameInfo);
/** What the engine answers to a publish, and whether it stored the event. */
let publish: { stored: boolean; answer: () => Promise<unknown> };
const MY_INFO = { address: ME, publicKey: 'my-key', name: 'me' };
const store = getDefaultStore();
let events: any[] = [];

beforeEach(() => {
  resetChatWarmCacheForTests();
  events = [];
  publish = { stored: true, answer: async () => ({ success: true }) };
  askNode.mockReset().mockResolvedValue(PEER_KEY);
  askName.mockReset().mockResolvedValue('');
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
      if (publish.stored) {
        events.push(stored);
        handlers.forEach((handler) => handler({ event: stored }));
      }
      return publish.answer();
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
  delete (window as any).presence;
  store.set(userInfoAtom, null);
  store.set(dmFriendsByAccountAtom, {});
});

const openDm = (peer = { address: PEER, name: 'peer' }) => {
  const props: any = {
    myAddress: ME,
    isNewChat: false,
    selectedDirect: peer,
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
/** Saved and told to the other side: the add is over. */
const friendAdded = () =>
  waitFor(() => expect(savedFriend()?.eventId).toBeTruthy());

it('sends no friend add that cannot be saved', async () => {
  openDm();
  await settle();

  fireEvent.click(await screen.findByRole('button', { name: ADD_FRIEND }));
  await settle();
  expect(screen.getByText(/account is still loading/)).toBeTruthy();
  expect(events).toEqual([]);
  expect(savedFriend()).toBeUndefined();

  act(() => store.set(userInfoAtom, MY_INFO));
  fireEvent.click(await screen.findByRole('button', { name: ADD_FRIEND }));
  await friendAdded();
  expect(savedFriend().publicKey).toBe(PEER_KEY);
  expect(events).toHaveLength(1);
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
  await friendAdded();
  expect(savedFriend().publicKey).toBe(PEER_KEY);
}, 30_000);

it('brings back a friend added earlier once the info is in', async () => {
  store.set(userInfoAtom, MY_INFO);
  openDm();
  await settle();
  fireEvent.click(await screen.findByRole('button', { name: ADD_FRIEND }));
  await friendAdded();
  cleanup();
  store.set(dmFriendsByAccountAtom, {});
  store.set(userInfoAtom, null);

  openDm();
  await settle();
  expect(savedFriend()).toBeUndefined();
  act(() => store.set(userInfoAtom, MY_INFO));
  await waitFor(() => expect(savedFriend()?.eventId).toBe(events[0].eventId));
}, 30_000);

const NAMELESS = { address: PEER, name: PEER };
/** The node of an account that never made a transaction. */
const nodeKnowsNoKey = () =>
  askNode.mockRejectedValue(new Error("Cannot fetch recipient's public key"));
const addFriend = async (peer?: { address: string; name: string }) => {
  store.set(userInfoAtom, MY_INFO);
  openDm(peer);
  await settle();
  fireEvent.click(await screen.findByRole('button', { name: ADD_FRIEND }));
};

it('adds an account whose key no node knows', async () => {
  nodeKnowsNoKey();
  await addFriend(NAMELESS);
  await friendAdded();
  expect(events).toHaveLength(1);
  // No name either: an address saved as one would hide the real name later.
  expect(savedFriend()).toEqual({
    publicKey: '',
    addedAt: expect.any(Number),
    eventId: events[0].eventId,
  });
  expect(JSON.parse(events[0].payload).otherData).toMatchObject({
    type: 'dm_friend_added',
    dmFriendEvent: { targetAddress: PEER, targetName: PEER },
  });
}, 30_000);

it('saves the key the friend is online with and the name the node has', async () => {
  nodeKnowsNoKey();
  askName.mockResolvedValue('newcomer');
  (window as any).presence = {
    getStatus: async () => ({ sessions: [{ publicKey: PEER_KEY }] }),
  };
  await addFriend(NAMELESS);
  await friendAdded();
  expect(savedFriend()).toMatchObject({
    publicKey: PEER_KEY,
    name: 'newcomer',
  });
}, 30_000);

it('adds without a name when the node does not answer', async () => {
  askName.mockReturnValue(new Promise(() => undefined));
  await addFriend(NAMELESS);
  await friendAdded();
  expect(savedFriend()).not.toHaveProperty('name');
}, 30_000);

it('keeps no friend the other side could not be told about', async () => {
  publish = { stored: false, answer: async () => ({ success: false }) };
  await addFriend();
  expect(await screen.findByText(NOT_TOLD)).toBeTruthy();
  expect(savedFriend()).toBeUndefined();

  // An encrypted chat with no key to encrypt to says so.
  cleanup();
  nodeKnowsNoKey();
  (window as any).reticulumChat.getDirectE2eState = async () => ({
    success: true,
    conversationId: await reticulumDmConversationIdFor(ME, PEER),
    encrypted: true,
    streams: [],
    peerPublicKey: null,
  });
  await addFriend();
  expect(await screen.findByText(/peer's key isn't known yet/)).toBeTruthy();
  expect(savedFriend()).toBeUndefined();
  expect(events).toEqual([]);
}, 30_000);

it('keeps a friend whose stored add got no answer', async () => {
  publish.answer = async () => {
    throw new Error('reticulumChat:publishDirectEvent timed out');
  };
  await addFriend();
  await friendAdded();
  expect(savedFriend().eventId).toBe(events[0].eventId);
  expect(await screen.findByText('Added to friends')).toBeTruthy();

  cleanup();
  events = [];
  store.set(dmFriendsByAccountAtom, {});
  publish.stored = false;
  await addFriend();
  expect(await screen.findByText(NOT_TOLD)).toBeTruthy();
  expect(savedFriend()).toBeUndefined();
}, 30_000);

it('refuses a mistyped address', async () => {
  const typo = PEER.slice(0, -1) + (PEER.endsWith('2') ? '3' : '2');
  await addFriend({ address: typo, name: typo });
  expect(await screen.findByText(/isn't a valid Qortal address/)).toBeTruthy();
  expect(events).toEqual([]);
  expect(store.get(dmFriendsByAccountAtom)).toEqual({});
}, 30_000);

// A search or a message can take many seconds; another account may be signed
// in when the answer comes.
const OTHER_INFO = {
  address: 'QNfjDMLtyG7ANTWUrfcVdhkgvVs3Ynq5n1',
  publicKey: 'other-key',
  name: 'other',
};
const friendsOf = (address: string) =>
  (store.get(dmFriendsByAccountAtom) as any)[address];
/** An answer that comes when the test says so. */
const later = <T,>() => {
  let answer: (value: T) => void = () => undefined;
  const promise = new Promise<T>((resolve) => (answer = resolve));
  return { answer, promise };
};
const signInOther = () => act(() => store.set(userInfoAtom, OTHER_INFO));

it('drops an add whose account signs out during the search', async () => {
  const key = later<string>();
  askNode.mockReturnValue(key.promise);
  await addFriend();
  signInOther();
  key.answer(PEER_KEY);
  await settle();

  expect(friendsOf(OTHER_INFO.address)).toBeUndefined();
  expect(friendsOf(ME)).toBeUndefined();
  expect(events).toEqual([]);
  expect(screen.queryByText(/friend/i)).toBeNull();
}, 30_000);

it('goes on with an add while the account info loads again', async () => {
  const key = later<string>();
  askNode.mockReturnValue(key.promise);
  await addFriend();
  act(() => store.set(userInfoAtom, null));
  key.answer(PEER_KEY);
  await friendAdded();
}, 30_000);

it('keeps an add with the account that made it', async () => {
  const told = later<unknown>();
  publish.answer = () => told.promise;
  await addFriend();
  await waitFor(() => expect(events).toHaveLength(1));
  signInOther();
  // They have the same friend; it isn't the one just added.
  const theirs = { publicKey: PEER_KEY, name: 'theirs', addedAt: 1 };
  act(() =>
    store.set(dmFriendsByAccountAtom, (all: any) => ({
      ...all,
      [OTHER_INFO.address]: { [PEER]: theirs },
    }))
  );
  told.answer({ success: true });
  await friendAdded();

  expect(friendsOf(OTHER_INFO.address)).toEqual({ [PEER]: theirs });
  expect(screen.queryByText('Added to friends')).toBeNull();
}, 30_000);

it('takes an add back from the account that made it', async () => {
  const told = later<unknown>();
  publish = { stored: false, answer: () => told.promise };
  await addFriend();
  await waitFor(() => expect(savedFriend()).toBeTruthy());
  signInOther();
  told.answer({ success: false });
  await waitFor(() => expect(savedFriend()).toBeUndefined());
  expect(screen.queryByText(NOT_TOLD)).toBeNull();
}, 30_000);

it('removes a friend only from the account that asked', async () => {
  await addFriend();
  await friendAdded();
  const told = later<unknown>();
  publish.answer = () => told.promise;
  fireEvent.click(await screen.findByRole('button', { name: REMOVE_FRIEND }));
  await waitFor(() => expect(events).toHaveLength(2));
  signInOther();
  const theirs = { publicKey: PEER_KEY, name: 'theirs', addedAt: 1 };
  act(() =>
    store.set(dmFriendsByAccountAtom, (all: any) => ({
      ...all,
      [OTHER_INFO.address]: { [PEER]: theirs },
    }))
  );
  told.answer({ success: true });
  await waitFor(() => expect(savedFriend()).toBeUndefined());

  expect(friendsOf(OTHER_INFO.address)).toEqual({ [PEER]: theirs });
}, 30_000);
