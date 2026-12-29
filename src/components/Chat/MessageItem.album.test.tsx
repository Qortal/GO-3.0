import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';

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
  MessageDisplay: ({ trailingContent }: { trailingContent?: ReactNode }) => (
    <div data-testid="message-display">{trailingContent}</div>
  ),
}));
vi.mock('../Embeds/Embed', () => ({ Embed: () => null }));
vi.mock('../ReactionPicker', () => ({ ReactionPicker: () => null }));
vi.mock('./ReticulumImageViewer', () => ({ ReticulumImageViewer: () => null }));
vi.mock('./AvatarPreviewModal', () => ({ AvatarPreviewModal: () => null }));

import {
  chatFileEntry,
  chatFileMessage,
  hashOf,
  smallEntry,
  TINY_PREVIEW,
} from './files/chatFileFixtures';
import { MessageItem } from './MessageItem';

const requestResource = vi.fn(async (..._asked: any[]) => ({ success: true }));

beforeEach(() => {
  requestResource.mockClear();
  vi.stubGlobal('reticulumResources', {
    getStatus: async () => ({ complete: false, success: true }),
    getUrl: async () => ({ success: false }),
  });
  vi.stubGlobal('reticulumChat', {
    onResource: () => () => undefined,
    requestResource,
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const picture = (signature: string, letter: string, more: object = {}) =>
  chatFileMessage(signature, {
    images: [chatFileEntry(letter, { mimeType: 'image/webp', ...more })],
    text: '<p></p>',
  });
const video = (signature: string, letter: string) =>
  chatFileMessage(signature, {
    attachments: [chatFileEntry(letter, { mimeType: 'video/mp4' })],
    text: '<p></p>',
  });

const show = (message: any, album?: any[], more: object = {}) =>
  render(
    <MessageItem
      {...({
        ...more,
        album,
        handleReaction: vi.fn(),
        isPrivate: false,
        message,
        myAddress: 'Qme',
        onReply: vi.fn(),
        onSeen: vi.fn(),
        reactions: null,
        reply: null,
        replyIndex: -1,
        reticulumChatEnabled: true,
        scrollToItem: vi.fn(),
      } as any)}
    />
  ).container;
const tiles = (container: HTMLElement) =>
  [...container.querySelectorAll('[data-chat-file]')].map((tile) =>
    tile.getAttribute('data-chat-file')
  );

describe('a message that draws an album', () => {
  it('shows all the pictures and no card of its own file', () => {
    const container = show(video('one', 'a'), [
      picture('two', 'b'),
      picture('three', 'c'),
    ]);
    expect(tiles(container)).toEqual(['a', 'b', 'c'].map(hashOf));
    expect(container.innerHTML).not.toContain('a.bin');
    expect(screen.queryByRole('button', { name: /^download/i })).toBeNull();
    expect(screen.queryByText(/no message/i)).toBeNull();
    expect(container.querySelector('.MuiLinearProgress-root')).toBeNull();
  });

  it('says that all of it goes before it is deleted', () => {
    const mine = { ...picture('one', 'a'), sender: 'Qme' };
    const onDelete = vi.fn();
    const deleteIn = (container: HTMLElement, name: string) => {
      fireEvent.contextMenu(container.querySelector('.message-item-row')!, {
        clientX: 20,
        clientY: 20,
      });
      return screen.getByRole('menuitem', { name });
    };
    const album = [picture('two', 'b'), picture('three', 'c')];
    fireEvent.click(deleteIn(show(mine, album, { onDelete }), 'Delete all 3'));
    expect(onDelete).toHaveBeenCalledExactlyOnceWith(mine);
    cleanup();
    deleteIn(show(mine, undefined, { onDelete }), 'Delete message');
  });
});

describe('a message with one picture', () => {
  it('shows it like in an album when a small one came with it', () => {
    const container = show(
      picture('one', 'a', {
        metadata: { groupId: 7, small: smallEntry('b') },
        sizeBytes: 5_000_000,
      })
    );
    expect(tiles(container)).toEqual([hashOf('a')]);
  });

  it('shows the tiny one while it comes', () => {
    const container = show(
      picture('one', 'a', { metadata: { groupId: 7, preview: TINY_PREVIEW } })
    );
    expect(tiles(container)).toEqual([]);
    expect(
      container.querySelector('img[src^="data:image/webp;base64,"]')
    ).toBeTruthy();
    expect(screen.getByText(/downloading image/i)).toBeTruthy();
  });

  it('stays as it was without either', () => {
    const container = show(picture('one', 'a'));
    expect(tiles(container)).toEqual([]);
    expect(screen.getByText(/downloading image/i)).toBeTruthy();
  });
});
