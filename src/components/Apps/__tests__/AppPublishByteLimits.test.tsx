import React, { createContext } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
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
import { capitalizeFirstChar } from '../../../i18n/processors';
import enCore from '../../../i18n/locales/en/core.json';

i18n.use(capitalizeFirstChar as any).init({
  lng: 'en',
  fallbackLng: 'en',
  resources: { en: { core: { tag_number: enCore.tag_number } } },
});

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
}));

import { AppPublish } from '../AppPublish';

const bytes = (value: string) => new TextEncoder().encode(value).length;

const renderForm = () =>
  render(
    <ThemeProvider theme={createTheme()}>
      <I18nextProvider i18n={i18n}>
        <AppPublish
          categories={[]}
          myAddress="testAddress"
          myName="TestApp"
          initialName=""
          initialAppType="APP"
        />
      </I18nextProvider>
    </ThemeProvider>
  );

const type = (name: string, value: string) => {
  const field = screen.getByRole('textbox', { name });
  fireEvent.change(field, { target: { value } });
  return field;
};

describe('AppPublish – Core metadata limits', () => {
  beforeEach(() => {
    global.fetch = vi.fn(() =>
      Promise.resolve({ ok: true, json: () => Promise.resolve([]) })
    ) as unknown as typeof fetch;
  });

  it('keeps a Latin title of 80 characters whole', async () => {
    renderForm();
    const field = type('Title', 'a'.repeat(80));
    await waitFor(() => expect(field).toHaveValue('a'.repeat(80)));
  });

  it('cuts a Cyrillic title where Core would: 80 bytes, 40 letters', async () => {
    renderForm();
    const field = type('Title', 'Ж'.repeat(80));
    await waitFor(() => expect(field).toHaveValue('Ж'.repeat(40)));
    expect(bytes((field as HTMLInputElement).value)).toBe(80);
  });

  it('cuts a description at 240 bytes without breaking a character', async () => {
    renderForm();
    const field = type('Description', `${'a'.repeat(238)}😀 more`);
    await waitFor(() => expect(field).toHaveValue('a'.repeat(238)));
  });

  it('never leaves half an emoji in a tag', async () => {
    renderForm();
    const field = type('Tag 1', `${'x'.repeat(19)}😀`);
    await waitFor(() => expect(field).toHaveValue('x'.repeat(19)));
  });

  it("counts the title and description in bytes, against Core's limits", async () => {
    renderForm();

    const title = type('Title', 'Жук');
    fireEvent.focus(title);
    expect(screen.getByText('6/80')).toBeInTheDocument();

    const description = type('Description', 'Grüße');
    fireEvent.focus(description);
    expect(screen.getByText('7/240')).toBeInTheDocument();
  });

  it('cuts what is typed into a full title, never the text already there', async () => {
    renderForm();
    const full = `${'Ж'.repeat(39)}Я`;
    const field = type('Title', full);
    await waitFor(() => expect(field).toHaveValue(full));

    type('Title', `Hi ${full}`);
    expect(field).toHaveValue(full);
  });

  it('pastes into the middle only what fits, with the caret after it', async () => {
    renderForm();
    const field = type('Title', 'Ж'.repeat(30)) as HTMLInputElement;
    field.focus();

    // 12 letters pasted after the 10th: 24 bytes where 20 are left.
    type('Title', `${'Ж'.repeat(10)}${'Ё'.repeat(12)}${'Ж'.repeat(20)}`);
    expect(field).toHaveValue(
      `${'Ж'.repeat(10)}${'Ё'.repeat(10)}${'Ж'.repeat(20)}`
    );
    await act(async () => {});
    expect(field.selectionStart).toBe(20);
    expect(field.selectionEnd).toBe(20);
  });

  it('lets an input method finish composing before it cuts', async () => {
    renderForm();
    const start = 'a'.repeat(74);
    const field = type('Title', start);

    fireEvent.compositionStart(field);
    // Kana on their way to kanji: 9 bytes where 6 are left, for now.
    type('Title', `${start}かんじ`);
    expect(field).toHaveValue(`${start}かんじ`);
    type('Title', `${start}漢字`);
    fireEvent.compositionEnd(field);

    expect(field).toHaveValue(`${start}漢字`);
  });

  it('cuts what an input method composed once it is done, if it is too long', async () => {
    renderForm();
    const start = 'a'.repeat(74);
    const field = type('Title', start);

    fireEvent.compositionStart(field);
    type('Title', `${start}かんじ`);
    fireEvent.compositionEnd(field);

    expect(field).toHaveValue(`${start}かん`);
  });

  it('never leaves part of a flag in a tag', async () => {
    renderForm();
    const field = type('Tag 1', `${'x'.repeat(17)}🇵🇱`);
    expect(field).toHaveValue('x'.repeat(17));
  });
});
