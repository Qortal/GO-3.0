import { ThemeProvider } from '@mui/material/styles';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { useState, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import componentSource from './ChatGroup.tsx?raw';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import i18n from '../../i18n/i18n';
import { __setGoLayoutForTests } from '../../layout/goLayout';
import { darkTheme } from '../../styles/theme-dark';
import { BACK_PRIORITY, useAndroidBack } from '../../utils/androidBack';
import { ChatGroup } from './ChatGroup';

// The real group chat below runs with no node, Core or Reticulum behind it.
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

// On phones a group's channel list slides over its chat. Android Back closes
// the list, as a tap on the dimmed chat does, and only with the list closed
// does Back leave the group for the Groups list (Group.tsx, at
// BACK_PRIORITY.detail). A channel's menu over the list closes before it,
// and so does a dialog opened from the list. The message search, which also
// covers the chat on a phone, closes on Back too.

const source = ts.createSourceFile(
  'ChatGroup.tsx',
  componentSource,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX
);

const findAll = (match: (node: ts.Node) => boolean) => {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (match(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

/**
 * ChatGroup's Android Back handlers for the channel list and the menus over
 * it: the useAndroidBack calls whose handler closes one of them.
 */
const channelListBackCalls = (
  findAll(
    (node) =>
      ts.isCallExpression(node) &&
      node.expression.getText(source) === 'useAndroidBack'
  ) as ts.CallExpression[]
).filter((call) => {
  const handler = call.arguments[0]?.getText(source) ?? '';
  return (
    handler.includes('setReticulumChannelSidebarOpen(false)') ||
    handler.includes('closeReticulumChannelContextMenu()')
  );
});

const evaluate = (node: ts.Node, scope: Record<string, unknown>) =>
  runInNewContext(
    ts.transpileModule(`(${node.getText(source)})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2020 },
    }).outputText,
    scope
  );

const LiftedBack = ({
  call,
  scope,
}: {
  call: ts.CallExpression;
  scope: Record<string, unknown>;
}) => {
  useAndroidBack(
    evaluate(call.arguments[0], scope),
    evaluate(call.arguments[1], scope)
  );
  return null;
};

type ChatState = {
  isActive?: boolean;
  isMobile?: boolean;
  listOpen?: boolean;
  channelMenuOpen?: boolean;
  reticulumChatEnabled?: boolean;
};

/** The group chat's state that its Back handlers read. */
const Chat = ({
  isActive = true,
  isMobile = true,
  listOpen = true,
  channelMenuOpen = false,
  reticulumChatEnabled = true,
}: ChatState) => {
  const [sidebarOpen, setSidebarOpen] = useState(listOpen);
  const [channelMenu, setChannelMenu] = useState(
    channelMenuOpen ? { left: 20, top: 40 } : null
  );
  const scope = {
    BACK_PRIORITY,
    Boolean,
    closeReticulumCategoryContextMenu: () => undefined,
    closeReticulumChannelAreaContextMenu: () => undefined,
    closeReticulumChannelContextMenu: () => setChannelMenu(null),
    isActive,
    isMobile,
    reticulumCategoryMenuPosition: null,
    reticulumChannelAreaMenuPosition: null,
    reticulumChannelMenuPosition: channelMenu,
    reticulumChannelSidebarOpen: sidebarOpen,
    reticulumChatEnabled,
    setReticulumChannelSidebarOpen: setSidebarOpen,
  };
  return (
    <>
      {channelListBackCalls.map((call) => (
        <LiftedBack call={call} key={call.pos} scope={scope} />
      ))}
      <div
        data-channel-menu={channelMenu ? 'open' : 'closed'}
        data-list={sidebarOpen ? 'open' : 'closed'}
        data-testid="chat"
      />
    </>
  );
};

/** Group.tsx: Back with a group open on a phone leaves it for the list. */
const GroupSection = ({
  children,
  leaveGroup,
}: {
  children: ReactNode;
  leaveGroup: () => void;
}) => {
  useAndroidBack(
    () => {
      leaveGroup();
      return true;
    },
    { priority: BACK_PRIORITY.detail }
  );
  return <>{children}</>;
};

const renderChat = (state: ChatState = {}) => {
  const leaveGroup = vi.fn();
  render(
    <GroupSection leaveGroup={leaveGroup}>
      <Chat {...state} />
    </GroupSection>
  );
  return { leaveGroup };
};

const pressBack = () => {
  const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

const chat = () => screen.getByTestId('chat');

afterEach(cleanup);

describe('Android Back with the phone channel list open', () => {
  it('closes the list and stays in the group; the next Back leaves it', () => {
    const { leaveGroup } = renderChat();
    expect(pressBack()).toBe(true);
    expect(leaveGroup).not.toHaveBeenCalled();
    expect(chat().dataset.list).toBe('closed');

    expect(pressBack()).toBe(true);
    expect(leaveGroup).toHaveBeenCalledTimes(1);
  });

  it("closes a channel's menu over the list first, then the list", () => {
    const { leaveGroup } = renderChat({ channelMenuOpen: true });
    pressBack();
    expect(chat().dataset.channelMenu).toBe('closed');
    expect(chat().dataset.list).toBe('open');
    pressBack();
    expect(chat().dataset.list).toBe('closed');
    expect(leaveGroup).not.toHaveBeenCalled();
    pressBack();
    expect(leaveGroup).toHaveBeenCalledTimes(1);
  });
});

describe('Android Back as before', () => {
  it('leaves the group with the list closed', () => {
    const { leaveGroup } = renderChat({ listOpen: false });
    expect(pressBack()).toBe(true);
    expect(leaveGroup).toHaveBeenCalledTimes(1);
  });

  it('leaves the list alone where it sits beside the chat (wide screens)', () => {
    const { leaveGroup } = renderChat({ isMobile: false });
    pressBack();
    expect(leaveGroup).toHaveBeenCalledTimes(1);
    expect(chat().dataset.list).toBe('open');
  });

  it('leaves the list alone while the chat is not in front, or Q-Chat is off', () => {
    // Members over the chat, or another section in front: what is in front
    // takes the press (here the stand-in at BACK_PRIORITY.detail).
    const inactive = renderChat({ isActive: false });
    pressBack();
    expect(inactive.leaveGroup).toHaveBeenCalledTimes(1);
    expect(chat().dataset.list).toBe('open');
    cleanup();

    const legacy = renderChat({ reticulumChatEnabled: false });
    pressBack();
    expect(legacy.leaveGroup).toHaveBeenCalledTimes(1);
    expect(chat().dataset.list).toBe('open');
  });
});

/** ChatGroup's Back handlers whose handler text includes `marker`. */
const backCallsClosing = (marker: string) =>
  (
    findAll(
      (node) =>
        ts.isCallExpression(node) &&
        node.expression.getText(source) === 'useAndroidBack'
    ) as ts.CallExpression[]
  ).filter((call) =>
    (call.arguments[0]?.getText(source) ?? '').includes(marker)
  );

const listDialogBackCalls = backCallsClosing(
  'closeCreateReticulumChannelDialog()'
);

type ListDialog =
  | 'avatar'
  | 'categoryCreate'
  | 'categoryRename'
  | 'channelSettings'
  | 'createChannel'
  | 'hiddenUsers';

/** The dialogs opened from the channel list, with their own closes. */
const ListDialogs = ({
  busy = false,
  emojiPicker = false,
  onClosed,
  open,
}: {
  busy?: boolean;
  emojiPicker?: boolean;
  onClosed: (what: string) => void;
  open: ListDialog;
}) => {
  const [shown, setShown] = useState<ListDialog | null>(open);
  const [picker, setPicker] = useState(emojiPicker);
  // As the dialogs' own closes: one that is busy stays open.
  const close = (name: ListDialog) => () => {
    if (busy) return;
    onClosed(name);
    setShown(null);
  };
  const scope = {
    BACK_PRIORITY,
    closeCreateReticulumChannelDialog: close('createChannel'),
    closeReticulumCategoryDialog: close('categoryCreate'),
    closeReticulumHiddenUsersDialog: close('hiddenUsers'),
    closeReticulumNameEmojiPicker: () => {
      onClosed('emojiPicker');
      setPicker(false);
    },
    handleReticulumCategoryDialogClose: close('categoryRename'),
    handleReticulumChannelSettingsDialogClose: close('channelSettings'),
    isCreateReticulumChannelOpen: shown === 'createChannel',
    isGroupAvatarDialogOpen: shown === 'avatar',
    isReticulumCategoryDialogOpen:
      shown === 'categoryCreate' || shown === 'categoryRename',
    isReticulumHiddenUsersDialogOpen: shown === 'hiddenUsers',
    reticulumCategoryDialogMode:
      shown === 'categoryRename' ? 'rename' : 'create',
    reticulumChannelSettingsOpen: shown === 'channelSettings',
    reticulumNameEmojiPicker: picker ? { target: 'channel-create' } : null,
    setIsGroupAvatarDialogOpen: (value: boolean) => {
      if (!value) close('avatar')();
    },
  };
  return (
    <>
      {listDialogBackCalls.map((call) => (
        <LiftedBack call={call} key={call.pos} scope={scope} />
      ))}
    </>
  );
};

describe('Android Back with a dialog from the channel list open', () => {
  const renderDialog = (
    props: Omit<Parameters<typeof ListDialogs>[0], 'onClosed'>
  ) => {
    const leaveGroup = vi.fn();
    const onClosed = vi.fn();
    render(
      <GroupSection leaveGroup={leaveGroup}>
        <ListDialogs {...props} onClosed={onClosed} />
      </GroupSection>
    );
    return { leaveGroup, onClosed };
  };

  it.each([
    'avatar',
    'categoryCreate',
    'categoryRename',
    'channelSettings',
    'createChannel',
    'hiddenUsers',
  ] as const)('closes %s as a tap outside it does, not the group', (open) => {
    const { leaveGroup, onClosed } = renderDialog({ open });
    expect(pressBack()).toBe(true);
    expect(onClosed).toHaveBeenCalledTimes(1);
    expect(onClosed).toHaveBeenCalledWith(open);
    expect(leaveGroup).not.toHaveBeenCalled();
    // Closed: Back leaves the group, as before.
    pressBack();
    expect(leaveGroup).toHaveBeenCalledTimes(1);
  });

  it('closes the emoji picker over a name field before its dialog', () => {
    const { leaveGroup, onClosed } = renderDialog({
      emojiPicker: true,
      open: 'createChannel',
    });
    pressBack();
    expect(onClosed.mock.calls).toEqual([['emojiPicker']]);
    pressBack();
    expect(onClosed.mock.calls).toEqual([['emojiPicker'], ['createChannel']]);
    expect(leaveGroup).not.toHaveBeenCalled();
  });

  it('keeps a busy dialog open and the group with it', () => {
    const { leaveGroup, onClosed } = renderDialog({
      busy: true,
      open: 'channelSettings',
    });
    expect(pressBack()).toBe(true);
    expect(onClosed).not.toHaveBeenCalled();
    expect(leaveGroup).not.toHaveBeenCalled();
  });
});

const searchBackCalls = backCallsClosing('toggleReticulumSearch(false)');

type SearchState = {
  filterMenuOpen?: boolean;
  isActive?: boolean;
  isMobile?: boolean;
};

/** The group chat with its message search open. */
const SearchChat = ({
  filterMenuOpen = false,
  isActive = true,
  isMobile = true,
}: SearchState) => {
  const [searchOpen, setSearchOpen] = useState(true);
  const [filterMenu, setFilterMenu] = useState(filterMenuOpen);
  const scope = {
    BACK_PRIORITY,
    Boolean,
    closeReticulumSearchFilterMenu: () => setFilterMenu(false),
    isActive,
    isMobile,
    reticulumChatEnabled: true,
    reticulumSearchFilterAnchorEl: filterMenu ? document.body : null,
    reticulumSearchOpen: searchOpen,
    toggleReticulumSearch: (forceOpen?: boolean) =>
      setSearchOpen(forceOpen ?? !searchOpen),
  };
  return (
    <>
      {searchBackCalls.map((call) => (
        <LiftedBack call={call} key={call.pos} scope={scope} />
      ))}
      <div
        data-filter-menu={filterMenu ? 'open' : 'closed'}
        data-search={searchOpen ? 'open' : 'closed'}
        data-testid="search-chat"
      />
    </>
  );
};

describe('Android Back with the message search open', () => {
  const renderSearch = (state: SearchState = {}) => {
    const leaveGroup = vi.fn();
    render(
      <GroupSection leaveGroup={leaveGroup}>
        <SearchChat {...state} />
      </GroupSection>
    );
    return { leaveGroup };
  };
  const searchChat = () => screen.getByTestId('search-chat');

  it('closes the search and stays in the group; the next Back leaves it', () => {
    const { leaveGroup } = renderSearch();
    expect(pressBack()).toBe(true);
    expect(searchChat().dataset.search).toBe('closed');
    expect(leaveGroup).not.toHaveBeenCalled();
    pressBack();
    expect(leaveGroup).toHaveBeenCalledTimes(1);
  });

  it('closes its filter menu first, then the search', () => {
    const { leaveGroup } = renderSearch({ filterMenuOpen: true });
    pressBack();
    expect(searchChat().dataset.filterMenu).toBe('closed');
    expect(searchChat().dataset.search).toBe('open');
    pressBack();
    expect(searchChat().dataset.search).toBe('closed');
    expect(leaveGroup).not.toHaveBeenCalled();
  });

  it('leaves the search alone beside the chat (wide screens) or behind another view', () => {
    const wide = renderSearch({ isMobile: false });
    pressBack();
    expect(wide.leaveGroup).toHaveBeenCalledTimes(1);
    expect(searchChat().dataset.search).toBe('open');
    cleanup();

    const behind = renderSearch({ isActive: false });
    pressBack();
    expect(behind.leaveGroup).toHaveBeenCalledTimes(1);
    expect(searchChat().dataset.search).toBe('open');
  });
});

describe('the real group chat on a phone', () => {
  const ME = 'QMeAddress0000000000000000000000000';
  const originalMatchMedia = window.matchMedia;
  let root: Root | null = null;

  beforeEach(async () => {
    await i18n.changeLanguage('en');
    // A group chat renders again and again until its channel list is in;
    // act() would not let the list arrive before that ends.
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = false;
    localStorage.clear();
    __setGoLayoutForTests({ go: true, stableHeight: 740, width: 360 });
    window.matchMedia = vi.fn().mockImplementation((query: string) => ({
      addEventListener: vi.fn(),
      addListener: vi.fn(),
      dispatchEvent: vi.fn(),
      matches: /max-width|hover: none/.test(query),
      media: query,
      onchange: null,
      removeEventListener: vi.fn(),
      removeListener: vi.fn(),
    })) as unknown as typeof window.matchMedia;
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
            writeMode: 'members',
          },
        ],
        ready: true,
      }),
      getMessageHistoryPage: async () => ({ events: [], hasMore: false }),
      getSilence: async () => null,
      isEnabled: async () => true,
    };
    // Everything else answers with nothing.
    (window as any).reticulumChat = new Proxy(known, {
      get: (target, name) =>
        target[String(name)] ??
        (/^on[A-Z]/.test(String(name))
          ? () => () => undefined
          : async () => []),
    });
    (window as any).sendMessage = vi.fn(async () => []);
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
    root?.unmount();
    root = null;
    document.body.replaceChildren();
    __setGoLayoutForTests(null);
    window.matchMedia = originalMatchMedia;
    delete (window as any).reticulumChat;
    delete (window as any).sendMessage;
    vi.unstubAllGlobals();
    (globalThis as any).IS_REACT_ACT_ENVIRONMENT = true;
  });

  const pressAndroidBack = () => {
    const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
    window.dispatchEvent(event);
    return event.defaultPrevented;
  };

  const drawPhoneChat = (props: Record<string, unknown> = {}) => {
    const Chat = ChatGroup as any;
    root = createRoot(document.body.appendChild(document.createElement('div')));
    root.render(
      <ThemeProvider theme={darkTheme}>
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
          selectedGroupName="Painters"
          triedToFetchSecretKey
          {...props}
        />
      </ThemeProvider>
    );
  };

  /** The group chat on a phone; resolves to the header's channel opener. */
  const renderPhoneChat = () => {
    drawPhoneChat();
    return waitFor(
      () =>
        screen
          .getAllByRole('button', { name: /^Show channels/ })
          .find((button) =>
            button.hasAttribute('aria-expanded')
          ) as HTMLElement,
      { timeout: 10_000 }
    );
  };

  // Queries over the whole chat are slow on a busy machine.
  const patiently = { timeout: 10_000 };

  /**
   * Back is left to what is under the chat (Group.tsx leaves the group). A
   * view closed by Back lets go of its handler a moment after the page shows
   * it closed, so this asks again until then; a press in between closes
   * nothing more.
   */
  const backIsLeftToOthers = () =>
    waitFor(() => expect(pressAndroidBack()).toBe(false), patiently);

  it('Back closes the channel list the header opened; then it is left to what is under the chat', async () => {
    const opener = await renderPhoneChat();
    expect(opener).toBeTruthy();
    // Nothing in the chat takes Back while the list is closed.
    expect(pressAndroidBack()).toBe(false);

    fireEvent.click(opener);
    await waitFor(
      () => expect(opener.getAttribute('aria-expanded')).toBe('true'),
      patiently
    );
    expect(pressAndroidBack()).toBe(true);
    await waitFor(
      () => expect(opener.getAttribute('aria-expanded')).toBe('false'),
      patiently
    );
    // Closed again: Back goes on to leave the group, as before.
    await backIsLeftToOthers();
  }, 30_000);

  it('Back closes a dialog opened from the channel list before the list', async () => {
    const opener = await renderPhoneChat();
    fireEvent.click(opener);
    await waitFor(
      () => expect(opener.getAttribute('aria-expanded')).toBe('true'),
      patiently
    );
    // The group menu at the top of the list: Hidden users, open to members.
    const drawer = document.querySelector(
      '[data-tour="hub-channel-list"]'
    ) as HTMLElement;
    fireEvent.click(
      Array.from(drawer.querySelectorAll('p')).find(
        (element) => element.textContent === 'Painters'
      ) as HTMLElement
    );
    fireEvent.click(
      await waitFor(
        () => screen.getByRole('menuitem', { name: /Hidden users/i }),
        patiently
      )
    );
    await waitFor(
      () => expect(screen.getAllByRole('dialog')).toHaveLength(1),
      patiently
    );

    expect(pressAndroidBack()).toBe(true);
    await waitFor(
      () => expect(screen.queryAllByRole('dialog')).toHaveLength(0),
      patiently
    );
    expect(opener.getAttribute('aria-expanded')).toBe('true');

    expect(pressAndroidBack()).toBe(true);
    await waitFor(
      () => expect(opener.getAttribute('aria-expanded')).toBe('false'),
      patiently
    );
    await backIsLeftToOthers();
  }, 60_000);

  it('Back closes the message search, which covers the chat on a phone', async () => {
    await renderPhoneChat();
    const searchOpen = () => screen.queryByText('Search Results') !== null;
    fireEvent.click(
      screen
        .getByLabelText('Search Chat')
        .querySelector('button') as HTMLElement
    );
    await waitFor(() => expect(searchOpen()).toBe(true), patiently);

    expect(pressAndroidBack()).toBe(true);
    await waitFor(() => expect(searchOpen()).toBe(false), patiently);
    // Closed: Back goes on to leave the group, as before.
    await backIsLeftToOthers();
  }, 60_000);

  it('opens its files from the menu; Back closes them, and one leads to its message', async () => {
    const shared = {
      adminsOnly: false,
      attachments: [],
      authorAddress: 'QOtter',
      channelId: 'general',
      eventId: 'with-a-link',
      expiresAt: null,
      images: [],
      text: '<p>https://example.org/tea</p>',
      timestamp: Date.UTC(2026, 0, 15),
    };
    const listGroupFiles = vi.fn(async () => ({
      entries: [shared],
      hasMore: false,
      oldest: { eventId: shared.eventId, timestamp: shared.timestamp },
    }));
    const getMessageWindowPageAroundEvent = vi.fn(async () => []);
    Object.assign((window as any).reticulumChat, {
      getMessageWindowPageAroundEvent,
      listGroupFiles,
    });
    await renderPhoneChat();
    const openFiles = async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'More group actions' })
      );
      fireEvent.click(
        await waitFor(
          () => screen.getByRole('button', { name: /^Files/ }),
          patiently
        )
      );
      await waitFor(
        () => expect(screen.getByText('Links')).toBeTruthy(),
        patiently
      );
    };
    const isOpen = () => screen.queryByLabelText('Search files') !== null;

    await openFiles();
    expect(listGroupFiles).toHaveBeenCalledWith(7, expect.anything());
    expect(pressAndroidBack()).toBe(true);
    await waitFor(() => expect(isOpen()).toBe(false), patiently);

    // The list draws only the rows it has room for, and jsdom has no room.
    const room = vi
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockReturnValue(new DOMRect(0, 0, 360, 600));
    await openFiles();
    fireEvent.click(
      await waitFor(
        () => screen.getByRole('button', { name: /^More for example/ }),
        patiently
      )
    );
    fireEvent.click(screen.getByText('Show in chat'));
    room.mockRestore();
    await waitFor(() => expect(isOpen()).toBe(false), patiently);
    await waitFor(
      () =>
        expect(getMessageWindowPageAroundEvent.mock.calls[0]).toEqual(
          expect.arrayContaining([7, 'with-a-link'])
        ),
      patiently
    );
  }, 60_000);

  it("says when it has opened the calendar at a reminder's event", async () => {
    const onReticulumCalendarTargetOpened = vi.fn();
    drawPhoneChat({
      onReticulumCalendarTargetOpened,
      reticulumCalendarOpenRequest: 1,
      reticulumCalendarTarget: {
        eventId: 'event-1',
        groupId: 7,
        occurrenceStart: Date.UTC(2026, 0, 15),
        timezone: 'UTC',
      },
    });
    await waitFor(
      () => expect(screen.getByLabelText('Previous month')).toBeTruthy(),
      patiently
    );
    expect(onReticulumCalendarTargetOpened).toHaveBeenCalledTimes(1);
  }, 60_000);
});
