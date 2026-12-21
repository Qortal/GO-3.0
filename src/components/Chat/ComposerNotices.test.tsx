import { ThemeProvider } from '@mui/material/styles';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import i18n from '../../i18n/i18n';
import { __setGoLayoutForTests } from '../../layout/goLayout';
import { darkTheme } from '../../styles/theme-dark';
import { ChatDirect } from './ChatDirect';
import { ChatGroup } from './ChatGroup';

// Where the notices about the composer sit, in the real DM and group chats.
// The phone composer's band clips everything outside it, so a notice floating
// over its top edge is never seen there; on desktop nothing clips it.

vi.mock('../../App', async () => {
  const { createContext } = await import('react');
  return {
    QORTAL_APP_CONTEXT: createContext({}),
    getArbitraryEndpointReact: () => '',
    getBaseApiReact: () => 'http://127.0.0.1:12391',
    getBaseApiReactSocket: () => 'ws://127.0.0.1:12391',
    pauseAllQueues: vi.fn(),
    resumeAllQueues: vi.fn(),
  };
});
vi.mock('../../background/background.ts', () => ({
  getFee: vi.fn(),
  getPublicKey: vi.fn(async () => 'public-key'),
  isExtMsg: () => false,
}));
vi.mock('../Group/Group', () => ({
  getGroupMembers: vi.fn(async () => ({ members: [] })),
  getNameInfo: vi.fn(async () => ''),
}));
vi.mock('../Group/groupApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../Group/groupApi')>()),
  getGroupMembers: vi.fn(async () => ({ members: [] })),
  getPrimaryNamesForAddresses: vi.fn(async () => ({})),
}));
// The same objects on every render, as from the real providers: ChatGroup's
// effects depend on them.
vi.mock('../../messaging/MessageQueueContext.tsx', () => {
  const queue = {
    addToQueue: vi.fn(),
    processWithNewMessages: vi.fn(),
    queueChats: {},
  };
  return { useMessageQueue: () => queue };
});
vi.mock('../../context/VoiceCallContext', () => {
  const call = {
    activeCallChatId: null,
    callState: 'idle',
    hangUp: vi.fn(),
    initiateCall: vi.fn(),
  };
  return { useVoiceCallContext: () => call };
});
vi.mock('../../contexts/CallSwitchGuardContext', () => {
  const guard = { confirmCallSwitch: vi.fn(async () => true) };
  return { useCallSwitchGuard: () => guard };
});
vi.mock('./ChatList', () => ({ ChatList: () => null }));

const ME = 'QMeAddress0000000000000000000000000';
const PEER = 'QPeerAddress00000000000000000000000';
const LONG_TEXT = 'A longer text for this chat. '.repeat(320);
const SPLIT_NOTICE = 'Long message: it will be sent as 3 messages.';
const EXPIRY_NOTICE = /DMs expire after 1 month by default/;

const originalMatchMedia = window.matchMedia;
const setScreen = (phone: boolean) => {
  __setGoLayoutForTests(
    phone ? { go: true, stableHeight: 740, width: 360 } : null
  );
  window.matchMedia = vi.fn().mockImplementation((query: string) => ({
    addEventListener: vi.fn(),
    addListener: vi.fn(),
    dispatchEvent: vi.fn(),
    matches: phone && /max-width|hover: none/.test(query),
    media: query,
    onchange: null,
    removeEventListener: vi.fn(),
    removeListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
};

let reticulumEnabled = true;
let channelWriteMode = 'members';

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

beforeEach(() => {
  (globalThis as any).IS_REACT_ACT_ENVIRONMENT = false;
  localStorage.clear();
  reticulumEnabled = true;
  channelWriteMode = 'members';
  const known: Record<string, unknown> = {
    getChannelMetadataBundle: async () => ({
      categories: [],
      channels: [
        {
          archived: false,
          channelId: 'general',
          createdAt: 1,
          createdBy: ME,
          groupId: 7,
          name: 'general',
          position: 0,
          updatedAt: 1,
          writeMode: channelWriteMode,
        },
      ],
      ready: true,
    }),
    getDirectAuthorStreamId: async () => 'a'.repeat(32),
    getDirectExpiryPreference: async () => null,
    getMessageHistoryPage: async () => ({ events: [], hasMore: false }),
    getSilence: async () => null,
    isEnabled: async () => reticulumEnabled,
  };
  // Everything else answers with nothing.
  (window as any).reticulumChat = new Proxy(known, {
    get: (target, name) =>
      target[String(name)] ??
      (/^on[A-Z]/.test(String(name)) ? () => () => undefined : async () => []),
  });
  (window as any).sendMessage = vi.fn(async () => []);
  // No node behind the chats.
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => new Response('[]'))
  );
  vi.stubGlobal(
    'WebSocket',
    class {
      close() {}
      send() {}
    }
  );
  vi.stubGlobal(
    'ResizeObserver',
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    }
  );
});

afterEach(() => {
  close();
  __setGoLayoutForTests(null);
  window.matchMedia = originalMatchMedia;
  delete (window as any).reticulumChat;
  delete (window as any).sendMessage;
  vi.unstubAllGlobals();
});

const direct = (reticulumChatEnabled = true) => {
  // ChatDirect takes many more props than it needs to draw its composer.
  const Chat = ChatDirect as any;
  return (
    <Chat
      close={vi.fn()}
      getTimestampEnterChat={vi.fn()}
      isActive
      isNewChat={false}
      myAddress={ME}
      reticulumChatEnabled={reticulumChatEnabled}
      selectedDirect={{ address: PEER, name: 'Alice' }}
      setMobileViewModeKeepOpen={vi.fn()}
      setNewChat={vi.fn()}
      setSelectedDirect={vi.fn()}
    />
  );
};

const group = () => {
  const Chat = ChatGroup as any;
  return (
    <Chat
      getSecretKey={vi.fn(async () => null)}
      getTimestampEnterChatParent={vi.fn()}
      handleNewEncryptionNotification={vi.fn()}
      handleSecretKeyCreationInProgress={vi.fn()}
      hide={false}
      hideView={false}
      isActive
      isPrivate={false}
      myAddress={ME}
      secretKey={null}
      selectedGroup={7}
      selectedGroupName="Group"
      triedToFetchSecretKey
    />
  );
};

const pause = (ms: number) => new Promise((done) => setTimeout(done, ms));

let root: Root | null = null;
const close = () => {
  root?.unmount();
  root = null;
  document.body.replaceChildren();
};

/** Draws the chat and gives its message box. */
const open = async (chat: ReactElement) => {
  // Not through act(): a group chat renders again and again until its channel
  // list is in, and act() would not let the list arrive before that ends.
  root = createRoot(document.body.appendChild(document.createElement('div')));
  root.render(<ThemeProvider theme={darkTheme}>{chat}</ThemeProvider>);
  await waitFor(
    () =>
      expect(
        (document.querySelector('.ProseMirror') as any)?.editor
      ).toBeTruthy(),
    { timeout: 10_000 }
  );
  // The saved draft (none here) and the channel list go in first.
  await pause(200);
  return document.querySelector('.ProseMirror') as HTMLElement;
};

const type = async (box: HTMLElement, text: string) => {
  (box as any).editor.commands.insertContent(text);
  // The size is measured a moment later.
  await pause(1500);
};

const styleOf = (element: Element) => window.getComputedStyle(element);

/** The nearest element holding both the notice and the message box. */
const holderOf = (notice: HTMLElement, box: HTMLElement) => {
  let node = notice.parentElement as HTMLElement;
  while (!node.contains(box)) node = node.parentElement as HTMLElement;
  return node;
};

const expectAboveTheComposer = (notice: HTMLElement, box: HTMLElement) => {
  const holder = holderOf(notice, box);
  // In the page flow of the chat's column...
  expect(styleOf(holder).flexDirection).toBe('column');
  for (
    let node: HTMLElement = notice;
    node !== holder;
    node = node.parentElement as HTMLElement
  ) {
    expect(['absolute', 'fixed']).not.toContain(styleOf(node).position);
    expect(styleOf(node).overflow).not.toBe('hidden');
  }
  // ...before the band that clips, which still does.
  expect(
    notice.compareDocumentPosition(box) & Node.DOCUMENT_POSITION_FOLLOWING
  ).toBeTruthy();
  const band = [...holder.children].find((child) => child.contains(box));
  expect(styleOf(band as Element).overflow).toBe('hidden');
};

const expectFloatingOnTheBand = (notice: HTMLElement, box: HTMLElement) => {
  const band = holderOf(notice, box);
  expect(notice.parentElement).toBe(band);
  expect(styleOf(band).overflow).toBe('visible');
  expect(styleOf(band).position).toBe('relative');
  expect(styleOf(notice).position).toBe('absolute');
};

/** Opens the full-screen composer over the chat, then closes it again. */
const expectInTheFullScreenComposer = async (box: HTMLElement) => {
  fireEvent.click(screen.getByRole('button', { name: 'Expand' }));
  await waitFor(() =>
    expect(box.closest('.tiptap-chat-composer--expanded')).toContainElement(
      splitNotice() as HTMLElement
    )
  );
  // Only there: the one above the composer is covered.
  expect(screen.getAllByText(SPLIT_NOTICE)).toHaveLength(1);
  const warning = splitNotice() as HTMLElement;
  expect(styleOf(warning).position).toBe('relative');
  // Not among the attachments, which scroll when there are many.
  expect(
    document.getElementById('fullscreen-composer-attachments')
  ).not.toContainElement(warning);

  // The rail's own copy of the button is hidden by the style sheet.
  fireEvent.click(screen.getAllByRole('button', { name: 'Shrink' })[0]);
  await waitFor(() =>
    expectAboveTheComposer(splitNotice() as HTMLElement, box)
  );
  expect(screen.getAllByText(SPLIT_NOTICE)).toHaveLength(1);
};

const expiryNotice = () =>
  screen
    .queryAllByRole('status')
    .find((element) => EXPIRY_NOTICE.test(element.textContent || ''));
const splitNotice = () =>
  screen
    .queryAllByRole('status')
    .find((element) => element.textContent === SPLIT_NOTICE);

describe('the notices over a direct message composer', () => {
  it('phone: the expiry notice sits above the composer, outside its band', async () => {
    setScreen(true);
    const box = await open(direct());

    const notice = expiryNotice() as HTMLElement;
    expectAboveTheComposer(notice, box);
    expect(styleOf(notice).borderRadius).toBe('8px');
  });

  it('phone: its X closes it for good without taking the focus', async () => {
    setScreen(true);
    await open(direct());

    const dismiss = screen.getByRole('button', {
      name: 'Dismiss direct message expiry notice',
    });
    // Prevented, so the message box keeps the focus and the keyboard.
    expect(fireEvent.mouseDown(dismiss)).toBe(false);
    fireEvent.click(dismiss);
    expect(screen.queryByText(EXPIRY_NOTICE)).toBeNull();
    // Nothing is left in the room it took.
    expect(
      document.querySelector('[data-composer-notices]')
    ).toBeEmptyDOMElement();

    close();
    await open(direct());
    expect(screen.queryByText(EXPIRY_NOTICE)).toBeNull();
  });

  it('phone: the size warning takes its place while the text is too long', async () => {
    setScreen(true);
    const box = await open(direct());
    await type(box, LONG_TEXT);

    const warning = splitNotice() as HTMLElement;
    expectAboveTheComposer(warning, box);
    expect(screen.getAllByText(SPLIT_NOTICE)).toHaveLength(1);
    // With the keyboard up there is no room for both: the expiry notice would
    // push the warning out of view.
    expect(expiryNotice()).toBeUndefined();

    (box as any).editor.commands.clearContent();
    await type(box, 'Hi');
    expect(splitNotice()).toBeUndefined();
    expectAboveTheComposer(expiryNotice() as HTMLElement, box);
  });

  it('phone: it stays when only blank lines make the text too long', async () => {
    setScreen(true);
    const box = await open(direct());
    await type(box, `<p>Hi</p>${'<p></p>'.repeat(700)}`);

    // Sent without them, so there is nothing to warn about.
    expect(expiryNotice()).toBeDefined();
    expect(document.querySelector('[data-composer-notices]')).toHaveTextContent(
      /^DMs expire after 1 month by default[^]*period\.$/
    );
  });

  it('phone: the full-screen composer shows the size warning itself', async () => {
    setScreen(true);
    const box = await open(direct());
    await type(box, LONG_TEXT);
    await expectInTheFullScreenComposer(box);
  });

  it('phone: under the limit the size stays inside the composer', async () => {
    setScreen(true);
    const box = await open(direct());
    await type(box, LONG_TEXT.slice(0, 1500));

    const size = screen.getByText(/^Your message size is \d+ bytes/);
    expect(size.closest('[data-composer-notices]')).toBeNull();
    expect(styleOf(holderOf(size, box)).flexDirection).not.toBe('row');
  });

  it('phone: the legacy composer has no notices', async () => {
    setScreen(true);
    reticulumEnabled = false;
    await open(direct(false));

    expect(screen.queryByText(EXPIRY_NOTICE)).toBeNull();
    expect(document.querySelector('[data-composer-notices]')).toBeNull();
  });

  it('desktop: both keep floating on the composer’s top edge', async () => {
    setScreen(false);
    const box = await open(direct());
    await type(box, LONG_TEXT);

    const notice = expiryNotice() as HTMLElement;
    expectFloatingOnTheBand(notice, box);
    expect(styleOf(notice).bottom).toBe('100%');
    const warning = splitNotice() as HTMLElement;
    expectFloatingOnTheBand(warning, box);
    expect(styleOf(warning).transform).toBe('translateY(-100%)');
    expect(document.querySelector('[data-composer-notices]')).toBeNull();
  });
});

describe('the size warning over a group composer', () => {
  it('phone: sits above the composer, outside its band, said once', async () => {
    setScreen(true);
    const box = await open(group());
    await type(box, LONG_TEXT);

    expectAboveTheComposer(splitNotice() as HTMLElement, box);
    expect(screen.getAllByText(SPLIT_NOTICE)).toHaveLength(1);
  });

  it('phone: the full-screen composer shows it itself', async () => {
    setScreen(true);
    const box = await open(group());
    await type(box, LONG_TEXT);
    await expectInTheFullScreenComposer(box);
  });

  it('phone: is not shown where only admins may write', async () => {
    channelWriteMode = 'admins';
    setScreen(true);
    const box = await open(group());
    expect(box).not.toBeVisible();
    // A text from before the channel was closed to members.
    await type(box, LONG_TEXT);

    expect(splitNotice()).toBeUndefined();
    expect(document.querySelector('[data-composer-notices]')).toBeNull();
  });

  it('desktop: keeps floating on the composer’s top edge', async () => {
    setScreen(false);
    const box = await open(group());
    await type(box, LONG_TEXT);

    const warning = splitNotice() as HTMLElement;
    expectFloatingOnTheBand(warning, box);
    expect(styleOf(warning).transform).toBe('translateY(-100%)');
  });
});
