import { createContext, type ComponentProps } from 'react';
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
import enCore from '../../../i18n/locales/en/core.json';
import { capitalizeFirstChar } from '../../../i18n/processors';

// The strings this feature adds are real; the rest render as their keys.
i18n.use(capitalizeFirstChar as never).init({
  lng: 'en',
  fallbackLng: 'en',
  resources: {
    en: {
      core: {
        publish_source: enCore.publish_source,
        publish_update: enCore.publish_update,
        message: { success: { published: 'published' } },
        tag_number: 'tag {{number}}',
      },
    },
  },
});

vi.mock('../../../App', () => ({
  getBaseApiReact: () => 'http://localhost:12391',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));

vi.mock('../../../utils/events', () => ({
  executeEvent: vi.fn(),
}));

const saved = vi.hoisted(() => ({ data: new Map<string, unknown>() }));
vi.mock('../../../utils/chromeStorage', () => ({
  getData: vi.fn(async (key: string) => saved.data.get(key) ?? null),
  storeData: vi.fn(async (key: string, value: unknown) => {
    saved.data.set(key, JSON.parse(JSON.stringify(value)));
    return 'ok';
  }),
}));

vi.mock('../../../background/background.ts', () => ({
  getFee: vi.fn().mockResolvedValue({ fee: '0.01' }),
}));

import { AppPublish } from '../AppPublish';
import { executeEvent } from '../../../utils/events';
import { getData, storeData } from '../../../utils/chromeStorage';
import {
  loadPublishProfile,
  publishProfileKey,
  savePublishProfile,
} from '../publishProfiles';

const ADDRESS = 'Qowner';
const PUBLISHED = Date.UTC(2026, 10, 2, 13);
const SIGNATURE = '5'.repeat(88);

const appKey = publishProfileKey(ADDRESS, 'APP', 'TestApp');

const savedProfile = {
  publishedAt: PUBLISHED,
  metadata: {
    title: 'Saved title',
    description: 'Saved description',
    category: 'tools',
    tags: ['saved'],
  },
};

type Metadata = Record<string, unknown> | null;

/** The node answers the names list, the app search and its metadata file. */
function mockNode({
  search = [
    {
      name: 'TestApp',
      service: 'APP',
      metadata: {
        title: 'Node title',
        description: 'Node description',
        category: 'games',
        tags: ['node'],
      },
    },
  ],
  metadata = null,
}: { search?: unknown; metadata?: Metadata } = {}) {
  global.fetch = vi.fn((url: string) => {
    const body = url.includes('/names/address/')
      ? [{ name: 'TestApp' }]
      : url.includes('/arbitrary/metadata/')
        ? metadata
        : search;
    return Promise.resolve({ ok: true, json: () => Promise.resolve(body) });
  }) as unknown as typeof fetch;
}

const formWith = (props: Partial<ComponentProps<typeof AppPublish>> = {}) => (
  <ThemeProvider theme={createTheme()}>
    <I18nextProvider i18n={i18n}>
      <AppPublish
        categories={[
          { id: 'games', name: 'Games' },
          { id: 'tools', name: 'Tools' },
        ]}
        initialAppType="APP"
        initialName="TestApp"
        isAppTypeLocked
        isUpdate
        myAddress={ADDRESS}
        myName="TestApp"
        {...props}
      />
    </I18nextProvider>
  </ThemeProvider>
);
const renderForm = (props: Partial<ComponentProps<typeof AppPublish>> = {}) =>
  render(formWith(props));

const title = () => screen.getByRole('textbox', { name: 'Title' });

const publishButton = () =>
  screen.getByRole('button', { name: /action\.publish/i });
const chooseZip = async () => {
  const zip = new File([new Uint8Array([80, 75, 3, 4])], 'app.zip', {
    type: 'application/zip',
  });
  fireEvent.change(
    document.querySelector('input[type="file"][accept*=".zip"]')!,
    { target: { files: [zip] } }
  );
  await screen.findByText('app.zip');
};
const nameSelect = () =>
  screen
    .getAllByRole('combobox')
    .find((element) => element.textContent?.includes('TestApp'));

describe('AppPublish – Update and what the phone remembers', () => {
  let sendMessage: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    vi.clearAllMocks();
    saved.data.clear();
    sendMessage = vi.fn(async () => ({ signature: SIGNATURE }));
    window.sendMessage = sendMessage as unknown as typeof window.sendMessage;
  });

  afterEach(() => {
    delete window.sendMessage;
  });

  it('opens filled in from the network, with the name and type locked', async () => {
    mockNode();
    renderForm();

    expect(screen.getByText('Update TestApp')).toBeInTheDocument();
    await waitFor(() => expect(title()).toHaveValue('Node title'));
    expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
      'Node description'
    );
    expect(nameSelect()).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Website' })).toBeDisabled();
  });

  it('leaves the name and the type open for a new publish', async () => {
    mockNode();
    renderForm({ isUpdate: false, isAppTypeLocked: false });
    await waitFor(() => expect(title()).toHaveValue('Node title'));
    expect(nameSelect()).not.toHaveAttribute('aria-disabled');
    expect(screen.getByRole('button', { name: 'Website' })).toBeEnabled();
    expect(screen.queryByText('Update TestApp')).not.toBeInTheDocument();
  });

  it('says when the published version went out', async () => {
    mockNode({
      search: [
        {
          name: 'TestApp',
          service: 'APP',
          created: PUBLISHED - 1000,
          updated: PUBLISHED,
          metadata: { title: 'Node title' },
        },
      ],
    });
    renderForm();
    expect(
      await screen.findByText(/^Last published: .*2026/)
    ).toBeInTheDocument();
  });

  it("fills in this phone's last publish when the network has no details", async () => {
    await savePublishProfile(appKey, savedProfile);
    mockNode({ search: [{ name: 'TestApp', service: 'APP', metadata: null }] });
    renderForm();

    await waitFor(() => expect(title()).toHaveValue('Saved title'));
    expect(screen.getByRole('textbox', { name: 'Tag 1' })).toHaveValue('saved');
    expect(executeEvent).toHaveBeenCalledWith(
      'openGlobalSnackBar',
      expect.objectContaining({
        type: 'warning',
        message: expect.stringMatching(/from what this phone published last/),
      })
    );
    expect(screen.getByText(/^Last published: .*2026/)).toBeInTheDocument();
  });

  it('prefers the network over what the phone remembers', async () => {
    await savePublishProfile(appKey, savedProfile);
    mockNode();
    renderForm();
    await waitFor(() => expect(title()).toHaveValue('Node title'));
  });

  it('remembers a publish: its time, details and signature', async () => {
    mockNode();
    renderForm();
    await waitFor(() => expect(title()).toHaveValue('Node title'));
    await chooseZip();
    await act(async () => {
      fireEvent.click(publishButton());
    });

    await waitFor(() => expect(storeData).toHaveBeenCalledTimes(1));
    const [action, app] = sendMessage.mock.lastCall;
    expect(action).toBe('publishOnQDN');
    expect(app).toEqual(
      expect.objectContaining({
        data: expect.any(File),
        name: 'TestApp',
        service: 'APP',
        title: 'Node title',
        tag1: 'node',
        uploadType: 'zip',
      })
    );
    expect(await loadPublishProfile(appKey)).toEqual({
      publishedAt: expect.any(Number),
      metadata: {
        title: 'Node title',
        description: 'Node description',
        category: 'games',
        tags: ['node'],
      },
      signature: SIGNATURE,
    });
  });

  it('remembers nothing when the publish fails, and says why', async () => {
    sendMessage.mockResolvedValue({ error: 'Refused by the node' });
    mockNode();
    renderForm();
    await waitFor(() => expect(title()).toHaveValue('Node title'));
    await chooseZip();
    await act(async () => {
      fireEvent.click(publishButton());
    });

    await waitFor(() =>
      expect(executeEvent).toHaveBeenCalledWith(
        'openGlobalSnackBar',
        expect.objectContaining({ type: 'error' })
      )
    );
    expect(storeData).not.toHaveBeenCalled();
    // Everything is still there to try again.
    expect(screen.getByText('app.zip')).toBeInTheDocument();
    await waitFor(() => expect(publishButton()).toBeEnabled());
  });

  it("publishes as before when the phone's storage is broken", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    vi.mocked(getData).mockRejectedValue(new Error('corrupt'));
    vi.mocked(storeData).mockRejectedValueOnce(new Error('disk full'));
    mockNode();
    renderForm();
    await waitFor(() => expect(title()).toHaveValue('Node title'));
    await chooseZip();
    await act(async () => {
      fireEvent.click(publishButton());
    });

    await waitFor(() =>
      expect(executeEvent).toHaveBeenCalledWith('addTab', {
        data: expect.objectContaining({ name: 'TestApp', service: 'APP' }),
      })
    );
    expect(sendMessage).toHaveBeenCalledTimes(1);
    vi.mocked(getData).mockImplementation(
      async (key: string) => saved.data.get(key) ?? null
    );
  });
});

describe('AppPublish – what is not published yet', () => {
  const onStatusChange = vi.fn();
  const last = () => onStatusChange.mock.lastCall?.[0];

  beforeEach(() => {
    vi.clearAllMocks();
    saved.data.clear();
    window.sendMessage = vi.fn(async () => ({
      signature: SIGNATURE,
    })) as unknown as typeof window.sendMessage;
    mockNode();
  });

  it('counts what the user types, not what the network filled in', async () => {
    renderForm({ onStatusChange });
    await waitFor(() => expect(title()).toHaveValue('Node title'));
    expect(onStatusChange).toHaveBeenCalled();
    expect(onStatusChange).not.toHaveBeenCalledWith(
      expect.objectContaining({ unsaved: true })
    );

    fireEvent.change(title(), { target: { value: 'Node title!' } });
    expect(last()).toEqual({
      name: 'TestApp',
      service: 'APP',
      unsaved: true,
      publishing: false,
    });
  });

  it('counts a zip chosen to publish', async () => {
    renderForm({ onStatusChange });
    await waitFor(() => expect(title()).toHaveValue('Node title'));
    await chooseZip();
    await waitFor(() => expect(last().unsaved).toBe(true));
  });

  it('has nothing left once published: the form is done and the app opens', async () => {
    const onDone = vi.fn();
    renderForm({ onDone, onStatusChange });
    await waitFor(() => expect(title()).toHaveValue('Node title'));
    await chooseZip();
    await act(async () => {
      fireEvent.click(publishButton());
    });

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(executeEvent).toHaveBeenCalledWith('addTab', {
      data: expect.objectContaining({ name: 'TestApp', service: 'APP' }),
    });
    await waitFor(() => expect(last().unsaved).toBe(false));
  });

  it("opens no app over another screen when the form isn't the one shown", async () => {
    const onDone = vi.fn();
    const view = renderForm({ onDone });
    await waitFor(() => expect(title()).toHaveValue('Node title'));
    await chooseZip();
    let sent: (value: unknown) => void = () => {};
    window.sendMessage = vi.fn(
      () => new Promise((resolve) => (sent = resolve))
    ) as unknown as typeof window.sendMessage;
    await act(async () => {
      fireEvent.click(publishButton());
    });
    view.rerender(formWith({ isShown: false, onDone }));
    await act(async () => sent({ signature: SIGNATURE }));

    await waitFor(() => expect(onDone).toHaveBeenCalledTimes(1));
    expect(executeEvent).not.toHaveBeenCalledWith('addTab', expect.anything());
  });

  it('names what is missing and marks those fields when Publish is pressed', async () => {
    mockNode({ search: [] });
    renderForm({ isUpdate: false });
    await waitFor(() => expect(publishButton()).toBeEnabled());
    expect(title()).not.toHaveAttribute('aria-invalid', 'true');
    await act(async () => {
      fireEvent.click(publishButton());
    });
    expect(title()).toHaveAttribute('aria-invalid', 'true');
    expect(window.sendMessage).not.toHaveBeenCalled();

    fireEvent.change(title(), { target: { value: 'Mine' } });
    expect(title()).not.toHaveAttribute('aria-invalid', 'true');
  });
});
