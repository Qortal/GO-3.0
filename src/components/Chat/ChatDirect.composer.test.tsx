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
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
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
vi.mock('./ReticulumLargeImageDialog', () => ({
  ReticulumLargeImageDialog: none,
}));
vi.mock('./ReticulumMessageExpiryButton', () => ({
  ReticulumMessageExpiryButton: none,
}));
vi.mock('./ReticulumGifCompressionStatus', () => ({
  ReticulumGifCompressionStatus: none,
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
const revokeObjectURL = vi.fn();
const directHandlers = new Set<(payload: { event: unknown }) => void>();
const unsubscribe = () => () => undefined;
const originalImage = globalThis.Image;
const originalMatchMedia = window.matchMedia;
const originalUrl = {
  createObjectURL: URL.createObjectURL,
  revokeObjectURL: URL.revokeObjectURL,
};

beforeEach(() => {
  resetChatWarmCacheForTests();
  localStorage.clear();
  directHandlers.clear();
  publishDirectEvent.mockReset().mockResolvedValue({ success: true });
  importBase64
    .mockReset()
    .mockResolvedValue({ success: true, manifest: { fileHash: 'photo-hash' } });
  // A phone hands over a picked file once: the second read finds nothing.
  importFilePath
    .mockReset()
    .mockResolvedValue({ success: false, error: 'already read' })
    .mockResolvedValueOnce({
      success: true,
      manifest: { fileHash: 'file-hash' },
    });
  revokeObjectURL.mockReset();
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
  let urls = 0;
  URL.createObjectURL = () => `blob:preview-${++urls}`;
  URL.revokeObjectURL = revokeObjectURL;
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
    importBase64,
    importFilePath,
    stageFileForPath: async (file: File) => `mobile-file://1/${file.name}`,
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

afterEach(() => {
  cleanup();
  globalThis.Image = originalImage;
  window.matchMedia = originalMatchMedia;
  Object.assign(URL, originalUrl);
  delete (window as any).reticulumChat;
  delete (window as any).reticulumResources;
  delete (window as any).sendMessage;
});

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
const attach = (file: File) =>
  act(async () => {
    await captured.tiptap.insertFiles([file]);
  });
const preview = () =>
  document.querySelector<HTMLImageElement>('img[src^="blob:preview"]')?.src;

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

  it('keeps the photo that was picked, with its preview', async () => {
    const view = await open();
    await attach(photo());
    const shown = preview();
    expect(shown).toBeTruthy();

    view.rerender(chat(PEER, false));
    await settle();
    view.rerender(chat(PEER, true));
    await settle();
    expect(preview()).toBe(shown);
    expect(revokeObjectURL).not.toHaveBeenCalledWith(shown);

    view.unmount();
    expect(revokeObjectURL).toHaveBeenCalledWith(shown);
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
