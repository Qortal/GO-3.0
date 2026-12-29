/**
 * The files of a chat, as somebody uses them: the kinds with their numbers,
 * the search, one person's, going to the message, fetching and opening. The
 * chat engine is stood in for; no node and no other member is reached.
 */
import { createTheme, ThemeProvider } from '@mui/material';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { type ComponentProps } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../../i18n/i18n';
import {
  type ReticulumChatFilesEntry,
  type ReticulumChatFilesOptions,
} from '../../../../../electron/src/reticulum-chat-files';
import { ChatFilesDialog } from './ChatFilesDialog';

const spies = vi.hoisted(() => ({
  openFileViewer: vi.fn(),
  openTextLink: vi.fn(async () => undefined),
}));
vi.mock('../../../../utils/fileViewerEvents', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  openFileViewer: spies.openFileViewer,
}));
vi.mock('../../../../utils/globalApi', () => ({
  getBaseApiReact: () => 'http://node',
  getBaseApiReactForAvatar: () => 'http://node',
}));
vi.mock('../../../../utils/qortalLink/openQortalLink', () => ({
  openTextLink: spies.openTextLink,
}));
vi.mock('../../gifs/gifMediaCache', async (importOriginal) => ({
  ...(await importOriginal<object>()),
  requestLibraryGifUrl: async () => 'blob:gif',
}));
vi.mock('../../ReticulumImageViewer', () => ({
  ReticulumImageViewer: ({ gallery, onClose, src }: any) => (
    <div data-testid="large">
      <span>{src}</span>
      <span>{`${gallery?.index} of ${gallery?.items.length}`}</span>
      <button onClick={onClose}>close the picture</button>
    </div>
  ),
}));

const NOW = new Date(2026, 11, 20, 12).getTime();
const DAY = 86_400_000;
const MAPLE = 'QmapleAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const OTTER = 'QotterAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
let entries: ReticulumChatFilesEntry[] = [];
const here = new Set<string>();
const requested: string[] = [];
const listeners = new Set<(payload: any) => void>();
const resourceListeners = new Set<(payload: any) => void>();
const lookFurtherBack = vi.fn(async () => false);
const fetched: string[] = [];

const hashOf = (letter: string) => letter.repeat(64);
const file = (letter: string, fileName: string, mimeType: string) => ({
  fileHash: hashOf(letter),
  fileName,
  mimeType,
  reticulumResource: true,
  sizeBytes: 2048,
});
const entry = (
  eventId: string,
  daysAgo: number,
  content: Partial<ReticulumChatFilesEntry>
): ReticulumChatFilesEntry => ({
  adminsOnly: false,
  attachments: [],
  authorAddress: MAPLE,
  channelId: 'general',
  eventId,
  expiresAt: null,
  images: [],
  text: null,
  timestamp: NOW - daysAgo * DAY,
  ...content,
});
const page = (options: ReticulumChatFilesOptions = {}) => ({
  entries: options.eventIds
    ? entries.filter(({ eventId }) => options.eventIds!.includes(eventId))
    : [...entries].sort((left, right) => right.timestamp - left.timestamp),
  hasMore: false,
  oldest: entries.length
    ? {
        eventId: 'oldest',
        timestamp: Math.min(...entries.map(({ timestamp }) => timestamp)),
      }
    : null,
});

beforeEach(() => {
  vi.useFakeTimers({ now: NOW, shouldAdvanceTime: true });
  entries = [
    entry('picture-a', 1, {
      images: [file('a', 'picture.webp', 'image/webp')],
    }),
    entry('picture-b', 1.1, {
      images: [file('b', 'picture.webp', 'image/webp')],
    }),
    entry('plan', 2, {
      attachments: [file('c', 'Garden plan.pdf', 'application/pdf')],
      channelId: 'tools',
    }),
    entry('list', 30, {
      attachments: [file('d', 'list.txt', 'text/plain')],
      authorAddress: OTTER,
    }),
    entry('link', 3, {
      authorAddress: OTTER,
      text: '<p>See <a href="https://example.org/tea">the tea page</a></p>',
    }),
  ];
  here.clear();
  requested.length = 0;
  fetched.length = 0;
  vi.clearAllMocks();
  Object.assign(window as any, {
    reticulumChat: {
      getChannels: async () => [
        { channelId: 'general', name: 'general' },
        { channelId: 'tools', name: 'garden-tools' },
      ],
      listDirectFiles: async (
        _me: string,
        _peer: string,
        options: ReticulumChatFilesOptions
      ) => page(options),
      listGroupFiles: async (_id: number, options: ReticulumChatFilesOptions) =>
        page(options),
      lookFurtherBackForFiles: lookFurtherBack,
      onEvent: (tell: (payload: any) => void) => {
        listeners.add(tell);
        return () => listeners.delete(tell);
      },
      onResource: (tell: (payload: any) => void) => {
        resourceListeners.add(tell);
        return () => resourceListeners.delete(tell);
      },
      requestResource: async (_id: number, manifest: any) => {
        requested.push(manifest.fileHash);
        return { success: true };
      },
    },
    reticulumResources: {
      getStatus: async (hash: string) => ({
        complete: here.has(hash),
        success: true,
      }),
      getUrl: async (hash: string) =>
        here.has(hash)
          ? { success: true, url: `resource://${hash}` }
          : { success: false },
    },
  });
  vi.stubGlobal(
    'ResizeObserver',
    class {
      disconnect() {}
      observe() {}
      unobserve() {}
    }
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: unknown) => {
      fetched.push(String(url));
      return new Response('[]');
    })
  );
  // A box with room for some rows.
  const heightOf = (box: Element) =>
    box.hasAttribute('data-index') ? 60 : 640;
  vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(360);
  vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
    function (this: HTMLElement) {
      return heightOf(this);
    }
  );
  vi.spyOn(Element.prototype, 'getBoundingClientRect').mockImplementation(
    function (this: Element) {
      return new DOMRect(0, 0, 360, heightOf(this));
    }
  );
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (window as any).reticulumChat;
  delete (window as any).reticulumResources;
});

const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
const onClose = vi.fn();
const onShowInChat = vi.fn();
const dialog = (more: Partial<ComponentProps<typeof ChatFilesDialog>>) => (
  <ThemeProvider theme={createTheme()}>
    <ChatFilesDialog
      knownNames={
        new Map([
          [MAPLE, 'Maple'],
          [OTTER, 'Otter'],
        ])
      }
      myAddress="Qme"
      onClose={onClose}
      onShowInChat={onShowInChat}
      place={{ groupId: 7, type: 'group' }}
      {...more}
    />
  </ThemeProvider>
);
const show = async (
  more: Partial<ComponentProps<typeof ChatFilesDialog>> = {}
) => {
  const { rerender } = render(dialog(more));
  await waitFor(() =>
    expect(screen.queryAllByText('Reading the messages')).toEqual([])
  );
  return {
    change: (now: typeof more) => rerender(dialog({ ...more, ...now })),
  };
};
const kind = (name: string) =>
  screen.getByRole('button', { name: new RegExp(`^${name} \\d+$`) });
const kinds = () =>
  within(screen.getByRole('group', { name: 'Kinds' }))
    .getAllByRole('button')
    .map(({ textContent }) => textContent);
const arrive = (letter: string) => {
  here.add(hashOf(letter));
  act(() =>
    resourceListeners.forEach((tell) =>
      tell({ complete: true, fileHash: hashOf(letter) })
    )
  );
};

describe('the files of a chat', () => {
  it('stand by kind with their numbers, the newest first, under months', async () => {
    await show();
    expect(screen.getByRole('heading', { name: 'Files 5' })).toBeVisible();
    expect(kinds()).toEqual([
      'Media 2',
      'Files 2',
      'Links 1',
      'Sound 0',
      'GIFs 0',
    ]);
    expect(kind('Media')).toHaveAttribute('aria-pressed', 'true');

    await user.click(kind('Files'));
    expect(
      screen
        .getAllByRole('button', { name: /^Download / })
        .map((row) => row.getAttribute('aria-label'))
    ).toEqual(['Download Garden plan.pdf, 2 KB', 'Download list.txt, 2 KB']);
    expect(
      screen
        .getAllByRole('heading', { level: 3 })
        .map(({ textContent }) => textContent)
    ).toEqual(['December', 'November']);
    expect(
      await screen.findByText(/^Dec 18 · Maple · #garden-tools$/)
    ).toBeVisible();
    expect(screen.getByText('Goes back to November 20')).toBeVisible();
  });

  it('open on the first kind that has something', async () => {
    entries = entries.filter(({ eventId }) => eventId === 'link');
    await show();
    await waitFor(() =>
      expect(kind('Links')).toHaveAttribute('aria-pressed', 'true')
    );
    expect(screen.getByText('the tea page')).toBeVisible();
    // What somebody wrote for a link never hides where it leads.
    expect(screen.getByText('example.org/tea')).toBeVisible();
  });

  it('say of a link where it leads, never the same words twice', async () => {
    entries = [
      entry('links', 1, {
        text: 'www.example.org https://example.net/map/lake qortal://APP/Opened-App qortal://use-group/action-join/groupid-7',
      }),
    ];
    await show();
    await waitFor(() => expect(kind('Links')).toHaveTextContent('Links 4'));
    const said = [...document.querySelectorAll('[role="listitem"]')].map(
      (row) =>
        [...row.querySelectorAll('button > span > span')]
          .slice(0, 2)
          .map(({ textContent }) => textContent)
    );
    expect(said).toEqual([
      ['example.org', 'https://www.example.org/'],
      ['example.net/map/lake', 'example.net'],
      ['Opened-App', 'qortal://APP/Opened-App'],
      ['Link to a group', 'qortal://use-group/action-join/groupid-7'],
    ]);
  });

  it('are found by a word and by who sent them, with the numbers of what is found', async () => {
    await show();
    await user.type(
      screen.getByRole('textbox', { name: 'Search files' }),
      'otter'
    );
    const ofOtter = ['Media 0', 'Files 1', 'Links 1', 'Sound 0', 'GIFs 0'];
    expect(kinds()).toEqual(ofOtter);
    expect(screen.getByText('Nothing found')).toBeVisible();
    // Esc clears the search first, and closes the list only the next time.
    await user.keyboard('{Escape}');
    expect(kinds()[0]).toBe('Media 2');
    expect(onClose).not.toHaveBeenCalled();

    await user.click(screen.getByRole('combobox', { name: 'Only from' }));
    await user.click(screen.getByRole('option', { name: 'Otter' }));
    expect(kinds()).toEqual(ofOtter);
  });

  it('lead to their message, from the dots and with a long press', async () => {
    await show({ canShowInChat: ({ eventId }) => eventId === 'plan' });
    await user.click(kind('Files'));
    expect(
      screen.queryByRole('button', { name: 'More for list.txt' })
    ).toBeNull();
    await user.click(
      screen.getByRole('button', { name: 'More for Garden plan.pdf' })
    );
    await user.click(screen.getByText('Show in chat'));
    expect(onShowInChat).toHaveBeenCalledWith(
      expect.objectContaining({ channelId: 'tools', eventId: 'plan' })
    );
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    fireEvent.contextMenu(
      screen.getByRole('button', { name: /^Download Garden plan/ })
    );
    await user.click(screen.getByText('Show in chat'));
    expect(onShowInChat).toHaveBeenCalledTimes(2);
  });

  it('are fetched only with a tap, and open once they have come', async () => {
    await show();
    await user.click(kind('Files'));
    expect(requested).not.toContain(hashOf('c'));
    await user.click(
      screen.getByRole('button', { name: /^Download Garden plan\.pdf/ })
    );
    await waitFor(() => expect(requested).toContain(hashOf('c')));
    expect(spies.openFileViewer).not.toHaveBeenCalled();
    arrive('c');
    await waitFor(() =>
      expect(spies.openFileViewer).toHaveBeenCalledWith({
        fileHash: hashOf('c'),
        fileName: 'Garden plan.pdf',
        fileSize: 2048,
        mimeType: 'application/pdf',
      })
    );
    await user.click(
      screen.getByRole('button', { name: 'Open: Garden plan.pdf' })
    );
    expect(spies.openFileViewer).toHaveBeenCalledTimes(2);
  });

  it('open nothing over the chat while the list waits behind it', async () => {
    const { change } = await show();
    await user.click(kind('Files'));
    await user.click(
      screen.getByRole('button', { name: /^Download Garden plan\.pdf/ })
    );
    await waitFor(() => expect(requested).toContain(hashOf('c')));
    change({ open: false });
    arrive('c');
    const row = await screen.findByRole('button', {
      hidden: true,
      name: 'Open: Garden plan.pdf',
    });
    await act(() => vi.advanceTimersByTimeAsync(500));
    // Nor when the list is back, as it was.
    change({ open: true });
    await act(() => vi.advanceTimersByTimeAsync(500));
    expect(row).toBeVisible();
    expect(spies.openFileViewer).not.toHaveBeenCalled();
  });

  it('fetch a picture by itself only when it was sent as one', async () => {
    entries.push(
      entry('scan', 0.5, { attachments: [file('e', 'scan.png', 'image/png')] })
    );
    await show();
    await waitFor(() => expect(requested).toContain(hashOf('a')));
    expect(requested).not.toContain(hashOf('e'));
    await user.click(screen.getByRole('button', { name: /^scan\.png/ }));
    await waitFor(() => expect(requested).toContain(hashOf('e')));
  });

  it('ask the node about a link only when it stays in sight', async () => {
    entries = [
      entry('video', 1, {
        text: '<p>qortal://APP/Q-Tube/video/Maple/qtube_vid_garden_metadata</p>',
      }),
    ];
    await show();
    await user.click(kind('Links'));
    const asked = () => fetched.filter((url) => url.includes('garden'));
    expect(asked()).toEqual([]);
    act(() => void vi.advanceTimersByTime(150));
    await waitFor(() => expect(asked()).not.toEqual([]));
  });

  it('fetch the small picture of a file only when it stays in sight', async () => {
    entries = [
      entry('film', 1, {
        attachments: [
          {
            ...file('f', 'Garden.pdf', 'application/pdf'),
            metadata: {
              small: {
                fileHash: hashOf('9'),
                height: 90,
                sizeBytes: 900,
                width: 120,
              },
            },
          } as any,
        ],
      }),
    ];
    await show();
    await user.click(kind('Files'));
    expect(requested).toEqual([]);
    act(() => void vi.advanceTimersByTime(150));
    await waitFor(() => expect(requested).toEqual([hashOf('9')]));
  });

  it('ask the node for the picture of a link only when it stays in sight', async () => {
    entries = [entry('link', 1, { text: '<p>qortal://APP/Garden/plants</p>' })];
    await show();
    await user.click(kind('Links'));
    const pictures = () => document.querySelectorAll('img').length;
    expect(pictures()).toBe(0);
    act(() => void vi.advanceTimersByTime(150));
    await waitFor(() => expect(pictures()).toBe(1));
  });

  it('say when one can not be fetched now, and try again', async () => {
    await show();
    await user.click(kind('Files'));
    const row = screen.getByRole('button', { name: /^Download list\.txt/ });
    await user.click(row);
    await waitFor(() => expect(requested).toEqual([hashOf('d')]));
    act(() =>
      resourceListeners.forEach((tell) =>
        tell({ failed: true, fileHash: hashOf('d') })
      )
    );
    expect(
      await within(row).findByText('File unavailable · Try again')
    ).toBeVisible();
    await user.click(row);
    await waitFor(() => expect(requested).toHaveLength(2));
  });

  it('open a link only with a tap, and leave for one that opens in GO', async () => {
    entries.push(entry('app', 1, { text: 'qortal://APP/Opened-App' }));
    await show();
    await user.click(kind('Links'));
    expect(spies.openTextLink).not.toHaveBeenCalled();
    expect(fetched.filter((url) => url.includes('example.org'))).toEqual([]);
    expect(document.querySelector('img[src*="example.org"]')).toBeNull();
    await user.click(
      screen.getByRole('button', { name: /the tea page, example\.org/ })
    );
    expect(spies.openTextLink).toHaveBeenCalledWith('https://example.org/tea');
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: /^Open: Opened-App/ }));
    expect(spies.openTextLink).toHaveBeenCalledWith('qortal://APP/Opened-App');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('open a picture large among the others, and Esc is then for the picture', async () => {
    here.add(hashOf('a'));
    here.add(hashOf('b'));
    await show();
    const tiles = () => document.querySelectorAll('[data-chat-file]');
    await waitFor(() => expect(tiles()).toHaveLength(2));
    await user.click(tiles()[0]);
    const large = await screen.findByTestId('large');
    // The oldest first: a swipe goes on to older or newer ones.
    expect(large).toHaveTextContent('1 of 2');
    expect(large).toHaveTextContent(`resource://${hashOf('a')}`);
    await user.keyboard('{Escape}');
    expect(onClose).not.toHaveBeenCalled();
    await user.click(screen.getByText('close the picture'));
    expect(screen.queryByTestId('large')).toBeNull();
  });

  it('show a GIF out of the library, and one that is closed only in its message', async () => {
    entries = [
      entry('gif', 1, {
        images: [
          {
            identifier: 'cat',
            libraryGif: true,
            name: 'gifs',
            service: 'IMAGE',
          },
        ] as never,
      }),
      entry('closed', 2, {
        attachments: [
          { ...file('e', 'closed.png', 'image/png'), encrypted: true },
        ] as never,
      }),
    ];
    await show();
    expect(kinds()).toEqual([
      'Media 0',
      'Files 1',
      'Links 0',
      'Sound 0',
      'GIFs 1',
    ]);
    await user.click(kind('GIFs'));
    const gif = await screen.findByRole('button', { name: /^GIF, Maple/ });
    // It moves in the list already.
    await waitFor(() =>
      expect(gif.querySelector('img')).toHaveAttribute('src', 'blob:gif')
    );
    await user.click(gif);
    expect(await screen.findByTestId('large')).toHaveTextContent('blob:gif');
    await user.click(screen.getByText('close the picture'));
    await user.click(kind('Files'));
    await user.click(screen.getByRole('button', { name: 'Open: closed.png' }));
    expect(requested).toEqual([]);
    expect(onShowInChat).toHaveBeenCalledWith(
      expect.objectContaining({ eventId: 'closed' })
    );
  });

  it('take up what is sent while they are shown', async () => {
    await show();
    entries.push(
      entry('new', 0, {
        attachments: [file('e', 'new.zip', 'application/zip')],
      })
    );
    act(() =>
      listeners.forEach((tell) =>
        tell({
          event: {
            channelId: 'general',
            eventId: 'new',
            eventType: 'message',
            groupId: 7,
          },
        })
      )
    );
    await waitFor(() => expect(kind('Files')).toHaveTextContent('Files 3'));
  });

  it('ask the others for older messages only when told to', async () => {
    await show();
    const further = screen.getByRole('button', { name: 'Look further back' });
    expect(lookFurtherBack).not.toHaveBeenCalled();
    await user.click(further);
    expect(lookFurtherBack).toHaveBeenCalledWith(7, undefined);
    expect(await screen.findByText('No older messages came')).toBeVisible();
  });

  it('say so when there is nothing', async () => {
    entries = [];
    await show();
    expect(await screen.findByText('Nothing here yet')).toBeVisible();
  });

  it('lead to Q-Manager in a group, and are there in a direct chat too', async () => {
    const onOpenQManager = vi.fn();
    await show({ onOpenQManager });
    await user.click(screen.getByRole('button', { name: 'More' }));
    await user.click(screen.getByText('Open Q-Manager'));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onOpenQManager).toHaveBeenCalledTimes(1);
    cleanup();

    await show({
      place: { myAddress: 'Qme', peerAddress: MAPLE, type: 'direct' },
    });
    expect(kinds()[0]).toBe('Media 2');
    expect(screen.queryByRole('button', { name: 'More' })).toBeNull();
    // Nobody else has the messages of the two.
    expect(
      screen.queryByRole('button', { name: 'Look further back' })
    ).toBeNull();
  });
});
