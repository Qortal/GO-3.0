import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';

const mockExecuteEvent = vi.fn();
vi.mock('../../../utils/events', () => ({
  executeEvent: (...args: unknown[]) => mockExecuteEvent(...args),
  subscribeToEvent: vi.fn(),
  unsubscribeFromEvent: vi.fn(),
}));

vi.mock('../../../plugins/ShareReceiver', () => ({
  ShareReceiver: {
    setShareTarget: vi.fn(async () => undefined),
    getPendingShare: vi.fn(async () => []),
    consumeSharedFile: vi.fn(async () => undefined),
    addShareListener: vi.fn(async () => null),
  },
  isShareReceiverAvailable: () => false,
}));

// The GIF library is not the point here.
vi.mock('../../Chat/gifs/ChatGifPicker', () => ({
  ChatGifPicker: () => <div>gif library</div>,
}));

// A plain field for the rich editor: typing in it gives the composer the
// document Torq's editor would.
vi.mock('./TorqTextEditor', async () => {
  const { plainTextToTorqDoc } = await import('./torqRichText');
  return {
    TorqTextEditor: ({
      autoFocus,
      onChange,
    }: {
      autoFocus?: boolean;
      onChange: (doc: unknown) => void;
    }) => (
      <textarea
        aria-label="post text"
        data-autofocus={autoFocus ? 'yes' : 'no'}
        onChange={(event) => onChange(plainTextToTorqDoc(event.target.value))}
      />
    ),
  };
});

// The node asked who owns the chosen name (stubNameOwners answers).
vi.mock('../../../utils/globalApi', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../../../utils/globalApi')>()),
  getBaseApiReact: () => 'http://node.test',
}));

const publishTorqPost = vi.hoisted(() => vi.fn());
vi.mock('./torqPublish', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./torqPublish')>()),
  publishTorqPost,
}));

// jsdom has no canvas to shrink a cover with. null is a picture the WebView
// can't draw.
const drawn = vi.hoisted(() => ({ cover: null as Blob | null }));
vi.mock('compressorjs', () => ({
  default: class {
    constructor(
      _file: Blob,
      opts: { success: (result: Blob) => void; error: (err: Error) => void }
    ) {
      if (drawn.cover) opts.success(drawn.cover);
      else opts.error(new Error('Failed to load the image.'));
    }
  },
}));

// How far the soft keyboard covers the screen (0 while it is down). Moved
// with setKeyboard, which tells the composer as the real hook would.
const keyboard = vi.hoisted(() => ({
  inset: 0,
  listeners: new Set<() => void>(),
}));
vi.mock('../../../hooks/useSoftKeyboardInset', async (importOriginal) => {
  const { useSyncExternalStore } = await import('react');
  return {
    ...(await importOriginal<
      typeof import('../../../hooks/useSoftKeyboardInset')
    >()),
    useSoftKeyboardInset: () =>
      useSyncExternalStore(
        (listener) => {
          keyboard.listeners.add(listener);
          return () => {
            keyboard.listeners.delete(listener);
          };
        },
        () => keyboard.inset
      ),
  };
});
const setKeyboard = (inset: number) =>
  act(() => {
    keyboard.inset = inset;
    keyboard.listeners.forEach((listener) => listener());
  });

// What the "Torq" share-sheet entry left for the composer (quitterShareIntake).
const shared = vi.hoisted(() => ({ media: null as unknown }));
vi.mock('./quitterShareIntake', () => ({
  QUITTER_SHARED_MEDIA_EVENT: 'quitterSharedMedia',
  takePendingQuitterShare: () => {
    const media = shared.media;
    shared.media = null;
    return media;
  },
}));

i18n.init({
  lng: 'en',
  fallbackLng: 'en',
  resources: {
    en: {
      group: {
        home_composer: {
          action_rev: 'Rev',
          add_thumbnail: 'add thumbnail',
          change_thumbnail: 'change thumbnail',
          remove_file: 'remove {{name}}',
          rev_aria: 'make a Rev in Torq',
          open_app: 'open {{app}}',
          open_latest_post: 'open latest post',
          post_to: 'post to {{app}}',
          published_to: 'published to {{app}}',
          status: { preparing: 'preparing…', published: 'published' },
        },
      },
      core: {
        action: { cancel: 'cancel', hide: 'hide', publish: 'publish' },
        video_publisher: {
          cover: { image_failed: "That image couldn't be read." },
        },
      },
    },
  },
  interpolation: { escapeValue: false },
});

import { getDefaultStore } from 'jotai';
import { userInfoAtom } from '../../../atoms/global';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import {
  mobileContentBehindTabBarAtom,
  mobileTabBarCoveredAtom,
} from '../../Mobile/mobileTabBarCover';
import {
  chooseName,
  chosenNameFor,
  rememberAccountNames,
  resetChosenNameMemory,
} from '../../../utils/chosenName';
import { HomeQuitterComposer } from './HomeQuitterComposer';
import {
  clearQuitterComposerSession,
  homeComposerOpenAtom,
} from './quitterComposerSession';

const renderComposer = (onPublished = vi.fn()) => {
  render(
    <ThemeProvider theme={createTheme()}>
      <I18nextProvider i18n={i18n}>
        <HomeQuitterComposer onPublished={onPublished} />
      </I18nextProvider>
    </ThemeProvider>
  );
  return onPublished;
};

const entry = () => screen.getByRole('button', { name: 'Post to Torq' });
const typePost = (text: string) =>
  fireEvent.change(screen.getByRole('textbox', { name: 'post text' }), {
    target: { value: text },
  });

beforeEach(() => {
  keyboard.inset = 0;
  mockExecuteEvent.mockClear();
  publishTorqPost.mockReset();
  localStorage.clear();
  resetChosenNameMemory();
  clearQuitterComposerSession();
  getDefaultStore().set(userInfoAtom, { name: 'Alice' } as any);
});

afterEach(() => {
  vi.unstubAllGlobals();
});

/**
 * Core's answers to /names/{name}: the owner's address, or the node failing
 * (undefined).
 */
const stubNameOwners = (owners: Record<string, string | undefined>) => {
  const asked: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string) => {
      const name = decodeURIComponent(
        String(input).match(/\/names\/([^/?]+)$/)?.[1] ?? ''
      );
      asked.push(name);
      const owner = owners[name];
      if (owner === undefined) throw new Error('node unreachable');
      return {
        ok: true,
        status: 200,
        json: async () => ({ name, owner }),
      } as Response;
    })
  );
  return asked;
};

/** An account with two names that chose its second, Bob. */
const chooseBob = (address: string) => {
  getDefaultStore().set(userInfoAtom, { address, name: 'Alice' } as any);
  rememberAccountNames(address, ['Alice', 'Bob']);
  chooseName(address, 'Bob', 'Alice');
};

describe('HomeQuitterComposer in the Torq feed window', () => {
  it('folds to a Post to Torq entry that opens the composer in place', () => {
    renderComposer();
    expect(screen.queryByRole('textbox', { name: 'post text' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Publish' })).toBeNull();

    fireEvent.click(entry());

    const editor = screen.getByRole('textbox', { name: 'post text' });
    // The cursor goes in, so the keyboard comes up with the composer.
    expect(editor).toHaveAttribute('data-autofocus', 'yes');
    expect(screen.getByRole('button', { name: 'Publish' })).toBeDisabled();
    expect(getDefaultStore().get(homeComposerOpenAtom)).toBe(true);
    // Torq only: no Torq | Quitter switch any more.
    expect(screen.queryByRole('group', { name: 'Publish to' })).toBeNull();
    expect(screen.queryByText('Quitter')).toBeNull();
  });

  it('folds away on Cancel and keeps the draft for next time', () => {
    renderComposer();
    fireEvent.click(entry());
    typePost('Half a thought');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));

    expect(screen.queryByRole('textbox', { name: 'post text' })).toBeNull();
    expect(getDefaultStore().get(homeComposerOpenAtom)).toBe(false);
    // The entry shows the draft's first line.
    expect(entry()).toHaveTextContent('Half a thought');

    fireEvent.click(entry());
    expect(screen.getByRole('textbox', { name: 'post text' })).toBeVisible();
  });

  it('folds with the arrow beside the title, too', () => {
    renderComposer();
    fireEvent.click(entry());
    fireEvent.click(screen.getByRole('button', { name: 'Hide' }));
    expect(screen.queryByRole('textbox', { name: 'post text' })).toBeNull();
  });

  it('publishes to Torq, folds away and hands the post to the feed', async () => {
    const post = { name: 'Alice', text: 'Hello Torq', timestamp: 1700 };
    publishTorqPost.mockResolvedValue({ postIdentifier: 'qpost-1', post });
    const onPublished = renderComposer();

    fireEvent.click(entry());
    typePost('Hello Torq');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));

    await waitFor(() =>
      expect(onPublished).toHaveBeenCalledWith({
        author: 'Alice',
        post,
        postIdentifier: 'qpost-1',
      })
    );
    expect(publishTorqPost).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Hello Torq', userName: 'Alice' })
    );
    // Folded again, the draft gone, and a way to the post in Torq.
    expect(screen.queryByRole('textbox', { name: 'post text' })).toBeNull();
    expect(entry()).toHaveTextContent('Post to Torq');
    expect(screen.getByText('Published to Torq')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Open latest post' }));
    expect(mockExecuteEvent).toHaveBeenCalledWith('addTab', {
      data: {
        identifier: '',
        name: 'Torq',
        path: 'post/Alice/qpost-1',
        service: 'APP',
      },
    });
  });

  it('posts under the name chosen in the account panel', async () => {
    const address = 'QAliceAddress';
    chooseBob(address);
    const asked = stubNameOwners({ Bob: address });
    const post = { name: 'Bob', text: 'Hello as Bob', timestamp: 1700 };
    publishTorqPost.mockResolvedValue({ postIdentifier: 'qpost-2', post });
    const onPublished = renderComposer();

    fireEvent.click(entry());
    typePost('Hello as Bob');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));

    await waitFor(() =>
      expect(onPublished).toHaveBeenCalledWith({
        author: 'Bob',
        post,
        postIdentifier: 'qpost-2',
      })
    );
    expect(publishTorqPost).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Hello as Bob', userName: 'Bob' })
    );
    // Core was asked whether the account still owns it.
    expect(asked).toEqual(['Bob']);
  });

  it('posts under the primary name once Core gives the chosen one to another account', async () => {
    const address = 'QAliceAddress';
    chooseBob(address);
    // Bob was sold while GO ran.
    stubNameOwners({ Bob: 'QBuyerAddress' });
    const post = { name: 'Alice', text: 'Still me', timestamp: 1700 };
    publishTorqPost.mockResolvedValue({ postIdentifier: 'qpost-3', post });
    const onPublished = renderComposer();

    fireEvent.click(entry());
    typePost('Still me');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));

    await waitFor(() =>
      expect(onPublished).toHaveBeenCalledWith({
        author: 'Alice',
        post,
        postIdentifier: 'qpost-3',
      })
    );
    expect(publishTorqPost).toHaveBeenCalledTimes(1);
    expect(publishTorqPost).toHaveBeenCalledWith(
      expect.objectContaining({ text: 'Still me', userName: 'Alice' })
    );
    // The choice is dropped everywhere, not only for this post.
    expect(chosenNameFor(address)).toBeNull();
  });

  it('asks Core again for the next post after the chosen name was sold', async () => {
    const address = 'QAliceAddress';
    chooseBob(address);
    stubNameOwners({ Bob: address });
    publishTorqPost.mockResolvedValue({
      postIdentifier: 'qpost-5',
      post: { name: 'Bob', text: 'First', timestamp: 1700 },
    });
    const onPublished = renderComposer();
    fireEvent.click(entry());
    typePost('First');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(1));
    expect(publishTorqPost).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: 'First', userName: 'Bob' })
    );

    // Bob is sold a minute later, well within the time Core's earlier
    // answer is kept.
    const asked = stubNameOwners({ Bob: 'QBuyerAddress' });
    publishTorqPost.mockResolvedValue({
      postIdentifier: 'qpost-6',
      post: { name: 'Alice', text: 'Second', timestamp: 1760 },
    });
    fireEvent.click(entry());
    typePost('Second');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));
    await waitFor(() => expect(onPublished).toHaveBeenCalledTimes(2));

    expect(asked).toEqual(['Bob']);
    expect(publishTorqPost).toHaveBeenLastCalledWith(
      expect.objectContaining({ text: 'Second', userName: 'Alice' })
    );
    expect(chosenNameFor(address)).toBeNull();
  });

  it("posts under the chosen name while Core can't say who owns it", async () => {
    const address = 'QAliceAddress';
    chooseBob(address);
    stubNameOwners({});
    publishTorqPost.mockResolvedValue({
      postIdentifier: 'qpost-4',
      post: { name: 'Bob', text: 'Offline check', timestamp: 1700 },
    });
    renderComposer();

    fireEvent.click(entry());
    typePost('Offline check');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));

    await waitFor(() =>
      expect(publishTorqPost).toHaveBeenCalledWith(
        expect.objectContaining({ text: 'Offline check', userName: 'Bob' })
      )
    );
    expect(chosenNameFor(address)).toBe('Bob');
  });

  it('stays open with the draft when publishing fails', async () => {
    publishTorqPost.mockRejectedValue(new Error('node said no'));
    const onPublished = renderComposer();
    fireEvent.click(entry());
    typePost('Try this');
    fireEvent.click(screen.getByRole('button', { name: 'Publish' }));

    expect(await screen.findByText('node said no')).toBeInTheDocument();
    expect(screen.getByRole('textbox', { name: 'post text' })).toBeVisible();
    expect(onPublished).not.toHaveBeenCalled();
  });

  it('opens with a photo shared to Torq and scrolls Home to it', async () => {
    const { createObjectURL } = URL;
    const { scrollIntoView } = Element.prototype;
    const scrolled = vi.fn();
    URL.createObjectURL = vi.fn(() => 'blob:shared-photo');
    // jsdom has none: the composer brings itself into view with it.
    Element.prototype.scrollIntoView = scrolled;
    try {
      const photo = new File([new Uint8Array([0xff, 0xd8, 0xff])], 'IMG.jpg', {
        type: 'image/jpeg',
      });
      shared.media = {
        images: [{ file: photo, mimeType: 'image/jpeg' }],
        video: null,
      };
      // As on a cold start from the share sheet: the composer mounts after
      // the share arrived and takes it.
      renderComposer();

      expect(getDefaultStore().get(homeComposerOpenAtom)).toBe(true);
      expect(screen.getByRole('textbox', { name: 'post text' })).toBeVisible();
      expect(document.querySelector('img[src="blob:shared-photo"]')).not.toBe(
        null
      );
      // A photo alone is a post.
      expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled();
      await waitFor(
        () =>
          expect(scrolled).toHaveBeenCalledWith({
            behavior: 'smooth',
            block: 'start',
          }),
        { timeout: 2000 }
      );
    } finally {
      URL.createObjectURL = createObjectURL;
      Element.prototype.scrollIntoView = scrollIntoView;
    }
  });

  describe('with a file attached', () => {
    const { createObjectURL, revokeObjectURL } = URL;
    beforeEach(() => {
      vi.spyOn(console, 'warn').mockImplementation(() => undefined);
      URL.createObjectURL = vi.fn(() => 'blob:cover');
      URL.revokeObjectURL = vi.fn();
      drawn.cover = new Blob(
        [
          readFileSync(
            resolve(
              __dirname,
              '../../../utils/__fixtures__/media-metadata/clean.jpg'
            )
          ),
        ],
        { type: 'image/jpeg' }
      );
    });
    afterEach(() => {
      URL.createObjectURL = createObjectURL;
      URL.revokeObjectURL = revokeObjectURL;
    });

    const attachPdfAndPickCover = () => {
      renderComposer();
      fireEvent.click(entry());
      typePost('Read this');
      // The file button's input: the only one that takes any type.
      fireEvent.change(
        document.querySelector('input[type="file"]:not([accept])')!,
        {
          target: {
            files: [
              new File(['%PDF-1'], 'notes.pdf', { type: 'application/pdf' }),
            ],
          },
        }
      );
      fireEvent.click(screen.getByRole('button', { name: 'Add thumbnail' }));
      fireEvent.change(screen.getByTestId('composer-thumbnail-input'), {
        target: {
          files: [new File(['png'], 'pic.png', { type: 'image/png' })],
        },
      });
    };

    const expectUnreadableCoverRefused = async () => {
      expect(
        await screen.findByText("That image couldn't be read.")
      ).toBeInTheDocument();
      expect(screen.getByRole('textbox', { name: 'post text' })).toHaveValue(
        'Read this'
      );
      expect(screen.getByText('notes')).toBeInTheDocument();
      expect(
        screen.getByRole('button', { name: 'Add thumbnail' })
      ).toBeInTheDocument();
    };

    it('shows the picked cover on its card', async () => {
      attachPdfAndPickCover();

      expect(
        await screen.findByRole('button', { name: 'Change thumbnail' })
      ).toBeInTheDocument();
      expect(document.querySelector('img[src="blob:cover"]')).not.toBe(null);
    });

    it("says so when the cover can't be read, and keeps the draft", async () => {
      drawn.cover = null;
      attachPdfAndPickCover();
      await expectUnreadableCoverRefused();
    });

    it("keeps the draft when the cover's preview can't be made", async () => {
      URL.createObjectURL = vi.fn(() => {
        throw new TypeError('Overload resolution failed.');
      });
      attachPdfAndPickCover();
      await expectUnreadableCoverRefused();
    });

    it('lets go of a cover whose file was removed meanwhile', async () => {
      attachPdfAndPickCover();
      fireEvent.click(screen.getByRole('button', { name: /^Remove notes/ }));
      await waitFor(() =>
        expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:cover')
      );
      expect(screen.queryByText('notes')).toBe(null);
    });
  });

  it('opens Torq from its logo and Torq Rev from the Rev button', () => {
    renderComposer();
    fireEvent.click(screen.getByRole('button', { name: 'Open Torq' }));
    expect(mockExecuteEvent).toHaveBeenCalledWith('addTab', {
      data: { identifier: '', name: 'Torq', service: 'APP' },
    });
    expect(mockExecuteEvent).toHaveBeenCalledWith('open-apps-mode', {});

    mockExecuteEvent.mockClear();
    fireEvent.click(screen.getByRole('button', { name: 'Make a Rev in Torq' }));
    expect(mockExecuteEvent).toHaveBeenCalledWith('addTab', {
      data: {
        identifier: '',
        name: 'Torq',
        navigateIfAlreadyOpen: true,
        path: 'rev/new',
        service: 'APP',
      },
    });
  });
});

describe('HomeQuitterComposer and the floating tab buttons', () => {
  const covered = () => getDefaultStore().get(mobileTabBarCoveredAtom);
  const editor = () => screen.getByRole('textbox', { name: 'post text' });
  // Immersive mode on: Home runs on behind the buttons.
  const setContentBehind = (behind: boolean) =>
    act(() => getDefaultStore().set(mobileContentBehindTabBarAtom, behind));

  beforeEach(() => {
    getDefaultStore().set(mobileContentBehindTabBarAtom, true);
  });

  it('moves them aside while typing in it with the keyboard up', () => {
    renderComposer();
    fireEvent.click(entry());
    fireEvent.focus(editor());
    expect(covered()).toBe(false);
    setKeyboard(300);
    expect(covered()).toBe(true);

    // The keyboard goes down with the cursor still in: they come back, and
    // step aside again when it comes up.
    setKeyboard(0);
    expect(covered()).toBe(false);
    setKeyboard(300);
    expect(covered()).toBe(true);

    // Folding the composer away brings them back.
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(covered()).toBe(false);
  });

  it('brings them back when the typing moves out of it', () => {
    renderComposer();
    render(<input aria-label="elsewhere on Home" />);
    const elsewhere = screen.getByRole('textbox', {
      name: 'elsewhere on Home',
    });
    fireEvent.click(entry());
    fireEvent.focus(editor());
    setKeyboard(300);
    expect(covered()).toBe(true);

    // The cursor goes to a field outside the composer, the keyboard stays.
    fireEvent.focus(elsewhere);
    expect(covered()).toBe(false);
    // Typing there, the keyboard going down and up again leaves them be.
    setKeyboard(0);
    setKeyboard(300);
    expect(covered()).toBe(false);

    // Back in the composer, then the focus goes nowhere.
    fireEvent.focus(editor());
    expect(covered()).toBe(true);
    fireEvent.blur(editor());
    expect(covered()).toBe(false);
  });

  it('leaves them in place when Home ends above them', () => {
    getDefaultStore().set(mobileContentBehindTabBarAtom, false);
    renderComposer();
    fireEvent.click(entry());
    fireEvent.focus(editor());
    setKeyboard(300);
    expect(covered()).toBe(false);

    // Immersive mode comes on while typing: now they would be in the way.
    setContentBehind(true);
    expect(covered()).toBe(true);
    setContentBehind(false);
    expect(covered()).toBe(false);
  });

  it('leaves them in place with the keyboard up and the composer folded', () => {
    renderComposer();
    render(<input aria-label="elsewhere on Home" />);
    fireEvent.focus(screen.getByRole('textbox', { name: 'elsewhere on Home' }));
    setKeyboard(300);
    expect(covered()).toBe(false);
  });
});

describe('Android Back in the Torq composer', () => {
  it('closes the GIF picker, and GO stays', async () => {
    renderComposer();
    fireEvent.click(entry());
    fireEvent.click(screen.getByRole('button', { name: /add_gif/ }));
    await screen.findByText('gif library');

    const back = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
    act(() => {
      window.dispatchEvent(back);
    });
    expect(back.defaultPrevented).toBe(true);
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The composer stays open with it.
    expect(screen.getByRole('textbox', { name: 'post text' })).toBeVisible();
  });
});
