import { ThemeProvider } from '@mui/material/styles';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { darkTheme } from '../../styles/theme-dark';
import { resetChatWarmCacheForTests } from '../../reticulumChat/chatWarmCache';
import { ChatDirect } from './ChatDirect';

// A direct chat longer than the 200 events it opens with: the list can ask
// for the older ones, and calls stand between the messages they belong to.

const captured = vi.hoisted(() => ({ list: {} as any }));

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
vi.mock('./TipTap', () => ({ default: none }));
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

describe('ChatDirect: a chat longer than what it opens with', () => {
  it('lets the list load the older messages, with their calls in place', async () => {
    render(
      <ThemeProvider theme={darkTheme}>
        <ChatDirect
          myAddress={ME}
          isNewChat={false}
          selectedDirect={{ address: PEER, name: '' }}
          setSelectedDirect={vi.fn()}
          setNewChat={vi.fn()}
          getTimestampEnterChat={vi.fn()}
          close={vi.fn()}
          setMobileViewModeKeepOpen={vi.fn()}
          isActive
          reticulumChatEnabled
        />
      </ThemeProvider>
    );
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
});
