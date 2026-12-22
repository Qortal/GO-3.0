import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { MessageItem } from './MessageItem';

// The "Admins only" label on a group message sealed with the admin key: the
// shield and the words in the header's time line, the shield alone after
// the text of a grouped message (which has no header). Heavy children are
// reduced to stubs; MessageDisplay shows its html and trailing content.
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
// The phone's message popup, reduced to whether it is open.
vi.mock('./MessageActionsPopup', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./MessageActionsPopup')>()),
  MessageActionsPopup: ({ open }: { open: boolean }) =>
    open ? <div data-testid="phone-message-actions" /> : null,
}));

const ME = 'QMeAddress';
const PEER = 'QPeerAddress';
const TOOLTIP = "Only the group's admins can read this";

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

const pending = (overrides: Record<string, unknown> = {}) =>
  groupMessage({ message: '', messageText: '', text: '', ...overrides });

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

describe('MessageItem: "Admins only"', () => {
  it('labels a message sealed with the admin key in its header', () => {
    renderItem(groupMessage({ e2eScope: 'a', payloadState: 'opened' }));
    const badge = screen.getByTestId('admins-only-badge');
    expect(badge.getAttribute('data-variant')).toBe('message');
    expect(badge).toHaveTextContent('Admins only');
    expect(badge.getAttribute('aria-label')).toBe(TOOLTIP);
    // Beside the time, not in or under the text.
    expect(
      within(screen.getByTestId('message-display')).queryByTestId(
        'admins-only-badge'
      )
    ).toBeNull();
  });

  it('labels one still waiting for the admin key', () => {
    renderItem(pending({ e2eScope: 'a', payloadState: 'waiting_key' }));
    expect(screen.getByTestId('admins-only-badge')).toHaveTextContent(
      'Admins only'
    );
    expect(
      screen.getByText('Waiting for the key to show this message')
    ).toBeTruthy();
  });

  it('follows the message an edit is shown in place of', () => {
    // ChatList keeps the message's own fields, scope included, under an edit.
    renderItem(
      groupMessage({
        e2eScope: 'a',
        isEdit: true,
        payloadState: 'opened',
        text: '<p>changed</p>',
      })
    );
    expect(screen.getByTestId('admins-only-badge')).toBeTruthy();
  });

  it('never labels a group-key or plain message', () => {
    const { unmount } = renderItem(
      groupMessage({ e2eScope: 'g', payloadState: 'opened' })
    );
    expect(screen.queryByTestId('admins-only-badge')).toBeNull();
    unmount();
    // A plain payload can't make itself look admins only.
    const plain = renderItem(
      groupMessage({ e2eScope: 'a', payloadState: 'plain' })
    );
    expect(screen.queryByTestId('admins-only-badge')).toBeNull();
    plain.unmount();
    renderItem(groupMessage({ e2eScope: 'a' }));
    expect(screen.queryByTestId('admins-only-badge')).toBeNull();
  });

  it('never labels a DM, a calendar reminder or the older chat', () => {
    const dm = renderItem(
      groupMessage({
        e2eScope: 'a',
        payloadState: 'opened',
        reticulumDirect: true,
      })
    );
    expect(screen.queryByTestId('admins-only-badge')).toBeNull();
    dm.unmount();
    const reminder = renderItem(
      groupMessage({
        e2eScope: 'a',
        payloadState: 'opened',
        syntheticReticulumCalendarSystem: true,
      })
    );
    expect(screen.queryByTestId('admins-only-badge')).toBeNull();
    reminder.unmount();
    renderItem(groupMessage({ e2eScope: 'a', payloadState: 'opened' }), {
      reticulumChatEnabled: false,
    });
    expect(screen.queryByTestId('admins-only-badge')).toBeNull();
  });

  it('gives a grouped message the shield alone, after its text', () => {
    renderItem(groupMessage({ e2eScope: 'a', payloadState: 'opened' }), {
      isGroupedWithPrevious: true,
    });
    const badge = screen.getByTestId('admins-only-badge');
    expect(badge.getAttribute('data-variant')).toBe('channel');
    expect(badge.getAttribute('aria-label')).toBe(TOOLTIP);
    expect(badge.textContent).toBe('');
    expect(
      within(screen.getByTestId('message-display')).getByTestId(
        'admins-only-badge'
      )
    ).toBe(badge);
  });

  it('puts the shield beside a grouped message that waits for its key', () => {
    renderItem(pending({ e2eScope: 'a', payloadState: 'waiting_key' }), {
      isGroupedWithPrevious: true,
    });
    expect(
      within(screen.getByTestId('reticulum-payload-pending')).getByTestId(
        'admins-only-badge'
      ).textContent
    ).toBe('');
  });
});

describe('MessageItem: "Admins only" on a phone', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    window.matchMedia = ((query: string) => ({
      matches: query.includes('max-width'),
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    })) as unknown as typeof window.matchMedia;
  });

  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    window.matchMedia = originalMatchMedia;
  });

  it('puts the shield alone in the time line, so the header keeps its line', () => {
    renderItem(
      groupMessage({
        e2eScope: 'a',
        expiresAt: Date.now() + 60 * 60 * 1000,
        isEdit: true,
        payloadState: 'opened',
      })
    );
    const badge = screen.getByTestId('admins-only-badge');
    expect(badge.getAttribute('data-variant')).toBe('channel');
    expect(badge.textContent).toBe('');
    expect(screen.getByRole('img', { name: TOOLTIP })).toBe(badge);
    expect(
      within(screen.getByTestId('message-display')).queryByTestId(
        'admins-only-badge'
      )
    ).toBeNull();
  });

  it('holding the mark says who can read it, not the message popup', () => {
    vi.useFakeTimers();
    renderItem(groupMessage({ e2eScope: 'a', payloadState: 'opened' }));
    const badge = screen.getByTestId('admins-only-badge');
    fireEvent.touchStart(badge, { touches: [{ clientX: 40, clientY: 20 }] });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByRole('tooltip')).toHaveTextContent(TOOLTIP);
    expect(screen.queryByTestId('phone-message-actions')).toBeNull();
    // Android's own long-press menu, the lift and the click after it.
    fireEvent.contextMenu(badge, { clientX: 40, clientY: 20 });
    fireEvent.touchEnd(badge);
    fireEvent.click(badge, { clientX: 40, clientY: 20 });
    act(() => {
      vi.advanceTimersByTime(1000);
    });
    expect(screen.queryByTestId('phone-message-actions')).toBeNull();
  });

  it('holding the rest of the message still opens its popup', () => {
    vi.useFakeTimers();
    renderItem(groupMessage({ e2eScope: 'a', payloadState: 'opened' }));
    const row = document.querySelector('.message-item-row') as HTMLElement;
    fireEvent.touchStart(row, { touches: [{ clientX: 40, clientY: 60 }] });
    act(() => {
      vi.advanceTimersByTime(500);
    });
    expect(screen.getByTestId('phone-message-actions')).toBeTruthy();
  });
});
