import { ThemeProvider } from '@mui/material/styles';
import {
  act,
  cleanup,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { Activity } from 'react';
import {
  afterAll,
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import '../../i18n/i18n';
import { forgetUnsentDirectMessages } from '../../messaging/unsentDirectMessages';
import { resetChatWarmCacheForTests } from '../../reticulumChat/chatWarmCache';
import { darkTheme } from '../../styles/theme-dark';
import {
  directDraftKey,
  getChatDraft,
  setChatDraft,
} from '../../utils/chatPersistence';
import { ChatDirect } from './ChatDirect';

// What the direct message composer holds, with the real TipTap editor: it is
// there again after Home or Apps, after an edit, and when a send fails.

// A slow computer takes its time to sign and to draw.
configure({ asyncUtilTimeout: 10_000 });
vi.setConfig({ testTimeout: 30_000 });

const captured = vi.hoisted(() => ({
  editor: null as any,
  list: {} as any,
  tiptap: {} as any,
}));

function none() {
  return null;
}

vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://127.0.0.1:12391',
  getBaseApiReactSocket: () => 'ws://127.0.0.1:12391',
  pauseAllQueues: vi.fn(),
  resumeAllQueues: vi.fn(),
}));
vi.mock('../../background/background.ts', () => ({
  getPublicKey: vi.fn(async () => 'public-key'),
}));
vi.mock('../Group/Group', () => ({ getNameInfo: vi.fn(async () => '') }));
vi.mock('../Group/groupApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../Group/groupApi')>()),
  getPrimaryNamesForAddresses: vi.fn(async () => ({})),
}));
vi.mock('../../messaging/MessageQueueContext.tsx', () => ({
  useMessageQueue: () => ({
    queueChats: {},
    addToQueue: vi.fn(),
    processWithNewMessages: vi.fn(),
  }),
}));
vi.mock('../../context/VoiceCallContext', () => ({
  useVoiceCallContext: () => ({
    callState: 'idle',
    activeCallChatId: null,
    initiateCall: vi.fn(),
    hangUp: vi.fn(),
  }),
}));
vi.mock('../../contexts/CallSwitchGuardContext', () => ({
  useCallSwitchGuard: () => ({ confirmCallSwitch: vi.fn(async () => true) }),
}));
vi.mock('../../hooks/usePresence', () => ({ useIsOnline: () => false }));
vi.mock('../../hooks/useNameSearch', () => ({
  useNameSearch: () => ({ results: [], isLoading: false }),
}));
vi.mock('./ChatList', () => ({
  ChatList: (props: any) => {
    captured.list = props;
    return null;
  },
}));
vi.mock('./TipTap', async (importOriginal) => {
  const original = await importOriginal<typeof import('./TipTap')>();
  const Composer = original.default as any;
  return {
    ...original,
    default: (props: any) => {
      captured.tiptap = props;
      return (
        <Composer
          {...props}
          setEditorRef={(editor: unknown) => {
            captured.editor = editor;
            props.setEditorRef(editor);
          }}
        />
      );
    },
  };
});
vi.mock('./SpellCheckContextMenu', () => ({
  SpellCheckContextMenu: ({ children }: any) => children,
}));
vi.mock('./MessageItem', () => ({ ReplyPreview: none }));
vi.mock('./ComposerReplyPreview', () => ({
  ComposerReplyPreview: ({ message }: any) => (
    <div data-testid="reply">{message.signature}</div>
  ),
}));
vi.mock('./ComposerEditBanner', () => ({
  ComposerEditBanner: ({ onCancel }: any) => (
    <button data-testid="edit" onClick={onCancel} />
  ),
}));
vi.mock('../ReactionPicker', () => ({ ReactionPicker: none }));
vi.mock('./ReticulumMessageExpiryButton', () => ({
  ReticulumMessageExpiryButton: none,
}));
vi.mock('./MessageSizeLimitLip', () => ({ MessageSizeLimitLip: none }));
vi.mock('../Snackbar/LoadingSnackbar', () => ({ LoadingSnackbar: none }));
vi.mock('../Snackbar/Snackbar', () => ({
  CustomizedSnackbars: ({ info, open }: any) =>
    open ? <div data-testid="snack">{info?.message}</div> : null,
}));

const ME = 'QaU2XUB6iMgM9YUJnYRkxwVKJd322hJh91';
const PEER = 'QeLB8NZBjQkWYkRdw3renvRgB63DWR9E5E';
const OTHER = 'QQ5wTU5WP1fFb8a4fdXqpoBA2BhsTnysSk';

const publishDirectEvent = vi.fn();
const importBase64 = vi.fn();
const importFilePath = vi.fn();
/** The engine's stored copies, and those it was asked to keep. */
const stored = new Set<string>();
const held: string[] = [];
const stageFileForPath = vi.fn();
const directHandlers = new Set<(payload: { event: unknown }) => void>();
const unsubscribe = () => () => undefined;
const originalImage = globalThis.Image;
const originalMatchMedia = window.matchMedia;

beforeEach(() => {
  resetChatWarmCacheForTests();
  localStorage.clear();
  directHandlers.clear();
  publishDirectEvent.mockReset().mockResolvedValue({ success: true });
  stored.clear();
  held.length = 0;
  const store = (fileHash: string) => async (payload: any) => {
    stored.add(fileHash);
    const { metadata, ownerId } = payload;
    return { success: true, manifest: { fileHash, metadata, ownerId } };
  };
  importBase64.mockReset().mockImplementation(store('photo-hash'));
  importFilePath
    .mockReset()
    .mockImplementation((payload: any) =>
      store(payload.fileName === 'paper.pdf' ? 'file-hash' : payload.fileName)(
        payload
      )
    );
  stageFileForPath
    .mockReset()
    .mockImplementation(async (file: File) => `mobile-file://1/${file.name}`);
  captured.editor = null;
  window.matchMedia = ((query: string) => ({
    // A phone held upright.
    matches: query.includes('max-width'),
    media: query,
    addEventListener: vi.fn(),
    removeEventListener: vi.fn(),
    addListener: vi.fn(),
    removeListener: vi.fn(),
  })) as any;
  // The test page measures no text, which the editor scrolls to.
  Object.assign(Range.prototype, {
    getBoundingClientRect: () => ({ bottom: 0, left: 0, right: 0, top: 0 }),
    getClientRects: () => [],
  });
  (globalThis as any).Image = class {
    naturalWidth = 4;
    naturalHeight = 3;
    onload: null | (() => void) = null;
    set src(_value: string) {
      queueMicrotask(() => this.onload?.());
    }
  };
  (window as any).reticulumResources = {
    getPathForFile: () => '',
    getStatus: async (fileHash: string) => ({
      success: true,
      complete: stored.has(fileHash),
    }),
    hold: (fileHash: string) => {
      held.push(fileHash);
      return () => held.splice(held.indexOf(fileHash), 1);
    },
    importBase64,
    importFilePath,
    stageFileForPath,
  };
  (window as any).reticulumChat = {
    isEnabled: vi.fn(async () => true),
    getDirectHistory: vi.fn(async () => []),
    getDirectCallHistory: vi.fn(async () => []),
    markDirectRead: vi.fn(),
    publishDirectEvent,
    dismissNotifications: vi.fn(),
    onDirectEvent: vi.fn((handler: (payload: { event: unknown }) => void) => {
      directHandlers.add(handler);
      return () => directHandlers.delete(handler);
    }),
    onDirectTyping: vi.fn(unsubscribe),
    onDirectSummaryChanged: vi.fn(unsubscribe),
    onSilenceChanged: vi.fn(unsubscribe),
    onDirectCallHistory: vi.fn(unsubscribe),
    getSilence: vi.fn(async () => null),
    getDirectExpiryPreference: vi.fn(async () => null),
    setActiveDirectChat: vi.fn(),
    sendDirectTyping: vi.fn(async () => ({ success: true })),
    getDirectAuthorStreamId: vi.fn(async () => 'a'.repeat(32)),
  };
  (window as any).sendMessage = vi.fn(async (type: string) =>
    type === 'signReticulumChatEvent'
      ? {
          authorAddress: ME,
          authorPublicKey: `public-key-${ME}`,
          signature: 'signature',
        }
      : {}
  );
});

// ChatDirect scrolls down 150 ms after a send. Without this wait the last test
// ends first, and the timer finds no page any more.
afterAll(() => new Promise((resolve) => setTimeout(resolve, 200)));

afterEach(() => {
  cleanup();
  forgetUnsentDirectMessages();
  globalThis.Image = originalImage;
  window.matchMedia = originalMatchMedia;
  delete (window as any).reticulumChat;
  delete (window as any).reticulumResources;
  delete (window as any).sendMessage;
});

const REFUSED = { success: false, error: 'could not be sent' };
/** A send that fails only when told to. */
const slowFailure = () => {
  let fail!: () => void;
  publishDirectEvent.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        fail = () => resolve(REFUSED);
      })
  );
  return async () => {
    await waitFor(() => expect(fail).toBeDefined());
    await act(async () => {
      fail();
      await new Promise((done) => setTimeout(done, 10));
    });
  };
};
const sent = () =>
  publishDirectEvent.mock.calls.map(([event]) => ({
    ...event,
    payload: JSON.parse(event.payload),
  }));

/** The phone's Chat section, with this DM open in it, or parked. */
const chat = (address = PEER, shown = true) => (
  <ThemeProvider theme={darkTheme}>
    <Activity mode={shown ? 'visible' : 'hidden'}>
      <ChatDirect
        {...({
          close: vi.fn(),
          getTimestampEnterChat: vi.fn(),
          isActive: true,
          isNewChat: false,
          myAddress: ME,
          reticulumChatEnabled: true,
          selectedDirect: { address, name: '' },
          setMobileViewModeKeepOpen: vi.fn(),
          setNewChat: vi.fn(),
          setSelectedDirect: vi.fn(),
        } as any)}
      />
    </Activity>
  </ThemeProvider>
);

const settle = (ms = 30) =>
  act(async () => {
    await new Promise((done) => setTimeout(done, ms));
  });

const open = async (address = PEER) => {
  const view = render(chat(address));
  await waitFor(() => expect(captured.editor?.isDestroyed).toBe(false));
  // Reticulum answers that it is on; the stored draft goes in.
  await settle(60);
  return view;
};

const type = (text: string) =>
  act(() => {
    captured.editor.commands.insertContent(text);
  });
const text = () => captured.editor.getText();
const draftOf = (address = PEER) => getChatDraft(ME, directDraftKey(address));
const send = () =>
  act(async () => {
    await captured.tiptap.onEnter();
  });

const mine = (signature: string, html: string) => ({
  decryptedData: {},
  sender: ME,
  signature,
  text: html,
});
/** Edit from a message's menu; its text lands a beat later. */
const edit = async (signature = 'old-message', html = '<p>old words</p>') => {
  act(() => captured.list.onEdit(mine(signature, html)));
  await settle(300);
};

const photo = () => new File(['pixels'], 'pic.gif', { type: 'image/gif' });
const pdf = () => new File(['%PDF'], 'paper.pdf', { type: 'application/pdf' });
const film = () => new File(['film'], 'film.mp4', { type: 'video/mp4' });
const attach = (...files: File[]) =>
  act(async () => {
    await captured.tiptap.insertFiles(files);
  });
/** The files that wait above the text, by name. */
const waitingNames = () =>
  screen.queryAllByRole('listitem').map((tile) => tile.title);
const preview = () =>
  document
    .querySelector('[data-waiting-file]')
    ?.getAttribute('data-waiting-file');

describe('a DM parked while You look at Home or Apps', () => {
  it('has its text again, and typing on does not lose it', async () => {
    const view = await open();
    type('a long message');
    const before = captured.editor;
    view.rerender(chat(PEER, false));
    await settle();
    expect(before.isDestroyed).toBe(true);
    expect(draftOf()).toBe('<p>a long message</p>');

    view.rerender(chat(PEER, true));
    await waitFor(() => expect(text()).toBe('a long message'));
    expect(captured.editor).not.toBe(before);
    act(() => {
      captured.editor.commands.focus('end');
      captured.editor.commands.insertContent('!');
    });
    await waitFor(() => expect(draftOf()).toBe('<p>a long message!</p>'));
  });

  it('keeps the photo that was picked', async () => {
    const view = await open();
    await attach(photo());
    const shown = preview();
    expect(shown).toBeTruthy();

    view.rerender(chat(PEER, false));
    await settle();
    view.rerender(chat(PEER, true));
    await settle();
    expect(preview()).toBe(shown);
  });

  it('stores the last keystrokes when the DM is closed at once', async () => {
    const view = await open();
    act(() => {
      captured.editor.commands.insertContent('one');
      captured.editor.commands.insertContent(' two');
    });
    view.unmount();
    expect(draftOf()).toBe('<p>one two</p>');
  });
});

describe('editing a direct message', () => {
  it('sets the files that wait aside until it is over', async () => {
    await open();
    await attach(pdf(), film());
    await edit();
    expect(waitingNames()).toEqual([]);
    // An edit takes one picture and nothing else.
    await attach(pdf());
    expect(waitingNames()).toEqual([]);
    await attach(photo(), photo());
    expect(waitingNames()).toEqual(['pic.gif']);
    await send();
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(1));
    expect(sent()[0]).toMatchObject({ eventType: 'edit' });
    expect(sent()[0].payload.otherData.attachments ?? []).toEqual([]);
    await waitFor(() =>
      expect(waitingNames()).toEqual(['paper.pdf', 'film.mp4'])
    );
  });

  it('leaves them with their DM when that is left halfway', async () => {
    const view = await open();
    await attach(pdf());
    await edit();
    await attach(photo());
    view.rerender(chat(OTHER));
    await settle();
    expect(waitingNames()).toEqual([]);
    view.rerender(chat(PEER));
    await waitFor(() => expect(waitingNames()).toEqual(['paper.pdf']));
  });

  it('never becomes the draft, also when the DM is left halfway', async () => {
    const view = await open();
    type('not sent yet');
    await edit();
    expect(text()).toBe('old words');
    type(' changed');
    await settle(450);
    expect(draftOf()).toBe('<p>not sent yet</p>');

    view.unmount();
    await open();
    expect(text()).toBe('not sent yet');
    expect(screen.queryByTestId('edit')).toBeNull();
  });

  it('gives the draft back when it is cancelled', async () => {
    await open();
    type('not sent yet');
    await edit();
    fireEvent.click(screen.getByTestId('edit'));
    expect(screen.queryByTestId('edit')).toBeNull();
    expect(text()).toBe('not sent yet');
    expect(draftOf()).toBe('<p>not sent yet</p>');
  });

  it('gives the draft back when a reply takes its place', async () => {
    await open();
    type('not sent yet');
    await edit();
    act(() => captured.list.onReply({ signature: 'question' }));
    expect(screen.getByTestId('reply')).toHaveTextContent('question');
    expect(text()).toBe('not sent yet');
  });

  it('gives the draft back once it is sent', async () => {
    await open();
    type('not sent yet');
    await edit();
    type(' changed');
    await send();
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(1));
    expect(publishDirectEvent.mock.calls[0][0]).toMatchObject({
      eventType: 'edit',
      targetEventId: 'old-message',
    });
    expect(screen.queryByTestId('edit')).toBeNull();
    expect(text()).toBe('not sent yet');
    expect(draftOf()).toBe('<p>not sent yet</p>');
  });

  it('ends when another DM is opened in its place', async () => {
    setChatDraft(ME, directDraftKey(OTHER), '<p>for the other</p>');
    const view = await open();
    await edit();
    view.rerender(chat(OTHER));
    await waitFor(() => expect(text()).toBe('for the other'));
    expect(screen.queryByTestId('edit')).toBeNull();
    expect(draftOf()).toBe('');
  });
});

describe('a direct message that could not be sent', () => {
  it('is in the box again, and can be sent at once', async () => {
    publishDirectEvent.mockResolvedValueOnce(REFUSED);
    await open();
    type('see  You soon');
    await send();
    await waitFor(() =>
      expect(screen.getByTestId('snack')).toHaveTextContent('could not be sent')
    );
    expect(text()).toBe('see  You soon');
    await waitFor(() => expect(draftOf()).toBe('<p>see  You soon</p>'));

    await send();
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(2));
    expect(sent().map((event) => event.payload.messageText)).toEqual([
      '<p>see  You soon</p>',
      '<p>see  You soon</p>',
    ]);
    await waitFor(() => expect(text()).toBe(''));
    expect(draftOf()).toBe('');
  });

  it('gives back the box at once, and goes before what was typed since', async () => {
    const fail = slowFailure();
    await open();
    type('first');
    await send();
    expect(text()).toBe('');
    type('sec');
    await fail();
    // Whoever is typing goes on where they were.
    type('ond');
    expect(captured.editor.getHTML()).toBe('<p>first</p><p>second</p>');
  });

  it('comes back with its reply and photo', async () => {
    const fail = slowFailure();
    await open();
    act(() => captured.list.onReply({ signature: 'question' }));
    await attach(photo());
    const shown = preview();
    type('look');
    await send();
    expect(screen.queryByTestId('reply')).toBeNull();
    expect(preview()).toBeUndefined();

    await fail();
    expect(text()).toBe('look');
    expect(screen.getByTestId('reply')).toHaveTextContent('question');
    expect(preview()).toBe(shown);
    expect(held).toEqual(['photo-hash']);

    await send();
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(2));
    const [first, second] = sent();
    expect(second.replyToEventId).toBe('question');
    expect(second.payload.otherData.images).toEqual([
      expect.objectContaining({ fileHash: 'photo-hash' }),
    ]);
    expect(second.eventId).not.toBe(first.eventId);
    // Sent now: the message keeps its photo, not this.
    await waitFor(() => expect(held).toEqual([]));
  });

  it('has its file kept until it is sent or thrown away', async () => {
    const fail = slowFailure();
    await open();
    await attach(photo());
    type('look');
    await send();
    await fail();
    expect(held).toEqual(['photo-hash']);
    publishDirectEvent.mockResolvedValueOnce(REFUSED);
    await send();
    await waitFor(() => expect(text()).toBe('look'));
    expect(held).toEqual(['photo-hash']);
    await send();
    await waitFor(() => expect(held).toEqual([]));

    publishDirectEvent.mockResolvedValueOnce(REFUSED);
    await attach(photo());
    type('and this');
    await send();
    await waitFor(() => expect(text()).toBe('and this'));
    expect(held).toEqual(['photo-hash']);
    fireEvent.click(screen.getByRole('button', { name: /discard message/i }));
    expect(held).toEqual([]);
  });

  it('never goes out with a file that is gone', async () => {
    publishDirectEvent.mockResolvedValueOnce(REFUSED);
    await open();
    await attach(photo());
    type('look');
    await send();
    await waitFor(() => expect(text()).toBe('look'));
    stored.clear();
    // A photo is stored again.
    await send();
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(2));
    expect(importBase64).toHaveBeenCalledTimes(2);
    expect(stored.has('photo-hash')).toBe(true);

    // This one can't be read again: the message stays, and says so.
    publishDirectEvent.mockResolvedValueOnce(REFUSED);
    await attach(pdf());
    type('read this');
    await send();
    await waitFor(() => expect(text()).toBe('read this'));
    stored.clear();
    stageFileForPath.mockRejectedValue(
      new DOMException('The file is gone', 'NotReadableError')
    );
    await send();
    await waitFor(() =>
      expect(screen.getByTestId('snack')).toHaveTextContent(
        'The attached file is no longer on this device'
      )
    );
    expect(publishDirectEvent).toHaveBeenCalledTimes(3);
    expect(text()).toBe('read this');
    expect(waitingNames()).toHaveLength(1);
  });

  it('comes back with a file that needn’t be read again', async () => {
    publishDirectEvent.mockResolvedValueOnce(REFUSED);
    await open();
    const attached = () =>
      waitFor(() => expect(waitingNames()).toHaveLength(1));
    await attach(pdf());
    await attached();
    await send();
    expect(waitingNames()).toEqual([]);
    await attached();
    await send();
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(2));
    expect(sent()[1].payload.otherData.attachments).toEqual([
      expect.objectContaining({ fileHash: 'file-hash' }),
    ]);
    expect(importFilePath).toHaveBeenCalledTimes(1);
  });

  it('goes as one message for each of its files', async () => {
    await open();
    act(() => captured.list.onReply({ signature: 'question' }));
    await attach(photo(), pdf());
    await attach(film());
    expect(waitingNames()).toEqual(['pic.gif', 'paper.pdf', 'film.mp4']);
    type('look');
    await send();
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(3));
    expect(
      sent().map(({ payload, replyToEventId }) => [
        payload.messageText,
        payload.otherData.images?.length ?? 0,
        payload.otherData.attachments?.map((file: any) => file.fileHash) ?? [],
        replyToEventId,
      ])
    ).toEqual([
      ['<p>look</p>', 1, [], 'question'],
      ['<p></p>', 0, ['file-hash'], undefined],
      ['<p></p>', 0, ['film.mp4'], undefined],
    ]);
    // The photo and the film stand together, the PDF does not.
    const [first, second, third] = sent().map(
      ({ payload: { otherData } }) =>
        (otherData.images?.[0] ?? otherData.attachments[0]).metadata.together
    );
    expect(first).toMatchObject({ place: 0 });
    expect(second).toBeUndefined();
    expect(third).toEqual({ id: first.id, place: 1 });
    await waitFor(() => expect(held).toEqual([]));
    expect(waitingNames()).toEqual([]);
  });

  it('gives back only the files that did not go', async () => {
    publishDirectEvent
      .mockResolvedValueOnce({ success: true })
      .mockResolvedValueOnce(REFUSED);
    await open();
    await attach(photo(), pdf(), film());
    type('look');
    await send();
    await waitFor(() =>
      expect(waitingNames()).toEqual([
        expect.stringMatching(/^Not sent/),
        expect.stringMatching(/^Not sent/),
      ])
    );
    // The text went with the photo.
    expect(text()).toBe('');
    expect(held).toEqual(['file-hash', 'film.mp4']);

    fireEvent.click(screen.getAllByRole('button', { name: 'Try again' })[0]);
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(4));
    expect(
      sent()
        .slice(2)
        .map(({ payload }) => payload.otherData.attachments[0].fileHash)
    ).toEqual(['file-hash', 'film.mp4']);
    expect(importFilePath).toHaveBeenCalledTimes(2);
    // The film still belongs to the photo that went before.
    const together = sent().map(
      ({ payload: { otherData } }) =>
        (otherData.images?.[0] ?? otherData.attachments[0]).metadata.together
    );
    expect(together[0]).toMatchObject({ place: 0 });
    expect(together[3]).toEqual({ id: together[0].id, place: 1 });
    await waitFor(() => expect(held).toEqual([]));
  });

  it('stays whole when one of its files can not go', async () => {
    await open();
    await attach(pdf(), film());
    type('look');
    importFilePath.mockResolvedValueOnce({ success: false, error: 'No room' });
    await send();
    await waitFor(() =>
      expect(screen.getByTestId('snack')).toHaveTextContent('No room')
    );
    expect(publishDirectEvent).not.toHaveBeenCalled();
    expect(text()).toBe('look');
    expect(waitingNames()).toEqual(['No room', 'film.mp4']);
  });

  it('keeps the files that were picked while it was sent', async () => {
    const fail = slowFailure();
    await open();
    await attach(pdf());
    await send();
    expect(waitingNames()).toEqual([]);
    await attach(film());
    await fail();
    // First the ones that were picked first.
    expect(waitingNames()).toEqual([
      expect.stringMatching(/^Not sent/),
      'film.mp4',
    ]);
  });

  /** Sends, and stops while the first file is read; gives what ends that. */
  const sendSlowly = async (result?: object) => {
    let read!: () => void;
    const answer = importFilePath.getMockImplementation() as any;
    importFilePath.mockImplementationOnce(
      (options: any) =>
        new Promise((resolve) => {
          read = () => resolve(result ?? answer(options));
        })
    );
    let done: Promise<unknown> | undefined;
    act(() => {
      done = captured.tiptap.onEnter();
    });
    await waitFor(() => expect(read).toBeDefined());
    return () =>
      act(async () => {
        read();
        await done;
      });
  };

  it('leaves a file alone that is picked while the others are read', async () => {
    await open();
    await attach(pdf());
    const goOn = await sendSlowly();
    await attach(film());
    await goOn();
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(1));
    expect(waitingNames()).toEqual(['film.mp4']);
  });

  it('frees the box while its files are read, and keeps what is written there', async () => {
    await open();
    act(() => captured.list.onReply({ signature: 'question' }));
    await attach(pdf());
    type('look');
    const goOn = await sendSlowly();
    expect(text()).toBe('');
    expect(screen.queryByTestId('reply')).toBeNull();
    type('one more thought');
    act(() => captured.list.onReply({ signature: 'another' }));
    await goOn();

    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(1));
    expect(sent()[0].payload.messageText).toBe('<p>look</p>');
    expect(sent()[0].replyToEventId).toBe('question');
    expect(text()).toBe('one more thought');
    expect(screen.getByTestId('reply')).toHaveTextContent('another');
    await waitFor(() => expect(draftOf()).toBe('<p>one more thought</p>'));
    await waitFor(() => expect(held).toEqual([]));
  });

  it('has its words again, ahead of those written since, when a file can not go', async () => {
    await open();
    act(() => captured.list.onReply({ signature: 'question' }));
    await attach(pdf());
    type('look');
    const goOn = await sendSlowly({ success: false, error: 'No room' });
    type('and this');
    await goOn();
    expect(captured.editor.getHTML()).toBe('<p>look</p><p>and this</p>');
    expect(screen.getByTestId('reply')).toHaveTextContent('question');
    expect(waitingNames()).toEqual(['No room']);
    expect(publishDirectEvent).not.toHaveBeenCalled();
  });

  it('sends its files once, also when a message is edited meanwhile', async () => {
    await open();
    await attach(pdf());
    type('look');
    const goOn = await sendSlowly();
    await edit();
    await goOn();
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(held).toEqual([]));
    // The edit goes on, and nothing waits any more once it is over.
    expect(text()).toBe('old words');
    fireEvent.click(screen.getByTestId('edit'));
    expect(text()).toBe('');
    expect(waitingNames()).toEqual([]);
  });

  it('goes on with its files when another DM is opened', async () => {
    let answer!: (result: object) => void;
    publishDirectEvent.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          answer = resolve;
        })
    );
    const view = await open();
    await attach(photo(), pdf(), film());
    type('look');
    await send();
    view.rerender(chat(OTHER));
    await settle();
    await act(async () => answer({ success: true }));
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(3));
    expect(sent().map((event) => event.recipientAddress)).toEqual([
      PEER,
      PEER,
      PEER,
    ]);
    // None of them shows in the DM that is open now.
    expect(captured.list.initialMessages).toEqual([]);
    await waitFor(() => expect(held).toEqual([]));
    view.rerender(chat(PEER));
    await settle();
    expect(waitingNames()).toEqual([]);
  });

  it('can be followed by a delete while it is sent', async () => {
    const fail = slowFailure();
    await open();
    await attach(pdf());
    await send();
    await act(async () => {
      captured.list.onDelete({
        reticulumDirect: true,
        sender: ME,
        signature: 'old-message',
      });
    });
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(2));
    expect(sent()[1]).toMatchObject({
      eventType: 'delete',
      targetEventId: 'old-message',
    });
    await fail();
  });

  it('waits with the files that were picked before another DM was opened', async () => {
    const fail = slowFailure();
    const view = await open();
    await attach(pdf());
    await send();
    await attach(film());
    view.rerender(chat(OTHER));
    await settle();
    expect(waitingNames()).toEqual([]);
    await fail();
    expect(waitingNames()).toEqual([]);

    view.rerender(chat(PEER));
    await settle();
    expect(waitingNames()).toEqual([
      expect.stringMatching(/^Not sent/),
      'film.mp4',
    ]);
  });

  it('waits in its own DM when that was left meanwhile', async () => {
    const fail = slowFailure();
    const view = await open();
    act(() => captured.list.onReply({ signature: 'question' }));
    await attach(photo());
    type('look');
    await send();
    view.unmount();
    await fail();
    expect(draftOf()).toBe('<p>look</p>');

    const other = await open(OTHER);
    expect(text()).toBe('');
    expect(screen.queryByTestId('reply')).toBeNull();
    expect(preview()).toBeUndefined();
    other.unmount();

    await open();
    expect(text()).toBe('look');
    expect(screen.getByTestId('reply')).toHaveTextContent('question');
    expect(preview()).toBeTruthy();
  });

  it('comes back to its DM when that was left and opened again', async () => {
    const fail = slowFailure();
    const view = await open();
    act(() => captured.list.onReply({ signature: 'question' }));
    await attach(photo());
    type('look');
    await send();
    view.unmount();
    await open();
    expect(text()).toBe('');
    type('ne');

    await fail();
    expect(screen.getByTestId('snack')).toHaveTextContent('could not be sent');
    expect(screen.getByTestId('reply')).toHaveTextContent('question');
    expect(preview()).toBeTruthy();
    type('xt');
    expect(captured.editor.getHTML()).toBe('<p>look</p><p>next</p>');
    await waitFor(() => expect(draftOf()).toBe('<p>look</p><p>next</p>'));
    // It no longer looks sent.
    expect(
      captured.list.initialMessages.map((message: any) => message.text)
    ).toEqual([]);
  });

  it('keeps its photo out of another DM opened in its place', async () => {
    publishDirectEvent.mockResolvedValueOnce(REFUSED);
    const view = await open();
    act(() => captured.list.onReply({ signature: 'question' }));
    await attach(photo());
    type('look');
    await send();
    await waitFor(() => expect(text()).toBe('look'));

    view.rerender(chat(OTHER));
    await waitFor(() => expect(text()).toBe(''));
    expect(preview()).toBeUndefined();
    expect(screen.queryByTestId('reply')).toBeNull();
    await attach(photo());
    type('for the other');
    await send();
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(2));
    expect(JSON.stringify(sent()[1])).not.toContain(PEER);

    view.rerender(chat(PEER));
    await waitFor(() => expect(text()).toBe('look'));
    expect(preview()).toBeTruthy();
    expect(screen.getByTestId('reply')).toHaveTextContent('question');
    await send();
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(3));
    expect(sent()[2].payload.otherData.images).toEqual([
      expect.objectContaining({ recipientAddress: PEER }),
    ]);
  });

  it('comes back as an edit when it was one, never as a new message', async () => {
    const fail = slowFailure();
    const view = await open();
    type('not sent yet');
    await edit();
    type(' changed');
    await send();
    expect(text()).toBe('not sent yet');
    await fail();
    expect(screen.getByTestId('edit')).toBeInTheDocument();
    expect(text()).toBe('old words changed');
    expect(draftOf()).toBe('<p>not sent yet</p>');

    // Again, with the DM closed before it fails.
    const failAgain = slowFailure();
    await send();
    view.unmount();
    await failAgain();
    expect(draftOf()).toBe('<p>not sent yet</p>');
    await open();
    expect(screen.getByTestId('edit')).toBeInTheDocument();
    expect(text()).toBe('old words changed');
    await send();
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(3));
    expect(sent()[2]).toMatchObject({
      eventType: 'edit',
      targetEventId: 'old-message',
    });
  });

  it('does not mix with an older message being edited', async () => {
    const fail = slowFailure();
    await open();
    type('look');
    await send();
    await edit();
    await fail();
    expect(text()).toBe('old words');
    fireEvent.click(screen.getByTestId('edit'));
    expect(text()).toBe('look');
  });

  it('is not sent twice when only the answer was lost', async () => {
    publishDirectEvent.mockRejectedValueOnce(new Error('timed out'));
    await open();
    type('see  You soon');
    await send();
    await waitFor(() => expect(text()).toBe('see  You soon'));
    await send();
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(2));
    expect(sent()[1]).toEqual(sent()[0]);

    // Thrown away instead, the same words are a new message.
    publishDirectEvent.mockRejectedValueOnce(new Error('timed out'));
    type('ok');
    await send();
    await waitFor(() => expect(text()).toBe('ok'));
    fireEvent.click(screen.getByRole('button', { name: /discard message/i }));
    expect(text()).toBe('');
    type('ok');
    await send();
    await waitFor(() => expect(publishDirectEvent).toHaveBeenCalledTimes(4));
    expect(sent()[3].eventId).not.toBe(sent()[2].eventId);
  });
});
