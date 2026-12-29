import { Activity } from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
// Initialises the shared i18n instance so useTranslation resolves real strings
// rather than returning raw keys.
import '../../i18n/i18n';
import { ChatList } from './ChatList';

// Marking a chat seen must not hand its rows new message objects. Each new
// object makes memo(MessageItem) draw the row again, and its useDeferredValue
// a second time. ChatGroup gives everyone else's messages unread:true and
// keeps those objects, so a list that swapped in unread:false copies on seen
// put the originals back on every return to the chat (its sync effect runs
// again on an <Activity> show), and the next seen copied them all again.

const virtualizer = vi.hoisted(() => ({
  count: 0,
  getTotalSize: () => virtualizer.count * 80,
  getVirtualItems: () =>
    Array.from({ length: virtualizer.count }, (_, index) => ({
      index,
      key: index,
      size: 80,
      start: index * 80,
    })),
  isScrolling: false,
  getOffsetForIndex: vi.fn(
    (index: number, align: 'start' | 'end') => [index * 80, align] as const
  ),
  measureElement: vi.fn(),
  scrollToIndex: vi.fn(),
  scrollToOffset: vi.fn(),
}));

vi.mock('@tanstack/react-virtual', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@tanstack/react-virtual')>()),
  useVirtualizer: (options: { count: number }) => {
    virtualizer.count = options.count;
    return virtualizer;
  },
}));

/** Every MessageItem render, and the onSeen the last row was given. */
const rows = vi.hoisted(() => ({
  renders: [] as Array<{ signature: string; message: object }>,
  lastMessage: new Map<string, object>(),
  onSeen: null as null | (() => void),
}));

vi.mock('./MessageItem', async () => {
  const { memo } = await import('react');
  return {
    // Memoized with the default shallow compare, like the real MessageItem.
    MessageItem: memo(
      ({
        message,
        isLast,
        onSeen,
      }: {
        message: { signature: string };
        isLast: boolean;
        onSeen: () => void;
      }) => {
        rows.renders.push({ signature: message.signature, message });
        rows.lastMessage.set(message.signature, message);
        if (isLast) rows.onSeen = onSeen;
        return <div data-testid={'message-' + message.signature} />;
      }
    ),
  };
});

vi.mock('./ChatOptions', () => ({
  ChatOptions: () => null,
}));

/** A row as ChatGroup's convertReticulumEventToChatItem builds it. */
const reticulumMessage = (signature: string, sender = 'Qremote') => ({
  signature,
  id: signature,
  groupId: 1,
  channelId: 'general',
  sender,
  senderName: sender === 'Qme' ? 'Me' : 'Remote',
  timestamp: Number(signature.replace(/\D/g, '')) || 1,
  message: `<p>${signature}</p>`,
  messageText: `<p>${signature}</p>`,
  text: `<p>${signature}</p>`,
  reticulumChat: true,
  isNotEncrypted: true,
  unread: sender !== 'Qme',
});

/** A Core-chat row, as ChatDirect and the legacy group chat build it. */
const legacyMessage = (signature: string, sender = 'Qremote') => ({
  signature,
  sender,
  timestamp: Number(signature.replace(/\D/g, '')) || 1,
  messageText: `<p>${signature}</p>`,
  unread: sender !== 'Qme',
});

const baseProps = {
  chatReferences: {},
  handleReaction: vi.fn(),
  initialMessages: [],
  myAddress: 'Qme',
  onDelete: vi.fn(),
  onEdit: vi.fn(),
  onReply: vi.fn(),
  reticulumChatEnabled: true,
  reticulumInitialHistoryReady: true,
  reticulumUnreadCount: 0,
  reticulumViewActive: true,
  tempChatReferences: [],
  tempMessages: [],
};

let nextAnimationFrameId = 1;
let animationFrames = new Map<number, FrameRequestCallback>();

const flushPositioning = async () => {
  for (let pass = 0; pass < 6 && animationFrames.size > 0; pass += 1) {
    const callbacks = [...animationFrames.values()];
    animationFrames.clear();
    await act(async () => {
      callbacks.forEach((callback) => callback(performance.now()));
    });
  }
};

/** The chat section as a phone parks it: ChatList under an <Activity>. */
const parked = (visible: boolean, props: Record<string, unknown>) => (
  <Activity mode={visible ? 'visible' : 'hidden'}>
    <ChatList {...baseProps} {...props} />
  </Activity>
);

const markSeen = () => {
  const onSeen = rows.onSeen;
  if (!onSeen) throw new Error('the last row got no onSeen');
  act(() => onSeen());
};

const expectRowsHold = (sources: Array<{ signature: string }>) => {
  for (const source of sources) {
    expect(rows.lastMessage.get(source.signature)).toBe(source);
  }
};

describe('ChatList marking messages seen', () => {
  beforeEach(() => {
    vi.useRealTimers();
    rows.renders = [];
    rows.lastMessage = new Map();
    rows.onSeen = null;
    nextAnimationFrameId = 1;
    animationFrames = new Map();
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      const id = nextAnimationFrameId;
      nextAnimationFrameId += 1;
      animationFrames.set(id, callback);
      return id;
    });
    vi.stubGlobal('cancelAnimationFrame', (id: number) => {
      animationFrames.delete(id);
    });
    // jsdom has no ResizeObserver; ChatList only uses it to keep following.
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe(): void {}
        unobserve(): void {}
        disconnect(): void {}
      }
    );
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('gives an edited row the times from the history and the live edits', async () => {
    const old = {
      ...reticulumMessage('m1'),
      isEdit: true,
      editTimestamp: 20,
      editTimestamps: [10, 20],
    };
    const fresh = reticulumMessage('m2');
    const edit = (timestamp: number) => ({
      message: '<p>new</p>',
      messageText: '<p>new</p>',
      timestamp,
    });
    render(
      parked(true, {
        chatId: 'group-1:general',
        chatReferences: {
          m1: { edit: edit(30), editTimes: [20, 30] },
          m2: { edit: edit(40) },
        },
        initialMessages: [old, fresh],
      })
    );
    await flushPositioning();
    expect(rows.lastMessage.get('m1')).toMatchObject({
      isEdit: true,
      messageText: '<p>new</p>',
      editTimestamp: 30,
      editTimestamps: [10, 20, 30],
    });
    expect(rows.lastMessage.get('m2')).toMatchObject({
      isEdit: true,
      editTimestamps: [40],
    });
  });

  it('draws no row when the last message is seen', async () => {
    const sources = [
      reticulumMessage('m1'),
      reticulumMessage('m2', 'Qme'),
      reticulumMessage('m3'),
    ];
    render(
      parked(true, { chatId: 'group-1:general', initialMessages: sources })
    );
    await flushPositioning();
    expectRowsHold(sources);
    rows.renders = [];

    markSeen();

    expect(rows.renders).toEqual([]);
    expectRowsHold(sources);
  });

  it('draws no row on a return to the chat after it was seen', async () => {
    const sources = [
      reticulumMessage('m1'),
      reticulumMessage('m2', 'Qme'),
      reticulumMessage('m3'),
    ];
    const props = { chatId: 'group-1:general', initialMessages: sources };
    const { rerender } = render(parked(true, props));
    await flushPositioning();
    markSeen();
    rows.renders = [];

    // Chat -> Apps -> Chat. The show runs the list's effects again, its
    // message sync among them.
    rerender(parked(false, props));
    await flushPositioning();
    rerender(parked(true, props));
    await flushPositioning();
    // The last row's seen check, 100 ms after the show.
    markSeen();
    await flushPositioning();

    expect(rows.renders).toEqual([]);
    expectRowsHold(sources);
  });

  it('marks a message that came in while parked as unread on the return, and seen redraws nothing', async () => {
    const sources = [reticulumMessage('m1'), reticulumMessage('m2')];
    const { rerender } = render(
      parked(true, { chatId: 'group-1:general', initialMessages: sources })
    );
    await flushPositioning();
    markSeen();

    const arrived = reticulumMessage('m3');
    const withArrived = [...sources, arrived];
    const returned = {
      chatId: 'group-1:general',
      initialMessages: withArrived,
      reticulumUnreadCount: 1,
    };
    rerender(parked(false, returned));
    await flushPositioning();
    virtualizer.getOffsetForIndex.mockClear();
    rerender(parked(true, returned));
    await flushPositioning();

    // As before: the chat lands on the new message, under the marker.
    expect(virtualizer.getOffsetForIndex).toHaveBeenCalledWith(2, 'start');
    expect(rows.lastMessage.get('m3')).toMatchObject({
      signature: 'm3',
      divide: true,
    });
    // The rows that did not change are drawn with the chat's own objects.
    expectRowsHold(sources);

    rows.renders = [];
    markSeen();
    expect(rows.renders).toEqual([]);
    expectRowsHold(sources);
  });

  it('still shows the new-messages button to a reader scrolled up, and seen hides it', async () => {
    const sources = [reticulumMessage('m1'), reticulumMessage('m2')];
    const { container, rerender } = render(
      parked(true, { chatId: 'group-1:general', initialMessages: sources })
    );
    const viewport = container.querySelector(
      '[data-reticulum-chat-scroll-viewport="true"]'
    ) as HTMLDivElement;
    let scrollTop = 0;
    Object.defineProperties(viewport, {
      clientHeight: { configurable: true, get: () => 300 },
      scrollHeight: { configurable: true, get: () => 1_000 },
      scrollTop: {
        configurable: true,
        get: () => scrollTop,
        set: (value: number) => {
          scrollTop = value;
        },
      },
    });
    await flushPositioning();
    markSeen();
    // The reader scrolls up, away from the end.
    fireEvent.wheel(viewport, { deltaY: -100 });
    scrollTop = 200;
    fireEvent.scroll(viewport);

    const withArrived = [...sources, reticulumMessage('m3')];
    rerender(
      parked(true, { chatId: 'group-1:general', initialMessages: withArrived })
    );
    await flushPositioning();
    expect(scrollTop).toBe(200);
    expect(
      screen.getByRole('button', { name: /scroll to unread messages/i })
    ).toBeInTheDocument();
    expectRowsHold(withArrived);

    rows.renders = [];
    markSeen();
    expect(
      screen.queryByRole('button', { name: /scroll to unread messages/i })
    ).toBeNull();
    expect(rows.renders).toEqual([]);
    expectRowsHold(withArrived);
  });

  it('draws no row when a Core chat at its end is marked seen', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
    const sources = [
      legacyMessage('m1'),
      legacyMessage('m2', 'Qme'),
      legacyMessage('m3'),
    ];
    render(
      <ChatList
        {...baseProps}
        chatId="direct-1"
        initialMessages={sources}
        reticulumChatEnabled={false}
      />
    );
    expectRowsHold(sources);
    rows.renders = [];

    // The list checks its position 500 ms after the messages land; at the
    // end (jsdom lays nothing out), it marks them seen.
    act(() => {
      vi.advanceTimersByTime(600);
    });
    markSeen();

    expect(rows.renders).toEqual([]);
    expectRowsHold(sources);
  });
});
