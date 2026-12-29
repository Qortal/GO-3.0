import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitForElementToBeRemoved,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { ChatList } from './ChatList';
import { chatFileEntry, chatFileMessage } from './files/chatFileFixtures';

const virtualizer = vi.hoisted(() => ({
  options: null as any,
  getTotalSize: () => virtualizer.options.count * 80,
  getVirtualItems: () =>
    Array.from({ length: virtualizer.options.count }, (_, index) => ({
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
  useVirtualizer: (options: any) => {
    virtualizer.options = options;
    return virtualizer;
  },
}));

const shown = new Map<string, any>();
vi.mock('./MessageItem', () => ({
  MessageItem: (props: any) => {
    shown.set(props.message.signature, props);
    return null;
  },
}));
vi.mock('./ChatOptions', () => ({ ChatOptions: () => null }));

const picture = (signature: string, letter: string, more: object = {}) =>
  chatFileMessage(signature, {
    images: [
      chatFileEntry(letter, {
        metadata: { groupId: 7, together: { id: 'a1b2c3d4e5' } },
        mimeType: 'image/webp',
      }),
    ],
    text: '<p></p>',
    unread: false,
    ...more,
  });
const words = (signature: string) =>
  chatFileMessage(signature, { text: '<p>words</p>', unread: false });

const onDelete = vi.fn(async (_message: any) => undefined);
const props = {
  chatId: '7',
  chatReferences: {},
  handleReaction: vi.fn(),
  hasOlderMessages: false,
  myAddress: 'Qme',
  onDelete,
  onEdit: vi.fn(),
  onReply: vi.fn(),
  reticulumChatEnabled: true,
  reticulumInitialHistoryReady: true,
  tempChatReferences: [],
  tempMessages: [],
};
const show = async (messages: any[], more: object = {}) => {
  let list!: ReturnType<typeof render>;
  await act(async () => {
    list = render(
      <ChatList
        {...({ ...props, ...more } as any)}
        initialMessages={messages}
      />
    );
  });
  return list.container;
};
const signaturesOf = (messages?: any[]) =>
  messages?.map((message) => message.signature);

beforeEach(() => {
  shown.clear();
  vi.clearAllMocks();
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
  cleanup();
  vi.unstubAllGlobals();
});

describe('pictures that were sent at once', () => {
  const ALBUM = [
    picture('one', 'a'),
    picture('two', 'b'),
    picture('three', 'c'),
  ];

  it('stand in the row of the first, which is then the last row', async () => {
    const container = await show([words('before'), ...ALBUM]);
    expect([...shown.keys()]).toEqual(['before', 'one']);
    expect(signaturesOf(shown.get('one').album)).toEqual(['two', 'three']);
    expect(shown.get('one').isLast).toBe(true);
    expect(shown.get('one').lastSignature).toBe('one');
    expect(shown.get('before').album).toBeUndefined();
    // The others keep a row without height, which is measured as well.
    expect(container.querySelectorAll('[data-index]')).toHaveLength(4);
    expect(
      [0, 1, 2, 3].map((index) => virtualizer.options.estimateSize(index) > 0)
    ).toEqual([true, true, false, false]);
  });

  it('are found there when a reply leads to one of them', async () => {
    await show([words('before'), ...ALBUM]);
    await act(async () => shown.get('before').scrollToItem(3));
    expect(shown.get('one').isScrollTarget).toBe(true);
  });

  it('are deleted together after one question, the last one first', async () => {
    await show([words('before'), ...ALBUM]);
    const deleteAlbum = () =>
      act(async () => shown.get('one').onDelete(ALBUM[0]));
    await deleteAlbum();
    expect(
      screen.getByRole('dialog', { name: 'Delete this album?' })
    ).toHaveTextContent('All 3 are deleted for everyone in this chat.');
    await act(async () => fireEvent.click(screen.getByText('Cancel')));
    await waitForElementToBeRemoved(screen.queryByRole('dialog'));
    expect(onDelete).not.toHaveBeenCalled();

    await deleteAlbum();
    const yes = screen.getByRole('button', { name: 'Delete all 3' });
    await act(async () => {
      fireEvent.click(yes);
      fireEvent.click(yes);
    });
    expect(
      signaturesOf(onDelete.mock.calls.map(([message]) => message))
    ).toEqual(['three', 'two', 'one']);
  });

  it('ask nothing for a message that is no album', async () => {
    await show([words('before'), ...ALBUM]);
    await act(async () => shown.get('before').onDelete(words('before')));
    expect(onDelete).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('keep a row of their own when somebody answered them', async () => {
    await show(ALBUM, { reticulumDiscussionReplyCounts: { two: 1 } });
    expect([...shown.keys()]).toEqual(['one', 'two']);
    expect(signaturesOf(shown.get('two').album)).toEqual(['three']);
  });
});
