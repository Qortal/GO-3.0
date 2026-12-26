import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';

const executeEvent = vi.hoisted(() => vi.fn());

vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...actual,
    Capacitor: { ...actual.Capacitor, isNativePlatform: () => true },
  };
});
vi.mock('../../utils/events', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../utils/events')>()),
  executeEvent,
}));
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

import { MessageItem } from './MessageItem';

describe('saving a file from a chat message', () => {
  const saveAs = vi.fn();

  beforeEach(() => {
    (window as any).reticulumChat = { onResource: () => () => {} };
    (window as any).reticulumResources = {
      getStatus: async () => ({
        success: true,
        complete: true,
        totalBytes: 2048,
      }),
      saveAs,
    };
  });

  afterEach(() => {
    delete (window as any).reticulumChat;
    delete (window as any).reticulumResources;
  });

  it('says the name the file got', async () => {
    saveAs.mockResolvedValue({
      success: true,
      path: 'content://media/9',
      location: 'Documents/Qortal Go/Documents',
      name: 'report (1).pdf',
    });
    render(
      <MessageItem
        {...({
          handleReaction: vi.fn(),
          isLast: false,
          isPrivate: false,
          message: {
            id: 'm1',
            signature: 'm1',
            timestamp: Date.now(),
            sender: 'QPeerAddress',
            senderAddress: 'QPeerAddress',
            senderName: 'alice',
            messageText: '',
            groupId: 7,
            reticulumChat: true,
            attachments: [
              {
                reticulumResource: true,
                fileHash: 'h1',
                fileName: 'report.pdf',
                mimeType: 'application/pdf',
                sizeBytes: 2048,
              },
            ],
          },
          myAddress: 'QMeAddress',
          onReply: vi.fn(),
          onSeen: vi.fn(),
          reactions: {},
          reticulumChatEnabled: true,
        } as any)}
      />
    );
    fireEvent.click(await screen.findByText('Save to device'));

    await waitFor(() =>
      expect(executeEvent).toHaveBeenCalledWith(
        'openGlobalSnackBar',
        expect.objectContaining({
          message: 'Saved to Documents/Qortal Go/Documents/report (1).pdf',
        })
      )
    );
    expect(saveAs).toHaveBeenCalledWith('h1', 'report.pdf');
  });
});
