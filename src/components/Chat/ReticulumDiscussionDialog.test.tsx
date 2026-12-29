import { Editor, getSchema } from '@tiptap/core';
import Mention from '@tiptap/extension-mention';
import StarterKit from '@tiptap/starter-kit';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { useCallback, useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n/i18n';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import {
  MAX_SIZE_MESSAGE,
  MAX_SPLIT_MESSAGE_PARTS,
} from '../../constants/constants';
import {
  type ChatDocNode,
  chatDocumentText,
  chatDocumentToHtml,
} from '../../utils/chat/splitLongMessage';
import { newWaitingFile, type WaitingChatFile } from './files/waitingFiles';
import {
  loadReticulumMessageExpiryPreference,
  saveReticulumMessageExpiryPreference,
} from './reticulumMessageExpiry';
import {
  DISCUSSION_PHONE_FILE_ROW_PX,
  DISCUSSION_PHONE_FIELD_MAX_HEIGHT,
  type ReticulumDiscussionDraft,
  type ReticulumDiscussionSender,
  ReticulumDiscussionDialog,
  mergeReticulumDiscussionDrafts,
  planReticulumDiscussionDrafts,
  planReticulumDiscussionSplit,
  reticulumDiscussionPayloadSize,
  sendReticulumDiscussionDrafts,
} from './ReticulumDiscussionDialog';

// The dialog's composer, reduced to a real headless TipTap editor so the test
// drives the dialog's own size, split and send logic.
const composer = vi.hoisted(() => ({
  editor: null as any,
  props: null as any,
}));
// The expiry control's props, as the dialog last rendered it.
const expiry = vi.hoisted(() => ({ props: null as any }));

vi.mock('./TipTap', async () => {
  const { useEffect, useRef } = await import('react');
  const { Editor: TiptapEditor } = await import('@tiptap/core');
  const { default: Starter } = await import('@tiptap/starter-kit');
  const { default: MentionNode } = await import('@tiptap/extension-mention');
  const MockTiptap = (props: any) => {
    const { onContentUpdate, setEditorRef } = props;
    composer.props = props;
    const onContentUpdateRef = useRef(onContentUpdate);
    onContentUpdateRef.current = onContentUpdate;
    useEffect(() => {
      const editor = new TiptapEditor({ extensions: [Starter, MentionNode] });
      editor.on('update', () => onContentUpdateRef.current?.(editor));
      composer.editor = editor;
      setEditorRef(editor);
      return () => {
        composer.editor = null;
        editor.destroy();
      };
    }, []);
    // TipTap renders the phone corner cluster inside its own field.
    const { compactActions } = props;
    if (!compactActions) return null;
    return (
      <div data-testid="composer-corner-actions">
        {typeof compactActions === 'function'
          ? compactActions({
              showExpiry: true,
              squeezed: false,
              stacked: false,
            })
          : compactActions}
      </div>
    );
  };
  return {
    default: MockTiptap,
    composerHasSendableText: (text: string | null | undefined) =>
      /[^\n]/.test(String(text ?? '')),
  };
});
vi.mock('./MessageItem', () => ({
  MessageItem: () => null,
  ReplyPreview: () => null,
}));
vi.mock('../ReactionPicker', () => ({ ReactionPicker: () => null }));
vi.mock('./ReticulumMessageExpiryButton', () => ({
  ReticulumMessageExpiryButton: (props: any) => {
    expiry.props = props;
    return null;
  },
}));
const fetchLibraryGifFile = vi.hoisted(() => vi.fn());
vi.mock('./gifs/libraryGifs', () => ({ fetchLibraryGifFile }));

const ONE_DAY_MS = 24 * 60 * 60 * 1000;

// The thread's channel keeps an expiry choice of 1 day, as if picked before.
beforeEach(() => {
  window.localStorage.clear();
  saveReticulumMessageExpiryPreference('Qme', 7, ONE_DAY_MS, 'general');
});
const schema = getSchema([StarterKit, Mention]);

const text = (value: string): ChatDocNode => ({ type: 'text', text: value });
const paragraph = (...content: ChatDocNode[]): ChatDocNode => ({
  type: 'paragraph',
  content,
});
const mention = (id: string, label: string): ChatDocNode => ({
  type: 'mention',
  attrs: { id, label },
});
const doc = (...content: ChatDocNode[]): Record<string, unknown> => ({
  type: 'doc',
  content,
});
/** `count` paragraphs of about `length` ASCII characters each. */
const textDoc = (value: string) => doc(paragraph(text(value)));
const longDoc = (count: number, length = 300) =>
  doc(
    ...Array.from({ length: count }, (_, index) =>
      paragraph(
        text(
          `Paragraph ${index + 1}: ${'lorem ipsum dolor '.repeat(length / 18)}`.trim()
        )
      )
    )
  );
const partToHtml = (part: ChatDocNode) => chatDocumentToHtml(part, schema);
const htmlOf = (value: Record<string, unknown>) => {
  const editor = new Editor({
    extensions: [StarterKit, Mention],
    content: value,
  });
  try {
    return editor.getHTML();
  } finally {
    editor.destroy();
  }
};
const visibleText = (node: ChatDocNode) =>
  chatDocumentText(node).replace(/\s+/g, '');
const parentAccepts = (draft: ReticulumDiscussionDraft) =>
  new TextEncoder().encode(JSON.stringify(draft.messageText)).byteLength <=
  MAX_SIZE_MESSAGE;

describe('reticulumDiscussionPayloadSize', () => {
  it('is the old JSON length + 300 for ASCII text', () => {
    const value = longDoc(3);
    expect(reticulumDiscussionPayloadSize(value)).toBe(
      JSON.stringify(value).length + 300
    );
  });

  it('counts UTF-8 bytes once they outgrow that rule', () => {
    const value = doc(paragraph(text('漢'.repeat(1400))));
    const json = JSON.stringify(value);
    expect(json.length + 300).toBeLessThanOrEqual(MAX_SIZE_MESSAGE);
    expect(reticulumDiscussionPayloadSize(value)).toBe(
      new TextEncoder().encode(json).byteLength
    );
    expect(reticulumDiscussionPayloadSize(value)).toBeGreaterThan(
      MAX_SIZE_MESSAGE
    );
  });
});

describe('planReticulumDiscussionDrafts', () => {
  it('keeps a reply within the limit as the one draft it always was', () => {
    const messageText = longDoc(2);
    const plan = planReticulumDiscussionDrafts({
      expiryDurationMs: ONE_DAY_MS,
      htmlContent: '<p>as the editor gave it</p>',
      messageText,
      partToHtml: () => {
        throw new Error('not called within the limit');
      },
    });
    expect(plan.error).toBeUndefined();
    expect(plan.drafts).toHaveLength(1);
    expect(plan.drafts?.[0]).toEqual({
      expiryDurationMs: ONE_DAY_MS,
      htmlContent: '<p>as the editor gave it</p>',
      messageText,
    });
    expect(plan.drafts?.[0].messageText).toBe(messageText);
  });

  it('splits a long reply into ordered drafts the parent accepts', () => {
    const messageText = doc(
      ...(longDoc(12).content as ChatDocNode[]),
      paragraph(text('Ping '), mention('QaddrAlice', 'alice'), text(' here')),
      ...(longDoc(12).content as ChatDocNode[])
    );
    const plan = planReticulumDiscussionDrafts({
      expiryDurationMs: ONE_DAY_MS,
      htmlContent: htmlOf(messageText),
      messageText,
      partToHtml,
    });
    const drafts = plan.drafts as ReticulumDiscussionDraft[];
    expect(drafts.length).toBeGreaterThan(1);
    expect(planReticulumDiscussionSplit(messageText)).toEqual({
      splitParts: drafts.length,
      splitError: null,
    });
    for (const draft of drafts) {
      expect(parentAccepts(draft)).toBe(true);
      expect(
        reticulumDiscussionPayloadSize(draft.messageText)
      ).toBeLessThanOrEqual(MAX_SIZE_MESSAGE);
      expect(draft.expiryDurationMs).toBe(ONE_DAY_MS);
      // Each part carries its own HTML, exactly what the editor would give.
      expect(draft.htmlContent).toBe(htmlOf(draft.messageText));
    }
    // The mention is resolved from the one part that holds it.
    expect(
      drafts.filter((draft) => draft.htmlContent.includes('QaddrAlice'))
    ).toHaveLength(1);
    // Nothing but whitespace at the cuts is lost, and the order is kept.
    expect(drafts.map((draft) => visibleText(draft.messageText)).join('')).toBe(
      visibleText(messageText)
    );
  });

  it('splits a text the parent would refuse by UTF-8 bytes alone', () => {
    const messageText = doc(
      paragraph(text('漢字 '.repeat(500).trim())),
      paragraph(text('かな '.repeat(500).trim()))
    );
    expect(JSON.stringify(messageText).length + 300).toBeLessThanOrEqual(
      MAX_SIZE_MESSAGE
    );
    const plan = planReticulumDiscussionDrafts({
      htmlContent: htmlOf(messageText),
      messageText,
      partToHtml,
    });
    expect(plan.drafts?.length).toBeGreaterThan(1);
    expect(plan.drafts?.every(parentAccepts)).toBe(true);
  });

  it('refuses a text that needs more than the most parts', () => {
    const messageText = longDoc(MAX_SPLIT_MESSAGE_PARTS * 20);
    expect(
      planReticulumDiscussionDrafts({
        htmlContent: '',
        messageText,
        partToHtml,
      })
    ).toEqual({ error: 'too_many_parts' });
    expect(planReticulumDiscussionSplit(messageText)).toEqual({
      splitParts: null,
      splitError: 'too_many_parts',
    });
  });

  it('refuses a mention that cannot fit in any part', () => {
    const messageText = doc(
      paragraph(text('hi '), mention('Q'.repeat(MAX_SIZE_MESSAGE), 'huge'))
    );
    expect(
      planReticulumDiscussionDrafts({
        htmlContent: '',
        messageText,
        partToHtml,
      })
    ).toEqual({ error: 'unsplittable' });
  });

  it('plans no split within the limit', () => {
    expect(planReticulumDiscussionSplit(longDoc(2))).toEqual({
      splitParts: null,
      splitError: null,
    });
  });
});

describe('sendReticulumDiscussionDrafts', () => {
  const drafts = ['one', 'two', 'three'].map((value) => ({
    htmlContent: `<p>${value}</p>`,
    messageText: doc(paragraph(text(value))),
  }));

  const recorder = (calls: string[]) => (name: string) =>
    vi.fn<ReticulumDiscussionSender>(async (draft) => {
      calls.push(`${name}:${draft.htmlContent}`);
      return true;
    });

  it('sends every draft through send without a nextSender', async () => {
    const calls: string[] = [];
    await expect(
      sendReticulumDiscussionDrafts(drafts, recorder(calls)('first'))
    ).resolves.toBe(3);
    expect(calls).toEqual([
      'first:<p>one</p>',
      'first:<p>two</p>',
      'first:<p>three</p>',
    ]);
  });

  it('asks nextSender once, after the first draft, for all later ones', async () => {
    const calls: string[] = [];
    const sender = recorder(calls);
    const nextSender = vi.fn(async () => {
      calls.push('asked');
      return sender('fresh');
    });
    await expect(
      sendReticulumDiscussionDrafts(drafts, sender('first'), nextSender)
    ).resolves.toBe(3);
    expect(calls).toEqual([
      'first:<p>one</p>',
      'asked',
      'fresh:<p>two</p>',
      'fresh:<p>three</p>',
    ]);
    expect(nextSender).toHaveBeenCalledTimes(1);
  });

  it('stops when nextSender has no sender', async () => {
    const send = vi.fn(async () => true);
    await expect(
      sendReticulumDiscussionDrafts(drafts, send, async () => null)
    ).resolves.toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
  });

  it('stops at the first draft that is not sent', async () => {
    const send = vi.fn(async () => true);
    const refuse = vi.fn(async () => false);
    await expect(
      sendReticulumDiscussionDrafts(drafts, send, async () => refuse)
    ).resolves.toBe(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(refuse).toHaveBeenCalledTimes(1);

    const failSecond = vi
      .fn<ReticulumDiscussionSender>()
      .mockResolvedValueOnce(true)
      .mockResolvedValueOnce(false);
    await expect(
      sendReticulumDiscussionDrafts(drafts, failSecond)
    ).resolves.toBe(1);
    expect(failSecond).toHaveBeenCalledTimes(2);
  });

  it('sends one draft without asking for another sender', async () => {
    const send = vi.fn(async () => true);
    const nextSender = vi.fn();
    await expect(
      sendReticulumDiscussionDrafts(drafts.slice(0, 1), send, nextSender)
    ).resolves.toBe(1);
    expect(send).toHaveBeenCalledWith(drafts[0]);
    expect(nextSender).not.toHaveBeenCalled();
  });
});

describe('mergeReticulumDiscussionDrafts', () => {
  it('joins the drafts back into one document', () => {
    expect(
      mergeReticulumDiscussionDrafts([
        { htmlContent: '', messageText: doc(paragraph(text('a'))) },
        { htmlContent: '', messageText: doc(paragraph(text('b'))) },
      ])
    ).toEqual(doc(paragraph(text('a')), paragraph(text('b'))));
  });
});

type SendLogEntry = {
  draft: ReticulumDiscussionDraft;
  files: string[];
  refused: boolean;
  rootId: string;
};

const delay = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Stands in for ChatGroup's sendReticulumDiscussionReply: the thread root, the
 * sending flag and the pending files live in the handler's closure, the files
 * go with the reply that is sent and are cleared after it, and a busy handler
 * or one of a closed thread refuses without a word.
 */
const ParentHarness = ({
  adminsOnly,
  canWrite = true,
  closeDuringFirstSend = false,
  failAtSend = -1,
  initialFiles = [],
  log,
  onClose = () => undefined,
  onSendStarted,
  onTypingChange = () => undefined,
}: {
  /** A reply here is sealed with the admin key. */
  adminsOnly?: boolean;
  canWrite?: boolean;
  /** The thread closes (a group switch) while the first reply goes out. */
  closeDuringFirstSend?: boolean;
  failAtSend?: number;
  initialFiles?: WaitingChatFile[];
  log: SendLogEntry[];
  onClose?: () => void;
  onSendStarted?: () => void;
  onTypingChange?: (active: boolean) => void;
}) => {
  const [files, setFiles] = useState(initialFiles);
  const [isSending, setIsSending] = useState(false);
  const [rootId, setRootId] = useState('root-1');
  const isSendingRef = useRef(false);
  const onSend = useCallback(
    async (draft: ReticulumDiscussionDraft) => {
      if (!rootId || isSendingRef.current || isSending) {
        log.push({ draft, files: [], refused: true, rootId });
        return false;
      }
      isSendingRef.current = true;
      setIsSending(true);
      try {
        onSendStarted?.();
        await delay(5);
        const index = log.filter((entry) => !entry.refused).length;
        log.push({
          draft,
          files: files.map((file) => file.source.name),
          refused: false,
          rootId,
        });
        if (index === failAtSend) return false;
        setFiles([]);
        if (index === 0 && closeDuringFirstSend) setRootId('');
        await delay(5);
        return true;
      } finally {
        isSendingRef.current = false;
        setIsSending(false);
      }
    },
    [
      closeDuringFirstSend,
      failAtSend,
      files,
      isSending,
      log,
      onSendStarted,
      rootId,
    ]
  );
  return (
    <ReticulumDiscussionDialog
      adminsOnly={adminsOnly}
      canWrite={canWrite}
      channelId="general"
      files={files}
      loading={false}
      membersWithNames={[]}
      messages={[]}
      myAddress="Qme"
      onEdit={async () => true}
      onReaction={() => undefined}
      onReplyToChange={() => undefined}
      rootEventId="root-1"
      onClose={onClose}
      onFilesChange={setFiles}
      onSelectFiles={() => undefined}
      onSend={onSend}
      onTypingChange={onTypingChange}
      open={Boolean(rootId)}
      replyCount={0}
      selectedGroup={7}
    />
  );
};

const renderDialog = async (props: Parameters<typeof ParentHarness>[0]) => {
  const view = render(<ParentHarness {...props} />);
  await waitFor(() => expect(composer.editor).not.toBeNull());
  return view;
};

const typeIntoComposer = (value: Record<string, unknown>) => {
  act(() => {
    composer.editor.commands.setContent(value, true);
  });
};

const pressAndroidBack = () => {
  const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

/** The note over the box. Dragging files has a status of its own, unseen. */
const sizeNote = () =>
  screen
    .queryAllByRole('status')
    .find((node) => !node.id.startsWith('DndLiveRegion')) ?? null;
const waitingFile = (name: string, type: string, isImage = false) =>
  newWaitingFile(new File(['contents'], name, { type }), { isImage });
const photo = () => waitingFile('photo.webp', 'image/webp', true);
const notes = () => waitingFile('notes.txt', 'text/plain');

describe('ReticulumDiscussionDialog long replies', () => {
  const snackbars: Array<{ message?: string; type?: string }> = [];
  const onSnackbar = (event: Event) => {
    snackbars.push((event as CustomEvent).detail);
  };

  beforeEach(() => {
    snackbars.length = 0;
    document.addEventListener('openGlobalSnackBar', onSnackbar);
  });

  afterEach(() => {
    document.removeEventListener('openGlobalSnackBar', onSnackbar);
    vi.useRealTimers();
    composer.editor = null;
    composer.props = null;
  });

  it('sends a reply within the limit as one draft, as before', async () => {
    const log: SendLogEntry[] = [];
    await renderDialog({ initialFiles: [photo()], log });
    const value = longDoc(3);
    typeIntoComposer(value);
    const expectedHtml = composer.editor.getHTML();
    expect(sizeNote()).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(composer.editor.isEmpty).toBe(true));

    expect(log).toHaveLength(1);
    expect(log[0].files).toEqual(['photo.webp']);
    expect(log[0].draft).toEqual({
      expiryDurationMs: ONE_DAY_MS,
      htmlContent: expectedHtml,
      messageText: value,
    });
    // A single reply never locks the composer.
    expect(composer.editor.isEditable).toBe(true);
    expect(snackbars).toEqual([]);
  });

  it('sends a long reply as ordered thread replies, files on the first', async () => {
    const log: SendLogEntry[] = [];
    await renderDialog({ initialFiles: [photo()], log });
    const value = longDoc(30);
    typeIntoComposer(value);
    const expectedParts = planReticulumDiscussionSplit(value).splitParts;
    expect(expectedParts).toBeGreaterThan(1);
    expect(sizeNote()).toHaveTextContent(
      `Long message: it will be sent as ${expectedParts} messages.`
    );

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(composer.editor.isEmpty).toBe(true), {
      timeout: 5000,
    });

    expect(log.filter((entry) => entry.refused)).toEqual([]);
    expect(log).toHaveLength(expectedParts as number);
    expect(log.map((entry) => entry.files)).toEqual([
      ['photo.webp'],
      ...Array.from({ length: log.length - 1 }, () => []),
    ]);
    for (const { draft } of log) {
      expect(draft.expiryDurationMs).toBe(ONE_DAY_MS);
      expect(parentAccepts(draft)).toBe(true);
      expect(draft.htmlContent).toBe(htmlOf(draft.messageText));
    }
    expect(
      log.map(({ draft }) => visibleText(draft.messageText)).join('')
    ).toBe(visibleText(value));
    expect(sizeNote()).toBeNull();
    expect(composer.editor.isEditable).toBe(true);
    expect(snackbars).toEqual([]);
  });

  it('locks the composer and takes no attachment while a split reply goes out', async () => {
    const log: SendLogEntry[] = [];
    const states: Array<{ editable: boolean; insertFiles: unknown }> = [];
    await renderDialog({
      log,
      onSendStarted: () =>
        states.push({
          editable: composer.editor.isEditable,
          insertFiles: composer.props.insertFiles,
        }),
    });
    expect(typeof composer.props.insertFiles).toBe('function');
    typeIntoComposer(longDoc(30));
    const expectedParts = planReticulumDiscussionSplit(longDoc(30)).splitParts;

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(composer.editor.isEmpty).toBe(true), {
      timeout: 5000,
    });

    expect(states).toHaveLength(expectedParts as number);
    expect(states.every((state) => !state.editable)).toBe(true);
    // Every part after the first sees the composer re-rendered as locked.
    expect(states.slice(1).every((state) => !state.insertFiles)).toBe(true);
    expect(composer.editor.isEditable).toBe(true);
    expect(typeof composer.props.insertFiles).toBe('function');
  });

  it('keeps only the parts not sent when a later part fails', async () => {
    const log: SendLogEntry[] = [];
    await renderDialog({ failAtSend: 1, log });
    const value = longDoc(30);
    typeIntoComposer(value);
    const totalParts = planReticulumDiscussionSplit(value).splitParts as number;
    expect(totalParts).toBeGreaterThan(2);

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(log).toHaveLength(2), { timeout: 5000 });
    await waitFor(() =>
      expect(sizeNote()).toHaveTextContent(
        `Long message: it will be sent as ${totalParts - 1} messages.`
      )
    );

    expect(log.filter((entry) => entry.refused)).toEqual([]);
    const sentText = visibleText(log[0].draft.messageText);
    const leftText = visibleText(composer.editor.getJSON());
    expect(sentText + leftText).toBe(visibleText(value));
    await waitFor(() => expect(composer.editor.isEditable).toBe(true));
    // The parent already reported its own failure.
    expect(snackbars).toEqual([]);
  });

  it('still sends every part when the thread closes mid-send', async () => {
    const log: SendLogEntry[] = [];
    await renderDialog({ closeDuringFirstSend: true, log });
    const value = longDoc(30);
    typeIntoComposer(value);
    const totalParts = planReticulumDiscussionSplit(value).splitParts as number;

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(log).toHaveLength(totalParts), {
      timeout: 5000,
    });

    // The handler held at Send keeps its thread root, as a single reply in
    // flight always did, so nothing is refused or lost.
    expect(log.filter((entry) => entry.refused)).toEqual([]);
    expect(log.every((entry) => entry.rootId === 'root-1')).toBe(true);
    expect(
      log.map(({ draft }) => visibleText(draft.messageText)).join('')
    ).toBe(visibleText(value));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(snackbars).toEqual([]);
  });

  it('says so when a reply with files cannot go on after the thread closed', async () => {
    const log: SendLogEntry[] = [];
    await renderDialog({
      closeDuringFirstSend: true,
      initialFiles: [photo()],
      log,
    });
    typeIntoComposer(longDoc(30));

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(snackbars).toHaveLength(1), { timeout: 5000 });

    // The first part went out with the files; no handler that would attach
    // them again, or refuse, was called for the rest.
    expect(log).toHaveLength(1);
    expect(log[0].files).toEqual(['photo.webp']);
    expect(snackbars[0]).toEqual({ message: 'Failed to send', type: 'error' });
  });

  it('frees the box while files go out, and keeps what is written there', async () => {
    const log: SendLogEntry[] = [];
    await renderDialog({ initialFiles: [photo()], log });
    typeIntoComposer(textDoc('look'));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(composer.editor.getText()).toBe('');
    typeIntoComposer(textDoc('one more thought'));
    await waitFor(() => expect(log).toHaveLength(1));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
    );
    expect(log[0].draft.htmlContent).toBe('<p>look</p>');
    expect(composer.editor.getText()).toBe('one more thought');
  });

  it('has its words again, ahead of those written since, when files can not go', async () => {
    const log: SendLogEntry[] = [];
    await renderDialog({ failAtSend: 0, initialFiles: [photo()], log });
    typeIntoComposer(textDoc('look'));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    typeIntoComposer(textDoc('and this'));
    await waitFor(() =>
      expect(composer.editor.getHTML()).toBe('<p>look</p><p>and this</p>')
    );
  });

  it('never sends a later part through the stale handler that holds the files', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const log: SendLogEntry[] = [];
    // A parent that never re-renders its handler: it keeps the files.
    const files = [photo()];
    const StaleParent = () => {
      const onSendRef = useRef<ReticulumDiscussionSender>(async (draft) => {
        log.push({
          draft,
          files: ['photo.webp'],
          refused: false,
          rootId: 'root-1',
        });
        return true;
      });
      return (
        <ReticulumDiscussionDialog
          canWrite
          channelId="general"
          files={files}
          loading={false}
          membersWithNames={[]}
          messages={[]}
          myAddress="Qme"
          onEdit={async () => true}
          onReaction={() => undefined}
          onReplyToChange={() => undefined}
          rootEventId="root-1"
          onClose={() => undefined}
          onFilesChange={() => undefined}
          onSelectFiles={() => undefined}
          onSend={onSendRef.current}
          onTypingChange={() => undefined}
          open
          replyCount={0}
          selectedGroup={7}
        />
      );
    };
    render(<StaleParent />);
    await waitFor(() => expect(composer.editor).not.toBeNull());
    const value = longDoc(30);
    typeIntoComposer(value);

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() => expect(log).toHaveLength(1));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(10_000);
    });
    await waitFor(() => expect(snackbars).toHaveLength(1));

    expect(log).toHaveLength(1);
    const leftText = visibleText(composer.editor.getJSON());
    expect(visibleText(log[0].draft.messageText) + leftText).toBe(
      visibleText(value)
    );
    expect(composer.editor.isEditable).toBe(true);
  });

  it('blocks a reply too long even split, with the reason', async () => {
    const log: SendLogEntry[] = [];
    await renderDialog({ log });
    typeIntoComposer(longDoc(MAX_SPLIT_MESSAGE_PARTS * 20));
    expect(screen.getByRole('alert')).toHaveTextContent(
      `This message is too long to send, even split into ${MAX_SPLIT_MESSAGE_PARTS} messages.`
    );

    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(log).toEqual([]);
    expect(composer.editor.isEmpty).toBe(false);
  });
});

describe('ReticulumDiscussionDialog Android back', () => {
  afterEach(() => {
    composer.editor = null;
    composer.props = null;
  });

  it('closes the thread, not the chat under it', async () => {
    const onClose = vi.fn();
    const view = await renderDialog({ log: [], onClose });
    expect(pressAndroidBack()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    view.unmount();
    expect(pressAndroidBack()).toBe(false);
  });

  it('closes while files go out, which can take a while', async () => {
    const onClose = vi.fn();
    const log: SendLogEntry[] = [];
    await renderDialog({ initialFiles: [photo()], log, onClose });
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    expect(
      screen.getByRole('button', { name: 'Close discussion' })
    ).toBeEnabled();
    expect(pressAndroidBack()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(log).toHaveLength(1));
  });

  it('does nothing mid-send and closes again once the reply is out', async () => {
    const onClose = vi.fn();
    const backResults: boolean[] = [];
    const log: SendLogEntry[] = [];
    let sends = 0;
    await renderDialog({
      log,
      onClose,
      // The first part starts in the same tick as the click, before any
      // back press could arrive; press while each later part goes out.
      onSendStarted: () => {
        sends += 1;
        if (sends > 1) backResults.push(pressAndroidBack());
      },
    });
    typeIntoComposer(longDoc(30));
    fireEvent.click(screen.getByRole('button', { name: 'Send' }));
    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    );
    backResults.push(pressAndroidBack());
    await waitFor(() => expect(composer.editor.isEmpty).toBe(true), {
      timeout: 5000,
    });
    expect(backResults.length).toBeGreaterThan(2);
    expect(backResults.every(Boolean)).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    await waitFor(() =>
      expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    );
    pressAndroidBack();
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('ReticulumDiscussionDialog library GIF', () => {
  const gifFile = new File(['GIF89a'], 'gif-wave.gif', { type: 'image/gif' });

  const thread = (open: boolean, onSelectFiles: (files: File[]) => void) => (
    <ReticulumDiscussionDialog
      canWrite
      channelId="general"
      files={[]}
      loading={false}
      membersWithNames={[]}
      messages={[]}
      myAddress="Qme"
      onEdit={async () => true}
      onReaction={() => undefined}
      onReplyToChange={() => undefined}
      rootEventId="root-1"
      onClose={() => undefined}
      onFilesChange={() => undefined}
      onSelectFiles={onSelectFiles}
      onSend={async () => true}
      onTypingChange={() => undefined}
      open={open}
      replyCount={0}
      selectedGroup={7}
    />
  );

  /** Picks a GIF whose download ends only when `finish` is called. */
  const pickSlowGif = async (onSelectFiles: (files: File[]) => void) => {
    let finish: (file: File) => void = () => undefined;
    fetchLibraryGifFile.mockReturnValueOnce(
      new Promise<File>((resolve) => {
        finish = resolve;
      })
    );
    const view = render(thread(true, onSelectFiles));
    await waitFor(() => expect(composer.editor).not.toBeNull());
    act(() => {
      void composer.props.insertGif({ identifier: 'gif-wave' });
    });
    return { view, finish: () => act(async () => finish(gifFile)) };
  };

  afterEach(() => {
    composer.editor = null;
    composer.props = null;
  });

  it('is attached once it has loaded', async () => {
    const onSelectFiles = vi.fn();
    const { finish } = await pickSlowGif(onSelectFiles);
    expect(onSelectFiles).not.toHaveBeenCalled();
    await finish();
    expect(onSelectFiles).toHaveBeenCalledWith([gifFile]);
  });

  it('never lands in a thread opened while it was loading', async () => {
    const onSelectFiles = vi.fn();
    const { view, finish } = await pickSlowGif(onSelectFiles);
    view.rerender(thread(false, onSelectFiles));
    view.rerender(thread(true, onSelectFiles));
    await finish();
    expect(onSelectFiles).not.toHaveBeenCalled();
  });
});

const setPhone = (phone: boolean) => {
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    // Phones are under MUI's md breakpoint; nothing else is asked for here.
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

const composerBand = () =>
  document.querySelector<HTMLElement>('.reticulum-discussion-composer');
const sendButton = () => screen.getByRole('button', { name: 'Send' });
const discardButton = () =>
  screen.getByRole('button', { name: 'Discard message' });

describe('ReticulumDiscussionDialog phone composer', () => {
  const originalMatchMedia = window.matchMedia;

  beforeEach(() => {
    setPhone(true);
  });

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    composer.editor = null;
    composer.props = null;
    expiry.props = null;
  });

  it('is the chat corner composer: one full-width rounded field', async () => {
    await renderDialog({ log: [] });
    const band = composerBand() as HTMLElement;
    expect(band).toHaveClass('reticulum-discussion-composer--corners');
    expect(getComputedStyle(band).flexDirection).toBe('column');

    const field = band.querySelector<HTMLElement>(
      '.reticulum-discussion-composer__field'
    ) as HTMLElement;
    expect(field.parentElement).toBe(band);
    const fieldStyle = getComputedStyle(field);
    // Capped like the chat's composer bar, so the corner composer measures
    // the room the chips and the formatting tray leave it.
    expect(DISCUSSION_PHONE_FIELD_MAX_HEIGHT).toBe(
      'calc(min(50vh, 320px) - 12px)'
    );
    expect(fieldStyle.maxHeight).toBe(DISCUSSION_PHONE_FIELD_MAX_HEIGHT);
    expect(getComputedStyle(band).maxHeight).not.toMatch(/px|vh/);
    expect(fieldStyle.borderRadius).toBe('22px');
    expect(fieldStyle.width).not.toMatch(/px$/);
    expect(fieldStyle.maxWidth).not.toMatch(/px$/);
    // Nothing sits beside the field: the controls live inside it.
    expect(band.querySelectorAll(':scope > *')).toHaveLength(2);
    expect(
      field.querySelector('[data-testid="composer-corner-actions"]')
    ).not.toBeNull();

    // TipTap's corner layout, kept out of the app shell's emoji panel and
    // full-screen composer, with the placeholder it lays out on one line.
    expect(composer.props.compactChat).toBe(true);
    expect(typeof composer.props.compactActions).toBe('function');
    expect(composer.props.inOverlay).toBe(true);
    expect(composer.props.placeholder).toBe('Reply to discussion...');
    expect(typeof composer.props.insertFiles).toBe('function');
    expect(typeof composer.props.insertGif).toBe('function');
    expect(composer.props.enableMentions).toBe(true);

    // Expiry, discard and send, tagged for the rail CSS, at thumb size.
    expect(expiry.props.corner).toBe(true);
    expect(expiry.props.segmented).toBeUndefined();
    expect(discardButton()).toHaveClass('compact-composer-discard');
    expect(sendButton()).toHaveClass('compact-composer-send');
    expect(getComputedStyle(sendButton()).width).toBe('42px');
    expect(getComputedStyle(sendButton()).height).toBe('42px');
    expect(getComputedStyle(discardButton()).width).toBe('40px');
    const actions = screen.getByTestId('composer-corner-actions');
    expect(
      actions.querySelector(':scope > .compact-composer-expiry')
    ).not.toBeNull();
    // The full-width text button of the desktop composer is not there.
    expect(sendButton()).toHaveTextContent('');
  });

  it('shows send and discard only once there is something to send', async () => {
    await renderDialog({ log: [] });
    expect(sendButton()).toHaveAttribute('data-idle', '');
    expect(discardButton()).toHaveAttribute('data-idle', '');
    expect(sendButton()).toHaveAttribute('aria-disabled', 'true');

    typeIntoComposer(doc(paragraph(text('Hello thread'))));
    await waitFor(() => expect(sendButton()).not.toHaveAttribute('data-idle'));
    expect(discardButton()).not.toHaveAttribute('data-idle');
    expect(sendButton()).not.toHaveAttribute('aria-disabled');
  });

  it('never lets a tap on a send it refuses through to the editor', async () => {
    const log: SendLogEntry[] = [];
    await renderDialog({ canWrite: false, log });
    typeIntoComposer(doc(paragraph(text('Let me in'))));
    // Mui-disabled would set pointer-events: none, and the rail over the
    // editor takes no taps either.
    expect(sendButton()).not.toBeDisabled();
    expect(sendButton()).not.toHaveClass('Mui-disabled');
    expect(getComputedStyle(sendButton()).pointerEvents).toBe('auto');
    expect(sendButton()).toHaveAttribute('aria-disabled', 'true');
    fireEvent.click(sendButton());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(log).toEqual([]);
  });

  it('keeps the typing row whole however much is stacked above it', async () => {
    // A key the integrator adds to the locales; until then, its English.
    if (!i18n.exists('reticulum:discussion.size_counter')) {
      i18n.addResource(
        'en',
        'reticulum',
        'discussion.size_counter',
        '{{size}} / {{maximum}} bytes'
      );
    }
    await renderDialog({
      canWrite: false,
      initialFiles: [
        photo(),
        notes(),
        waitingFile('third.webp', 'image/webp', true),
      ],
      log: [],
    });
    typeIntoComposer(longDoc(30));
    const band = composerBand() as HTMLElement;
    const field = band.querySelector<HTMLElement>(
      '.reticulum-discussion-composer__field'
    ) as HTMLElement;

    // Short of height the chips give way, down to one row, and scroll.
    const chips = field.querySelector<HTMLElement>(
      '.reticulum-discussion-composer__attachments'
    ) as HTMLElement;
    expect(getComputedStyle(chips).flexShrink).toBe('1');
    expect(getComputedStyle(chips).minHeight).toBe(
      `${DISCUSSION_PHONE_FILE_ROW_PX}px`
    );
    expect(getComputedStyle(chips).overflowY).toBe('auto');
    // The formatting tray and the typing row never do.
    const editor = field.querySelector<HTMLElement>(
      '.reticulum-discussion-composer__editor'
    ) as HTMLElement;
    expect(editor.parentElement).toBe(field);
    expect(getComputedStyle(editor).flexShrink).toBe('0');
    expect(
      editor.querySelector('[data-testid="composer-corner-actions"]')
    ).not.toBeNull();

    // The lip, the byte count and the admins-only note sit outside the
    // field's height budget, so none of them takes the text's room.
    const lip = sizeNote() as HTMLElement;
    const counter = screen.getByText(/\/ 4000 bytes$/);
    const note = screen.getByText(
      'Only group admins can write in this channel'
    );
    for (const node of [lip, counter, note]) {
      expect(band.contains(node)).toBe(true);
      expect(field.contains(node)).toBe(false);
    }
  });

  it('sends the reply with its files and the expiry picked for it', async () => {
    const log: SendLogEntry[] = [];
    await renderDialog({ initialFiles: [photo()], log });
    // A file alone is enough to send.
    expect(sendButton()).not.toHaveAttribute('data-idle');
    expect(screen.getByTitle('photo.webp')).toBeInTheDocument();
    expect(expiry.props.value).toBe(ONE_DAY_MS);

    const TWO_DAYS_MS = 2 * ONE_DAY_MS;
    act(() => {
      expiry.props.onChange(TWO_DAYS_MS);
    });
    const value = doc(paragraph(text('With a picture')));
    typeIntoComposer(value);
    fireEvent.click(sendButton());
    await waitFor(() => expect(composer.editor.isEmpty).toBe(true));

    await waitFor(() => expect(log).toHaveLength(1));
    expect(log[0].files).toEqual(['photo.webp']);
    expect(log[0].draft.expiryDurationMs).toBe(TWO_DAYS_MS);
    expect(log[0].draft.messageText).toEqual(value);
    // The choice stays the channel's for the next reply.
    await waitFor(() => expect(expiry.props.value).toBe(TWO_DAYS_MS));
    expect(loadReticulumMessageExpiryPreference('Qme', 7, 'general')).toBe(
      TWO_DAYS_MS
    );
    await waitFor(() => expect(sendButton()).toHaveAttribute('data-idle', ''));
  });

  it('sends a long reply as several, as on desktop', async () => {
    const log: SendLogEntry[] = [];
    await renderDialog({ log });
    const value = longDoc(30);
    typeIntoComposer(value);
    const expectedParts = planReticulumDiscussionSplit(value).splitParts;
    expect(sizeNote()).toHaveTextContent(
      `Long message: it will be sent as ${expectedParts} messages.`
    );

    fireEvent.click(sendButton());
    await waitFor(() => expect(composer.editor.isEmpty).toBe(true), {
      timeout: 5000,
    });
    expect(log.filter((entry) => !entry.refused)).toHaveLength(
      expectedParts as number
    );
  });

  it('takes one of its files out', async () => {
    const files = [photo(), notes()];
    await renderDialog({ initialFiles: files, log: [] });
    const [, second] = screen.getAllByRole('listitem');
    fireEvent.click(within(second).getByRole('button', { name: /notes\.txt/ }));
    expect(files.map(({ isTakenOut }) => isTakenOut)).toEqual([false, true]);
    expect(screen.queryByText('notes.txt')).not.toBeInTheDocument();
    expect(screen.getByTitle('photo.webp')).toBeInTheDocument();
  });

  it('sends a reply with no expiry when that is picked', async () => {
    const log: SendLogEntry[] = [];
    await renderDialog({ log });
    act(() => {
      expiry.props.onChange(null);
    });
    typeIntoComposer(doc(paragraph(text('Keep this'))));
    fireEvent.click(sendButton());
    await waitFor(() => expect(composer.editor.isEmpty).toBe(true));

    expect(log).toHaveLength(1);
    expect(log[0].draft.expiryDurationMs).toBeNull();
    await waitFor(() => expect(expiry.props.value).toBeNull());
  });

  it("discards the text and the files, keeping the channel's expiry choice", async () => {
    const letGo = vi.fn();
    const onTypingChange = vi.fn();
    const files = [photo(), notes()];
    files[1].entry = { letGo, ownerId: '7:Qme', value: {} };
    await renderDialog({ initialFiles: files, log: [], onTypingChange });
    act(() => {
      expiry.props.onChange(2 * ONE_DAY_MS);
    });
    typeIntoComposer(doc(paragraph(text('Never mind'))));
    onTypingChange.mockClear();

    fireEvent.click(discardButton());

    expect(composer.editor.isEmpty).toBe(true);
    // What the store kept for it isn't needed any more.
    expect(letGo).toHaveBeenCalledTimes(1);
    expect(onTypingChange).toHaveBeenLastCalledWith(false);
    await waitFor(() => expect(expiry.props.value).toBe(2 * ONE_DAY_MS));
    await waitFor(() => expect(sendButton()).toHaveAttribute('data-idle', ''));
    expect(screen.queryByRole('listitem')).not.toBeInTheDocument();
  });

  it('cannot send in an admins-only channel and says why', async () => {
    const log: SendLogEntry[] = [];
    await renderDialog({ canWrite: false, log });
    expect(
      screen.getByText('Only group admins can write in this channel')
    ).toBeInTheDocument();
    typeIntoComposer(doc(paragraph(text('Let me in'))));
    expect(sendButton()).toHaveAttribute('aria-disabled', 'true');
    expect(composer.props.disableEnter).toBe(true);
    fireEvent.click(sendButton());
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(log).toEqual([]);
  });

  it('lets the emoji picker, which opens outside the dialog, take focus', async () => {
    await renderDialog({ log: [] });
    // Stands in for the picker's search field, portalled into the body.
    const search = document.createElement('input');
    document.body.append(search);
    try {
      act(() => search.focus());
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(document.activeElement).toBe(search);
    } finally {
      search.remove();
    }
  });

  it('pads the bottom for the gesture bar', async () => {
    await renderDialog({ log: [] });
    // jsdom drops the max()/var() value it cannot parse, so read the rule
    // emotion wrote instead.
    const band = composerBand() as HTMLElement;
    const rules = [...document.querySelectorAll('style')]
      .map((style) => style.textContent || '')
      .join('\n');
    const className = [...band.classList].find((name) =>
      name.startsWith('css-')
    );
    expect(className).toBeDefined();
    expect(rules).toMatch(
      new RegExp(
        `\\.${className}\\{[^}]*padding-bottom:max\\(6px, var\\(--safe-area-inset-bottom`
      )
    );
  });
});

describe('ReticulumDiscussionDialog desktop composer', () => {
  afterEach(() => {
    composer.editor = null;
    composer.props = null;
    expiry.props = null;
  });

  it('keeps its bordered field, segmented expiry and text Send button', async () => {
    await renderDialog({ log: [] });
    expect(composerBand()).not.toHaveClass(
      'reticulum-discussion-composer--corners'
    );
    expect(composer.props.compactActions).toBeUndefined();
    expect(screen.queryByTestId('composer-corner-actions')).toBeNull();
    expect(expiry.props.segmented).toBe(true);
    expect(expiry.props.corner).toBeUndefined();
    expect(sendButton()).toHaveTextContent('Send');
    expect(
      screen.queryByRole('button', { name: 'Discard message' })
    ).toBeNull();
  });

  it('still keeps focus inside the dialog', async () => {
    await renderDialog({ log: [] });
    const outside = document.createElement('input');
    document.body.append(outside);
    try {
      act(() => outside.focus());
      await new Promise((resolve) => setTimeout(resolve, 80));
      expect(document.activeElement).not.toBe(outside);
    } finally {
      outside.remove();
    }
  });
});

// A reply sealed with the admin key (in a channel only admins read, or under
// an admins-only message) says so in the reply box, as the chat's composer
// does: the placeholder everywhere, and the "Admins only" chip beside the
// send controls off phones.
describe('ReticulumDiscussionDialog admins-only replies', () => {
  const originalMatchMedia = window.matchMedia;

  afterEach(() => {
    window.matchMedia = originalMatchMedia;
    composer.editor = null;
    composer.props = null;
  });

  it.each([true, false])(
    'says a reply goes to the admins (phone: %s)',
    async (phone) => {
      setPhone(phone);
      await renderDialog({ adminsOnly: true, log: [] });
      expect(composer.props.placeholder).toBe(
        'Message the admins (only admins will see it)'
      );
      expect(screen.queryAllByTestId('admins-only-badge')).toHaveLength(
        phone ? 0 : 1
      );
    }
  );

  it('keeps the usual placeholder for a reply everyone reads', async () => {
    setPhone(false);
    await renderDialog({ log: [] });
    expect(composer.props.placeholder).toBe('Reply to discussion...');
    expect(screen.queryByTestId('admins-only-badge')).toBeNull();
  });
});
