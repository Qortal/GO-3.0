import { act, fireEvent, render, screen } from '@testing-library/react';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import i18n from '../../i18n/i18n';
import { ChatList } from './ChatList';
import { DOUBLE_TAP_WINDOW_MS } from './MessageItem';

// A group message that was given up on: the row says why, and its menu offers
// to send it again, copy it or remove it. The real ChatList and MessageItem.
vi.mock('../../App', async () => {
  const { createContext: create } = await import('react');
  return {
    QORTAL_APP_CONTEXT: create({ getIndividualUserInfo: async () => null }),
    getBaseApiReact: () => '',
  };
});
vi.mock('../../hooks/usePresence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/usePresence')>()),
  useStatus: () => 'offline',
}));
vi.mock('./MessageDisplay', () => ({
  MessageDisplay: () => <div data-testid="message-display">hello</div>,
}));
vi.mock('../Embeds/Embed', () => ({ Embed: () => null }));
vi.mock('../ReactionPicker', () => ({ ReactionPicker: () => null }));
vi.mock('./ReticulumImageViewer', () => ({ ReticulumImageViewer: () => null }));
vi.mock('./AvatarPreviewModal', () => ({ AvatarPreviewModal: () => null }));
vi.mock('./ChatOptions', () => ({ ChatOptions: () => null }));
vi.mock('@tanstack/react-virtual', () => ({
  defaultRangeExtractor: () => [],
  useVirtualizer: ({ count }: { count: number }) => ({
    getTotalSize: () => count * 80,
    getVirtualItems: () =>
      Array.from({ length: count }, (_, index) => ({
        index,
        key: index,
        size: 80,
        start: index * 80,
      })),
    getOffsetForIndex: (index: number) => [index * 80, 'start'],
    isScrolling: false,
    measureElement: () => {},
    scrollToIndex: () => {},
    scrollToOffset: () => {},
  }),
}));

const ME = 'QMeAddress';
const REASON = 'could not confirm your group membership with your node';

/** A row of the message queue, as the queue and ChatGroup make it. */
const queued = (over: Record<string, unknown> = {}) => ({
  canResend: true,
  groupDirectId: 'reticulum-group:7:general',
  identifier: 'queue-1',
  message: {
    messageText: '<p>hello</p>',
    sender: ME,
    senderName: 'me',
    specialId: 'special-1',
    text: '<p>hello</p>',
    timestamp: 1_700_000_000_000,
  },
  sendError: REASON,
  signature: 'temp-1',
  status: 'failed-permanent',
  type: 'chat',
  ...over,
});

const setViewport = (phone: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    matches: phone && query.includes('max-width'),
    media: query,
    onchange: null,
    addListener: vi.fn(),
    removeListener: vi.fn(),
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    dispatchEvent: vi.fn(),
  })) as unknown as typeof window.matchMedia;
};

const renderList = (row: Record<string, unknown>) => {
  const onRemoveFailedMessage = vi.fn();
  const onResendFailedMessage = vi.fn();
  const { container } = render(
    <ChatList
      chatId="7:general"
      chatReferences={{}}
      handleReaction={vi.fn()}
      initialMessages={[]}
      myAddress={ME}
      onDelete={vi.fn()}
      onEdit={vi.fn()}
      onOpenReticulumDiscussion={vi.fn()}
      onRemoveFailedMessage={onRemoveFailedMessage}
      onReply={vi.fn()}
      onResendFailedMessage={onResendFailedMessage}
      reticulumChatEnabled
      tempChatReferences={[]}
      tempMessages={[row]}
    />
  );
  return {
    onRemoveFailedMessage,
    onResendFailedMessage,
    row: container.querySelector('.message-item-row') as HTMLElement,
  };
};

const tap = async (row: HTMLElement) => {
  fireEvent.click(row, { clientX: 120, clientY: 300 });
  await act(
    () =>
      new Promise<void>((resolve) =>
        setTimeout(resolve, DOUBLE_TAP_WINDOW_MS + 30)
      )
  );
};

const menu = () =>
  screen.getAllByRole('menuitem').map((item) => item.textContent);

describe('a group message that was given up on', () => {
  const originalMatchMedia = window.matchMedia;

  beforeAll(async () => {
    await i18n.changeLanguage('en');
  });

  beforeEach(() => {
    class NoObserver {
      disconnect() {}
      observe() {}
      unobserve() {}
    }
    vi.stubGlobal('IntersectionObserver', NoObserver);
    vi.stubGlobal('ResizeObserver', NoObserver);
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    vi.unstubAllGlobals();
  });

  it('says why, and offers only what can be done with it on a phone', async () => {
    setViewport(true);
    const chat = renderList(queued());
    expect(screen.getByText(REASON)).toBeInTheDocument();

    await tap(chat.row);
    expect(menu()).toEqual(['Send again', 'Copy', 'Remove message']);
    expect(
      screen.queryByRole('group', { name: 'Quick reactions' })
    ).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('menuitem', { name: 'Send again' }));
    expect(chat.onResendFailedMessage).toHaveBeenCalledWith('queue-1');
    expect(chat.onRemoveFailedMessage).not.toHaveBeenCalled();
  });

  it('can be removed on a phone', async () => {
    setViewport(true);
    const chat = renderList(queued());
    await tap(chat.row);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Remove message' }));
    expect(chat.onRemoveFailedMessage).toHaveBeenCalledWith('queue-1');
  });

  it('has the same choices in the menu of a wide screen', () => {
    setViewport(false);
    const chat = renderList(queued());
    fireEvent.contextMenu(chat.row, { clientX: 20, clientY: 20 });
    expect(menu()).toEqual([
      'Copy message',
      'Select text',
      'Send again',
      'Remove message',
    ]);
    fireEvent.click(screen.getByRole('menuitem', { name: 'Send again' }));
    expect(chat.onResendFailedMessage).toHaveBeenCalledWith('queue-1');
  });

  it('has none of them while it is still being sent', async () => {
    setViewport(true);
    const chat = renderList(queued({ status: 'sending' }));
    await tap(chat.row);
    expect(menu()).not.toContain('Send again');
    expect(menu()).not.toContain('Remove message');
  });
});
