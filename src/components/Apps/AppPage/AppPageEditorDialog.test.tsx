import React, { createContext } from 'react';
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

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const show = vi.fn();
const getFee = vi.fn();
vi.mock('../../../App', () => ({
  getBaseApiReact: () => 'http://node',
  QORTAL_APP_CONTEXT: createContext({
    show: (...args: unknown[]) => show(...args),
  }),
}));
vi.mock('../../../background/background', () => ({
  getFee: (...args: unknown[]) => getFee(...args),
  createEndpoint: vi.fn(async (path: string) => `http://node${path}`),
}));
const { publishedAvatar } = vi.hoisted(() => ({ publishedAvatar: vi.fn() }));
vi.mock('../../../utils/ownQdnAvatarPublish', () => ({
  applyPublishedOwnAvatar: publishedAvatar,
}));
vi.mock('../../../lib/qdnAvatars', () => ({
  useQdnAvatar: () => ({ src: 'blob:icon' }),
}));
vi.mock('./screenshotImage', () => ({
  MAX_IMAGE_FILE_BYTES: 15 * 1024 * 1024,
  encodeSquareIcon: vi.fn(
    async () => new Blob([new Uint8Array([5])], { type: 'image/webp' })
  ),
}));

import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import { closeGoWindows } from '../../../utils/closeGoWindows';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../../utils/events';
import { clearAppPageEdits } from './appPageEdits';
import { AppPageEditorDialog } from './AppPageEditorDialog';

const OLD_SIG =
  '5HaYMw82wjG8k2Ddq6ccr7hDcjz58hK2GjhFzVbSKMFDE8hRqkG3QXQrNNLmmKZN';
const NEW_SIG =
  '4m4Stt148xFBfqCQ15zCVJghn1HVKhfrMUTy1uDZxVPXHTGNxtpz4G1L6pGtezNj';

const app = {
  name: 'MyApp',
  service: 'APP',
  latestSignature: OLD_SIG,
  size: 2048,
  metadata: {
    title: 'My App',
    description: 'Short',
    category: 'SOCIAL',
    tags: ['a'],
  },
};
const page = {
  about: 'Story',
  whatsNew: 'Notes',
  version: '1.0',
  links: {},
  appSignature: OLD_SIG,
  updated: 1,
};

type EditorProps = Partial<Parameters<typeof AppPageEditorDialog>[0]>;

const editor = (props: EditorProps) => (
  <ThemeProvider theme={createTheme()}>
    <I18nextProvider i18n={i18n}>
      <AppPageEditorDialog
        app={app}
        initialTab="page"
        onClose={vi.fn()}
        onSaved={vi.fn()}
        open
        page={page}
        shots={null}
        {...props}
      />
    </I18nextProvider>
  </ThemeProvider>
);

/** Named for the number of changes once there are any. */
const publishButton = () =>
  screen.getByRole('button', { name: /^(app_page\.edit|action)\.publish$/ });
const typeAbout = (value: string) =>
  fireEvent.change(screen.getByLabelText('app_page.edit.about'), {
    target: { value },
  });
const press = (name: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name }));
  });
/** Android's Back; true when something took it. */
const back = () => {
  const event = new Event(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

const renderEditor = (
  onSaved = vi.fn(),
  onClose = vi.fn(),
  props: EditorProps = {}
) => {
  const view = render(editor({ onSaved, onClose, ...props }));
  return { onSaved, onClose, view };
};

beforeEach(() => {
  clearAppPageEdits();
  show.mockReset().mockResolvedValue(undefined);
  publishedAvatar.mockReset();
  URL.createObjectURL = vi.fn(() => 'blob:picture');
  URL.revokeObjectURL = vi.fn();
  getFee.mockReset().mockResolvedValue({ fee: '0.01' });
  window.sendMessage = vi.fn().mockResolvedValue({ signature: NEW_SIG });
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    const json = (value: unknown) => new Response(JSON.stringify(value));
    if (url.includes('/resource/status/')) return json({ status: 'READY' });
    return new Response('', { status: 404 });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('the page editor', () => {
  it('has nothing to publish until something changes', () => {
    renderEditor();
    expect(publishButton()).toBeDisabled();
  });

  it('publishes only the page text, for one fee', async () => {
    const { onSaved, onClose } = renderEditor();
    fireEvent.change(screen.getByLabelText('app_page.edit.about'), {
      target: { value: 'A new story' },
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'app_page.edit.publish' })
      );
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(show).toHaveBeenCalledWith(
      expect.objectContaining({ publishFee: '0.01 QORT' })
    );
    const calls = vi.mocked(window.sendMessage).mock.calls as any[];
    expect(calls).toHaveLength(1);
    expect(calls[0][1]).toMatchObject({
      service: 'JSON',
      identifier: 'qhub_app_page_v1_APP',
    });
    // The version still describes the same upload.
    expect(JSON.parse(atob(calls[0][1].data)).appSignature).toBe(OLD_SIG);
    expect(onSaved).toHaveBeenCalledWith(
      expect.objectContaining({
        page: expect.objectContaining({ about: 'A new story' }),
      })
    );
  });

  it('refuses links that are not web or qortal links', () => {
    renderEditor();
    fireEvent.change(screen.getByLabelText('app_page.links.website'), {
      target: { value: 'javascript:alert(1)' },
    });
    expect(screen.getByText('app_page.edit.link_invalid')).toBeInTheDocument();
    expect(publishButton()).toBeDisabled();

    // Another tab says what is wrong too, and leads back to it.
    fireEvent.click(
      screen.getByRole('tab', { name: 'app_page.edit.tab_icon' })
    );
    fireEvent.click(screen.getByRole('button', { name: /link_invalid/ }));
    expect(
      screen.getByRole('tab', { name: 'app_page.edit.tab_page' })
    ).toHaveAttribute('aria-selected', 'true');
  });

  it('stops and says why when a part fails', async () => {
    window.sendMessage = vi
      .fn()
      .mockResolvedValue({ error: 'Insufficient balance' });
    const { onClose } = renderEditor();
    fireEvent.change(screen.getByLabelText('app_page.edit.about'), {
      target: { value: 'Changed' },
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'app_page.edit.publish' })
      );
    });
    expect(await screen.findByText('Insufficient balance')).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe('the page editor, before and after the page loads', () => {
  it('fills in the page when it arrives after opening', () => {
    const { view } = renderEditor(vi.fn(), vi.fn(), { page: null });
    expect(screen.getByLabelText('app_page.edit.about')).toHaveValue('');
    view.rerender(editor({ page }));
    expect(screen.getByLabelText('app_page.edit.about')).toHaveValue('Story');
    // Nothing changed, so there's nothing to publish over the page.
    expect(publishButton()).toBeDisabled();
  });

  it('keeps what was typed when the page arrives later', () => {
    const { view } = renderEditor(vi.fn(), vi.fn(), { page: null });
    fireEvent.change(screen.getByLabelText('app_page.edit.about'), {
      target: { value: 'Typed first' },
    });
    view.rerender(editor({ page }));
    expect(screen.getByLabelText('app_page.edit.about')).toHaveValue(
      'Typed first'
    );
  });

  it('waits for a part that is still loading before it can be edited or published', () => {
    const { view } = renderEditor(vi.fn(), vi.fn(), {
      page: null,
      pageLoading: true,
      shotsLoading: true,
    });
    expect(screen.getByText('loading.generic')).toBeInTheDocument();
    expect(screen.queryByLabelText('app_page.edit.about')).toBeNull();
    fireEvent.click(
      screen.getByRole('tab', { name: 'app_page.edit.tab_screenshots' })
    );
    expect(screen.getByText('loading.generic')).toBeInTheDocument();
    expect(publishButton()).toBeDisabled();

    // Loaded: the page tab starts from the node's copy, not from blanks.
    view.rerender(editor({ page, pageLoading: false, shotsLoading: false }));
    fireEvent.click(
      screen.getByRole('tab', { name: 'app_page.edit.tab_page' })
    );
    expect(screen.getByLabelText('app_page.edit.about')).toHaveValue('Story');
    expect(screen.queryByText('loading.generic')).toBeNull();
  });

  it("won't publish a page or screenshots the node couldn't read", () => {
    renderEditor(vi.fn(), vi.fn(), {
      page: null,
      pageUnreadable: true,
      shotsUnreadable: true,
    });
    expect(
      screen.getByText('app_page.edit.page_unreadable')
    ).toBeInTheDocument();
    expect(screen.queryByLabelText('app_page.edit.about')).toBeNull();
    fireEvent.click(
      screen.getByRole('tab', { name: 'app_page.edit.tab_screenshots' })
    );
    expect(
      screen.getByText('app_page.edit.shots_unreadable')
    ).toBeInTheDocument();
    expect(publishButton()).toBeDisabled();
  });

  it('starts the screenshots from the ones just saved', () => {
    const saved = [
      { id: 'new-1', url: 'blob:new', caption: 'Fresh', blob: new Blob(['x']) },
    ];
    renderEditor(vi.fn(), vi.fn(), {
      initialTab: 'screenshots',
      savedShots: saved,
    });
    expect(screen.getByAltText('Fresh')).toBeInTheDocument();
    expect(publishButton()).toBeDisabled();
  });

  it('says so when the fee cannot be looked up', async () => {
    getFee.mockRejectedValue(new Error('Node unreachable'));
    const { onClose } = renderEditor();
    fireEvent.change(screen.getByLabelText('app_page.edit.about'), {
      target: { value: 'Changed' },
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'app_page.edit.publish' })
      );
    });
    expect(await screen.findByText('Node unreachable')).toBeInTheDocument();
    expect(show).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says something when a publish fails without a message', async () => {
    window.sendMessage = vi.fn().mockRejectedValue(undefined);
    renderEditor();
    fireEvent.change(screen.getByLabelText('app_page.edit.about'), {
      target: { value: 'Changed' },
    });
    await act(async () => {
      fireEvent.click(
        screen.getByRole('button', { name: 'app_page.edit.publish' })
      );
    });
    expect(
      await screen.findByText('message.error.generic')
    ).toBeInTheDocument();
  });
});

describe('the page editor, for screen readers', () => {
  it('is named by its title alone', () => {
    renderEditor();
    expect(
      screen.getByRole('dialog', { name: 'app_page.edit.title' })
    ).toHaveAccessibleDescription('app_page.edit.hint_parts');
  });

  it("shows Qortal's logo when the name has no picture yet", () => {
    renderEditor(vi.fn(), vi.fn(), { initialTab: 'icon' });
    const icon = screen.getByAltText('app_page.hero.icon_alt');
    fireEvent.error(icon);
    expect(screen.queryByAltText('app_page.hero.icon_alt')).toBeNull();
  });
});

describe('the page editor, when it is left', () => {
  it('closes at once when nothing was changed', () => {
    const { onClose } = renderEditor();
    expect(back()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("asks before Android's Back or Close throws changes away", async () => {
    const { onClose } = renderEditor();
    typeAbout('Half a story');
    expect(back()).toBe(true);
    expect(screen.getByText('publish_form.leave_text')).toBeInTheDocument();
    await press('publish_form.keep_editing');
    await waitFor(() =>
      expect(screen.queryByText('publish_form.leave_text')).toBeNull()
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText('app_page.edit.about')).toHaveValue(
      'Half a story'
    );

    // Back answers the question with no.
    await press('action.close');
    expect(back()).toBe(true);
    await waitFor(() =>
      expect(screen.queryByText('publish_form.leave_text')).toBeNull()
    );
    expect(onClose).not.toHaveBeenCalled();

    await press('action.close');
    await press('publish_form.discard');
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("keeps changes that GO's other windows closed over", () => {
    const { view, onClose } = renderEditor();
    typeAbout('Half a story');
    act(() => closeGoWindows());
    expect(onClose).toHaveBeenCalledTimes(1);
    view.rerender(editor({ open: false }));
    view.rerender(editor({ open: true }));
    expect(screen.getByLabelText('app_page.edit.about')).toHaveValue(
      'Half a story'
    );
    // Given up, they are gone.
    view.rerender(editor({ open: false }));
    view.rerender(editor({ open: true }));
    expect(screen.getByLabelText('app_page.edit.about')).toHaveValue('Story');
  });

  it('publishes on when it is closed, and says when that failed', async () => {
    const answers: ((value: unknown) => void)[] = [];
    window.sendMessage = vi.fn(
      () => new Promise((resolve) => answers.push(resolve))
    ) as unknown as typeof window.sendMessage;
    const notices: any[] = [];
    const onNotice = (event: any) => notices.push(event.detail);
    subscribeToEvent('openGlobalSnackBar', onNotice);
    const { view, onClose } = renderEditor();
    typeAbout('A new story');
    await press('app_page.edit.publish');
    expect(publishButton()).toBeDisabled();
    expect(screen.getByLabelText('app_page.edit.about')).toBeDisabled();

    // No question: nothing is lost.
    expect(back()).toBe(true);
    expect(screen.queryByText('publish_form.leave_text')).toBeNull();
    expect(onClose).toHaveBeenCalledTimes(1);
    view.rerender(editor({ open: false }));
    await act(async () => answers[0]({ error: 'Insufficient balance' }));
    unsubscribeFromEvent('openGlobalSnackBar', onNotice);
    expect(notices).toEqual([
      expect.objectContaining({
        type: 'error',
        message: 'Insufficient balance',
      }),
    ]);

    view.rerender(editor({ open: true }));
    expect(screen.getByLabelText('app_page.edit.about')).toHaveValue(
      'A new story'
    );
    expect(screen.getByText('Insufficient balance')).toBeInTheDocument();
    expect(publishButton()).toBeEnabled();
  });

  it('keeps changes put away when the page of the app goes too', () => {
    const about = () => screen.getByLabelText('app_page.edit.about');
    const putAway = () => {
      const { view } = renderEditor(vi.fn(), vi.fn(), { account: 'QMe' });
      typeAbout('Half a story');
      act(() => closeGoWindows());
      view.unmount();
    };
    putAway();
    // Another account doesn't get them.
    const other = renderEditor(vi.fn(), vi.fn(), { account: 'QOther' });
    expect(about()).toHaveValue('Story');
    other.view.unmount();

    const again = renderEditor(vi.fn(), vi.fn(), { account: 'QMe' });
    expect(about()).toHaveValue('Half a story');
    again.view.unmount();

    // Signed out, they are gone.
    putAway();
    act(() => executeEvent('logout-event', {}));
    renderEditor(vi.fn(), vi.fn(), { account: 'QMe' });
    expect(about()).toHaveValue('Story');
  });

  it('gives back only what failed when the page of the app went meanwhile', async () => {
    const answers: ((value: unknown) => void)[] = [];
    window.sendMessage = vi.fn(
      () => new Promise((resolve) => answers.push(resolve))
    ) as unknown as typeof window.sendMessage;
    const { view, onSaved } = renderEditor();
    typeAbout('A new story');
    fireEvent.click(
      screen.getByRole('tab', { name: 'app_page.edit.tab_icon' })
    );
    await act(async () => {
      fireEvent.change(screen.getByTestId('app-icon-input'), {
        target: {
          files: [
            new File([new Uint8Array([1])], 'a.png', { type: 'image/png' }),
          ],
        },
      });
    });
    await press('app_page.edit.publish');
    view.unmount();
    await act(async () => answers[0]({ signature: NEW_SIG }));
    await waitFor(() => expect(answers).toHaveLength(2));
    await act(async () => answers[1]({ error: 'Insufficient balance' }));
    expect(onSaved).toHaveBeenCalledTimes(1);

    // The text is out: the picture alone is left, for one fee.
    renderEditor();
    expect(screen.getByText('Insufficient balance')).toBeInTheDocument();
    expect(screen.getByLabelText('app_page.edit.about')).toHaveValue('Story');
    expect(screen.getByText('app_page.edit.part_icon')).toBeInTheDocument();
    expect(screen.queryByText('app_page.edit.part_page')).toBeNull();
  });

  it('keeps the changes when it is put away under the fee question', async () => {
    let decline: (reason?: unknown) => void = () => {};
    show.mockReturnValue(
      new Promise((_resolve, reject) => {
        decline = reject;
      })
    );
    const { view } = renderEditor();
    typeAbout('A new story');
    await press('app_page.edit.publish');
    act(() => closeGoWindows());
    view.unmount();
    await act(async () => decline());
    renderEditor();
    expect(screen.getByLabelText('app_page.edit.about')).toHaveValue(
      'A new story'
    );
  });

  it('asks before closing over what was typed, also while the page loads again', () => {
    const { view, onClose } = renderEditor();
    typeAbout('Half a story');
    view.rerender(editor({ onClose, page: null, pageLoading: true }));
    expect(back()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('publish_form.leave_text')).toBeInTheDocument();
  });

  it('publishes nothing and stays open when the fee is declined', async () => {
    show.mockRejectedValue(undefined);
    const { onClose } = renderEditor();
    typeAbout('A new story');
    await press('app_page.edit.publish');
    expect(window.sendMessage).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(publishButton()).toBeEnabled();
  });

  it('leads to the publish form for what belongs to the app', async () => {
    const onUpdateApp = vi.fn();
    const { onClose } = renderEditor(vi.fn(), vi.fn(), { onUpdateApp });
    typeAbout('Half a story');
    await press('developer.update');
    expect(onUpdateApp).not.toHaveBeenCalled();
    await press('publish_form.discard');
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(onUpdateApp).toHaveBeenCalledTimes(1);
  });
});

describe("the page editor's icon", () => {
  const choose = (file: File) =>
    act(async () => {
      fireEvent.change(screen.getByTestId('app-icon-input'), {
        target: { files: [file] },
      });
    });

  it("publishes the name's picture and shows it at once", async () => {
    const { onSaved, onClose } = renderEditor(vi.fn(), vi.fn(), {
      initialTab: 'icon',
      ownAddress: 'Qme',
    });
    await choose(
      new File([new Uint8Array([1])], 'i.png', { type: 'image/png' })
    );
    expect(screen.getByAltText('app_page.hero.icon_alt')).toHaveAttribute(
      'src',
      'blob:picture'
    );
    await press('app_page.edit.publish');
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(vi.mocked(window.sendMessage).mock.calls).toEqual([
      [
        'publishOnQDN',
        {
          data: 'BQ==',
          identifier: 'qortal_avatar',
          name: 'MyApp',
          service: 'THUMBNAIL',
          uploadType: 'base64',
        },
      ],
    ]);
    expect(publishedAvatar).toHaveBeenCalledWith(
      'MyApp',
      'data:image/webp;base64,BQ==',
      'Qme'
    );
    expect(onSaved).toHaveBeenCalledWith({ icon: true });
  });

  it('refuses what is no picture, and one that is too large', async () => {
    renderEditor(vi.fn(), vi.fn(), { initialTab: 'icon' });
    await choose(new File(['x'], 'i.gif', { type: 'image/gif' }));
    expect(
      screen.getByText('app_page.screenshots.not_an_image')
    ).toBeInTheDocument();
    const large = new File(['x'], 'i.png', { type: 'image/png' });
    Object.defineProperty(large, 'size', { value: 16 * 1024 * 1024 });
    await choose(large);
    expect(
      screen.getByText('app_page.screenshots.too_big')
    ).toBeInTheDocument();
    expect(publishButton()).toBeDisabled();
  });
});
