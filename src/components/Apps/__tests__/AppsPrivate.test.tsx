import { createContext, useState } from 'react';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { Provider, createStore } from 'jotai';

const mocks = vi.hoisted(() => ({
  getGroupAdminsAddress: vi.fn(),
  openApp: vi.fn(),
  show: vi.fn(),
  showPublishedOnPin: vi.fn(),
  finishLogo: null as null | (() => void),
}));

// The key, with the values it was given, so a test can see both.
vi.mock('react-i18next', async (importOriginal) => {
  const t = (key: string, options?: Record<string, unknown>) =>
    [
      key,
      ...Object.entries(options ?? {})
        .filter(([name]) => name !== 'postProcess')
        .map(([name, value]) => `${name}=${value}`),
    ].join(' ');
  return {
    ...(await importOriginal<typeof import('react-i18next')>()),
    useTranslation: () => ({ i18n: { language: 'en' }, t }),
  };
});
vi.mock('../../../App', () => ({
  getBaseApiReact: () => 'http://node',
  QORTAL_APP_CONTEXT: createContext({ show: mocks.show }),
}));
vi.mock('../../../hooks/useHandlePrivateApps', () => ({
  useHandlePrivateApps: () => ({
    openApp: mocks.openApp,
    showPublishedOnPin: mocks.showPublishedOnPin,
  }),
}));
vi.mock('../../Group/groupApi', () => ({
  getGroupAdminsAddress: mocks.getGroupAdminsAddress,
}));
vi.mock('../../../background/background.ts', () => ({
  getFee: vi.fn(async () => ({ fee: '0.01000000' })),
}));
// Making the picture smaller takes a canvas; here it is handed on as it is,
// a JPEG once the test finishes it.
vi.mock('../../../common/ImageUploader', () => ({
  default: ({ children, onBusy, onGifTooLarge, onPick }: any) => (
    <div>
      <input
        data-testid="logo-input"
        onChange={(event) => {
          const file = event.target.files![0];
          if (file.type === 'image/gif') onGifTooLarge();
          else if (file.type === 'image/jpeg') {
            onBusy(true);
            mocks.finishLogo = () => {
              onPick(file);
              onBusy(false);
            };
          } else onPick(file);
        }}
        type="file"
      />
      {children}
    </div>
  ),
}));

import {
  groupsPropertiesAtom,
  infoSnackGlobalAtom,
  memberGroupsAtom,
  memberGroupsLoadedAddressAtom,
  myGroupsWhereIAmAdminAtom,
  sortablePinnedAppsAtom,
} from '../../../atoms/global';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import { subscribeToEvent, unsubscribeFromEvent } from '../../../utils/events';
import { AppsPrivate } from '../AppsPrivate';
import type { PrivateAppTarget } from '../privateAppMetadata';
import { MY_PRIVATE_APPS_TIMEOUT_MS } from '../PrivateApps/useMyPrivateApps';

const ADDRESS = 'Qme';
const ZIP_BYTES = [80, 75, 3, 4, 20, 0, 9];
const LOGO_BYTES = [82, 73, 70, 70, 0, 200];
const base64 = (values: number[]) => btoa(String.fromCharCode(...values));
const LOGO = base64([137, 80, 78, 71]);
const ENCRYPTED = base64([1, 2, 3]);

const GROUPS = [
  { groupId: 42, groupName: 'Builders', isOpen: false },
  { groupId: 7, groupName: 'Gardeners', isOpen: false },
  { groupId: 9, groupName: 'Everybody', isOpen: true },
];

const PUBLISHED_AT = Date.UTC(2026, 10, 3, 12);
const published = (identifier: string, groupId: number, name = 'alice') => ({
  created: PUBLISHED_AT,
  identifier,
  metadata: { description: `qortal-hub-private-app;groupId=${groupId}` },
  name,
  service: 'DOCUMENT',
});
const pin = (identifier: string, groupId: number, more = {}) => ({
  isPreview: true,
  isPrivate: true,
  privateAppProperties: {
    groupId,
    identifier,
    name: 'alice',
    service: 'DOCUMENT',
    ...more,
  },
});
const pinnedNotes = pin('q-notes', 42, {
  appName: 'Notes',
  logo: `data:image/png;base64,${LOGO}`,
  publishedAt: PUBLISHED_AT,
});

/** What the pretend node answers; a test changes what it needs. */
let node: {
  names: () => unknown;
  apps: () => unknown;
  app: () => { ok: boolean; status?: number; text: () => Promise<string> };
};
let sendMessage: ReturnType<typeof vi.fn>;
const requested: string[] = [];

const setUp = ({
  groups = GROUPS as unknown[],
  pins = [] as unknown[],
  startOpen = true,
  update = null as PrivateAppTarget | null,
} = {}) => {
  const store = createStore();
  store.set(memberGroupsAtom, groups as never);
  store.set(myGroupsWhereIAmAdminAtom, groups as never);
  store.set(groupsPropertiesAtom, { 42: { isOpen: false } } as never);
  store.set(memberGroupsLoadedAddressAtom, ADDRESS);
  store.set(sortablePinnedAppsAtom, pins as never);
  const onClose = vi.fn();
  const onUpdateRequestTaken = vi.fn();
  const Host = () => {
    const [open, setOpen] = useState(startOpen);
    const [request, setRequest] = useState<PrivateAppTarget | null>(null);
    return (
      <>
        <button onClick={() => setOpen(true)}>open window</button>
        <button
          onClick={() => {
            setRequest(update);
            setOpen(true);
          }}
        >
          ask update
        </button>
        <AppsPrivate
          myAddress={ADDRESS}
          myName="alice"
          onClose={() => {
            onClose();
            setOpen(false);
          }}
          onUpdateRequestTaken={() => {
            onUpdateRequestTaken();
            setRequest(null);
          }}
          open={open}
          updateRequest={request}
        />
      </>
    );
  };
  render(
    <Provider store={store}>
      <ThemeProvider theme={createTheme()}>
        <Host />
      </ThemeProvider>
    </Provider>
  );
  return { onClose, onUpdateRequestTaken, store };
};

const button = (name: string | RegExp) => screen.getByRole('button', { name });
const tab = (name: string) => screen.getByRole('tab', { name });
const goTo = (name: string) => fireEvent.click(tab(name));
const field = (name: string) => screen.getByRole('textbox', { name });
const type = (name: string, value: string) =>
  fireEvent.change(field(name), { target: { value } });
const pick = async (label: string, option: string) => {
  fireEvent.mouseDown(screen.getByRole('combobox', { name: label }));
  fireEvent.click(await screen.findByRole('option', { name: option }));
  await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
};
/** The page on screen: the others wait, hidden, with what was typed. */
const page = () => within(screen.getByRole('tabpanel'));
const zipFile = (bytes = ZIP_BYTES, name = 'app.zip') =>
  new File([new Uint8Array(bytes)], name);
const inputOnScreen = (testId: string) =>
  screen
    .getAllByTestId(testId)
    .find((input) => !input.closest('[role][hidden]'))!;
const pickZip = (file: File) =>
  fireEvent.change(inputOnScreen('private-app-zip-input'), {
    target: { files: [file] },
  });
const pickLogo = (type = 'image/webp') =>
  fireEvent.change(inputOnScreen('logo-input'), {
    target: { files: [new File([new Uint8Array(LOGO_BYTES)], 'l', { type })] },
  });
const pressBack = () =>
  act(() => {
    window.dispatchEvent(new Event(ANDROID_BACK_EVENT, { cancelable: true }));
  });
const isClosed = () =>
  waitFor(() => expect(screen.queryByRole('dialog')).toBeNull(), {
    timeout: 10_000,
  });
const sent = (action: string) =>
  sendMessage.mock.calls
    .filter(([name]) => name === action)
    .map(([, payload]) => payload);
const packed = () =>
  JSON.parse(atob(sent('ENCRYPT_QORTAL_GROUP_DATA')[0].base64));

const PUBLISH = 'core:action.publish';
const OPEN = 'core:action.open';
const UPDATE = 'core:developer.update';

beforeAll(() => {
  URL.createObjectURL ??= () => 'blob:logo';
  URL.revokeObjectURL ??= () => undefined;
});
beforeEach(() => {
  vi.clearAllMocks();
  requested.length = 0;
  mocks.getGroupAdminsAddress.mockResolvedValue([ADDRESS]);
  mocks.openApp.mockResolvedValue(true);
  mocks.show.mockResolvedValue(true);
  node = {
    names: () => [{ name: 'bob' }, { name: 'alice' }],
    apps: () => [published('q-notes', 42)],
    app: () => ({ ok: true, text: async () => ENCRYPTED }),
  };
  sendMessage = vi.fn(async (action: string) => {
    if (action === 'DECRYPT_QORTAL_GROUP_DATA') {
      return btoa(JSON.stringify({ app: 'x', logo: LOGO, name: 'Notes' }));
    }
    return action === 'ENCRYPT_QORTAL_GROUP_DATA'
      ? 'ENCRYPTED'
      : { signature: 's' };
  });
  window.sendMessage = sendMessage as unknown as typeof window.sendMessage;
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: { signal?: AbortSignal }) => {
      requested.push(url);
      if (url.includes('/arbitrary/DOCUMENT/')) return node.app();
      const answer = url.includes('/names/address/')
        ? node.names()
        : node.apps();
      if (answer === 'never') {
        return new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new Error('aborted'))
          );
        });
      }
      return answer === 'error'
        ? { ok: false, status: 500, json: async () => ({}) }
        : { ok: true, json: async () => answer };
    })
  );
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  delete (window as { sendMessage?: unknown }).sendMessage;
});

describe('My private apps', () => {
  it("lists the account's private apps, with the name and logo their pins know", async () => {
    node.apps = () => [published('q-notes', 42), published('q-plan', 99)];
    setUp({ pins: [pinnedNotes] });

    const notes = await screen.findByRole('listitem', { name: 'Notes' });
    expect(notes).toHaveTextContent(
      'core:private_apps.details group=Builders name=alice'
    );
    expect(notes).toHaveTextContent('q-notes · Nov 3, 2026');
    expect(notes.querySelector('img')).toHaveAttribute(
      'src',
      `data:image/png;base64,${LOGO}`
    );
    // Not pinned, in a group left since: what is known of it.
    const plan = screen.getByRole('listitem', { name: 'q-plan' });
    expect(plan).toHaveTextContent(
      'group=core:private_apps.group_id groupId=99'
    );
    expect(requested[1]).toBe(
      'http://node/arbitrary/resources/search?service=DOCUMENT&description=qortal-hub-private-app&prefix=true&exactmatchnames=true&includemetadata=true&mode=ALL&limit=0&reverse=true&name=bob&name=alice'
    );
  });

  it('adds own pinned ones the node does not list, and nobody else’s', async () => {
    setUp({
      pins: [
        pin('old-one', 7, { appName: 'Older' }),
        pin('shared', 7, { appName: 'Shared', name: 'carol' }),
        { name: 'Q-Mail', service: 'APP' },
      ],
    });
    await screen.findByRole('listitem', { name: 'Older' });
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
    expect(
      screen.getByText('core:private_apps.listing_hint')
    ).toBeInTheDocument();
  });

  it('shows that it is looking, then what to do while there are none', async () => {
    node.apps = () => [];
    setUp();
    expect(screen.getByTestId('private-apps-loading')).toBeInTheDocument();

    expect(
      await screen.findByText('core:private_apps.empty_hint')
    ).toBeInTheDocument();
    fireEvent.click(button('core:private_apps.open_shared'));
    expect(tab(OPEN)).toHaveAttribute('aria-selected', 'true');
    goTo('core:tabs.my_apps_short');
    fireEvent.click(button('core:action.publish_app'));
    expect(tab(PUBLISH)).toHaveAttribute('aria-selected', 'true');
  });

  it('says when it could not load them, and tries again', async () => {
    node.apps = () => 'error';
    setUp();
    expect(
      await screen.findByText('core:private_apps.load_error')
    ).toBeInTheDocument();
    expect(screen.queryByText('core:private_apps.empty')).toBeNull();

    node.apps = () => [published('q-notes', 42)];
    fireEvent.click(button('core:retry'));
    expect(
      await screen.findByRole('listitem', { name: 'q-notes' })
    ).toBeInTheDocument();
    expect(screen.queryByText('core:private_apps.load_error')).toBeNull();
    await waitFor(() =>
      expect(
        screen.getByRole('heading', {
          name: 'core:private_apps.published_title',
        })
      ).toHaveFocus()
    );
  });

  it('does not wait for a node that never answers', async () => {
    vi.useFakeTimers();
    node.apps = () => 'never';
    setUp();
    await act(() => vi.advanceTimersByTimeAsync(MY_PRIVATE_APPS_TIMEOUT_MS));
    expect(
      screen.getByText('core:private_apps.load_error')
    ).toBeInTheDocument();
  });

  it('keeps the apps it knows when looking again fails', async () => {
    setUp();
    await screen.findByRole('listitem', { name: 'q-notes' });
    fireEvent.click(button('core:action.close'));
    await isClosed();
    node.apps = () => 'error';
    fireEvent.click(screen.getByText('open window'));
    expect(
      await screen.findByText('core:private_apps.load_error')
    ).toBeInTheDocument();
    expect(
      screen.getByRole('listitem', { name: 'q-notes' })
    ).toBeInTheDocument();
  });

  it('opens one as the desktop Hub does and closes', async () => {
    const { onClose } = setUp();
    const row = within(
      await screen.findByRole('listitem', { name: 'q-notes' })
    );
    fireEvent.click(row.getByRole('button', { name: OPEN }));
    await isClosed();
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(mocks.openApp).toHaveBeenCalledWith(
      {
        name: 'alice',
        service: 'DOCUMENT',
        identifier: 'q-notes',
        groupId: 42,
      },
      true,
      undefined,
      { onError: expect.any(Function), onProgress: expect.any(Function) }
    );
  });

  it('shows how far it is and why it did not open, and stays', async () => {
    let finish: (opened: boolean) => void = () => undefined;
    let handlers: any;
    mocks.openApp.mockImplementation((_app, _pin, _set, options) => {
      handlers = options;
      return new Promise((resolve) => {
        finish = resolve;
      });
    });
    node.apps = () => [published('q-notes', 42), published('q-plan', 7)];
    const { onClose } = setUp();
    const row = await screen.findByRole('listitem', { name: 'q-notes' });
    fireEvent.click(within(row).getByRole('button', { name: OPEN }));
    act(() => handlers.onProgress('Downloading'));
    expect(within(row).getByRole('status')).toHaveTextContent('Downloading');
    // One at a time: each would open a tab.
    screen
      .getAllByRole('button', { name: OPEN })
      .forEach((open) => expect(open).toBeDisabled());

    await act(async () => {
      handlers.onError('No group key');
      finish(false);
    });
    expect(within(row).getByRole('alert')).toHaveTextContent('No group key');
    expect(within(row).getByRole('button', { name: OPEN })).toBeEnabled();
    expect(onClose).not.toHaveBeenCalled();
  });

  it('says at the edge of the screen what went wrong once it was closed', async () => {
    let fail: () => void = () => undefined;
    mocks.openApp.mockImplementation(
      (_app, _pin, _set, options) =>
        new Promise((resolve) => {
          fail = () => {
            options.onError('No group key');
            resolve(false);
          };
        })
    );
    const { store } = setUp();
    const row = within(
      await screen.findByRole('listitem', { name: 'q-notes' })
    );
    fireEvent.click(row.getByRole('button', { name: OPEN }));
    fireEvent.click(button('core:action.close'));
    await isClosed();
    await act(async () => fail());
    expect(store.get(infoSnackGlobalAtom)).toEqual({
      message: 'No group key',
      type: 'error',
    });
  });

  it("offers Update only on the account's own apps", async () => {
    node.apps = () => [
      published('q-notes', 42, 'Alice'),
      published('bob-app', 7, 'carol'),
    ];
    setUp();
    await screen.findByRole('listitem', { name: 'bob-app' });
    expect(screen.getAllByRole('button', { name: OPEN })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: UPDATE })).toHaveLength(1);
  });
});

describe('Open', () => {
  it('opens an app that was shared with a group, and closes', async () => {
    setUp();
    goTo(OPEN);
    await pick('group:group.group', 'Gardeners');
    type('core:private_apps.publisher_name', ' carol ');
    type('core:identifier', 'q-plan ');
    fireEvent.click(page().getByRole('button', { name: OPEN }));
    await isClosed();
    expect(mocks.openApp.mock.calls[0].slice(0, 2)).toEqual([
      {
        name: 'carol',
        service: 'DOCUMENT',
        identifier: 'q-plan',
        groupId: 7,
      },
      true,
    ]);

    // The next one starts with empty fields.
    fireEvent.click(screen.getByText('open window'));
    expect(field('core:identifier')).toHaveValue('');
  });

  it('offers the private groups only', async () => {
    setUp();
    goTo(OPEN);
    fireEvent.mouseDown(
      screen.getByRole('combobox', { name: 'group:group.group' })
    );
    expect(
      (await screen.findAllByRole('option')).map((option) => option.textContent)
    ).toEqual(['Builders', 'Gardeners']);
  });

  it('says what is missing before it asks the node for anything', async () => {
    setUp();
    goTo(OPEN);
    fireEvent.click(page().getByRole('button', { name: OPEN }));
    for (const missing of [
      'group:action.select_group',
      'core:private_apps.missing_name',
      'core:private_apps.missing_identifier',
    ]) {
      expect(page().getByText(missing)).toBeInTheDocument();
    }
    await waitFor(() =>
      expect(
        screen.getByRole('combobox', { name: 'group:group.group' })
      ).toHaveFocus()
    );
    expect(mocks.openApp).not.toHaveBeenCalled();
  });

  it('stays with what was typed when it did not open, and says why', async () => {
    mocks.openApp.mockImplementation(async (_app, _pin, _set, options) => {
      options.onError('Not on this node');
      return false;
    });
    const { onClose } = setUp({ groups: [GROUPS[0]] });
    goTo(OPEN);
    type('core:private_apps.publisher_name', 'carol');
    type('core:identifier', 'q-plan');
    // The keyboard's Go.
    fireEvent.submit(field('core:identifier'));
    expect(await page().findByRole('alert')).toHaveTextContent(
      'Not on this node'
    );
    expect(field('core:identifier')).toHaveValue('q-plan');
    expect(onClose).not.toHaveBeenCalled();
  });

  it('explains what a private group is for to somebody in none', () => {
    setUp({ groups: [GROUPS[2]] });
    goTo(OPEN);
    expect(page().getByText('core:private_apps.no_groups')).toBeInTheDocument();
    expect(page().queryByRole('textbox')).toBeNull();
  });
});

describe('Publish', () => {
  const fill = async () => {
    await waitFor(() =>
      expect(
        screen.getByRole('combobox', { name: 'core:name' })
      ).toHaveTextContent('alice')
    );
    await pick('group:group.group', 'Builders');
    pickZip(zipFile());
    await page().findByText('app.zip');
    type('core:app_name', 'Planner');
    type('core:identifier', 'q-plan');
    pickLogo();
  };
  const publish = () =>
    fireEvent.click(page().getByRole('button', { name: PUBLISH }));

  it('publishes what the desktop Hub would, opens it and closes', async () => {
    const { onClose } = setUp();
    goTo(PUBLISH);
    expect(await page().findByText('0.01 QORT')).toBeInTheDocument();
    await fill();
    publish();
    await isClosed();

    expect(mocks.show).toHaveBeenCalledWith({
      message: 'core:message.question.publish_app',
      publishFee: '0.01000000 QORT',
    });
    expect(packed()).toEqual({
      app: base64(ZIP_BYTES),
      logo: base64(LOGO_BYTES),
      name: 'Planner',
    });
    expect(sent('ENCRYPT_QORTAL_GROUP_DATA')[0].groupId).toBe(42);
    expect(sent('publishOnQDN')).toEqual([
      {
        data: 'ENCRYPTED',
        description: 'qortal-hub-private-app;groupId=42',
        identifier: 'q-plan',
        name: 'alice',
        service: 'DOCUMENT',
        uploadType: 'base64',
      },
    ]);
    expect(mocks.openApp.mock.calls[0].slice(0, 2)).toEqual([
      {
        groupId: 42,
        identifier: 'q-plan',
        name: 'alice',
        service: 'DOCUMENT',
      },
      true,
    ]);
    expect(onClose).toHaveBeenCalledTimes(1);

    // The next one starts anew.
    fireEvent.click(screen.getByText('open window'));
    goTo(PUBLISH);
    expect(field('core:app_name')).toHaveValue('');
    expect(page().queryByText('app.zip')).toBeNull();
  });

  it('says everything that is missing, and publishes nothing', async () => {
    setUp();
    goTo(PUBLISH);
    await waitFor(() =>
      expect(page().getByRole('button', { name: PUBLISH })).toBeEnabled()
    );
    publish();
    for (const missing of [
      'group:action.select_group',
      'core:message.error.app_need_name',
      'core:private_apps.missing_identifier',
      'core:message.generic.select_image',
    ]) {
      expect(page().getByText(missing)).toBeInTheDocument();
    }
    expect(
      page()
        .getAllByRole('alert')
        .map((alert) => alert.textContent)
    ).toContain('core:private_publish.choose_zip');
    expect(mocks.show).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('takes no file that is too large or no zip, and says so', async () => {
    setUp();
    goTo(PUBLISH);
    const large = zipFile(ZIP_BYTES, 'large.zip');
    Object.defineProperty(large, 'size', { value: 50 * 1024 * 1024 + 1 });
    pickZip(large);
    expect(
      await page().findByText(
        'core:message.error.file_too_large filename=large.zip size=50'
      )
    ).toBeInTheDocument();
    pickZip(zipFile([1, 2, 3, 4, 5, 6], 'photo.zip'));
    expect(
      await page().findByText('core:go_dev_mode.error_not_zip')
    ).toBeInTheDocument();
    expect(page().queryByText('photo.zip')).toBeNull();

    // One that was taken stays when the next one isn't.
    pickZip(zipFile());
    await page().findByText('app.zip');
    expect(page().queryByText('core:go_dev_mode.error_not_zip')).toBeNull();
    pickZip(large);
    await page().findByText(/file_too_large/);
    expect(page().getByText('app.zip')).toBeInTheDocument();
  });

  it('says how large a moving picture can be', () => {
    setUp();
    goTo(PUBLISH);
    pickLogo('image/gif');
    expect(
      page().getByText('core:private_publish.logo_too_large size=500')
    ).toBeInTheDocument();
  });

  it('goes back to the form without a word when the fee is declined', async () => {
    mocks.show.mockRejectedValue({ isCanceled: true });
    setUp();
    goTo(PUBLISH);
    await fill();
    publish();
    await waitFor(() => expect(mocks.show).toHaveBeenCalled());
    await waitFor(() =>
      expect(page().getByRole('button', { name: PUBLISH })).toBeEnabled()
    );
    expect(page().queryByRole('alert')).toBeNull();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(field('core:app_name')).toHaveValue('Planner');
  });

  it('says why it could not be published and keeps the form', async () => {
    sendMessage.mockImplementation(async (action: string) =>
      action === 'publishOnQDN' ? { error: 'Not enough QORT' } : 'ENCRYPTED'
    );
    const { onClose } = setUp();
    goTo(PUBLISH);
    await fill();
    publish();
    expect(await page().findByText('Not enough QORT')).toHaveAttribute(
      'role',
      'alert'
    );
    expect(mocks.openApp).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    expect(field('core:identifier')).toHaveValue('q-plan');
    expect(page().getByText('app.zip')).toBeInTheDocument();
  });

  it('waits for a logo that is still made smaller, and shows that', async () => {
    setUp();
    goTo(PUBLISH);
    await fill();
    pickLogo('image/jpeg');
    const publishButton = page().getByRole('button', { name: PUBLISH });
    const logoButton = page().getByRole('button', {
      name: 'core:action.choose_logo',
    });
    expect(publishButton).toBeDisabled();
    expect(logoButton).toBeDisabled();
    expect(document.querySelector('[aria-busy="true"]')).toBeInTheDocument();

    act(() => mocks.finishLogo!());
    expect(publishButton).toBeEnabled();
    expect(logoButton).toBeEnabled();
    expect(document.querySelector('[aria-busy="true"]')).toBeNull();
  });

  it('shows the new version on its pin, before it opens and when it does not', async () => {
    sendMessage.mockImplementation(async (action: string) =>
      action === 'publishOnQDN'
        ? { signature: 's', timestamp: 1234 }
        : 'ENCRYPTED'
    );
    mocks.openApp.mockImplementation(async () => {
      expect(mocks.showPublishedOnPin).toHaveBeenCalledTimes(1);
      return false;
    });
    setUp();
    goTo(PUBLISH);
    await fill();
    publish();
    await screen.findByText(/published_not_opened/);
    expect(mocks.showPublishedOnPin.mock.calls).toEqual([
      [
        null,
        expect.objectContaining({
          appName: 'Planner',
          groupId: 42,
          identifier: 'q-plan',
          name: 'alice',
          service: 'DOCUMENT',
        }),
        { logo: base64(LOGO_BYTES), publishedAt: 1234 },
      ],
    ]);
  });

  it('publishes once however often it is tapped, and says what it is doing', async () => {
    let finish: (answer: unknown) => void = () => undefined;
    sendMessage.mockImplementation((action: string) =>
      action === 'publishOnQDN'
        ? new Promise((resolve) => {
            finish = resolve;
          })
        : Promise.resolve('ENCRYPTED')
    );
    const { onClose } = setUp();
    goTo(PUBLISH);
    await fill();
    const submit = page().getByRole('button', { name: PUBLISH });
    act(() => {
      submit.click();
      submit.click();
    });
    expect(
      await page().findByText(
        'core:private_publish.step_publishing group=Builders'
      )
    ).toBeInTheDocument();
    fireEvent.click(submit);
    expect(submit).toBeDisabled();
    expect(field('core:app_name')).toBeDisabled();
    screen.getAllByRole('tab').forEach((item) => expect(item).toBeDisabled());

    // Closing the window lets it go on.
    pressBack();
    expect(onClose).toHaveBeenCalledTimes(1);
    await act(async () => finish({ signature: 's' }));
    await waitFor(() => expect(mocks.openApp).toHaveBeenCalledTimes(1));
    expect(sent('publishOnQDN')).toHaveLength(1);
    expect(mocks.show).toHaveBeenCalledTimes(1);
  });

  it('tells a published app that did not open from one that was not published', async () => {
    mocks.openApp.mockImplementation(async (_app, _pin, _set, options) => {
      options.onError('Not there yet');
      return false;
    });
    const { onClose } = setUp();
    goTo(PUBLISH);
    await fill();
    publish();
    expect(
      await screen.findByText(
        'core:private_publish.published_not_opened name=Planner Not there yet'
      )
    ).toBeInTheDocument();
    expect(tab('core:tabs.my_apps_short')).toHaveAttribute(
      'aria-selected',
      'true'
    );
    expect(onClose).not.toHaveBeenCalled();
  });

  it('warns that an identifier in use replaces that app', async () => {
    setUp();
    await screen.findByRole('listitem', { name: 'q-notes' });
    goTo(PUBLISH);
    type('core:identifier', 'q-note');
    expect(
      page().queryByText('core:private_publish.identifier_taken')
    ).toBeNull();
    type('core:identifier', 'q-notes');
    expect(
      page().getByText('core:private_publish.identifier_taken')
    ).toBeInTheDocument();
  });

  it('leads to registering a name without one', async () => {
    node.names = () => [];
    const onRegister = vi.fn();
    subscribeToEvent('openRegisterName', onRegister);
    const { onClose } = setUp();
    goTo(PUBLISH);
    fireEvent.click(
      await page().findByRole('button', { name: 'core:action.register_name' })
    );
    unsubscribeFromEvent('openRegisterName', onRegister);
    expect(onRegister).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('does not take names it could not load for none', async () => {
    node.names = () => 'error';
    setUp();
    goTo(PUBLISH);
    expect(
      await page().findByText('core:private_apps.names_error')
    ).toBeInTheDocument();
    node.names = () => [{ name: 'alice' }];
    fireEvent.click(page().getByRole('button', { name: 'core:retry' }));
    expect(
      await page().findByRole('button', { name: PUBLISH })
    ).toBeInTheDocument();
  });

  it('says that it takes an admin of a private group', async () => {
    setUp({ groups: [GROUPS[2]] });
    goTo(PUBLISH);
    expect(
      await page().findByText('core:private_publish.no_groups')
    ).toBeInTheDocument();
    expect(page().queryByRole('button', { name: PUBLISH })).toBeNull();
  });
});

describe('Update', () => {
  const target = {
    groupId: 42,
    identifier: 'q-notes',
    name: 'alice',
    service: 'DOCUMENT',
  };
  const startUpdate = async () => {
    fireEvent.click(await screen.findByRole('button', { name: UPDATE }));
    return within(await screen.findByRole('region'));
  };

  it('takes the app name and logo from a pin of the version published now, without loading the app', async () => {
    setUp({ pins: [pinnedNotes] });
    const form = await startUpdate();
    expect(
      screen.getByRole('heading', {
        name: 'core:private_publish.update_title name=Notes',
      })
    ).toHaveFocus();
    expect(field('core:app_name')).toHaveValue('Notes');
    expect(
      await form.findByText('core:private_publish.logo_kept')
    ).toBeInTheDocument();
    // Name, group and identifier are told, not asked.
    expect(form.getAllByRole('definition').map((e) => e.textContent)).toEqual([
      'alice',
      'Builders',
      'q-notes',
    ]);
    expect(form.getAllByRole('textbox')).toHaveLength(1);
    expect(form.queryByRole('combobox')).toBeNull();
    expect(
      await form.findByText('core:private_publish.is_admin group=Builders')
    ).toBeInTheDocument();
    expect(mocks.getGroupAdminsAddress).toHaveBeenCalledWith(42);
    expect(requested.some((url) => url.includes('/DOCUMENT/'))).toBe(false);
  });

  it('loads and decrypts the published version of one that is not pinned', async () => {
    setUp();
    const form = await startUpdate();
    await waitFor(() => expect(field('core:app_name')).toHaveValue('Notes'));
    expect(requested).toContain(
      'http://node/arbitrary/DOCUMENT/alice/q-notes?encoding=base64'
    );
    expect(sent('DECRYPT_QORTAL_GROUP_DATA')).toEqual([
      { base64: ENCRYPTED, groupId: 42 },
    ]);
    expect(
      form.getByText('core:private_publish.logo_kept')
    ).toBeInTheDocument();
  });

  it.each([
    ['older than the one published now', PUBLISHED_AT - 1],
    ['from nobody knows when', undefined],
  ])(
    'keeps the published name and logo, not those of a pin %s',
    async (_when, publishedAt) => {
      const newLogo = base64([137, 80, 78, 72]);
      let answer: (text: string) => void = () => undefined;
      node.app = () => ({
        ok: true,
        text: () =>
          new Promise((resolve) => {
            answer = resolve;
          }),
      });
      sendMessage.mockImplementation(async (action: string) =>
        action === 'DECRYPT_QORTAL_GROUP_DATA'
          ? btoa(JSON.stringify({ app: 'x', logo: newLogo, name: 'Notes 3' }))
          : 'ENCRYPTED'
      );
      setUp({
        pins: [
          pin('q-notes', 42, {
            ...pinnedNotes.privateAppProperties,
            publishedAt,
          }),
        ],
      });
      const form = await startUpdate();
      await form.findByText(/is_admin/);
      // The pin's are shown meanwhile, not said to be the current ones.
      expect(field('core:app_name')).toHaveValue('Notes');
      expect(form.queryByText('core:private_publish.logo_kept')).toBeNull();
      expect(form.getByRole('button', { name: UPDATE })).toBeDisabled();

      await act(async () => answer(ENCRYPTED));
      await form.findByText('core:private_publish.logo_kept');
      expect(field('core:app_name')).toHaveValue('Notes 3');
      pickZip(zipFile());
      await form.findByText('app.zip');
      fireEvent.click(form.getByRole('button', { name: UPDATE }));
      await isClosed();
      expect(packed()).toEqual({
        app: base64(ZIP_BYTES),
        logo: newLogo,
        name: 'Notes 3',
      });
    }
  );

  it('reads the published app once, however often the window is opened', async () => {
    setUp();
    const form = await startUpdate();
    await form.findByText('core:private_publish.logo_kept');
    fireEvent.click(button('core:action.close'));
    await isClosed();
    fireEvent.click(screen.getByText('open window'));
    await waitFor(() =>
      expect(
        requested.filter((url) => url.includes('/resources/search'))
      ).toHaveLength(3)
    );
    await screen.findByText('core:private_publish.logo_kept');
    expect(requested.filter((url) => url.includes('/DOCUMENT/'))).toHaveLength(
      1
    );
  });

  it('is for the group the app is published for now, whatever its pin says', async () => {
    let answer: () => void = () => undefined;
    node.apps = () =>
      new Promise((resolve) => {
        answer = () => resolve([published('q-notes', 42)]);
      });
    const moved = { ...pinnedNotes.privateAppProperties, groupId: 7 };
    setUp({
      pins: [pin('q-notes', 7, moved)],
      startOpen: false,
      update: { ...target, groupId: 7 },
    });
    fireEvent.click(screen.getByText('ask update'));
    const form = within(await screen.findByRole('region'));
    const group = () => form.getAllByRole('definition')[1].textContent;
    pickZip(zipFile());
    await form.findByText('app.zip');
    await waitFor(() =>
      expect(requested.some((url) => url.includes('/search'))).toBe(true)
    );
    expect(group()).toBe('…');
    expect(form.getByRole('button', { name: UPDATE })).toBeDisabled();
    expect(mocks.getGroupAdminsAddress).not.toHaveBeenCalled();

    await act(async () => answer());
    await form.findByText('core:private_publish.is_admin group=Builders');
    expect(group()).toBe('Builders');
    expect(mocks.getGroupAdminsAddress.mock.calls).toEqual([[42]]);
    fireEvent.click(form.getByRole('button', { name: UPDATE }));
    await isClosed();
    expect(sent('ENCRYPT_QORTAL_GROUP_DATA')[0].groupId).toBe(42);
    expect(sent('publishOnQDN')[0].description).toBe(
      'qortal-hub-private-app;groupId=42'
    );
  });

  it("is for its pin's group when it was published without one", async () => {
    node.apps = () => [];
    setUp({ pins: [pin('q-notes', 7, { appName: 'Notes' })] });
    const form = await startUpdate();
    expect(
      await form.findByText('core:private_publish.is_admin group=Gardeners')
    ).toBeInTheDocument();
  });

  it('waits when the node can not say which group it is for', async () => {
    setUp({ pins: [pinnedNotes] });
    const updateButton = await screen.findByRole('button', { name: UPDATE });
    node.apps = () => 'error';
    fireEvent.click(updateButton);
    const form = within(await screen.findByRole('region'));
    await form.findByText('core:private_apps.load_error');
    expect(form.getByRole('button', { name: UPDATE })).toBeDisabled();
    expect(mocks.getGroupAdminsAddress).not.toHaveBeenCalled();

    node.apps = () => [published('q-notes', 42)];
    fireEvent.click(form.getByRole('button', { name: 'core:retry' }));
    await form.findByText('core:private_publish.is_admin group=Builders');
    expect(form.getByRole('button', { name: UPDATE })).toBeEnabled();
  });

  it('waits for a new logo that is still made smaller', async () => {
    setUp({ pins: [pinnedNotes] });
    const form = await startUpdate();
    await form.findByText('core:private_publish.logo_kept');
    await form.findByText(/is_admin/);
    pickZip(zipFile());
    await form.findByText('app.zip');
    pickLogo('image/jpeg');
    expect(form.getByRole('button', { name: UPDATE })).toBeDisabled();

    act(() => mocks.finishLogo!());
    fireEvent.click(form.getByRole('button', { name: UPDATE }));
    await isClosed();
    expect(packed().logo).toBe(base64(LOGO_BYTES));
  });

  it('publishes a new version of the same app with its logo and closes', async () => {
    setUp({ pins: [pinnedNotes] });
    const form = await startUpdate();
    await form.findByText(/is_admin/);
    pickZip(zipFile());
    await form.findByText('app.zip');
    type('core:app_name', 'Notes 2');
    fireEvent.click(form.getByRole('button', { name: UPDATE }));
    await isClosed();
    expect(packed()).toEqual({
      app: base64(ZIP_BYTES),
      logo: LOGO,
      name: 'Notes 2',
    });
    expect(sent('publishOnQDN')).toEqual([
      {
        data: 'ENCRYPTED',
        description: 'qortal-hub-private-app;groupId=42',
        identifier: 'q-notes',
        name: 'alice',
        service: 'DOCUMENT',
        uploadType: 'base64',
      },
    ]);
  });

  it('warns when the published version can not be loaded, and tries again', async () => {
    node.app = () => ({ ok: false, status: 404, text: async () => '' });
    setUp();
    const form = await startUpdate();
    await form.findByText('core:private_publish.current_unavailable');
    pickZip(zipFile());
    await form.findByText('app.zip');
    await form.findByText(/is_admin/);
    fireEvent.click(form.getByRole('button', { name: UPDATE }));
    expect(
      form.getByText('core:message.error.app_need_name')
    ).toBeInTheDocument();
    expect(
      form.getByText('core:message.generic.select_image')
    ).toBeInTheDocument();
    expect(mocks.show).not.toHaveBeenCalled();

    node.app = () => ({ ok: true, text: async () => ENCRYPTED });
    fireEvent.click(form.getByRole('button', { name: 'core:retry' }));
    await waitFor(() => expect(field('core:app_name')).toHaveValue('Notes'));
  });

  it('keeps a name typed while the published version loads', async () => {
    let answer: (text: string) => void = () => undefined;
    node.app = () => ({
      ok: true,
      text: () =>
        new Promise((resolve) => {
          answer = resolve;
        }),
    });
    setUp();
    const form = await startUpdate();
    await form.findByText('core:private_publish.loading_current');
    expect(form.getByRole('button', { name: UPDATE })).toBeDisabled();
    type('core:app_name', 'New name');
    await act(async () => answer(ENCRYPTED));
    await form.findByText('core:private_publish.logo_kept');
    expect(field('core:app_name')).toHaveValue('New name');
  });

  it('says clearly when the account is no longer an admin, and asks for nothing', async () => {
    mocks.getGroupAdminsAddress.mockResolvedValue(['Qsomeone-else']);
    setUp({ pins: [pinnedNotes] });
    const form = await startUpdate();
    expect(
      await form.findByText('core:private_publish.not_admin group=Builders')
    ).toBeInTheDocument();
    expect(form.queryByRole('button', { name: UPDATE })).toBeNull();
    expect(form.queryByRole('textbox')).toBeNull();
  });

  it("uses the admin groups from sign-in when the node can't answer", async () => {
    mocks.getGroupAdminsAddress.mockRejectedValue(new Error('offline'));
    setUp({ pins: [pinnedNotes] });
    const form = await startUpdate();
    expect(
      await form.findByText('core:private_publish.is_admin group=Builders')
    ).toBeInTheDocument();
  });

  it("says it couldn't check when neither the node nor sign-in can tell", async () => {
    mocks.getGroupAdminsAddress.mockRejectedValue(new Error('offline'));
    node.apps = () => [published('q-plan', 99)];
    setUp();
    const form = await startUpdate();
    await form.findByText(/admin_unknown/);
    expect(form.getByRole('button', { name: UPDATE })).toBeDisabled();

    mocks.getGroupAdminsAddress.mockResolvedValue([ADDRESS]);
    fireEvent.click(form.getByRole('button', { name: 'core:retry' }));
    expect(await form.findByText(/is_admin/)).toBeInTheDocument();
  });

  it('leaves the draft of a new app alone', async () => {
    setUp({ pins: [pinnedNotes] });
    goTo(PUBLISH);
    type('core:app_name', 'Planner');
    goTo('core:tabs.my_apps_short');
    await startUpdate();
    fireEvent.click(button('core:action.back'));
    expect(tab('core:tabs.my_apps_short')).toHaveFocus();
    goTo(PUBLISH);
    expect(field('core:app_name')).toHaveValue('Planner');
  });

  it('opens on the app asked for from outside', async () => {
    const { onUpdateRequestTaken } = setUp({
      pins: [pinnedNotes],
      startOpen: false,
      update: target,
    });
    fireEvent.click(screen.getByText('ask update'));
    expect(
      await screen.findByRole('region', {
        name: 'core:private_publish.update_title name=Notes',
      })
    ).toBeInTheDocument();
    expect(onUpdateRequestTaken).toHaveBeenCalledTimes(1);

    // Back leads to the list, then out.
    pressBack();
    expect(screen.queryByRole('region')).toBeNull();
    expect(screen.getByRole('dialog')).toBeInTheDocument();
    pressBack();
    await isClosed();
  });
});

describe('the window', () => {
  it('closes with Escape and its button, not by a tap beside it', async () => {
    const { onClose } = setUp();
    fireEvent.click(document.querySelector('.MuiDialog-container')!);
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.keyDown(screen.getByRole('dialog'), { key: 'Escape' });
    expect(onClose).toHaveBeenCalledTimes(1);
    await isClosed();
    fireEvent.click(screen.getByText('open window'));
    fireEvent.click(button('core:action.close'));
    expect(onClose).toHaveBeenCalledTimes(2);
  });

  it('closes an open list first with Android Back', async () => {
    const { onClose } = setUp();
    goTo(OPEN);
    fireEvent.mouseDown(
      screen.getByRole('combobox', { name: 'group:group.group' })
    );
    await screen.findByRole('listbox');
    pressBack();
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    pressBack();
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps what was typed and picked while it is closed, and on its other pages', async () => {
    setUp();
    goTo(PUBLISH);
    type('core:app_name', 'Planner');
    pickZip(zipFile());
    await page().findByText('app.zip');
    goTo(OPEN);
    type('core:identifier', 'q-plan');
    fireEvent.click(button('core:action.close'));
    await isClosed();

    fireEvent.click(screen.getByText('open window'));
    expect(field('core:identifier')).toHaveValue('q-plan');
    goTo(PUBLISH);
    expect(field('core:app_name')).toHaveValue('Planner');
    expect(page().getByText('app.zip')).toBeInTheDocument();
  });
});
