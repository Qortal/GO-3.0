import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const stashed = vi.hoisted(() => [] as Blob[]);
const published = vi.hoisted(() => [] as Record<string, unknown>[][]);

// Compressor.js needs a real canvas: null is a picture the WebView can't draw.
const drawn = vi.hoisted(() => ({ result: null as Blob | null }));
vi.mock('compressorjs', () => ({
  default: class {
    constructor(
      _file: Blob,
      opts: { success: (result: Blob) => void; error: (err: Error) => void }
    ) {
      if (drawn.result) opts.success(drawn.result);
      else opts.error(new Error('Failed to load the image.'));
    }
  },
}));

vi.mock('../../../utils/publishFileStash', () => ({
  stashPublishFile: vi.fn((file: Blob) => {
    stashed.push(file);
    return `stash-${stashed.length}`;
  }),
  discardPublishFile: vi.fn(),
}));
vi.mock('./quitterIdentity', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./quitterIdentity')>()),
  buildQuitterPostIdentifier: vi.fn(
    async () => 'MhNiRYdzkaP9dz-kX47dT-XrFXaYetyErMdF-abcdefghijklmno-v1'
  ),
}));
vi.mock('./quitterPublish', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./quitterPublish')>()),
  publishMultipleResources: vi.fn(
    async (resources: Record<string, unknown>[]) => {
      published.push(resources);
      return {};
    }
  ),
}));

import { prepareTorqThumbnail, publishTorqPost } from './torqPublish';

const fixture = (name: string) =>
  new Uint8Array(
    readFileSync(
      resolve(__dirname, '../../../utils/__fixtures__/media-metadata', name)
    )
  );

const readText = (blob: Blob) =>
  new Promise<string>((done, fail) => {
    const reader = new FileReader();
    reader.onload = () =>
      done(Buffer.from(reader.result as ArrayBuffer).toString('latin1'));
    reader.onerror = () => fail(reader.error);
    reader.readAsArrayBuffer(blob);
  });

const decode = (base64: string) =>
  JSON.parse(
    new TextDecoder().decode(
      Uint8Array.from(atob(base64), (c) => c.charCodeAt(0))
    )
  );

// A photo attached to a Torq post as a file goes to public, permanent QDN.
// It must not carry its GPS position or camera model there.
describe('publishTorqPost file attachments', () => {
  beforeEach(() => {
    stashed.length = 0;
    published.length = 0;
  });

  it('publishes a photo attached as a file without its EXIF/GPS', async () => {
    const photo = new File([fixture('phone-exif-gps.jpg')], 'IMG_1.jpg', {
      type: 'image/jpeg',
    });
    expect(await readText(photo)).toContain('GPSSECRET');

    await publishTorqPost({
      text: 'holiday',
      userName: 'Alice',
      files: [{ file: photo }],
    });

    expect(stashed).toHaveLength(1);
    const body = await readText(stashed[0]);
    expect(body).not.toContain('GPSSECRET');
    expect(body).not.toContain('PrivateModel');

    const [fileResource, , postResource] = published[0];
    expect(fileResource.filename).toBe('IMG_1.jpg');
    const post = decode(String(postResource.base64));
    expect(post.attachments[0]).toMatchObject({
      filename: 'IMG_1.jpg',
      mimeType: 'image/jpeg',
      size: stashed[0].size,
    });
  });

  it('leaves other files byte for byte', async () => {
    const pdf = new File(['%PDF-1.4 hello'], 'notes.pdf', {
      type: 'application/pdf',
    });
    await publishTorqPost({
      text: '',
      userName: 'Alice',
      files: [{ file: pdf }],
    });
    expect(stashed[0]).toBe(pdf);
  });
});

// A cover is published as it is once it is on its card.
describe('prepareTorqThumbnail', () => {
  const unreadable = "That image couldn't be read.";

  beforeEach(() => {
    drawn.result = null;
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it('takes the shrunk picture', async () => {
    drawn.result = new Blob([fixture('clean.jpg')], { type: 'image/jpeg' });
    const cover = await prepareTorqThumbnail(
      new File([new Uint8Array(600_000)], 'pic.bmp', { type: 'image/bmp' })
    );
    expect(cover.name).toBe('cover.jpg');
    expect(cover.type).toBe('image/jpeg');
    expect(cover.size).toBe(drawn.result.size);
  });

  it('keeps no location or camera details when it could not be shrunk', async () => {
    const cover = await prepareTorqThumbnail(
      new File([fixture('phone-exif-gps.jpg')], 'IMG_1.jpg', {
        type: 'image/jpeg',
      })
    );
    const body = await readText(cover);
    expect(body.startsWith('\xff\xd8')).toBe(true);
    expect(body).not.toContain('GPSSECRET');
    expect(body).not.toContain('PrivateModel');
  });

  it.each([
    ['small', 28],
    ['large', 2_000_000],
  ])('refuses a %s damaged picture as unreadable', async (_size, bytes) => {
    await expect(
      prepareTorqThumbnail(
        new File([new Uint8Array(bytes)], 'pic.jpg', { type: 'image/jpeg' })
      )
    ).rejects.toThrow(unreadable);
  });

  it('refuses a HEIC photo named .jpg, whose location would stay in', async () => {
    const heic = Buffer.alloc(96);
    heic.writeUInt32BE(24, 0);
    heic.write('ftypheic', 4, 'latin1');
    heic.write('GPSSECRET', 40, 'latin1');
    await expect(
      prepareTorqThumbnail(
        new File([heic], 'IMG_2.jpg', { type: 'image/jpeg' })
      )
    ).rejects.toThrow(unreadable);
  });
});
