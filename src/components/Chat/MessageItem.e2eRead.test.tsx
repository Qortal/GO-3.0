import { render, screen } from '@testing-library/react';
import { type ReactNode } from 'react';
import { describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { MessageItem } from './MessageItem';

// End-to-end encrypted Q-Chat as MessageItem shows it: a message the engine
// hasn't opened (waiting for its key, or one that can't be opened here) and
// the "Not encrypted" mark on plain messages in a conversation or group that
// encrypts. Heavy children are reduced to stubs; MessageDisplay shows its
// html so the text can be looked for.
vi.mock('../../App', async () => {
  const { createContext: create } = await import('react');
  return {
    QORTAL_APP_CONTEXT: create({
      getIndividualUserInfo: async () => null,
    }),
    getBaseApiReact: () => '',
  };
});
vi.mock('../../hooks/usePresence', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../hooks/usePresence')>()),
  useStatus: () => 'offline',
}));
vi.mock('./MessageDisplay', () => ({
  MessageDisplay: ({
    htmlContent,
    trailingContent,
  }: {
    htmlContent?: string;
    trailingContent?: ReactNode;
  }) => (
    <div data-testid="message-display">
      {String(htmlContent || '').replace(/<[^>]+>/g, '')}
      {trailingContent}
    </div>
  ),
}));
vi.mock('../Embeds/Embed', () => ({ Embed: () => null }));
vi.mock('../ReactionPicker', () => ({ ReactionPicker: () => null }));
vi.mock('./ReticulumImageViewer', () => ({ ReticulumImageViewer: () => null }));
vi.mock('./AvatarPreviewModal', () => ({ AvatarPreviewModal: () => null }));

const ME = 'QMeAddress';
const PEER = 'QPeerAddress';

const groupMessage = (overrides: Record<string, unknown> = {}) => ({
  signature: 'event-1',
  id: 'event-1',
  sender: PEER,
  senderName: 'Publisher',
  timestamp: 1_700_000_000_000,
  groupId: 42,
  channelId: 'general',
  eventType: 'message',
  reticulumChat: true,
  decryptedData: {},
  message: '<p>hello</p>',
  messageText: '<p>hello</p>',
  text: '<p>hello</p>',
  ...overrides,
});

const pendingGroupMessage = (overrides: Record<string, unknown> = {}) =>
  groupMessage({
    message: '',
    messageText: '',
    text: '',
    ...overrides,
  });

const dmMessage = (overrides: Record<string, unknown> = {}) =>
  groupMessage({
    groupId: undefined,
    channelId: undefined,
    reticulumDirect: true,
    senderAddress: PEER,
    recipientAddress: ME,
    ...overrides,
  });

const renderItem = (
  message: Record<string, unknown>,
  props: Record<string, unknown> = {}
) =>
  render(
    <MessageItem
      {...({
        handleReaction: vi.fn(),
        isLast: false,
        isPrivate: true,
        message,
        myAddress: ME,
        onEdit: vi.fn(),
        onReply: vi.fn(),
        onSeen: vi.fn(),
        reactions: {},
        reply: null,
        reticulumChatEnabled: true,
        ...props,
      } as any)}
    />
  );

describe('MessageItem: end-to-end messages not open here', () => {
  it('says the message is waiting for its key instead of "no message"', () => {
    renderItem(pendingGroupMessage({ reticulumPayloadPending: 'waiting_key' }));
    expect(
      screen.getByText('Waiting for the key to show this message')
    ).toBeTruthy();
    expect(screen.queryByText(/no message/i)).toBeNull();
  });

  it("says a message that can't be opened here can't be opened", () => {
    renderItem(pendingGroupMessage({ reticulumPayloadPending: 'unreadable' }));
    expect(screen.getByText("This message can't be opened")).toBeTruthy();
    expect(screen.queryByText(/no message/i)).toBeNull();
  });

  it('reads the state from the payload state the chat set', () => {
    renderItem(pendingGroupMessage({ payloadState: 'waiting_key' }));
    expect(
      screen.getByText('Waiting for the key to show this message')
    ).toBeTruthy();
  });

  it("follows the payload state over the item's older field", () => {
    renderItem(
      groupMessage({
        payloadState: 'opened',
        reticulumPayloadPending: 'waiting_key',
      })
    );
    expect(screen.queryByTestId('reticulum-payload-pending')).toBeNull();
    expect(screen.getByText('hello')).toBeTruthy();
  });

  it('shows the same states for a DM', () => {
    renderItem(
      dmMessage({
        message: '',
        messageText: '',
        text: '',
        reticulumPayloadState: 'waiting_key',
        reticulumPayloadPending: 'waiting_key',
      })
    );
    expect(
      screen.getByText('Waiting for the key to show this message')
    ).toBeTruthy();
  });
});

describe('MessageItem: a reply quoting a message not open here', () => {
  const reply = (overrides: Record<string, unknown>) =>
    pendingGroupMessage({
      signature: 'original-1',
      id: 'original-1',
      ...overrides,
    });
  const replying = () =>
    groupMessage({
      signature: 'reply-1',
      id: 'reply-1',
      repliedTo: 'original-1',
      message: '<p>answer</p>',
      messageText: '<p>answer</p>',
      text: '<p>answer</p>',
    });

  it('says the quoted message is waiting for its key', () => {
    renderItem(replying(), {
      reply: reply({ reticulumPayloadPending: 'waiting_key' }),
      scrollToItem: vi.fn(),
    });
    expect(screen.getByTestId('reply-payload-pending').textContent).toBe(
      'Waiting for the key to show this message'
    );
  });

  it("says the quoted message can't be opened, also from its payload state", () => {
    renderItem(replying(), {
      reply: reply({ payloadState: 'unreadable' }),
      scrollToItem: vi.fn(),
    });
    expect(screen.getByTestId('reply-payload-pending').textContent).toBe(
      "This message can't be opened"
    );
  });

  it('quotes the text once the message opens', () => {
    renderItem(replying(), {
      reply: groupMessage({
        signature: 'original-1',
        id: 'original-1',
        payloadState: 'opened',
        reticulumPayloadPending: 'waiting_key',
        messageText: '<p>the question</p>',
        text: '<p>the question</p>',
      }),
      scrollToItem: vi.fn(),
    });
    expect(screen.queryByTestId('reply-payload-pending')).toBeNull();
    expect(screen.getByText('the question')).toBeTruthy();
  });
});

describe('MessageItem: "Not encrypted" in a conversation that encrypts', () => {
  it('marks a plain DM', () => {
    renderItem(dmMessage({ reticulumNotEncrypted: true }));
    expect(screen.getByTitle('Not encrypted')).toBeTruthy();
  });

  it('leaves other DMs unmarked, and never takes the DM mark for a group', () => {
    const { unmount } = renderItem(dmMessage({ reticulumNotEncrypted: false }));
    expect(screen.queryByTitle('Not encrypted')).toBeNull();
    unmount();
    renderItem(groupMessage({ reticulumNotEncrypted: true }));
    expect(screen.queryByTitle('Not encrypted')).toBeNull();
  });

  it('marks a plain group message in a group that encrypts', () => {
    renderItem(groupMessage({ isNotEncrypted: true, payloadState: 'plain' }));
    expect(screen.getByTitle('Not encrypted')).toBeTruthy();
  });

  it('never marks a message that came encrypted', () => {
    renderItem(groupMessage({ isNotEncrypted: true, payloadState: 'opened' }));
    expect(screen.queryByTitle('Not encrypted')).toBeNull();
  });

  it('never marks a calendar reminder shown in the chat', () => {
    renderItem(
      groupMessage({
        isNotEncrypted: true,
        syntheticReticulumCalendarSystem: true,
      })
    );
    expect(screen.queryByTitle('Not encrypted')).toBeNull();
    expect(screen.queryByTitle('Unencrypted')).toBeNull();
  });

  it('does not show the group mark with Reticulum chat off', () => {
    renderItem(groupMessage({ isNotEncrypted: true, payloadState: 'plain' }), {
      isPrivate: false,
      reticulumChatEnabled: false,
    });
    expect(screen.queryByTitle('Not encrypted')).toBeNull();
  });
});
