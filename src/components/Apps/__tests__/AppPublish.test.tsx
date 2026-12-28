import React, { createContext } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import {
  act,
  configure,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import i18n, { createInstance } from 'i18next';
import { capitalizeFirstChar } from '../../../i18n/processors';
import enCore from '../../../i18n/locales/en/core.json';

// Only the tag label is translated; other keys render as their key.
i18n.use(capitalizeFirstChar as any).init({
  lng: 'en',
  fallbackLng: 'en',
  resources: { en: { core: { tag_number: enCore.tag_number } } },
});

const theme = createTheme();

vi.mock('../../../App', () => ({
  getBaseApiReact: () => 'http://localhost:12391',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));

vi.mock('../../../utils/events', () => ({
  executeEvent: vi.fn(),
}));

vi.mock('../../../background/background.ts', () => ({
  getFee: vi.fn().mockResolvedValue({ fee: '0.01' }),
  performPowTask: vi
    .fn()
    .mockResolvedValue({ success: true, nonce: 0, hash: '00' }),
}));

import { AppPublish } from '../AppPublish';
import { PREFILL_TIMEOUT_MS } from '../appPublishPrefill';
import { executeEvent } from '../../../utils/events';

// The first form in the file takes longer than the usual second to render.
configure({ asyncUtilTimeout: 10_000 });

const mockCategories = [
  { id: 'games', name: 'Games' },
  { id: 'tools', name: 'Tools' },
];

const TestWrapper = ({ children }: { children: React.ReactNode }) => (
  <ThemeProvider theme={theme}>
    <I18nextProvider i18n={i18n}>{children}</I18nextProvider>
  </ThemeProvider>
);

const defaultProps = {
  categories: mockCategories,
  myAddress: 'testAddress',
  myName: 'TestApp',
  initialName: 'TestApp',
  initialAppType: 'APP' as const,
};

function mockFetch(metadata: unknown) {
  global.fetch = vi.fn((url: string) => {
    if (url.includes('/names/address/')) {
      return Promise.resolve({
        ok: true,
        json: () => Promise.resolve([{ name: 'TestApp' }]),
      });
    }
    return Promise.resolve({
      ok: true,
      json: () => Promise.resolve([{ name: 'TestApp', metadata }]),
    });
  }) as unknown as typeof fetch;
}

describe('AppPublish – getQapp metadata loading', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('populates title and description from metadata', async () => {
    mockFetch({
      title: 'My App',
      description: 'A great app',
      category: 'games',
      tags: ['fun', 'fast'],
    });

    render(
      <TestWrapper>
        <AppPublish {...defaultProps} />
      </TestWrapper>
    );

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
        'My App'
      );
      expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
        'A great app'
      );
    });
  });

  it('populates tags from an array', async () => {
    mockFetch({
      title: 'My App',
      description: 'A great app',
      tags: ['alpha', 'beta', 'gamma'],
    });

    render(
      <TestWrapper>
        <AppPublish {...defaultProps} />
      </TestWrapper>
    );

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Tag 1' })).toHaveValue(
        'alpha'
      );
      expect(screen.getByRole('textbox', { name: 'Tag 2' })).toHaveValue(
        'beta'
      );
      expect(screen.getByRole('textbox', { name: 'Tag 3' })).toHaveValue(
        'gamma'
      );
      expect(screen.getByRole('textbox', { name: 'Tag 4' })).toHaveValue('');
      expect(screen.getByRole('textbox', { name: 'Tag 5' })).toHaveValue('');
    });
  });

  it('populates tags from a comma-separated string', async () => {
    mockFetch({
      title: 'My App',
      description: 'A great app',
      tags: 'alpha, beta, gamma',
    });

    render(
      <TestWrapper>
        <AppPublish {...defaultProps} />
      </TestWrapper>
    );

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Tag 1' })).toHaveValue(
        'alpha'
      );
      expect(screen.getByRole('textbox', { name: 'Tag 2' })).toHaveValue(
        'beta'
      );
      expect(screen.getByRole('textbox', { name: 'Tag 3' })).toHaveValue(
        'gamma'
      );
    });
  });

  it('does not crash and still loads title/description when tags is undefined', async () => {
    mockFetch({
      title: 'My App',
      description: 'A great app',
      category: 'games',
    });

    render(
      <TestWrapper>
        <AppPublish {...defaultProps} />
      </TestWrapper>
    );

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
        'My App'
      );
      expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
        'A great app'
      );
    });

    expect(screen.getByRole('textbox', { name: 'Tag 1' })).toHaveValue('');
  });

  it('does not crash and still loads title/description when tags is null', async () => {
    mockFetch({ title: 'My App', description: 'No tags here', tags: null });

    render(
      <TestWrapper>
        <AppPublish {...defaultProps} />
      </TestWrapper>
    );

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
        'My App'
      );
      expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
        'No tags here'
      );
    });

    expect(screen.getByRole('textbox', { name: 'Tag 1' })).toHaveValue('');
  });

  it('does not crash when metadata is entirely absent', async () => {
    mockFetch(undefined);

    render(
      <TestWrapper>
        <AppPublish {...defaultProps} />
      </TestWrapper>
    );

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('');
      expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
        ''
      );
      expect(screen.getByRole('textbox', { name: 'Tag 1' })).toHaveValue('');
    });
  });
});

// ── Prefill: the right app, never over what the user typed ────────────────

type Reply = { ok: boolean; json: () => Promise<unknown> };

/** A fetch whose app searches answer only when the test says so. */
function controllableFetch() {
  const pending: {
    url: string;
    signal?: AbortSignal;
    resolve: (body: unknown) => void;
  }[] = [];
  const fetchMock = vi.fn((url: string, init?: { signal?: AbortSignal }) => {
    if (url.includes('/names/address/')) {
      return Promise.resolve({
        ok: true,
        json: () =>
          Promise.resolve([{ name: 'TestApp' }, { name: 'OtherApp' }]),
      });
    }
    // The app's page (screenshots, version): none.
    if (!url.includes('default=true') && !url.includes('/metadata/')) {
      return Promise.resolve({ ok: true, json: () => Promise.resolve([]) });
    }
    return new Promise<Reply>((resolve) => {
      pending.push({
        url,
        signal: init?.signal,
        resolve: (body) =>
          resolve({ ok: true, json: () => Promise.resolve(body) }),
      });
    });
  });
  global.fetch = fetchMock as unknown as typeof fetch;
  return { fetchMock, pending };
}

const renderForm = (props = {}) =>
  render(
    <TestWrapper>
      <AppPublish {...defaultProps} {...props} />
    </TestWrapper>
  );

describe('AppPublish – prefill', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it("asks Core for the name's own default app only", async () => {
    const { pending } = controllableFetch();
    renderForm();

    await waitFor(() => expect(pending).toHaveLength(1));
    const url = new URL(pending[0].url);
    expect(url.searchParams.get('name')).toBe('TestApp');
    expect(url.searchParams.get('exactmatchnames')).toBe('true');
    expect(url.searchParams.get('default')).toBe('true');
    expect(url.searchParams.get('limit')).toBe('1');
  });

  it('fills in its own app, not one whose name contains it', async () => {
    const { pending } = controllableFetch();
    renderForm();

    await waitFor(() => expect(pending).toHaveLength(1));
    await act(async () => {
      pending[0].resolve([
        {
          name: 'TestAppcontrol',
          service: 'APP',
          metadata: { title: 'Wrong' },
        },
        { name: 'TestApp', service: 'APP', metadata: { title: 'Right' } },
      ]);
    });

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
        'Right'
      )
    );
  });

  it('keeps what the user typed and holds Publish until the details load', async () => {
    const { pending } = controllableFetch();
    renderForm();

    await waitFor(() => expect(pending).toHaveLength(1));
    const publish = screen.getByRole('button', { name: /action\.publish/i });
    expect(publish).toBeDisabled();

    fireEvent.change(screen.getByRole('textbox', { name: 'Title' }), {
      target: { value: 'Typed by me' },
    });
    await act(async () => {
      pending[0].resolve([
        {
          name: 'TestApp',
          service: 'APP',
          metadata: { title: 'From node', description: 'Node text' },
        },
      ]);
    });

    await waitFor(() => expect(publish).not.toBeDisabled());
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
      'Typed by me'
    );
    expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
      'Node text'
    );
  });

  it('drops a late answer for the name picked before', async () => {
    const { pending } = controllableFetch();
    const { rerender } = renderForm();
    await waitFor(() => expect(pending).toHaveLength(1));

    rerender(
      <TestWrapper>
        <AppPublish {...defaultProps} initialName="OtherApp" />
      </TestWrapper>
    );
    await waitFor(() => expect(pending).toHaveLength(2));

    await act(async () => {
      pending[1].resolve([
        { name: 'OtherApp', service: 'APP', metadata: { title: 'Other' } },
      ]);
    });
    await act(async () => {
      pending[0].resolve([
        { name: 'TestApp', service: 'APP', metadata: { title: 'Old' } },
      ]);
    });

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
        'Other'
      )
    );
  });

  it("clears the form and warns when the app's details can't be loaded", async () => {
    const { pending } = controllableFetch();
    renderForm();

    await waitFor(() => expect(pending).toHaveLength(1));
    await act(async () => {
      pending[0].resolve([{ name: 'TestApp', service: 'APP', metadata: null }]);
    });
    await waitFor(() => expect(pending).toHaveLength(2));
    expect(pending[1].url).toContain('/arbitrary/metadata/APP/TestApp/default');
    await act(async () => {
      pending[1].resolve(null);
    });

    await waitFor(() =>
      expect(executeEvent).toHaveBeenCalledWith(
        'openGlobalSnackBar',
        expect.objectContaining({
          type: 'warning',
          message: expect.stringMatching(/app_details_unavailable/),
        })
      )
    );
    expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('');
  });

  it('keeps the loading message up until the details arrive, after the names', async () => {
    const { fetchMock, pending } = controllableFetch();
    renderForm();

    await waitFor(() => expect(pending).toHaveLength(1));
    const namesRead = fetchMock.mock.results.find((_result, index) =>
      String(fetchMock.mock.calls[index][0]).includes('/names/address/')
    );
    await act(async () => {
      await namesRead?.value;
    });

    // The names are in, the details are not: the message stays.
    expect(executeEvent).toHaveBeenCalledWith(
      'openGlobalSnackBar',
      expect.objectContaining({ type: 'info', duration: null })
    );
    expect(executeEvent).not.toHaveBeenCalledWith(
      'closeGlobalSnackBar',
      expect.anything()
    );

    await act(async () => {
      pending[0].resolve([
        { name: 'TestApp', service: 'APP', metadata: { title: 'Loaded' } },
      ]);
    });
    await waitFor(() =>
      expect(executeEvent).toHaveBeenCalledWith(
        'closeGlobalSnackBar',
        expect.anything()
      )
    );
  });

  it('fills in a long title only as far as Core keeps it', async () => {
    const { pending } = controllableFetch();
    renderForm();

    await waitFor(() => expect(pending).toHaveLength(1));
    await act(async () => {
      pending[0].resolve([
        {
          name: 'TestApp',
          service: 'APP',
          metadata: { title: 'Ж'.repeat(80), description: 'Ж'.repeat(240) },
        },
      ]);
    });

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
        'Ж'.repeat(40)
      )
    );
    expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue(
      'Ж'.repeat(120)
    );
  });

  it('fills in a title and a tag without cutting a character in half', async () => {
    const { pending } = controllableFetch();
    renderForm();

    await waitFor(() => expect(pending).toHaveLength(1));
    await act(async () => {
      pending[0].resolve([
        {
          name: 'TestApp',
          service: 'APP',
          // An e with a combining accent at 80 units, a flag at 20.
          metadata: {
            title: `${'a'.repeat(79)}e\u0301`,
            tags: [`${'x'.repeat(17)}🇵🇱`],
          },
        },
      ]);
    });

    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
        'a'.repeat(79)
      )
    );
    expect(screen.getByRole('textbox', { name: 'Tag 1' })).toHaveValue(
      'x'.repeat(17)
    );
  });

  const field = (name: string) => screen.getByRole('textbox', { name });
  const typeInto = (name: string, value: string) =>
    fireEvent.change(field(name), { target: { value } });
  const pickName = (
    rerender: (ui: React.ReactElement) => void,
    initialName: string
  ) =>
    rerender(
      <TestWrapper>
        <AppPublish {...defaultProps} initialName={initialName} />
      </TestWrapper>
    );
  const OLD_DETAILS = {
    title: 'Old',
    description: 'D',
    category: 'games',
    tags: ['t'],
  };

  /** Fills the form in from TestApp's app, as the first name picked. */
  const loadTestApp = async (
    pending: { resolve: (body: unknown) => void }[]
  ) => {
    await waitFor(() => expect(pending).toHaveLength(1));
    await act(async () => {
      pending[0].resolve([
        { name: 'TestApp', service: 'APP', metadata: OLD_DETAILS },
      ]);
    });
    await waitFor(() => expect(field('Title')).toHaveValue('Old'));
    expect(screen.getByDisplayValue('games')).toBeInTheDocument();
  };

  it('clears what it filled in for the name before when the next name has no app', async () => {
    const { pending } = controllableFetch();
    const { rerender } = renderForm();
    await loadTestApp(pending);

    pickName(rerender, 'OtherApp');
    await waitFor(() => expect(pending).toHaveLength(2));
    await act(async () => {
      pending[1].resolve([]);
    });

    await waitFor(() => expect(field('Title')).toHaveValue(''));
    expect(field('Description')).toHaveValue('');
    expect(field('Tag 1')).toHaveValue('');
    expect(screen.queryByDisplayValue('games')).toBeNull();
  });

  it("clears what it filled in for the name before and warns when the next name's details can't be loaded, keeping what the user typed", async () => {
    const { pending } = controllableFetch();
    const { rerender } = renderForm();
    await loadTestApp(pending);
    typeInto('Tag 2', 'mine');

    pickName(rerender, 'OtherApp');
    await waitFor(() => expect(pending).toHaveLength(2));
    await act(async () => {
      pending[1].resolve([
        { name: 'OtherApp', service: 'APP', metadata: null },
      ]);
    });
    await waitFor(() => expect(pending).toHaveLength(3));
    await act(async () => {
      pending[2].resolve(null);
    });

    await waitFor(() =>
      expect(executeEvent).toHaveBeenCalledWith(
        'openGlobalSnackBar',
        expect.objectContaining({
          type: 'warning',
          message: expect.stringMatching(/app_details_unavailable/),
        })
      )
    );
    expect(field('Title')).toHaveValue('');
    expect(field('Description')).toHaveValue('');
    expect(field('Tag 1')).toHaveValue('');
    expect(screen.queryByDisplayValue('games')).toBeNull();
    expect(field('Tag 2')).toHaveValue('mine');
  });

  it('keeps what the user typed before picking a name that has no app yet', async () => {
    const { pending } = controllableFetch();
    const { rerender } = renderForm({ initialName: '' });
    typeInto('Title', 'My first app');
    typeInto('Description', 'Typed first');
    typeInto('Tag 1', 'games');

    pickName(rerender, 'OtherApp');
    await waitFor(() => expect(pending).toHaveLength(1));
    await act(async () => {
      pending[0].resolve([]);
    });

    const publish = screen.getByRole('button', { name: /action\.publish/i });
    await waitFor(() => expect(publish).not.toBeDisabled());
    expect(field('Title')).toHaveValue('My first app');
    expect(field('Description')).toHaveValue('Typed first');
    expect(field('Tag 1')).toHaveValue('games');
  });

  it('fills in the next name over a field typed while the name before loaded', async () => {
    const { pending } = controllableFetch();
    const { rerender } = renderForm();
    await waitFor(() => expect(pending).toHaveLength(1));
    typeInto('Title', 'Typed for TestApp');
    await act(async () => {
      pending[0].resolve([
        { name: 'TestApp', service: 'APP', metadata: { title: 'From node' } },
      ]);
    });
    expect(field('Title')).toHaveValue('Typed for TestApp');

    pickName(rerender, 'OtherApp');
    await waitFor(() => expect(pending).toHaveLength(2));
    await act(async () => {
      pending[1].resolve([
        { name: 'OtherApp', service: 'APP', metadata: { title: 'Other' } },
      ]);
    });

    await waitFor(() => expect(field('Title')).toHaveValue('Other'));
  });

  it('keeps every field the user changed while the details load', async () => {
    const { pending } = controllableFetch();
    renderForm();
    await waitFor(() => expect(pending).toHaveLength(1));

    typeInto('Title', 'My title');
    typeInto('Description', 'My description');
    [1, 2, 3, 4, 5].forEach((number) =>
      typeInto(`Tag ${number}`, `mine${number}`)
    );
    fireEvent.mouseDown(screen.getByRole('combobox', { name: /Category/ }));
    fireEvent.click(await screen.findByRole('option', { name: 'Tools' }));
    await waitFor(() =>
      expect(screen.getByDisplayValue('tools')).toBeInTheDocument()
    );

    await act(async () => {
      pending[0].resolve([
        {
          name: 'TestApp',
          service: 'APP',
          metadata: {
            title: 'Node title',
            description: 'Node description',
            category: 'games',
            tags: ['n1', 'n2', 'n3', 'n4', 'n5'],
          },
        },
      ]);
    });

    const publish = screen.getByRole('button', { name: /action\.publish/i });
    await waitFor(() => expect(publish).not.toBeDisabled());
    expect(field('Title')).toHaveValue('My title');
    expect(field('Description')).toHaveValue('My description');
    [1, 2, 3, 4, 5].forEach((number) =>
      expect(field(`Tag ${number}`)).toHaveValue(`mine${number}`)
    );
    expect(screen.getByDisplayValue('tools')).toBeInTheDocument();
    expect(screen.queryByDisplayValue('games')).toBeNull();
  });

  it('stops reading the details of a name picked before', async () => {
    const { pending } = controllableFetch();
    const { rerender } = renderForm();
    await waitFor(() => expect(pending).toHaveLength(1));
    expect(pending[0].signal?.aborted).toBe(false);

    pickName(rerender, 'OtherApp');
    await waitFor(() => expect(pending).toHaveLength(2));

    expect(pending[0].signal?.aborted).toBe(true);
    expect(pending[1].signal?.aborted).toBe(false);
  });

  it('turns Publish on and warns when the node never answers', async () => {
    vi.useFakeTimers();
    try {
      const { pending } = controllableFetch();
      renderForm();
      await act(async () => {
        await vi.advanceTimersByTimeAsync(0);
      });
      expect(pending).toHaveLength(1);
      const publish = screen.getByRole('button', { name: /action\.publish/i });
      expect(publish).toBeDisabled();

      await act(async () => {
        await vi.advanceTimersByTimeAsync(PREFILL_TIMEOUT_MS);
      });

      expect(publish).not.toBeDisabled();
      expect(executeEvent).toHaveBeenCalledWith(
        'openGlobalSnackBar',
        expect.objectContaining({
          type: 'warning',
          message: expect.stringMatching(/app_details_unavailable/),
        })
      );
      expect(pending[0].signal?.aborted).toBe(true);
    } finally {
      vi.useRealTimers();
    }
  });
});

// ── Publishing ────────────────────────────────────────────────────────────

describe('AppPublish – publishing', () => {
  it('waits as long as a big website may take to upload', async () => {
    vi.clearAllMocks();
    mockFetch({ title: 'My App', description: 'D', category: 'games' });
    const sendMessage = vi.fn().mockResolvedValue({ signature: 'sig' });
    window.sendMessage = sendMessage;
    renderForm({ initialAppType: 'WEBSITE' });
    await waitFor(() =>
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue(
        'My App'
      )
    );

    const zip = new File(['PK\x03\x04'], 'site.zip');
    Object.defineProperty(zip, 'size', { value: 400 * 1024 * 1024 });
    await act(async () => {
      fireEvent.change(document.querySelector('input[type="file"]')!, {
        target: { files: [zip] },
      });
    });
    await screen.findByText('site.zip');
    fireEvent.click(screen.getByRole('button', { name: /action\.publish/i }));

    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
    // 400 MB at 32 KB a second, not the usual 10 minutes.
    expect(sendMessage).toHaveBeenCalledWith(
      'publishOnQDN',
      expect.objectContaining({ data: zip, uploadType: 'zip' }),
      12_800_000
    );
  });
});

// ── The name of a new publish ─────────────────────────────────────────────

describe('AppPublish – the name of a new publish', () => {
  const title = () => screen.getByRole('textbox', { name: 'Title' });

  it('starts with the only name the account has', async () => {
    mockFetch({ title: 'My App', description: 'D', category: 'games' });
    const onStatusChange = vi.fn();
    renderForm({ initialName: '', onStatusChange });
    await waitFor(() => expect(title()).toHaveValue('My App'));
    // Nothing of the user's own yet: leaving asks nothing.
    expect(onStatusChange).toHaveBeenLastCalledWith(
      expect.objectContaining({ name: 'TestApp', unsaved: false })
    );
  });

  it('is left to choose with several', async () => {
    const { pending } = controllableFetch();
    renderForm({ initialName: '' });
    fireEvent.mouseDown(screen.getByRole('combobox', { name: /name_app/i }));
    expect(
      await screen.findByRole('option', { name: /OtherApp/ })
    ).toBeInTheDocument();
    expect(pending).toHaveLength(0);
  });

  it('is left to choose once a title is typed', async () => {
    let answer: (value: unknown) => void = () => {};
    mockFetch({ title: 'My App', description: 'D', category: 'games' });
    const node = global.fetch;
    global.fetch = vi.fn((url: string) =>
      url.includes('/names/address/')
        ? new Promise((resolve) => {
            answer = resolve;
          })
        : node(url)
    ) as unknown as typeof fetch;
    renderForm({ initialName: '' });
    fireEvent.change(title(), { target: { value: 'Typed first' } });
    await act(async () =>
      answer({ ok: true, json: () => Promise.resolve([{ name: 'TestApp' }]) })
    );
    fireEvent.mouseDown(screen.getByRole('combobox', { name: /name_app/i }));
    await screen.findByRole('option', { name: /TestApp/ });
    // The open list hides the rest from the roles.
    expect(screen.getByDisplayValue('Typed first')).toBeInTheDocument();
    expect(
      screen.getByRole('option', { name: /select_name_app/i })
    ).toHaveAttribute('aria-selected', 'true');
  });
});

// ── Tag labels: one translated key, numbered ──────────────────────────────

describe('AppPublish – tag labels', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    // The names never arrive: these tests look at the tag fields only.
    global.fetch = vi.fn(
      () => new Promise(() => {})
    ) as unknown as typeof fetch;
  });

  it('labels the five tag fields from core:tag_number', () => {
    renderForm({ initialName: '' });

    [1, 2, 3, 4, 5].forEach((number) => {
      expect(
        screen.getByRole('textbox', { name: `Tag ${number}` })
      ).toHaveAttribute('placeholder', `Tag ${number}`);
    });
  });

  it('names the focused tag in its length counter', () => {
    renderForm({ initialName: '' });

    const field = screen.getByRole('textbox', { name: 'Tag 2' });
    fireEvent.focus(field);
    fireEvent.change(field, { target: { value: 'abc' } });

    expect(screen.getByText('Tag 2: 3/20')).toBeInTheDocument();
  });

  it('shows the tag labels in the language in use', async () => {
    const spanish = createInstance();
    await spanish.use(capitalizeFirstChar as any).init({
      lng: 'es',
      resources: { es: { core: { tag_number: 'etiqueta {{number}}' } } },
    });

    render(
      <ThemeProvider theme={theme}>
        <I18nextProvider i18n={spanish}>
          <AppPublish {...defaultProps} initialName="" />
        </I18nextProvider>
      </ThemeProvider>
    );

    [1, 2, 3, 4, 5].forEach((number) => {
      expect(
        screen.getByRole('textbox', { name: `Etiqueta ${number}` })
      ).toHaveAttribute('placeholder', `Etiqueta ${number}`);
      expect(
        screen.queryByRole('textbox', { name: `Tag ${number}` })
      ).not.toBeInTheDocument();
    });

    fireEvent.focus(screen.getByRole('textbox', { name: 'Etiqueta 3' }));
    expect(screen.getByText('Etiqueta 3: 0/20')).toBeInTheDocument();
  });
});

// Every language's own tag label: one per field, with its number.
const CORE_LOCALES = import.meta.glob('../../../i18n/locales/*/core.json', {
  eager: true,
  import: 'default',
}) as Record<string, Record<string, unknown>>;

describe('AppPublish – tag label in every locale', () => {
  const locales = Object.entries(CORE_LOCALES).map(
    ([path, core]) => [path.split('/').slice(-2)[0], core] as const
  );

  it('loads all 12 locales', () => {
    expect(locales.map(([language]) => language).sort()).toEqual([
      'ar',
      'de',
      'en',
      'es',
      'et',
      'fi',
      'fr',
      'it',
      'ja',
      'pt',
      'ru',
      'zh',
    ]);
  });

  it.each(locales)(
    '%s numbers each of the five tags',
    async (language, core) => {
      expect(core.tag_number).toEqual(expect.stringContaining('{{number}}'));

      const local = createInstance();
      await local.use(capitalizeFirstChar as any).init({
        lng: language,
        resources: { [language]: { core: core as Record<string, string> } },
      });
      const labels = [1, 2, 3, 4, 5].map((number) =>
        local.t('core:tag_number', {
          number,
          postProcess: 'capitalizeFirstChar',
        })
      );

      labels.forEach((label, index) => {
        expect(label).toContain(String(index + 1));
        expect(label).not.toContain('{{');
      });
      expect(new Set(labels).size).toBe(5);
    }
  );
});
