import React, { createContext } from 'react';
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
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

vi.mock('react-dropzone', () => ({
  useDropzone: () => ({
    getRootProps: () => ({}),
    getInputProps: () => ({}),
  }),
}));

vi.mock('../../../background/background.ts', () => ({
  getFee: vi.fn().mockResolvedValue({ fee: '0.01' }),
  performPowTask: vi.fn().mockResolvedValue({ success: true, nonce: 0, hash: '00' }),
}));

import { AppPublish } from '../AppPublish';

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
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('My App');
      expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue('A great app');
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
      expect(screen.getByRole('textbox', { name: 'Tag 1' })).toHaveValue('alpha');
      expect(screen.getByRole('textbox', { name: 'Tag 2' })).toHaveValue('beta');
      expect(screen.getByRole('textbox', { name: 'Tag 3' })).toHaveValue('gamma');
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
      expect(screen.getByRole('textbox', { name: 'Tag 1' })).toHaveValue('alpha');
      expect(screen.getByRole('textbox', { name: 'Tag 2' })).toHaveValue('beta');
      expect(screen.getByRole('textbox', { name: 'Tag 3' })).toHaveValue('gamma');
    });
  });

  it('does not crash and still loads title/description when tags is undefined', async () => {
    mockFetch({ title: 'My App', description: 'A great app', category: 'games' });

    render(
      <TestWrapper>
        <AppPublish {...defaultProps} />
      </TestWrapper>
    );

    await waitFor(() => {
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('My App');
      expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue('A great app');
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
      expect(screen.getByRole('textbox', { name: 'Title' })).toHaveValue('My App');
      expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue('No tags here');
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
      expect(screen.getByRole('textbox', { name: 'Description' })).toHaveValue('');
      expect(screen.getByRole('textbox', { name: 'Tag 1' })).toHaveValue('');
    });
  });
});

// ── Tag labels: one translated key, numbered ──────────────────────────────

const renderForm = (props = {}) =>
  render(
    <TestWrapper>
      <AppPublish {...defaultProps} {...props} />
    </TestWrapper>
  );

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
