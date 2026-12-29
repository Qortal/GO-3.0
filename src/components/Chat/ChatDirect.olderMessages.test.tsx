import { ThemeProvider } from '@mui/material/styles';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { getDefaultStore } from 'jotai';
import { Activity } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { darkTheme } from '../../styles/theme-dark';
import { resetChatWarmCacheForTests } from '../../reticulumChat/chatWarmCache';
import { ChatDirect } from './ChatDirect';
import { directMessageJumpAtom } from './directMessageJump';

// A direct chat longer than the 200 events it opens with: the list can ask
// for the older ones, and calls stand between the messages they belong to.

const captured = vi.hoisted(() => ({ files: {} as any, list: {} as any }));

function none() {
  return null;
}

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
  ChatList: (props: any) => {
    captured.list = props;
    return null;
  },
}));
vi.mock('./files/list/ChatFilesDialog', () => ({
  ChatFilesDialog: (props: any) => {
    captured.files = props;
    return <div data-testid="files" />;
  },
}));
vi.mock('./TipTap', () => ({ default: none }));
vi.mock('./SpellCheckContextMenu', () => ({
  SpellCheckContextMenu: ({ children }: any) => children,
}));
vi.mock('./MessageItem', () => ({ ReplyPreview: none }));
vi.mock('../ReactionPicker', () => ({ ReactionPicker: none }));
vi.mock('./ReticulumMessageExpiryButton', () => ({
  ReticulumMessageExpiryButton: none,
}));
vi.mock('./MessageSizeLimitLip', () => ({ MessageSizeLimitLip: none }));
vi.mock('../Snackbar/LoadingSnackbar', () => ({ LoadingSnackbar: none }));
vi.mock('../Snackbar/Snackbar', () => ({ CustomizedSnackbars: none }));

const ME = 'QaU2XUB6iMgM9YUJnYRkxwVKJd322hJh91';
const PEER = 'QeLB8NZBjQkWYkRdw3renvRgB63DWR9E5E';
const BASE = Date.now() - 60 * 60_000;

const message = (index: number) => ({
  eventId: `m${String(index).padStart(3, '0')}`,
  conversationId: 'conversation',
  senderAddress: PEER,
  recipientAddress: ME,
  senderPublicKey: 'public-key',
  senderSeq: index,
  timestamp: BASE + index * 1_000,
  eventType: 'message',
  payload: JSON.stringify({ messageText: `text ${index}` }),
  payloadHash: `hash-${index}`,
  signature: `signature-${index}`,
  expiresAt: null,
});

const call = (callId: string, endedAt: number) => ({
  callId,
  ownerAddress: ME,
  peerAddress: PEER,
  direction: 'outgoing',
  outcome: 'cancelled',
  startedAt: endedAt - 30_000,
  endedAt,
  updatedAt: endedAt,
});

const stored = Array.from({ length: 250 }, (_, index) => message(index));
const unsubscribe = () => () => undefined;

beforeEach(() => {
  resetChatWarmCacheForTests();
  captured.list = {};
  (window as any).reticulumChat = {
    isEnabled: vi.fn(async () => true),
    getDirectHistory: vi.fn(async (_me: string, _peer: string, limit: number) =>
      stored.slice(-limit)
    ),
    getDirectHistoryBefore: vi.fn(
      async (
        _me: string,
        _peer: string,
        timestamp: number,
        _eventId: string,
        limit: number
      ) => stored.filter((event) => event.timestamp < timestamp).slice(-limit)
    ),
    getDirectCallHistory: vi.fn(async () => [
      call('old-call', stored[10].timestamp + 500),
      call('new-call', stored[240].timestamp + 500),
    ]),
    markDirectRead: vi.fn(),
    dismissNotifications: vi.fn(),
    onDirectEvent: vi.fn(unsubscribe),
    onDirectTyping: vi.fn(unsubscribe),
    onDirectSummaryChanged: vi.fn(unsubscribe),
    onSilenceChanged: vi.fn(unsubscribe),
    onDirectCallHistory: vi.fn(unsubscribe),
    getSilence: vi.fn(async () => null),
    getDirectExpiryPreference: vi.fn(async () => null),
    setActiveDirectChat: vi.fn(),
    sendDirectTyping: vi.fn(async () => ({ success: true })),
  };
  (window as any).sendMessage = vi.fn(async () => ({}));
});

afterEach(() => {
  cleanup();
  delete (window as any).reticulumChat;
  delete (window as any).sendMessage;
});

const shown = (): string[] =>
  captured.list.initialMessages.map((item: any) => item.signature);

const selectedDirect = { address: PEER, name: '' };
const chat = (
  mode: 'visible' | 'hidden' = 'visible',
  direct: object = selectedDirect
) => (
  <Activity mode={mode}>
    <ThemeProvider theme={darkTheme}>
      <ChatDirect
        myAddress={ME}
        isNewChat={false}
        selectedDirect={direct}
        setSelectedDirect={vi.fn()}
        setNewChat={vi.fn()}
        getTimestampEnterChat={vi.fn()}
        close={vi.fn()}
        setMobileViewModeKeepOpen={vi.fn()}
        isActive
        reticulumChatEnabled
      />
    </ThemeProvider>
  </Activity>
);

describe('ChatDirect: a chat longer than what it opens with', () => {
  it('lets the list load the older messages, with their calls in place', async () => {
    render(chat());
    await waitFor(() => {
      expect(captured.list.reticulumInitialHistoryReady).toBe(true);
      expect(captured.list.hasOlderMessages).toBe(true);
      expect(shown()).toContain('direct-call:new-call');
    });
    // 200 messages and the call between them. The older call isn't on top,
    // where it would hide that messages are missing.
    expect(shown()[0]).toBe('m050');
    expect(shown()).toHaveLength(201);

    await act(async () => {
      await captured.list.onLoadOlder();
    });

    expect(captured.list.hasOlderMessages).toBe(false);
    expect(shown()).toHaveLength(252);
    expect(shown().slice(9, 13)).toEqual([
      'm009',
      'm010',
      'direct-call:old-call',
      'm011',
    ]);
  });

  it('opens at its newest messages after a search result, once it was left', async () => {
    (window as any).reticulumChat.getDirectHistoryFrom = vi.fn(async () =>
      stored.slice(5)
    );
    getDefaultStore().set(directMessageJumpAtom, {
      address: PEER,
      eventId: 'm010',
      nonce: 1,
    });
    const { rerender } = render(chat());
    await waitFor(() => expect(shown()).toContain('m010'));
    expect(captured.list.scrollToMessageId).toBe('m010');

    rerender(chat('hidden'));
    await act(async () => {});
    rerender(chat());
    await waitFor(() => expect(shown()).not.toContain('m010'));
    // The list would wait for the message, and show nothing.
    expect(captured.list.scrollToMessageId).toBeUndefined();
    expect(captured.list.hasOlderMessages).toBe(true);
  });

  it('goes from its files to a message it has not loaded yet', async () => {
    (window as any).reticulumChat.getDirectHistoryFrom = vi.fn(async () =>
      stored.slice(5)
    );
    render(chat());
    await waitFor(() => expect(shown()).toHaveLength(201));
    expect(screen.queryByTestId('files')).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Files' }));
    expect(screen.getByTestId('files')).toBeVisible();
    expect(captured.files).toMatchObject({
      myAddress: ME,
      place: { myAddress: ME, peerAddress: PEER, type: 'direct' },
    });
    expect(captured.files.onOpenQManager).toBeUndefined();

    act(() => {
      captured.files.onClose();
      captured.files.onShowInChat({ channelId: '', eventId: 'm010' });
    });
    expect(screen.queryByTestId('files')).toBeNull();
    await waitFor(() => expect(shown()).toContain('m010'));
    expect(captured.list.scrollToMessageId).toBe('m010');
  });

  it('doesn’t open its files by itself when it is opened again', async () => {
    const view = render(chat());
    await waitFor(() => expect(shown()).toHaveLength(201));
    fireEvent.click(screen.getByRole('button', { name: 'Files' }));
    expect(screen.getByTestId('files')).toBeVisible();
    view.rerender(chat('visible', { ...selectedDirect, address: 'Qother' }));
    expect(screen.queryByTestId('files')).toBeNull();
    view.rerender(chat());
    expect(screen.queryByTestId('files')).toBeNull();
  });
});
