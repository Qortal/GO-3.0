import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n/i18n';
import { MAX_SIZE_MESSAGE } from '../../constants/constants';
import { isEmptyChatHtml } from '../../utils/chatPersistence';
import { buildChatGroupPartPayload, createSplitPartSender } from './ChatGroup';
import componentSource from './ChatGroup.tsx?raw';
import { groupSendingPlace, importChatFile } from './files/sendChatFile';
import {
  finishWaitingFiles,
  handOverWaitingFiles,
  leftOutText,
  markNotSent,
  mediaOf,
  newWaitingFile,
  pickWaitingFiles,
  storedFilesOf,
  type WaitingChatFile,
} from './files/waitingFiles';
import { groupEnvelopeScopeOf } from './groupE2eScope';
import { discussionAnswerScope } from './reticulumDiscussionRoot';

vi.mock('./reticulumImagePreparation', () => ({
  compressReticulumImageFile: async (file: File) => file,
  convertReticulumGifFile: async () => null,
  isReticulumGifFile: async () => false,
}));
vi.mock('./files/chatFileLook', () => ({
  isMovingPicture: async () => false,
  LARGEST_WITHOUT_SMALL: 150_000,
  makeChatFileLook: async () => ({}),
}));

// ChatGroup's own functions for files, lifted out of the component with the TS
// AST (as ChatGroup.e2eSend.test.ts does). On Android a picked file has no
// path until it is copied to one, so nothing may refuse it before that.
const source = ts.createSourceFile(
  'ChatGroup.tsx',
  componentSource,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX
);

/** The value of `const name = ...`. */
const initializerOf = (name: string) => {
  const found: ts.VariableDeclaration[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  expect(found).toHaveLength(1);
  return found[0].initializer as ts.Expression;
};
const evaluate = (node: ts.Node, scope: Record<string, unknown>) =>
  runInNewContext(
    ts.transpileModule(`(${node.getText(source)})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2020 },
    }).outputText,
    scope
  );

/** The function inside `const name = useCallback(fn, deps)`. */
const lift = (name: string, scope: Record<string, unknown>) =>
  evaluate((initializerOf(name) as ts.CallExpression).arguments[0], scope);

const pdf = new File(['%PDF'], 'paper.pdf', { type: 'application/pdf' });
const photo = new File(['jpeg'], 'photo.jpg', { type: 'image/jpeg' });
const film = new File(['film'], 'film.mp4', { type: 'video/mp4' });

/** What a state setter is told, applied to a list. */
const listState = () => {
  const list = { current: [] as WaitingChatFile[] };
  const set = vi.fn((next: any) => {
    list.current = typeof next === 'function' ? next(list.current) : next;
  });
  return { list, set };
};
const names = (files: WaitingChatFile[]) =>
  files.map((file) => file.source.name);

const stored = new Set<string>();
const held: string[] = [];
const importFile = vi.fn(async (payload: any): Promise<any> => {
  const fileHash = `hash-${payload.filePath ?? payload.fileName}`;
  stored.add(fileHash);
  return { manifest: { ...payload, fileHash }, success: true };
});

beforeEach(() => {
  vi.clearAllMocks();
  stored.clear();
  held.length = 0;
  (window as any).reticulumResources = {
    // What the phone has for a file that was just picked: no path.
    getPathForFile: () => '',
    getStatus: async (hash: string) => ({
      complete: stored.has(hash),
      success: true,
    }),
    hold: (hash: string) => {
      held.push(hash);
      return () => held.splice(held.indexOf(hash), 1);
    },
    importBase64: importFile,
    importFilePath: importFile,
    stageFileForPath: async (file: File) => `staged/${file.name}`,
  };
});
afterEach(() => {
  delete (window as any).reticulumResources;
});

const setupPicking = (more: Record<string, unknown> = {}) => {
  const channel = listState();
  const conversation = listState();
  const setInfoSnack = vi.fn();
  const scope: Record<string, unknown> = {
    Boolean,
    chatImagesToSave: [],
    fileToBase64: vi.fn(async () => 'base64'),
    insertImage: vi.fn(),
    isDeleteImage: false,
    leftOutText,
    messageHasImage: () => false,
    onEditMessage: null,
    pendingLibraryGifRef: { current: null },
    pendingReticulumFilesRef: channel.list,
    pickWaitingFiles,
    reticulumChatEnabled: true,
    reticulumDiscussionFiles: conversation.list.current,
    setInfoSnack,
    setOpenSnack: vi.fn(),
    // The ref is set too: applied twice it would hold them twice.
    setPendingReticulumFiles: vi.fn(),
    setReticulumDiscussionFiles: conversation.set,
    stripImageFileMetadata: async (file: File) => file,
    t: i18n.t,
    ...more,
  };
  scope.showLeftOut = lift('showLeftOut', scope);
  return {
    channel: channel.list,
    conversation: conversation.list,
    insertFiles: lift('insertFiles', scope) as (files: File[]) => Promise<void>,
    insertThreadFiles: lift('insertReticulumDiscussionFiles', scope) as (
      files: File[]
    ) => void,
    scope,
    setInfoSnack,
  };
};
const said = ({ setInfoSnack }: { setInfoSnack: ReturnType<typeof vi.fn> }) =>
  setInfoSnack.mock.calls.map(([snack]) => snack.message);

describe('files picked in a group', () => {
  it('wait in the channel, all of them, one after the other', async () => {
    const chat = setupPicking();
    await chat.insertFiles([pdf, photo]);
    await chat.insertFiles([film]);
    expect(names(chat.channel.current)).toEqual([
      'paper.pdf',
      'photo.jpg',
      'film.mp4',
    ]);
    expect(chat.channel.current.map(({ isImage }) => isImage)).toEqual([
      false,
      true,
      false,
    ]);
    expect(await chat.channel.current[0].content).toMatchObject({
      filePath: 'staged/paper.pdf',
    });
    expect(said(chat)).toEqual([]);
  });

  it('wait in a conversation window too', () => {
    const chat = setupPicking();
    chat.insertThreadFiles([photo, pdf]);
    expect(names(chat.conversation.current)).toEqual([
      'photo.jpg',
      'paper.pdf',
    ]);
    expect(chat.channel.current).toEqual([]);
  });

  it('are refused beside a GIF', async () => {
    const chat = setupPicking({ pendingLibraryGifRef: { current: {} } });
    await chat.insertFiles([photo]);
    expect(chat.channel.current).toEqual([]);
    expect(said(chat)).toEqual(['This message already has an image']);
  });

  it('are one picture for an edit, and nothing else', async () => {
    const edit = setupPicking({ onEditMessage: { signature: 'old' } });
    await edit.insertFiles([pdf]);
    expect(edit.channel.current).toEqual([]);
    await edit.insertFiles([photo, photo]);
    expect(names(edit.channel.current)).toEqual(['photo.jpg']);
    await edit.insertFiles([photo]);
    expect(names(edit.channel.current)).toEqual(['photo.jpg']);
    expect(said(edit)).toEqual([
      'Only a picture can be added to a message that was sent. Send other files as a new message.',
      'This message already has an image',
    ]);
    const withPicture = setupPicking({
      messageHasImage: () => true,
      onEditMessage: { signature: 'old' },
    });
    await withPicture.insertFiles([photo]);
    expect(withPicture.channel.current).toEqual([]);
  });

  it('say so, in the reader’s language, when one can not be read', async () => {
    Object.assign((window as any).reticulumResources, {
      stageFileForPath: async () => '',
    });
    const chat = setupPicking();
    await chat.insertFiles([pdf]);
    const [file] = chat.channel.current;
    await vi.waitFor(() => expect(file.status.state).toBe('failed'));
    expect(file.status.error).toBe(
      i18n.t('group:dm.file_source_not_streamable')
    );
  });

  it('go as one image where the group has no Q-Chat', async () => {
    const chat = setupPicking({ reticulumChatEnabled: false });
    await chat.insertFiles([photo, photo]);
    expect(chat.scope.insertImage).toHaveBeenCalledExactlyOnceWith('base64');
    await chat.insertFiles([pdf]);
    expect(chat.channel.current).toEqual([]);
    expect(said(chat)).toHaveLength(1);
  });
});

const waitingFor = (file: File) =>
  newWaitingFile(file, { isImage: file.type.startsWith('image/') });

const text = (value: string) => ({
  content: [{ content: [{ text: value, type: 'text' }], type: 'paragraph' }],
  type: 'doc',
});

/** `sendMessage` as the component has it, for one message in #general. */
const setupSending = (
  files: WaitingChatFile[],
  { html = '<p>Look</p>', ...more }: { html?: string; [name: string]: any } = {}
) => {
  const pending = listState();
  pending.list.current = files;
  const addToQueue = vi.fn();
  const published: any[] = [];
  const scope: Record<string, unknown> = {
    addToQueue,
    balance: 1,
    Boolean,
    buildChatGroupPartPayload,
    buildReticulumMessageExpiryPayload: () => ({ expiryDurationMs: 60_000 }),
    canWriteSelectedReticulumChannel: true,
    chatImagesToSave: [],
    clearChatDraft: vi.fn(),
    composerDraftKey: 'group:7:general',
    composerKeyRef: { current: 'group:7:general' },
    console: { error: vi.fn() },
    createSplitPartSender,
    Date,
    editorRef: {
      current: {
        getHTML: () => html,
        getJSON: () => text('Look'),
        schema: null,
      },
    },
    dropFiles: (gone: WaitingChatFile[]) => {
      pending.set((files) => files.filter((file) => !gone.includes(file)));
    },
    emptyComposer: vi.fn(),
    executeEvent: vi.fn(),
    finishWaitingFiles,
    giveWordsBack: vi.fn(),
    groupEnvelopeScopeOf,
    groupSendingPlace,
    handOverWaitingFiles,
    importChatFile,
    isDeleteImage: false,
    isPrivate: false,
    isSending: false,
    isSendingRef: { current: false },
    JSON,
    jsonPayloadSize: () => 10,
    lastSentFingerprintRef: { current: null },
    markNotSent,
    Math,
    MAX_SIZE_MESSAGE,
    measureChatGroupComposer: async ({ doc }: any) => ({
      parts: [doc],
      size: 10,
    }),
    mediaOf,
    messageHasImage: () => false,
    MIN_REQUIRED_QORTS: 4,
    myAddress: 'Qme',
    myName: 'me',
    normalizeExactReticulumMentions: () => ({ changed: false }),
    onEditMessage: null,
    parkedComposerAttachmentsRef: { current: new Map() },
    pauseAllQueues: vi.fn(),
    pendingLibraryGif: null,
    pendingReticulumFiles: files,
    preferredReticulumMessageExpiryDurationMs: () => null,
    Promise,
    publishReticulumGroupChatEvent: async (event: any) => {
      published.push(event);
      return { success: true };
    },
    replyMessage: { signature: 'asked' },
    resolveMentionedAddresses: () => [],
    resolveMentionTargets: () => [],
    resumeAllQueues: vi.fn(),
    reticulumChatEnabled: true,
    reticulumChatQueueId: '7:general',
    reticulumComposerBlockedText: () => '',
    reticulumMentionSuggestions: [],
    reticulumMessageExpiryDurationMs: null,
    selectedGroup: 7,
    selectedReticulumChannelExpiryDurationMs: null,
    selectedReticulumChannelId: 'general',
    setChatImagesToSave: vi.fn(),
    setFormattingTrayResetKey: vi.fn(),
    setInfoSnack: vi.fn(),
    setIsDeleteImage: vi.fn(),
    setIsPreparingSend: vi.fn(),
    setIsSending: vi.fn(),
    setOnEditMessage: vi.fn(),
    setOpenSnack: vi.fn(),
    setPendingLibraryGif: vi.fn(),
    setPendingReticulumFiles: pending.set,
    setReplyMessage: vi.fn(),
    setReticulumMessageExpiryDurationMs: vi.fn(),
    setTimeout,
    shouldBlockChatForLowBalance: () => false,
    stopReticulumTyping: vi.fn(),
    storedFilesOf,
    String,
    t: i18n.t,
    uid: { rnd: vi.fn(() => `id-${Math.random()}`) },
    ...more,
  };
  return {
    addToQueue,
    pending: pending.list,
    published,
    scope,
    send: evaluate(initializerOf('sendMessage'), scope) as () => Promise<void>,
  };
};
const rowsOf = ({ addToQueue }: { addToQueue: ReturnType<typeof vi.fn> }) =>
  addToQueue.mock.calls.map(([, row]) => row);

describe('a message with several files', () => {
  it('goes as one message for each, the text with the first', async () => {
    const files = [photo, pdf, film].map(waitingFor);
    const chat = setupSending(files);
    await chat.send();

    const rows = rowsOf(chat);
    expect(rows.map(({ message }) => message.text)).toEqual([
      '<p>Look</p>',
      null,
      null,
    ]);
    expect(rows.map(({ storedFiles }) => storedFiles)).toEqual([
      ['hash-picture.jpg'],
      ['hash-staged/paper.pdf'],
      ['hash-staged/film.mp4'],
    ]);
    // Sent again, or thrown away, each by itself.
    expect(rows.map(({ splitId }) => splitId)).toEqual(
      Array(3).fill(undefined)
    );

    for (const [send] of chat.addToQueue.mock.calls) await send();
    const payloads = chat.published.map(({ payload }) => JSON.parse(payload));
    expect(payloads.map(({ images }) => images.length)).toEqual([1, 0, 0]);
    expect(
      payloads.map(({ attachments }) => (attachments ?? []).length)
    ).toEqual([0, 1, 1]);
    expect(payloads.map(({ messageText }) => messageText)).toEqual([
      text('Look'),
      '<p></p>',
      '<p></p>',
    ]);
    // Only the first is the reply.
    expect(chat.published.map(({ replyToEventId }) => replyToEventId)).toEqual([
      'asked',
      undefined,
      undefined,
    ]);
    expect(payloads.map(({ repliedTo }) => repliedTo)).toEqual([
      'asked',
      undefined,
      undefined,
    ]);
    // The pictures and videos stand together, the PDF does not.
    const [first, second, third] = payloads.map(
      ({ attachments, images }) =>
        (images[0] ?? attachments[0]).metadata.together
    );
    expect(first).toMatchObject({ place: 0 });
    expect(second).toBeUndefined();
    expect(third).toEqual({ id: first.id, place: 1 });
    expect(chat.pending.current).toEqual([]);
    expect(held).toEqual([]);
  });

  it('keeps the parts of a long text together, and its files apart', async () => {
    const chat = setupSending([photo, pdf].map(waitingFor), {
      buildChatGroupMessageParts: ({ parts }: { parts: object[] }) =>
        parts.map((message) => ({ html: '<p>Look</p>', message })),
      measureChatGroupComposer: async () => ({
        parts: [text('Look'), text('and read')],
        size: 10,
      }),
    });
    await chat.send();

    const rows = rowsOf(chat);
    expect(rows.map(({ storedFiles }) => storedFiles)).toEqual([
      ['hash-picture.jpg'],
      ['hash-staged/paper.pdf'],
      [],
    ]);
    const [first, file, rest] = rows.map(({ splitId }) => splitId);
    expect(first).toBeTruthy();
    expect(rest).toBe(first);
    expect(file).toBeUndefined();
  });

  it('goes on with the others when one is refused for good', async () => {
    const chat = setupSending([photo, pdf, film].map(waitingFor), {
      publishReticulumGroupChatEvent: async (event: any) => {
        if (JSON.parse(event.payload).images.length) throw new Error('Refused');
        chat.published.push(event);
        return { success: true };
      },
    });
    await chat.send();
    const results = [];
    for (const [send] of chat.addToQueue.mock.calls) {
      results.push(await send().catch(({ message }: Error) => message));
    }
    expect(results[0]).toBe('Refused');
    expect(chat.published).toHaveLength(2);
  });

  it('frees the box before its files are handed over', async () => {
    const chat = setupSending([photo, pdf].map(waitingFor));
    const wasFree: boolean[] = [];
    const answer = importFile.getMockImplementation()!;
    importFile.mockImplementation(async (input) => {
      wasFree.push(
        vi.mocked(chat.scope.emptyComposer as any).mock.calls.length === 1 &&
          vi.mocked(chat.scope.resumeAllQueues as any).mock.calls.length === 1
      );
      return answer(input);
    });
    await chat.send();
    importFile.mockImplementation(answer);
    expect(wasFree).toEqual([true, true]);
    // What is written there since is not cleared.
    expect(chat.scope.emptyComposer).toHaveBeenCalledTimes(1);
    expect(chat.scope.giveWordsBack).not.toHaveBeenCalled();
    expect(chat.pending.current).toEqual([]);
  });

  it('keeps a file that was picked while it was sent', async () => {
    const files = [photo, pdf].map(waitingFor);
    const later = waitingFor(film);
    const chat = setupSending(files);
    chat.pending.current = [...files, later];
    await chat.send();
    expect(chat.pending.current).toEqual([later]);

    // The same when another channel was opened meanwhile.
    const more = [photo, pdf].map(waitingFor);
    const parked = new Map([
      ['group:7:general', { files: [...more, later], gif: null }],
    ]);
    const left = setupSending(more, {
      composerKeyRef: { current: 'group:7:other' },
      parkedComposerAttachmentsRef: { current: parked },
    });
    await left.send();
    expect(rowsOf(left)).toHaveLength(2);
    expect(parked.get('group:7:general')?.files).toEqual([later]);
    expect(left.scope.emptyComposer).not.toHaveBeenCalled();
  });

  it('sends nothing when one can not go, and keeps them all', async () => {
    const files = [photo, pdf, film].map(waitingFor);
    const chat = setupSending(files);
    importFile
      .mockImplementationOnce(importFile.getMockImplementation()!)
      .mockResolvedValueOnce({ error: 'Disk full', success: false });
    await chat.send();
    expect(chat.addToQueue).not.toHaveBeenCalled();
    expect(chat.scope.giveWordsBack).toHaveBeenCalledExactlyOnceWith({
      expiryDurationMs: null,
      html: '<p>Look</p>',
      key: 'group:7:general',
      reply: { signature: 'asked' },
    });
    expect(names(chat.pending.current)).toHaveLength(3);
    expect(files.map(({ status }) => status.state)).toEqual([
      'ready',
      'failed',
      'ready',
    ]);
    expect(chat.scope.setInfoSnack).toHaveBeenCalledWith({
      message: 'Disk full',
      type: 'error',
    });

    await chat.send();
    expect(rowsOf(chat)).toHaveLength(3);
  });

  it('says that none went when it stops after that', async () => {
    const files = [photo, pdf].map(waitingFor);
    const chat = setupSending(files, {
      buildChatGroupPartPayload: () => {
        throw new Error('No key');
      },
    });
    await chat.send();
    expect(files.map(({ status }) => status)).toMatchObject(
      Array(2).fill({ error: 'Not sent', state: 'failed', wasSent: true })
    );
    // Still kept, so that sending again needs no reading again.
    expect(held).toHaveLength(2);
  });

  it('is no message once the last file is taken out', async () => {
    const files = [waitingFor(pdf)];
    const chat = setupSending(files, { html: '<p></p>' });
    importFile.mockImplementationOnce(async () => {
      files[0].isTakenOut = true;
      return { manifest: { fileHash: 'h' }, success: true };
    });
    await chat.send();
    expect(chat.addToQueue).not.toHaveBeenCalled();
    expect(chat.scope.setIsSending).toHaveBeenLastCalledWith(false);
  });
});

describe('a message whose files can not go', () => {
  const words = {
    expiryDurationMs: 60_000,
    html: '<p>look</p>',
    key: 'group:7:general',
    reply: { signature: 'asked' },
  };
  const setup = (html: string, more: Record<string, unknown> = {}) => {
    const drafts = new Map([[words.key, html]]);
    let shown = html;
    const setReplyMessage = vi.fn((next: any) => next(null));
    const scope: Record<string, unknown> = {
      composerHasSendableText: (text: string) => Boolean(text),
      composerKeyRef: { current: words.key },
      editorRef: {
        current: {
          commands: {
            insertContentAt: (_place: number, added: string) => {
              shown = added + shown;
            },
            setContent: (next: string) => {
              shown = next;
            },
          },
          getText: () => shown.replace(/<[^>]*>/g, ''),
        },
      },
      getChatDraft: (_account: string, key: string) => drafts.get(key) ?? '',
      isEmptyChatHtml,
      measureComposerRef: { current: vi.fn() },
      myAddress: 'Qme',
      onEditMessageRef: { current: null },
      saveDraftRef: { current: { flush: vi.fn() } },
      setChatDraft: (_account: string, key: string, next: string) =>
        drafts.set(key, next),
      setComposerHasText: vi.fn(),
      setReplyMessage,
      setReticulumMessageExpiryDurationMs: vi.fn(),
      ...more,
    };
    evaluate(initializerOf('giveWordsBack'), scope)(words);
    return { draft: drafts.get(words.key), setReplyMessage, shown };
  };

  it('has them in the box again, ahead of what was written since', () => {
    expect(setup('<p></p>').shown).toBe('<p>look</p>');
    const { setReplyMessage, shown } = setup('<p>and this</p>');
    expect(shown).toBe('<p>look</p><p>and this</p>');
    expect(setReplyMessage).toHaveReturnedWith(words.reply);
  });

  it('has them in its draft when another channel or an edit is in the box', () => {
    const joined = '<p>look</p><p>and this</p>';
    for (const more of [
      { composerKeyRef: { current: 'group:7:other' } },
      { onEditMessageRef: { current: { signature: 'old' } } },
    ]) {
      const { draft, setReplyMessage, shown } = setup('<p>and this</p>', more);
      expect(draft).toBe(joined);
      expect(shown).toBe('<p>and this</p>');
      expect(setReplyMessage).not.toHaveBeenCalled();
    }
  });
});

const setupAnswering = (
  files: WaitingChatFile[],
  publish: (event: any) => Promise<any>
) => {
  const waiting = listState();
  waiting.list.current = files;
  const scope: Record<string, unknown> = {
    buildReticulumMessageExpiryPayload: () => ({}),
    canWriteSelectedReticulumChannel: true,
    discussionAnswerScope,
    Error,
    finishWaitingFiles,
    groupEnvelopeScopeOf,
    groupSendingPlace,
    handOverWaitingFiles,
    isEmptyChatHtml,
    isSending: false,
    isSendingRef: { current: false },
    JSON,
    loadReticulumDiscussion: vi.fn(async () => undefined),
    markNotSent,
    MAX_SIZE_MESSAGE,
    mediaOf,
    myAddress: 'Qme',
    publishReticulumGroupChatEvent: publish,
    resolveMentionedAddresses: () => [],
    resolveMentionTargets: () => [],
    reticulumDiscussionFiles: files,
    reticulumDiscussionRootId: 'root',
    reticulumDiscussionThreadScope: 'a',
    selectedGroup: 7,
    selectedReticulumChannelExpiryDurationMs: null,
    setInfoSnack: vi.fn(),
    setIsSending: vi.fn(),
    setOpenSnack: vi.fn(),
    setReticulumDiscussionFiles: waiting.set,
    stopReticulumTyping: vi.fn(),
    t: i18n.t,
    TextEncoder,
    uid: { rnd: () => 'id' },
  };
  return {
    answer: lift('sendReticulumDiscussionReply', scope) as (
      draft: object
    ) => Promise<boolean>,
    scope,
    waiting: waiting.list,
  };
};
const draft = { htmlContent: '<p>Look</p>', messageText: text('Look') };

describe('an answer with several files', () => {
  it('is one answer for each, the text with the first', async () => {
    const publish = vi.fn(async (_event: any) => ({ success: true }));
    const window = setupAnswering([photo, film].map(waitingFor), publish);
    expect(await window.answer(draft)).toBe(true);
    const events = publish.mock.calls.map(([event]) => event);
    expect(
      events.map(({ replyToEventId, targetScope }) => [
        replyToEventId,
        targetScope,
      ])
    ).toEqual([
      ['root', 'a'],
      ['root', 'a'],
    ]);
    const payloads = events.map(({ payload }) => JSON.parse(payload));
    expect(payloads[0].messageText).toEqual(text('Look'));
    expect(payloads[1].messageText).toEqual({
      content: [{ type: 'paragraph' }],
      type: 'doc',
    });
    expect(payloads[1].attachments[0].metadata.together).toEqual({
      id: payloads[0].images[0].metadata.together.id,
      place: 1,
    });
    expect(window.waiting.current).toEqual([]);
    expect(held).toEqual([]);
  });

  it('is an answer to the chosen message with each, so that they stay one album', async () => {
    const publish = vi.fn(async (_event: any) => ({ success: true }));
    const window = setupAnswering([photo, film].map(waitingFor), publish);
    const chosen = { signature: 'chosen' };
    await window.answer({ ...draft, answers: chosen, replyTo: chosen });
    const events = publish.mock.calls.map(([event]) => event);
    expect(events.map(({ replyToEventId }) => replyToEventId)).toEqual([
      'chosen',
      'chosen',
    ]);
    expect(events.map(({ payload }) => JSON.parse(payload).repliedTo)).toEqual([
      'chosen',
      'chosen',
    ]);
    expect(events.map(({ targetScope }) => targetScope)).toEqual(['a', 'a']);
  });

  it('keeps what did not go, but not the text that did', async () => {
    const publish = vi
      .fn(async (_event: any): Promise<any> => ({ success: true }))
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce({ error: 'Nobody there', success: false });
    const files = [photo, film].map(waitingFor);
    const window = setupAnswering(files, publish);
    // The text went: the window clears it.
    expect(await window.answer(draft)).toBe(true);
    expect(window.waiting.current).toEqual([files[1]]);
    expect(files[1].status).toMatchObject({ state: 'failed', wasSent: true });
    expect(window.scope.setInfoSnack).toHaveBeenCalledWith({
      message: 'Nobody there',
      type: 'error',
    });
  });

  it('is not sent at all when a file can not go', async () => {
    const publish = vi.fn(async (_event: any) => ({ success: true }));
    const files = [photo, film].map(waitingFor);
    const window = setupAnswering(files, publish);
    importFile.mockResolvedValueOnce({ error: 'Disk full', success: false });
    expect(await window.answer(draft)).toBe(false);
    expect(publish).not.toHaveBeenCalled();
    expect(window.waiting.current).toEqual(files);
  });
});
