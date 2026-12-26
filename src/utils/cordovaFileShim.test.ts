import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

/*
 * On Android, cordova-plugin-file replaces the global File with a
 * constructor that returns a plain object, not a Blob (see namedFile.ts).
 * Copy and paste of pictures, Torq covers and library GIFs broke on the phone
 * that way while every test passed: these run them with that File in place.
 */
function CordovaFile(this: Record<string, unknown>, name: unknown) {
  this.name = name;
  this.size = 0;
}

const photoBlob = () =>
  new Blob(
    [
      readFileSync(
        resolve(__dirname, '__fixtures__/media-metadata/phone-exif-gps.jpg')
      ),
    ],
    { type: 'image/jpeg' }
  );

describe('pictures with cordova-plugin-file’s File in place', () => {
  const RealFile = globalThis.File;

  afterEach(() => {
    globalThis.File = RealFile;
    vi.resetModules();
    vi.doUnmock('@capacitor/core');
    vi.doUnmock('./platform');
    vi.doUnmock('./imageCompression');
    vi.doUnmock('../components/Chat/gifs/gifMediaCache');
  });

  it('still cleans a picture into a real Blob', async () => {
    globalThis.File = CordovaFile as unknown as typeof File;
    vi.resetModules();
    const { cleanPastedImage } = await import('./cleanPastedImage');
    const source = Object.assign(photoBlob(), { name: 'IMG.jpg' }) as File;
    const clean = await cleanPastedImage(source);
    expect(clean).toBeInstanceOf(Blob);
    expect(clean!.size).toBeGreaterThan(1000);
    expect(clean!.name).toBe('pasted-image.jpg');
    expect(clean!.type).toBe('image/jpeg');
  });

  it('turns a clipboard picture into a real Blob', async () => {
    globalThis.File = CordovaFile as unknown as typeof File;
    vi.resetModules();
    vi.doMock('@capacitor/core', () => ({
      Capacitor: { getPlatform: () => 'android' },
      registerPlugin: () => ({
        readImage: async () => ({
          base64: btoa('PNGDATA'),
          mimeType: 'image/png',
          fileName: 'shot.png',
        }),
      }),
    }));
    vi.doMock('./platform', () => ({ isGoApp: () => true }));
    const { readClipboardImageFile } = await import('./nativeClipboardImage');
    const file = await readClipboardImageFile();
    expect(file).toBeInstanceOf(Blob);
    expect(file!.size).toBe(7);
    expect(file!.name).toBe('shot.png');
  });

  // The second has no type of its own, as some document providers report.
  it.each(['image/jpeg', ''])(
    'makes a Torq cover into a real Blob (picked as "%s")',
    async (pickedType) => {
      globalThis.File = CordovaFile as unknown as typeof File;
      vi.resetModules();
      const compressed: Blob[] = [];
      vi.doMock('./imageCompression', async (importOriginal) => ({
        ...(await importOriginal<typeof import('./imageCompression')>()),
        // jsdom has no canvas to shrink a picture with.
        compressImageFile: async (file: File) => {
          compressed.push(file);
          return file;
        },
      }));
      const { prepareTorqThumbnail } =
        await import('../components/Widgets/quitter/torqPublish');
      const picked = Object.assign(
        new Blob([photoBlob()], { type: pickedType }),
        {
          name: 'IMG.jpg',
        }
      ) as File;
      const cover = await prepareTorqThumbnail(picked);
      expect(compressed[0]).toBeInstanceOf(Blob);
      expect(compressed[0].type).toBe('image/jpeg');
      expect(cover).toBeInstanceOf(Blob);
      expect(cover.size).toBeGreaterThan(1000);
      expect(cover.name).toBe('cover.jpg');
      expect(cover.type).toBe('image/jpeg');
    }
  );

  it('attaches a library GIF as a real Blob', async () => {
    globalThis.File = CordovaFile as unknown as typeof File;
    vi.resetModules();
    vi.doMock('../components/Chat/gifs/gifMediaCache', () => ({
      getLibraryGifBlob: async () => new Blob(['GIF89a…']),
    }));
    const { fetchLibraryGifFile } =
      await import('../components/Chat/gifs/libraryGifs');
    const file = await fetchLibraryGifFile({
      description: 'wave',
      identifier: 'gif-wave',
      name: 'Alice',
      service: 'IMAGE',
    });
    expect(file).toBeInstanceOf(Blob);
    expect(file!.size).toBeGreaterThan(0);
    expect(file!.name).toBe('gif-wave.gif');
    expect(file!.type).toBe('image/gif');
  });
});
