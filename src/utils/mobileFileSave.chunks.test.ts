import { beforeEach, describe, expect, it, vi } from 'vitest';

// The phone's Documents folder, for WebViews without the binary save channel:
// every new file gets a name of its own (FileWriter.java).
const phone = vi.hoisted(() => {
  const files = new Map<string, { name: string; text: string }>();
  let made = 0;
  const nameFor = (wanted: string) => {
    const taken = new Set([...files.values()].map((file) => file.name));
    const dot = wanted.lastIndexOf('.');
    for (let n = 0; ; n++) {
      const name =
        n === 0 ? wanted : `${wanted.slice(0, dot)} (${n})${wanted.slice(dot)}`;
      if (!taken.has(name)) return name;
    }
  };
  return {
    files,
    full: false,
    texts: () =>
      Object.fromEntries([...files.values()].map((f) => [f.name, f.text])),
    FileWriter: {
      writeChunk: async (options: { filename: string; dataBase64: string }) => {
        const path = `content://media/external_primary/file/${++made}`;
        const name = nameFor(options.filename.split('/').pop()!);
        files.set(path, { name, text: atob(options.dataBase64) });
        return { path, uri: path, name };
      },
      appendChunk: async (options: { path: string; dataBase64: string }) => {
        if (phone.full) throw new Error('No space left on device');
        files.get(options.path)!.text += atob(options.dataBase64);
      },
      discardChunks: async (options: { path: string }) => {
        files.delete(options.path);
      },
      storagePermissionState: async () => ({
        needed: false,
        state: 'granted',
      }),
    },
  };
});

vi.mock('@capacitor/core', () => ({
  Capacitor: { isNativePlatform: () => true, getPlatform: () => 'android' },
  registerPlugin: (name: string) =>
    (phone as unknown as Record<string, unknown>)[name] ?? {},
}));

import { saveStreamToMobileDocuments } from './mobileFileSave';

const CHUNK = 384 * 1024;
const chunk = (letter: string) =>
  new Uint8Array(CHUNK).fill(letter.charCodeAt(0));
const letters = (text: string) => text.replace(/(.)\1+/g, '$1');

describe('a save in chunks', () => {
  beforeEach(() => {
    phone.files.clear();
    phone.full = false;
  });

  it('keeps an earlier file of the same name, and says the name it got', async () => {
    const save = (letter: string) =>
      saveStreamToMobileDocuments(
        'image.png',
        (async function* () {
          yield chunk(letter);
        })()
      );
    await expect(save('a')).resolves.toMatchObject({ name: 'image.png' });
    await expect(save('b')).resolves.toMatchObject({ name: 'image (1).png' });
    expect(letters(phone.texts()['image.png'])).toBe('a');
    expect(letters(phone.texts()['image (1).png'])).toBe('b');
  });

  it('goes on in the file it began while another save has the same name', async () => {
    let otherSaved = () => {};
    const wait = new Promise<void>((resolve) => (otherSaved = resolve));
    const first = saveStreamToMobileDocuments(
      'film.mp4',
      (async function* () {
        yield chunk('a');
        await wait;
        yield chunk('b');
        yield chunk('c');
      })()
    );
    await vi.waitFor(() => expect(phone.files.size).toBe(1));
    await saveStreamToMobileDocuments(
      'film.mp4',
      (async function* () {
        yield chunk('x');
        yield chunk('y');
      })()
    );
    otherSaved();

    await expect(first).resolves.toMatchObject({
      name: 'film.mp4',
      bytesWritten: 3 * CHUNK,
    });
    expect(Object.keys(phone.texts())).toEqual(['film.mp4', 'film (1).mp4']);
    expect(letters(phone.texts()['film.mp4'])).toBe('abc');
    expect(letters(phone.texts()['film (1).mp4'])).toBe('xy');
  });

  it.each(['the node', 'the phone'])(
    'leaves no half file when %s fails',
    async (who) => {
      await saveStreamToMobileDocuments(
        'film.mp4',
        (async function* () {
          yield chunk('a');
        })()
      );
      const broken = saveStreamToMobileDocuments(
        'film.mp4',
        (async function* () {
          yield chunk('b');
          if (who === 'the node') throw new Error('Connection lost');
          phone.full = true;
          yield chunk('c');
        })()
      );
      await expect(broken).rejects.toThrow(
        who === 'the node' ? 'Connection lost' : 'No space left on device'
      );
      expect(Object.keys(phone.texts())).toEqual(['film.mp4']);
    }
  );
});
