import { createContext, useContext, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { createTheme, ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://node',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));
vi.mock('../../background/background.ts', () => ({ getFee: vi.fn() }));
// Picking a file is not under test: a click hands over a PNG.
vi.mock('../../common/ImageUploader', async () => {
  const { PNG_BYTES } = await import('../../lib/qdnAvatars/testHarness');
  return {
    default: ({
      children,
      onPick,
    }: {
      children: ReactNode;
      onPick: (file: File) => void;
    }) => (
      <div>
        {children}
        <button
          onClick={() =>
            onPick(new File([PNG_BYTES], 'picture.png', { type: 'image/png' }))
          }
        >
          pick test picture
        </button>
      </div>
    ),
  };
});

import { QORTAL_APP_CONTEXT } from '../../App';
import { groupAvatarAdminNamesAtom } from '../../atoms/global';
import { getFee } from '../../background/background.ts';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import { useModal } from '../../hooks/useModal';
import { qdnAvatarKey } from '../../lib/qdnAvatars';
import {
  setQdnAvatarApiBaseResolver,
  setQdnAvatarCacheForTests,
} from '../../lib/qdnAvatars/defaultCache';
import {
  createAvatarTestHarness,
  PNG_BYTES,
} from '../../lib/qdnAvatars/testHarness';
import { subscribeToEvent, unsubscribeFromEvent } from '../../utils/events';
import {
  GROUP_AVATAR_CHECK_TIMEOUT_MS,
  GroupAvatarAdminDialog,
} from './GroupAvatarAdminDialog';
import {
  forgetGroupAvatarSearches,
  NULL_OWNER_ADDRESS,
} from './groupAvatarName';

const PICTURE_BASE64 = btoa(String.fromCharCode(...PNG_BYTES));

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const ME = 'QMyAddress';
const theme = createTheme();

/** GO's fee question, as App provides it through its context. */
const FeeDialog = ({ children }: { children: ReactNode }) => {
  const { show, onOk, onCancel, isShow } = useModal();
  return (
    <QORTAL_APP_CONTEXT.Provider value={{ show } as never}>
      {children}
      {isShow && (
        <>
          <button onClick={() => onOk(undefined)}>accept fee</button>
          <button onClick={onCancel}>decline fee</button>
        </>
      )}
    </QORTAL_APP_CONTEXT.Provider>
  );
};

/** Another part of GO asking its own question through the same context. */
const OtherQuestion = () => {
  const { show } = useContext(QORTAL_APP_CONTEXT) as unknown as {
    show: (data: unknown) => Promise<unknown>;
  };
  return (
    <button
      onClick={() => {
        show({ message: 'another question', publishFee: '0.01 QORT' }).catch(
          () => {}
        );
      }}
    >
      ask another question
    </button>
  );
};

const json = (body: unknown, status = 200) =>
  ({
    ok: status >= 200 && status < 300,
    status,
    json: async () => body,
  }) as Response;

let owner: string;
let admins: string[];
let readFails: boolean;
let groupReadFails: boolean;
let hangChecks: boolean;
let checkSignals: AbortSignal[];
let groupReads: number;
let sendMessage: ReturnType<typeof vi.fn>;
let store: ReturnType<typeof createStore>;
let onClose: ReturnType<typeof vi.fn<() => void>>;
let harness: ReturnType<typeof createAvatarTestHarness>;

beforeEach(() => {
  forgetGroupAvatarSearches();
  // A slow node: the cache's own fetches never answer.
  harness = createAvatarTestHarness({
    handler: () => new Promise<Response>(() => {}),
  });
  setQdnAvatarCacheForTests(harness.cache);
  setQdnAvatarApiBaseResolver(() => 'http://node');
  owner = NULL_OWNER_ADDRESS;
  admins = [NULL_OWNER_ADDRESS, ME];
  readFails = false;
  groupReadFails = false;
  hangChecks = false;
  checkSignals = [];
  groupReads = 0;
  store = createStore();
  onClose = vi.fn<() => void>();
  vi.mocked(getFee).mockResolvedValue({ fee: '0.01' } as never);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (input: string, init?: RequestInit) => {
      if (hangChecks) {
        if (init?.signal) checkSignals.push(init.signal);
        return new Promise<Response>(() => {});
      }
      if (readFails) return json({}, 500);
      const url = new URL(input);
      if (url.pathname === '/groups/7') {
        groupReads += 1;
        if (groupReadFails) return json({}, 500);
        return json({ groupId: 7, owner, groupName: 'Test Group' });
      }
      if (url.pathname === '/groups/members/7') {
        return json({
          members: admins.map((member) => ({ member, isAdmin: true })),
        });
      }
      return json({}, 404);
    })
  );
  sendMessage = vi.fn(async () => ({ signature: 'published' }));
  (window as unknown as { sendMessage: unknown }).sendMessage = sendMessage;
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  setQdnAvatarCacheForTests(null);
  setQdnAvatarApiBaseResolver(null);
  delete (window as unknown as { sendMessage?: unknown }).sendMessage;
});

const renderDialog = (props: { myName?: string | null } = {}) =>
  render(
    <Provider store={store}>
      <ThemeProvider theme={theme}>
        <I18nextProvider i18n={i18n}>
          <FeeDialog>
            <OtherQuestion />
            <GroupAvatarAdminDialog
              balance={5}
              currentAvatarName={null}
              groupId={7}
              groupName="Test Group"
              myAddress={ME}
              myName={'myName' in props ? props.myName : 'My-Name'}
              onClose={onClose}
              open
            />
          </FeeDialog>
        </I18nextProvider>
      </ThemeProvider>
    </Provider>
  );

const myPicture = () =>
  harness.cache.getSnapshot(qdnAvatarKey('My-Name', 'qortal_group_avatar_7'));

const pickAndPublish = async () => {
  fireEvent.click(screen.getByText('pick test picture'));
  const publish = screen.getByRole('button', { name: /publish_avatar/ });
  await waitFor(() => expect(publish).toBeEnabled());
  fireEvent.click(publish);
};

/** A hardware back press, as the Capacitor bridge sends it. */
const pressBack = () => {
  const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

describe('GroupAvatarAdminDialog', () => {
  it("publishes the picture under the admin's name after the fee question, and shows it at once", async () => {
    renderDialog();
    await pickAndPublish();

    fireEvent.click(await screen.findByText('accept fee'));

    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    expect(sendMessage).toHaveBeenCalledWith('publishOnQDN', {
      data: PICTURE_BASE64,
      identifier: 'qortal_group_avatar_7',
      name: 'My-Name',
      service: 'THUMBNAIL',
      uploadType: 'base64',
    });
    await waitFor(() => expect(onClose).toHaveBeenCalled());
    expect(store.get(groupAvatarAdminNamesAtom)['7']).toMatchObject({
      name: 'My-Name',
      base: 'http://node',
    });
    // Every view shows the picture just published, before the node serves it.
    await waitFor(() =>
      expect(myPicture()).toMatchObject({ source: 'cache', status: 'ready' })
    );
  });

  it('tells of a failed publish in the app notice when the dialog went meanwhile', async () => {
    const notes: unknown[] = [];
    const recordNote = (event: CustomEvent) => notes.push(event.detail);
    subscribeToEvent('openGlobalSnackBar', recordNote);
    try {
      let finishPublish!: (value: unknown) => void;
      sendMessage.mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishPublish = resolve;
          })
      );
      const view = renderDialog();
      await pickAndPublish();
      fireEvent.click(await screen.findByText('accept fee'));
      await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));

      view.unmount();
      await act(async () => finishPublish({ error: 'Publish refused' }));

      expect(notes).toEqual([{ type: 'error', message: 'Publish refused' }]);
    } finally {
      unsubscribeFromEvent('openGlobalSnackBar', recordNote);
    }
  });

  it('publishes nothing once the group has an owner again', async () => {
    owner = 'QNewOwner';
    renderDialog();
    await pickAndPublish();

    expect(
      await screen.findByText(/avatar_admin\.not_allowed/)
    ).toBeInTheDocument();
    expect(screen.queryByText('accept fee')).not.toBeInTheDocument();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('publishes nothing once this account is no longer an admin', async () => {
    admins = [NULL_OWNER_ADDRESS];
    renderDialog();
    await pickAndPublish();

    expect(
      await screen.findByText(/avatar_admin\.not_allowed/)
    ).toBeInTheDocument();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('publishes nothing when the group could not be checked, and lets the admin try again', async () => {
    readFails = true;
    renderDialog();
    await pickAndPublish();

    expect(
      await screen.findByText(/avatar_admin\.check_failed/)
    ).toBeInTheDocument();
    expect(screen.queryByText('accept fee')).not.toBeInTheDocument();
    expect(sendMessage).not.toHaveBeenCalled();

    readFails = false;
    fireEvent.click(screen.getByRole('button', { name: /publish_avatar/ }));
    fireEvent.click(await screen.findByText('accept fee'));
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
  });

  it('says the group could not be checked when only the group itself could not be read', async () => {
    groupReadFails = true;
    renderDialog();
    await pickAndPublish();

    expect(
      await screen.findByText(/avatar_admin\.check_failed/)
    ).toBeInTheDocument();
    expect(screen.queryByText(/avatar_admin\.not_allowed/)).toBeNull();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('publishes nothing and shows no error when the fee is declined', async () => {
    renderDialog();
    await pickAndPublish();

    fireEvent.click(await screen.findByText('decline fee'));

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /publish_avatar/ })
      ).toBeEnabled()
    );
    expect(sendMessage).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('publishes once for a double tap', async () => {
    renderDialog();
    fireEvent.click(screen.getByText('pick test picture'));
    const publish = screen.getByRole('button', { name: /publish_avatar/ });
    await waitFor(() => expect(publish).toBeEnabled());
    act(() => {
      fireEvent.click(publish);
      fireEvent.click(publish);
    });

    fireEvent.click(await screen.findByText('accept fee'));

    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    await act(async () => {});
    expect(sendMessage).toHaveBeenCalledTimes(1);
    // One run reads the group twice: before and after the fee question.
    expect(groupReads).toBe(2);
  });

  it('shows the error Core gives for a failed publish and keeps the dialog open', async () => {
    sendMessage.mockResolvedValueOnce({ error: 'Publish refused' });
    renderDialog();
    await pickAndPublish();

    fireEvent.click(await screen.findByText('accept fee'));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'Publish refused'
    );
    expect(onClose).not.toHaveBeenCalled();
    expect(store.get(groupAvatarAdminNamesAtom)['7']).toBeUndefined();
    expect(myPicture().status).not.toBe('ready');
  });

  it('asks for a registered name and offers no publish without one', async () => {
    renderDialog({ myName: '' });
    fireEvent.click(screen.getByText('pick test picture'));

    expect(screen.getByText(/avatar_registered_name/)).toBeInTheDocument();
    expect(
      screen.getByRole('button', { name: /publish_avatar/ })
    ).toBeDisabled();
  });

  it('closes on Android Back, but not while it publishes', async () => {
    let finishPublish!: (value: unknown) => void;
    sendMessage.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishPublish = resolve;
        })
    );
    renderDialog();
    await pickAndPublish();
    fireEvent.click(await screen.findByText('accept fee'));
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));

    expect(pressBack()).toBe(true);
    expect(onClose).not.toHaveBeenCalled();

    await act(async () => finishPublish({ error: 'Publish refused' }));
    await screen.findByRole('alert');
    expect(pressBack()).toBe(true);
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('GroupAvatarAdminDialog while a question or Core keeps it waiting', () => {
  it('publishes nothing when the account stopped being an admin while the fee question was open', async () => {
    renderDialog();
    await pickAndPublish();
    const accept = await screen.findByText('accept fee');

    // While the question waits for an answer, another admin removes this one.
    admins = [NULL_OWNER_ADDRESS];
    fireEvent.click(accept);

    expect(
      await screen.findByText(/avatar_admin\.not_allowed/)
    ).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /close/ })).toBeEnabled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('publishes nothing when the group got an owner while the fee question was open', async () => {
    renderDialog();
    await pickAndPublish();
    const accept = await screen.findByText('accept fee');

    owner = 'QNewOwner';
    fireEvent.click(accept);

    expect(
      await screen.findByText(/avatar_admin\.not_allowed/)
    ).toBeInTheDocument();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('keeps its fee question when another question is asked meanwhile', async () => {
    renderDialog();
    await pickAndPublish();
    await screen.findByText('accept fee');

    // GO queues questions: the other one waits for this one's answer.
    fireEvent.click(screen.getByText('ask another question'));
    fireEvent.click(screen.getByText('accept fee'));

    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  it('can be closed again when Core never answers the admin check', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    hangChecks = true;
    renderDialog();
    await pickAndPublish();
    expect(screen.getByRole('button', { name: /close/ })).toBeDisabled();

    // The dialog's own reads give up after 15 s; give this one a minute.
    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });

    expect(screen.getByRole('button', { name: /close/ })).toBeEnabled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('stops both reads of the admin check when it gives up', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    hangChecks = true;
    renderDialog();
    await pickAndPublish();
    await waitFor(() => expect(checkSignals).toHaveLength(2));
    expect(checkSignals.some((signal) => signal.aborted)).toBe(false);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(GROUP_AVATAR_CHECK_TIMEOUT_MS);
    });

    expect(checkSignals.every((signal) => signal.aborted)).toBe(true);
    expect(sendMessage).not.toHaveBeenCalled();
  });
});
