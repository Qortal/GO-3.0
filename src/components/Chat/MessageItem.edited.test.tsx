import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { MessageItem } from './MessageItem';
import { formatMessageDetailMoment } from './messageDetailMoment';

// Which row shows the pencil is MessageItem's; its heavy children are stubs.
// MessageDisplay keeps its trailing content, where a grouped message (which
// has no header) shows its marks.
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
  MessageDisplay: ({ trailingContent }: { trailingContent?: ReactNode }) => (
    <div data-testid="message-display">{trailingContent}</div>
  ),
}));
vi.mock('../Embeds/Embed', () => ({ Embed: () => null }));
vi.mock('../ReactionPicker', () => ({ ReactionPicker: () => null }));
vi.mock('./ReticulumImageViewer', () => ({ ReticulumImageViewer: () => null }));
vi.mock('./AvatarPreviewModal', () => ({ AvatarPreviewModal: () => null }));

const ME = 'QMeAddress';
const NOW = 1_800_000_000_000;
const [FIRST, SECOND] = [NOW + 60_000, NOW + 3_600_000];

const post = (overrides: Record<string, unknown> = {}) => ({
  id: 'post-1',
  signature: 'post-1',
  timestamp: NOW,
  sender: ME,
  senderName: ME,
  groupId: 7,
  channelId: 'general',
  text: '<p>hello</p>',
  messageText: 'hello',
  reticulumChat: true,
  ...overrides,
});
const edited = (...editTimestamps: number[]) =>
  post({
    isEdit: true,
    editTimestamp: editTimestamps[editTimestamps.length - 1],
    editTimestamps,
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
        isPrivate: false,
        message,
        myAddress: ME,
        onReply: vi.fn(),
        onSeen: vi.fn(),
        reactions: {},
        reticulumChatEnabled: true,
        ...props,
      } as any)}
    />
  );

const pencils = (container: HTMLElement) =>
  container.querySelectorAll('[data-message-edited]');

describe('the pencil on an edited message', () => {
  it('stands in the header instead of the word', () => {
    const { container } = renderItem(edited(FIRST));
    expect(pencils(container)).toHaveLength(1);
    const pencil = screen.getByRole('img', { name: 'Edited' });
    expect(pencil).toHaveTextContent(formatMessageDetailMoment(FIRST));
    expect(screen.getByTestId('message-display')).not.toContainElement(pencil);
    expect(screen.queryByText('Edited')).toBeNull();
  });

  it('follows the text of a message joined to the one before', () => {
    const { container } = renderItem(edited(FIRST), {
      isGroupedWithPrevious: true,
    });
    expect(pencils(container)).toHaveLength(1);
    expect(screen.getByTestId('message-display')).toContainElement(
      screen.getByRole('img', { name: 'Edited' })
    );
  });

  it('says how often and when, the newest first, on a tap', async () => {
    renderItem(edited(FIRST, SECOND));
    const pencil = screen.getByRole('img', { name: 'Edited 2 times' });
    fireEvent.touchStart(pencil);
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 0));
    });
    const hint = await screen.findByRole('tooltip');
    expect(within(hint).getByText('Edited 2 times')).toBeInTheDocument();
    expect(hint.textContent).toBe(
      `Edited 2 times${formatMessageDetailMoment(SECOND)}${formatMessageDetailMoment(FIRST)}`
    );
  });

  it('still shows when only the newest time is known, or none', () => {
    const { unmount } = renderItem(
      post({ isEdit: true, editTimestamp: FIRST })
    );
    expect(screen.getByRole('img', { name: 'Edited' })).toHaveTextContent(
      formatMessageDetailMoment(FIRST)
    );
    unmount();
    renderItem(post({ isEdit: true }));
    expect(screen.getByRole('img', { name: 'Edited' })).toBeInTheDocument();
  });

  it('is not on other messages, nor while an edit is still being sent', () => {
    for (const [message, props] of [
      [post(), {}],
      [edited(FIRST), { isUpdating: true }],
      [edited(FIRST), { isTemp: true }],
    ] as const) {
      for (const isGroupedWithPrevious of [false, true]) {
        const { container, unmount } = renderItem(message, {
          ...props,
          isGroupedWithPrevious,
        });
        expect(pencils(container)).toHaveLength(0);
        unmount();
      }
    }
  });
});
