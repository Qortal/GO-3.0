import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { type ComponentProps, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import { MAX_SIZE_MESSAGE } from '../../constants/constants';
import { chatDocumentText } from '../../utils/chat/splitLongMessage';
import { chatFileEntry } from './files/chatFileFixtures';
import { newWaitingFile } from './files/waitingFiles';
import { ReticulumDiscussionDialog } from './ReticulumDiscussionDialog';

// Edit, Delete, React and Reply on the messages of an open conversation.

const composer = vi.hoisted(() => ({
  editor: null as any,
  props: null as any,
}));
const rows = vi.hoisted(() => new Map<string, any>());

vi.mock('./TipTap', async () => {
  const { useEffect, useRef } = await import('react');
  const { Editor } = await import('@tiptap/core');
  const { default: Starter } = await import('@tiptap/starter-kit');
  const MockTiptap = (props: any) => {
    composer.props = props;
    const onUpdate = useRef(props.onContentUpdate);
    onUpdate.current = props.onContentUpdate;
    useEffect(() => {
      const editor = new Editor({ extensions: [Starter] });
      editor.on('update', () => onUpdate.current?.(editor));
      composer.editor = editor;
      props.setEditorRef(editor);
      return () => editor.destroy();
    }, []);
    return null;
  };
  return {
    default: MockTiptap,
    composerHasSendableText: (text: string | null | undefined) =>
      /[^\n]/.test(String(text ?? '')),
  };
});
vi.mock('./MessageItem', () => ({
  MessageItem: (props: any) => {
    props.message.messageText?.startsWith('<');
    rows.set(props.message.signature, props);
    return null;
  },
  ReplyPreview: () => <span>Editing message</span>,
}));
vi.mock('../ReactionPicker', () => ({ ReactionPicker: () => null }));
vi.mock('./ReticulumMessageExpiryButton', () => ({
  ReticulumMessageExpiryButton: () => null,
}));

const ME = 'Qme';
const FIRST = { signature: 'first', sender: 'Qanna', messageText: '<p>A</p>' };
const MINE = {
  signature: 'mine',
  sender: ME,
  repliedTo: 'first',
  messageText: '<p>Hello</p>',
};
const OTHER = {
  signature: 'other',
  sender: 'Qbob',
  repliedTo: 'mine',
  messageText: '<p>Hi</p>',
};
/** Two own pictures that were sent at once. */
const ALBUM = ['a', 'b'].map((signature, place) => ({
  images: [
    chatFileEntry(signature, {
      metadata: { together: { id: 'a1b2c3d4e5', place } },
      mimeType: 'image/webp',
    }),
  ],
  messageText: '<p></p>',
  repliedTo: 'first',
  reticulumChat: true,
  sender: ME,
  signature,
  timestamp: 1_700_000_000_000 + place,
}));

type Props = ComponentProps<typeof ReticulumDiscussionDialog>;

const openWindow = async (
  more: Partial<Props> = {},
  shown: any[] = [FIRST, MINE, OTHER]
) => {
  const calls = {
    onClose: vi.fn(),
    onDelete: vi.fn(),
    onEdit: vi.fn<Props['onEdit']>(async () => true),
    onReaction: vi.fn(),
    onReplyToChange: vi.fn(),
    onSend: vi.fn<Props['onSend']>(async () => true),
  };
  let show: (messages: any[]) => void = () => undefined;
  const Page = () => {
    const [replyTo, setReplyTo] = useState<any>(null);
    const [messages, setMessages] = useState<any[]>(shown);
    show = (next) => act(() => setMessages(next));
    return (
      <ReticulumDiscussionDialog
        canWrite
        channelId="general"
        files={[]}
        loading={false}
        membersWithNames={[]}
        messages={messages}
        myAddress={ME}
        onFilesChange={() => undefined}
        onSelectFiles={() => undefined}
        onTypingChange={() => undefined}
        open
        replyCount={2}
        replyTo={replyTo}
        rootEventId="first"
        selectedGroup={7}
        {...calls}
        onReplyToChange={(message) => {
          calls.onReplyToChange(message);
          setReplyTo(message);
        }}
        {...more}
      />
    );
  };
  render(<Page />);
  if (shown.length > 0) {
    await waitFor(() => expect(rows.size).toBeGreaterThan(0));
  }
  return { ...calls, show: (messages: any[]) => show(messages) };
};

const type = (html: string) =>
  act(() => {
    composer.editor.commands.setContent(html, true);
  });
const written = () => composer.editor.getText();
const send = async () => {
  await act(async () => {
    await composer.props.onEnter();
  });
};
const press = (row: string, action: string, ...rest: unknown[]) =>
  act(() => rows.get(row)[action](...rest));
const textOf = (document: unknown) => chatDocumentText(document as never);

beforeEach(() => {
  rows.clear();
  // The list only draws what fits into its height, which jsdom has none of.
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue(
    new DOMRect(0, 0, 400, 900)
  );
});

afterEach(() => {
  vi.restoreAllMocks();
  composer.editor = null;
  composer.props = null;
});

describe('an edit in the window of a conversation', () => {
  it('replaces the message, and a begun reply comes back after it', async () => {
    const { onEdit, onSend } = await openWindow();
    type('<p>half a reply</p>');
    press('mine', 'onEdit', MINE);
    expect(written()).toBe('Hello');
    expect(screen.getByText('Editing message')).toBeInTheDocument();
    // The message keeps its pictures and files, and takes no new ones.
    expect(composer.props.insertFiles).toBeUndefined();

    type('<p>Hello again</p>');
    await send();
    expect(onSend).not.toHaveBeenCalled();
    expect(onEdit).toHaveBeenCalledTimes(1);
    const [message, edit] = onEdit.mock.lastCall!;
    expect(message).toBe(MINE);
    expect(textOf(edit.messageText)).toBe('Hello again');
    expect(edit.htmlContent).toBe('<p>Hello again</p>');
    expect(screen.queryByText('Editing message')).toBeNull();
    expect(written()).toBe('half a reply');
  });

  it('stays in the text field when it could not be sent', async () => {
    const { onEdit } = await openWindow({
      onEdit: vi.fn(async () => false),
    });
    press('mine', 'onEdit', MINE);
    type('<p>Better</p>');
    await send();
    expect(onEdit).not.toHaveBeenCalled();
    expect(written()).toBe('Better');
    expect(screen.getByText('Editing message')).toBeInTheDocument();
  });

  it('is refused when it is too long, and never split', async () => {
    const { onEdit, onSend } = await openWindow();
    press('mine', 'onEdit', MINE);
    type(`<p>${'long '.repeat(MAX_SIZE_MESSAGE / 4)}</p>`);
    await send();
    expect(onEdit).not.toHaveBeenCalled();
    expect(onSend).not.toHaveBeenCalled();
    expect(screen.queryByText(/will be sent as/i)).toBeNull();
  });

  it.each([
    [
      'Escape',
      () =>
        act(() => {
          const event = new KeyboardEvent('keydown', { key: 'Escape' });
          expect(composer.props.onKeyDown(event, composer.editor)).toBe(true);
        }),
    ],
    [
      "Android's Back",
      () =>
        act(() => {
          window.dispatchEvent(
            new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true })
          );
        }),
    ],
  ])('is left with %s, and the window stays', async (_, leave) => {
    const { onClose } = await openWindow();
    press('mine', 'onEdit', MINE);
    leave();
    expect(screen.queryByText('Editing message')).toBeNull();
    expect(written()).toBe('');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says who reads it: those who read its message', async () => {
    await openWindow({
      adminsOnly: true,
      editAdminsOnly: () => false,
    });
    expect(screen.getByTestId('admins-only-badge')).toBeInTheDocument();
    press('mine', 'onEdit', MINE);
    expect(screen.queryByTestId('admins-only-badge')).toBeNull();
  });

  it('says when only the admins read it', async () => {
    await openWindow({ editAdminsOnly: (message) => message === MINE });
    expect(screen.queryByTestId('admins-only-badge')).toBeNull();
    press('mine', 'onEdit', MINE);
    expect(screen.getByTestId('admins-only-badge')).toBeInTheDocument();
  });

  it('ends when its message is deleted, and the begun reply comes back', async () => {
    const { show } = await openWindow();
    type('<p>half a reply</p>');
    press('mine', 'onEdit', MINE);
    show([FIRST, OTHER]);
    expect(screen.queryByText('Editing message')).toBeNull();
    expect(written()).toBe('half a reply');
  });

  it('waits for the text of a message that is still sealed', async () => {
    await openWindow();
    press('mine', 'onEdit', {
      ...MINE,
      reticulumPayloadPending: 'waiting_key',
    });
    expect(screen.queryByText('Editing message')).toBeNull();
  });
});

describe('the window of a conversation opens', () => {
  const ALL = Array.from({ length: 60 }, (_, index) => ({
    ...OTHER,
    signature: `message-${index}`,
  }));
  // jsdom has no scrolling of its own.
  beforeEach(() => {
    Element.prototype.scrollTo = function (this: Element, to: any) {
      this.scrollTop = to.top;
      this.dispatchEvent(new Event('scroll'));
    } as typeof Element.prototype.scrollTo;
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(1e6);
  });
  afterEach(() => {
    delete (Element.prototype as { scrollTo?: unknown }).scrollTo;
  });

  /** Until the list has stopped moving by itself. */
  const settle = () =>
    act(() => new Promise((resolve) => setTimeout(resolve, 100)));

  const stands = (at: string) =>
    waitFor(() => expect(rows.get(at)?.isScrollTarget).toBe(true));

  it('at the message it was opened from, which stands out for a moment', async () => {
    const { show } = await openWindow({ openedFromEventId: 'message-30' }, []);
    show(ALL);
    await stands('message-30');
    expect(rows.has('message-59')).toBe(false);
    await waitFor(
      () => expect(rows.get('message-30')?.isScrollTarget).toBe(false),
      { timeout: 3000 }
    );
  });

  it('at the album when it was opened from one of its later pictures', async () => {
    const { show } = await openWindow({ openedFromEventId: 'b' }, []);
    show([...ALL.slice(0, 30), ...ALBUM, ...ALL.slice(30)]);
    await stands('a');
    expect(rows.has('message-59')).toBe(false);
  });

  it('and stays where it is read when somebody writes, but not for an own one', async () => {
    const { show } = await openWindow({ openedFromEventId: 'message-30' }, []);
    show(ALL);
    await stands('message-30');
    await settle();
    const place = document.querySelector('[data-reticulum-chat-root]')!;
    const readAt = place.scrollTop;
    const more = [...ALL, { ...OTHER, signature: 'theirs' }];
    show(more);
    await settle();
    expect(rows.has('theirs')).toBe(false);
    expect(place.scrollTop).toBe(readAt);

    show([...more, { ...MINE, signature: 'own' }]);
    await waitFor(() => expect(rows.has('own')).toBe(true));
  });

  it('and goes on to a new message only when it is read at the end', async () => {
    const { show } = await openWindow({}, []);
    show(ALL);
    await waitFor(() => expect(rows.has('message-59')).toBe(true));
    const place = document.querySelector('[data-reticulum-chat-root]')!;
    await settle();
    place.scrollTop = 0;
    fireEvent.scroll(place);
    const more = [...ALL, { ...OTHER, signature: 'theirs' }];
    show(more);
    await settle();
    expect(place.scrollTop).toBe(0);

    vi.spyOn(Element.prototype, 'clientHeight', 'get').mockReturnValue(900);
    vi.spyOn(Element.prototype, 'scrollHeight', 'get').mockReturnValue(950);
    fireEvent.scroll(place);
    show([...more, { ...OTHER, signature: 'theirs-too' }]);
    await waitFor(() => expect(place.scrollTop).toBeGreaterThan(0));
  });

  it.each(['', 'message-not-there'])(
    'at its newest message otherwise (%s)',
    async (openedFromEventId) => {
      const { show } = await openWindow({ openedFromEventId }, []);
      show(ALL);
      await waitFor(() => expect(rows.has('message-59')).toBe(true));
      expect([...rows.values()].some((row) => row.isScrollTarget)).toBe(false);
    }
  );

  it('and marks the message a reply leads to', async () => {
    await openWindow();
    press('other', 'scrollToItem', 1);
    await stands('mine');
  });
});

describe('a reply in the window of a conversation', () => {
  it('answers the message it was chosen for, once', async () => {
    const { onReplyToChange, onSend } = await openWindow();
    press('other', 'onReply', OTHER);
    expect(screen.getByLabelText('Cancel reply')).toBeInTheDocument();
    type('<p>Yes</p>');
    await send();
    expect(onSend.mock.lastCall![0].replyTo).toBe(OTHER);
    expect(onReplyToChange).toHaveBeenLastCalledWith(null);

    type('<p>And you all?</p>');
    await send();
    expect(onSend.mock.lastCall![0].replyTo).toBeUndefined();
  });

  it('answers it with every part of a long text, and keeps it meanwhile', async () => {
    let finish: (sent: boolean) => void = () => undefined;
    const onSend = vi.fn<Props['onSend']>(
      () => new Promise((resolve) => (finish = resolve))
    );
    const { onReplyToChange } = await openWindow({ onSend });
    press('other', 'onReply', OTHER);
    onReplyToChange.mockClear();
    type(`<p>${'long '.repeat(MAX_SIZE_MESSAGE / 4)}</p>`);
    let sending: Promise<void>;
    act(() => {
      sending = composer.props.onEnter();
    });
    fireEvent.click(screen.getByLabelText('Cancel reply'));
    expect(onReplyToChange).not.toHaveBeenCalled();
    for (let sent = 1; sent < 9; sent += 1) {
      if (onSend.mock.calls.length < sent) break;
      await act(async () => finish(true));
    }
    await act(() => sending);
    const drafts = onSend.mock.calls.map(([draft]) => draft);
    expect(drafts.length).toBeGreaterThan(1);
    expect(drafts.every((draft) => draft.answers === OTHER)).toBe(true);
    expect(drafts.map((draft) => draft.replyTo)).toEqual([
      OTHER,
      ...drafts.slice(1).map(() => undefined),
    ]);
  });

  it('keeps the message it answers when it could not be sent', async () => {
    await openWindow({ onSend: vi.fn(async () => false) });
    press('other', 'onReply', OTHER);
    type('<p>Yes</p>');
    await send();
    expect(screen.getByLabelText('Cancel reply')).toBeInTheDocument();
    expect(written()).toBe('Yes');
  });

  it('to the first message is a plain answer', async () => {
    const { onReplyToChange } = await openWindow();
    press('first', 'onReply', FIRST);
    expect(onReplyToChange).toHaveBeenLastCalledWith(null);
  });

  it('can be taken back', async () => {
    await openWindow();
    press('other', 'onReply', OTHER);
    fireEvent.click(screen.getByLabelText('Cancel reply'));
    expect(screen.queryByLabelText('Cancel reply')).toBeNull();
  });
});

describe('files that go out in the window of a conversation', () => {
  const files = [
    newWaitingFile(new File(['a'], 'plan.pdf', { type: 'application/pdf' }), {
      isImage: false,
    }),
  ];
  /** Sends them with a text, and ends the sending when told to. */
  const begin = async () => {
    let finish: (sent: boolean) => void = () => undefined;
    const onSend = vi.fn<Props['onSend']>(
      () => new Promise((resolve) => (finish = resolve))
    );
    const calls = await openWindow({ files, onSend });
    press('other', 'onReply', OTHER);
    type('<p>Here it is</p>');
    let sending: Promise<void>;
    act(() => {
      sending = composer.props.onEnter();
    });
    return {
      ...calls,
      finish: (sent: boolean) =>
        act(async () => {
          finish(sent);
          await sending;
        }),
      onSend,
    };
  };
  const answers = () => screen.queryByLabelText('Cancel reply') !== null;

  it('take the message they answer along', async () => {
    const { finish, onSend } = await begin();
    expect(onSend.mock.lastCall![0].replyTo).toBe(OTHER);
    expect(written()).toBe('');
    expect(answers()).toBe(false);
    await finish(true);
    expect(written()).toBe('');
    expect(answers()).toBe(false);
  });

  it('bring it back when they could not go', async () => {
    const { finish } = await begin();
    await finish(false);
    expect(written()).toBe('Here it is');
    expect(answers()).toBe(true);
  });

  it('wait with their text for an edit that was begun meanwhile', async () => {
    const { finish, onEdit } = await begin();
    type('<p>and more</p>');
    press('mine', 'onEdit', MINE);
    await finish(false);
    expect(written()).toBe('Hello');
    type('<p>Hello you</p>');
    await send();
    expect(textOf(onEdit.mock.lastCall![1].messageText)).toBe('Hello you');
    expect(composer.editor.getHTML()).toBe('<p>Here it is</p><p>and more</p>');
  });
});

describe('the messages in the window of a conversation', () => {
  it('are deleted with all of their album, after one question', async () => {
    const { onDelete } = await openWindow({}, [FIRST, ...ALBUM]);
    expect(rows.get('a').album).toEqual([ALBUM[1]]);
    expect(rows.has('b')).toBe(false);
    await act(async () => rows.get('a').onDelete(ALBUM[0]));
    expect(
      screen.getByRole('dialog', { name: 'Delete this album?' })
    ).toBeVisible();
    expect(onDelete).not.toHaveBeenCalled();
    await act(async () =>
      fireEvent.click(screen.getByRole('button', { name: 'Delete all 2' }))
    );
    expect(onDelete.mock.calls.map(([message]) => message.signature)).toEqual([
      'b',
      'a',
    ]);
  });

  it('can be deleted and reacted to', async () => {
    const { onDelete, onReaction } = await openWindow();
    press('mine', 'onDelete', MINE);
    expect(onDelete).toHaveBeenCalledWith(MINE);
    press('other', 'handleReaction', '👍', OTHER, true);
    expect(onReaction).toHaveBeenCalledWith('👍', OTHER, true);
  });

  it('show their reactions, an own one before it is sent', async () => {
    await openWindow({
      queuedReferences: [
        {
          type: 'chat-reaction',
          status: 'pending',
          chatReference: 'other',
          message: { content: '👍', contentState: true },
        },
      ],
      reactionReferences: {
        other: { reactions: { '❤️': [{ sender: 'Qanna' }] } },
      },
    });
    expect(rows.get('mine').reactions).toBeNull();
    expect(rows.get('other').reactions).toEqual({
      '❤️': [{ sender: 'Qanna' }],
      '👍': [expect.objectContaining({ sender: ME })],
    });
  });

  it('offer nothing that writes where only admins write', async () => {
    await openWindow({ canWrite: false });
    const { handleReaction, onEdit, onReply } = rows.get('mine');
    expect([handleReaction, onEdit, onReply]).toEqual([
      undefined,
      undefined,
      undefined,
    ]);
  });

  it('keep the same handlers while a reply is typed', async () => {
    await openWindow();
    const before = rows.get('mine');
    type('<p>a longer text</p>');
    const after = rows.get('mine');
    for (const name of ['handleReaction', 'onDelete', 'onEdit', 'onReply']) {
      expect(after[name]).toBe(before[name]);
    }
  });

  it('say what they answer, also when that is gone', async () => {
    const lost = { ...OTHER, signature: 'lost', repliedTo: 'gone' };
    await openWindow({ messages: [FIRST, MINE, OTHER, lost] });
    expect(rows.get('other').reply).toBe(MINE);
    expect(rows.get('lost')).toMatchObject({
      reply: null,
      replyExpiredMeta: { missing: true },
    });
  });

  it('are shown beside one that cannot be drawn, until that one can', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const broken = { ...MINE, messageText: 5 };
    const { show } = await openWindow({}, [FIRST, broken, OTHER]);
    expect([...rows.keys()]).toEqual(['first', 'other']);
    expect(screen.getByText(/invalid data/i)).toBeInTheDocument();
    show([FIRST, MINE, OTHER]);
    expect(rows.has('mine')).toBe(true);
    expect(screen.queryByText(/invalid data/i)).toBeNull();
  });

  it('are all replies once the first message is deleted', async () => {
    await openWindow({ messages: [MINE, OTHER] });
    expect(screen.queryByText('Initial Post')).toBeNull();
    expect(screen.getAllByText('Replies:')).toHaveLength(1);
    expect(rows.get('mine').reticulumDiscussionRootId).toBe('first');
  });
});
