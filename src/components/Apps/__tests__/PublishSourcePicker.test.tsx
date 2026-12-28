import React, { useState } from 'react';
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
import enCore from '../../../i18n/locales/en/core.json';
import { capitalizeFirstChar } from '../../../i18n/processors';

i18n.use(capitalizeFirstChar as never).init({
  lng: 'en',
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
  resources: { en: { core: enCore } },
});

import { PublishSource, publishFileProblem } from '../publishSource';
import { PublishSourcePicker } from '../PublishSourcePicker';

const ZIP = [0x50, 0x4b, 3, 4];
const file = (name: string, bytes: number[] = ZIP, size?: number) => {
  const made = new File([new Uint8Array(bytes)], name, {
    // Phones name types as they like.
    type: 'application/octet-stream',
  });
  if (size) Object.defineProperty(made, 'size', { value: size });
  return made;
};

describe('publishFileProblem', () => {
  it('takes a zip by its first bytes, an empty one too', async () => {
    expect(await publishFileProblem(file('app.zip'), 100)).toBeNull();
    expect(
      await publishFileProblem(file('app.zip', [0x50, 0x4b, 5, 6]), 100)
    ).toBeNull();
  });

  it('refuses what is no zip, whatever its name says', async () => {
    expect(await publishFileProblem(file('app.zip', [1, 2, 3, 4]), 100)).toBe(
      'not_zip'
    );
    expect(await publishFileProblem(file('app.zip', []), 100)).toBe('not_zip');
  });

  it('refuses one that is too large without reading it', async () => {
    const large = file('app.zip', ZIP, 101);
    large.slice = vi.fn();
    expect(await publishFileProblem(large, 100)).toBe('too_large');
    expect(large.slice).not.toHaveBeenCalled();
  });

  it('says a file that is gone could not be read', async () => {
    const gone = file('app.zip');
    gone.slice = () => {
      throw new DOMException('gone', 'NotFoundError');
    };
    expect(await publishFileProblem(gone, 100)).toBe('unreadable');
  });
});

describe('PublishSourcePicker', () => {
  const onChange = vi.fn();
  const onError = vi.fn();
  const Form = (
    props: Partial<React.ComponentProps<typeof PublishSourcePicker>>
  ) => {
    const [source, setSource] = useState<PublishSource | null>(null);
    return (
      <ThemeProvider theme={createTheme()}>
        <I18nextProvider i18n={i18n}>
          <PublishSourcePicker
            maxSize={50 * 1024 * 1024}
            onChange={(next) => {
              onChange(next);
              setSource(next);
            }}
            onError={onError}
            source={source}
            {...props}
          />
        </I18nextProvider>
      </ThemeProvider>
    );
  };
  const input = () =>
    document.querySelector('input[type="file"]') as HTMLInputElement;
  const pick = (picked: File) =>
    act(async () => {
      fireEvent.change(input(), { target: { files: [picked] } });
    });

  beforeEach(() => vi.clearAllMocks());

  it('asks the phone for zips under each name it may know them by', () => {
    render(<Form />);
    expect(input().accept).toContain('.zip');
    expect(input().accept).toContain('application/x-zip-compressed');
  });

  it("shows the chosen file's name and size, and offers another", async () => {
    render(<Form />);
    expect(screen.getByRole('button', { name: 'Choose file' })).toBeEnabled();
    await pick(file('my-app.zip', ZIP, 3 * 1024 * 1024));
    expect(await screen.findByText('my-app.zip')).toBeInTheDocument();
    expect(screen.getByText(/^3(\.0)? ?MB$/i)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Change file' })).toBeEnabled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('says in words why a file is refused, and keeps the one before', async () => {
    render(<Form />);
    await pick(file('good.zip'));
    await screen.findByText('good.zip');

    await pick(file('huge.zip', ZIP, 60 * 1024 * 1024));
    await waitFor(() =>
      expect(onError).toHaveBeenLastCalledWith(
        'File huge.zip is too large. Max size allowed is 50 MB.'
      )
    );
    await pick(file('photo.jpg', [0xff, 0xd8, 0xff, 0xe0]));
    await waitFor(() =>
      expect(onError).toHaveBeenLastCalledWith(
        expect.stringMatching(/^photo\.jpg isn't a \.zip file\./i)
      )
    );
    expect(screen.getByText('good.zip')).toBeInTheDocument();
    expect(onChange).toHaveBeenCalledTimes(1);
  });

  it('offers to try the zip out only where that works, and only with one', async () => {
    const onTryOut = vi.fn();
    const view = render(<Form onTryOut={onTryOut} />);
    expect(screen.queryByRole('button', { name: 'Try it first' })).toBeNull();
    const zip = file('my-app.zip');
    await pick(zip);
    fireEvent.click(
      await screen.findByRole('button', { name: 'Try it first' })
    );
    expect(onTryOut).toHaveBeenCalledWith(zip);

    view.rerender(<Form />);
    expect(screen.queryByRole('button', { name: 'Try it first' })).toBeNull();
  });
});
