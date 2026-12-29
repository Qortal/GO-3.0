import { render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';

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
vi.mock('./MessageDisplay', () => ({ MessageDisplay: () => null }));
vi.mock('../Embeds/Embed', () => ({ Embed: () => null }));
vi.mock('../ReactionPicker', () => ({ ReactionPicker: () => null }));
vi.mock('./ReticulumImageViewer', () => ({ ReticulumImageViewer: () => null }));
vi.mock('./AvatarPreviewModal', () => ({ AvatarPreviewModal: () => null }));

import { MessageItem } from './MessageItem';

vi.stubGlobal(
  'IntersectionObserver',
  class {
    disconnect() {}
    observe() {}
    unobserve() {}
  }
);

const ME = 'QMeAddress';

const draw = (message: Record<string, unknown>) =>
  render(
    <MessageItem
      {...({
        handleReaction: vi.fn(),
        isLast: true,
        isPrivate: true,
        isTemp: true,
        message: {
          images: [],
          messageText: '<p></p>',
          sender: ME,
          tempSignature: 'waiting-1',
          text: '<p></p>',
          timestamp: Date.now(),
          ...message,
        },
        myAddress: ME,
        onReply: vi.fn(),
        onSeen: vi.fn(),
        reactions: {},
        reticulumChatEnabled: true,
      } as any)}
    />
  );

describe('a message that is still being sent', () => {
  it('shows its file', () => {
    draw({
      attachments: [
        {
          fileHash: 'hash-1',
          fileName: 'holiday.jpg',
          mimeType: 'image/jpeg',
          reticulumResource: true,
          sizeBytes: 2_800_000,
        },
      ],
    });
    expect(screen.getByText('holiday')).toBeInTheDocument();
    expect(screen.queryByText(/no message/i)).toBeNull();
  });

  it('says when there is nothing in it', () => {
    draw({});
    expect(screen.getByText(/no message/i)).toBeInTheDocument();
  });
});
