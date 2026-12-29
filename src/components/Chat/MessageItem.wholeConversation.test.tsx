import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { MessageItem } from './MessageItem';

// A reply leads to the whole conversation it belongs to, from the card of the
// message it answers and from its menu.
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
vi.mock('./MessageDisplay', () => ({ MessageDisplay: () => <div>hello</div> }));
vi.mock('../Embeds/Embed', () => ({ Embed: () => null }));
vi.mock('../ReactionPicker', () => ({ ReactionPicker: () => null }));
vi.mock('./ReticulumImageViewer', () => ({ ReticulumImageViewer: () => null }));
vi.mock('./AvatarPreviewModal', () => ({ AvatarPreviewModal: () => null }));

const FIRST = {
  id: 'first',
  signature: 'first',
  timestamp: 1_800_000_000_000,
  sender: 'QPeer',
  senderAddress: 'QPeer',
  senderName: 'alice',
  text: '<p>where to?</p>',
  messageText: '<p>where to?</p>',
  reticulumChat: true,
};
const REPLY = {
  ...FIRST,
  id: 'reply',
  signature: 'reply',
  senderName: 'bob',
  text: '<p>home</p>',
  messageText: '<p>home</p>',
  repliedTo: 'first',
};
const OPEN = 'Show the whole conversation';

const show = (props: Record<string, unknown> = {}) => {
  const calls = { onOpenReticulumDiscussion: vi.fn(), scrollToItem: vi.fn() };
  render(
    <MessageItem
      {...({
        handleReaction: vi.fn(),
        isLast: false,
        isPrivate: false,
        message: REPLY,
        myAddress: 'QMe',
        onReply: vi.fn(),
        onSeen: vi.fn(),
        reactions: {},
        reply: FIRST,
        replyIndex: 3,
        reticulumChatEnabled: true,
        ...calls,
        ...props,
      } as any)}
    />
  );
  return calls;
};

afterEach(() => cleanup());

describe('a reply in the chat', () => {
  it('opens its whole conversation, while its card still jumps to the message', () => {
    const { onOpenReticulumDiscussion, scrollToItem } = show();
    fireEvent.click(screen.getByRole('button', { name: OPEN }));
    expect(onOpenReticulumDiscussion).toHaveBeenCalledTimes(1);
    expect(onOpenReticulumDiscussion).toHaveBeenCalledWith(REPLY);
    expect(scrollToItem).not.toHaveBeenCalled();

    fireEvent.click(screen.getByText('Replying to alice'));
    expect(scrollToItem).toHaveBeenCalledWith(3);
    expect(onOpenReticulumDiscussion).toHaveBeenCalledTimes(1);
  });

  it('opens it also when the message it answers is not here', () => {
    const { onOpenReticulumDiscussion } = show({ reply: null, replyIndex: -1 });
    fireEvent.click(screen.getByRole('button', { name: OPEN }));
    expect(onOpenReticulumDiscussion).toHaveBeenCalledWith(REPLY);
  });

  it('has no way there in the conversation itself, nor before it is sent', () => {
    show({ onOpenReticulumDiscussion: undefined });
    expect(screen.queryByRole('button', { name: OPEN })).toBeNull();
    cleanup();
    show({ isTemp: true });
    expect(screen.queryByRole('button', { name: OPEN })).toBeNull();
    cleanup();
    show({ message: FIRST, reply: null, replyIndex: -1 });
    expect(screen.queryByRole('button', { name: OPEN })).toBeNull();
  });
});
