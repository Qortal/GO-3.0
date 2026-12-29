import { describe, expect, it } from 'vitest';
import {
  durationOf,
  filePreviewAddress,
  LONGEST_FILE_PREVIEW,
  pictureSizeOf,
  smallFileOf,
} from './reticulum-chat-file-preview';

/** A picture of 32 x 18 pixels, and its data without the file's frame. */
const WEBP =
  'UklGRlIBAABXRUJQVlA4IEYBAAAQCgCdASogABIAPu1qrlCppaQiqAqpMB2JbACdMoR1d6' +
  'bxnemve7aESBdE3577YN+yz5f+c9Mz6AH+H9jP0AP0562v9lf0zsj4CzB4fnU1VlwPDe/F' +
  'hq8IQAD+9HZyAt44VWbp5jjw+5ll0q6DYMsJ2AS3bWqaGatoeXA5TlwJTNIgZ3eLbMGeR9' +
  'bqAKtcZQfwb7pkt+D3/wOqK+uYQO7bi5lNKZ8f8V+qNJ79q7CQgazc9Cgm66tbEFnAHurI' +
  'Vlt+zeOrkfcHHH+//g57Hd3lsSQJf5DoY3xFP0PEWE+Ff8OjJOS5Jr/V3KlX5P/+ev/+J8' +
  'm2OxruOBffb29m8m6y3/Rp+TdZcJL/dzzy5ZtG0Hcb35k/5u6X9AZs5on19P+5XzBsdw3o' +
  'vIh5N7j3Dei8iHk3pq2Mu2TKdfAmaxWxCnXwCAAAAA==';
const bytes = (base64: string) => new Uint8Array(Buffer.from(base64, 'base64'));
const picture = bytes(WEBP);
const preview = Buffer.from(
  picture.slice(20, 20 + new DataView(picture.buffer).getUint32(16, true))
).toString('base64');

describe('the tiny picture in a message', () => {
  it('comes as bare picture data and is shown as the same picture', () => {
    expect(preview.length).toBeLessThan(WEBP.length);
    expect(filePreviewAddress({ preview })).toBe(
      `data:image/webp;base64,${WEBP}`
    );
  });

  it('is not drawn when it is something else', () => {
    const larger = bytes(preview);
    larger[6] = 65;
    larger[7] = 0;
    for (const other of [
      undefined,
      42,
      '',
      'not base64!!!!!!!!!!',
      WEBP,
      `${preview}\n`,
      `${preview}${'A'.repeat(LONGEST_FILE_PREVIEW)}`,
      Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>').toString(
        'base64'
      ),
      Buffer.from(larger).toString('base64'),
    ]) {
      expect(filePreviewAddress({ preview: other })).toBeNull();
    }
    expect(filePreviewAddress(null)).toBeNull();
    expect(filePreviewAddress([])).toBeNull();
  });
});

describe('sizes and lengths', () => {
  it('takes only ones that make sense', () => {
    expect(pictureSizeOf({ height: 1080, width: 1920 })).toEqual({
      height: 1080,
      width: 1920,
    });
    for (const metadata of [
      { height: 0, width: 10 },
      { height: 10, width: 20_001 },
      { height: 10.5, width: 10 },
      { height: '10', width: 10 },
      null,
    ]) {
      expect(pictureSizeOf(metadata)).toBeNull();
    }
    expect(durationOf({ durationMs: 74_000 })).toBe(74_000);
    expect(durationOf({ durationMs: -1 })).toBeNull();
    expect(durationOf({ durationMs: Infinity })).toBeNull();
  });
});

describe('the small picture of a file', () => {
  const small = {
    fileHash: 'B'.repeat(64),
    height: 360,
    sizeBytes: 40_000,
    width: 640,
  };
  const entry = {
    createdAt: 5,
    encrypted: false,
    fileHash: 'a'.repeat(64),
    fileName: 'lake.mp4',
    metadata: {
      attachmentKind: 'file',
      durationMs: 1000,
      groupId: 7,
      height: 1080,
      pages: 3,
      preview,
      small,
      width: 1920,
    },
    mimeType: 'video/mp4',
    namespace: 'reticulum-group-resource',
    ownerId: '7:someone',
    sizeBytes: 9_000_000,
  };

  it('stands in the same chat as its file', () => {
    expect(smallFileOf(entry)).toEqual({
      createdAt: 5,
      encrypted: false,
      fileHash: 'b'.repeat(64),
      fileName: 'preview.webp',
      metadata: {
        attachmentKind: 'preview',
        groupId: 7,
        height: 360,
        width: 640,
      },
      mimeType: 'image/webp',
      namespace: 'reticulum-group-resource',
      ownerId: '7:someone',
      sizeBytes: 40_000,
      thumbnail: undefined,
    });
  });

  it('is left out when what is said about it makes no sense', () => {
    for (const wrong of [
      null,
      'x',
      { ...small, fileHash: 'nothing' },
      { ...small, fileHash: entry.fileHash },
      { ...small, sizeBytes: 500_001 },
      { ...small, sizeBytes: 0 },
      { ...small, width: 2001 },
      { ...small, height: undefined },
    ]) {
      expect(
        smallFileOf({
          ...entry,
          metadata: { ...entry.metadata, small: wrong },
        } as never)
      ).toBeNull();
    }
    expect(smallFileOf({ fileHash: entry.fileHash })).toBeNull();
  });
});
