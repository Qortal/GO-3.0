import { describe, expect, it } from 'vitest';
import { base64PartSource, isBase64Zip } from './base64Upload';
import { QDN_PUBLISH_CHUNK_BYTES } from './publishProgress';

const pattern = (length: number) => {
  const bytes = new Uint8Array(length);
  for (let i = 0; i < length; i += 1) bytes[i] = (i * 31 + (i >> 8)) & 0xff;
  return bytes;
};

const readBlob = (blob: Blob): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(Buffer.from(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

/** Cuts a source the way publishData does. */
async function joinedParts(
  source: { size: number; slice: (start: number, end: number) => Blob },
  partSize: number
) {
  const parts: Buffer[] = [];
  for (let start = 0; start < source.size; start += partSize) {
    parts.push(
      await readBlob(
        source.slice(start, Math.min(start + partSize, source.size))
      )
    );
  }
  return parts;
}

describe('base64PartSource', () => {
  it('can be cut at the size of a part', () => {
    expect(QDN_PUBLISH_CHUNK_BYTES % 3).toBe(0);
    expect(QDN_PUBLISH_CHUNK_BYTES % 16).toBe(0);
  });

  it.each([1, 2, 3, 47, 48, 49, 50, 96, 143, 144, 145])(
    'gives back all %i bytes, part by part',
    async (length) => {
      const bytes = Buffer.from(pattern(length));
      const source = base64PartSource(bytes.toString('base64'))!;
      expect(source.size).toBe(length);
      const parts = await joinedParts(source, 48);
      expect(parts).toHaveLength(Math.ceil(length / 48));
      expect(parts.slice(0, -1).every((part) => part.length === 48)).toBe(true);
      expect(Buffer.concat(parts).equals(bytes)).toBe(true);
    }
  );

  it('gives back the bytes of real parts', async () => {
    const bytes = Buffer.from(pattern(QDN_PUBLISH_CHUNK_BYTES + 2));
    const source = base64PartSource(bytes.toString('base64'))!;
    const parts = await joinedParts(source, QDN_PUBLISH_CHUNK_BYTES);
    expect(parts.map((part) => part.length)).toEqual([
      QDN_PUBLISH_CHUNK_BYTES,
      2,
    ]);
    expect(Buffer.concat(parts).equals(bytes)).toBe(true);
  });

  it('takes base64 broken into lines', async () => {
    const bytes = Buffer.from(pattern(100));
    const lines = bytes
      .toString('base64')
      .replace(/(.{76})/g, '$1\r\n')
      .concat('\n');
    const source = base64PartSource(lines)!;
    expect(source.size).toBe(100);
    expect(Buffer.concat(await joinedParts(source, 48)).equals(bytes)).toBe(
      true
    );
  });

  it.each([
    ['nothing', ''],
    ['a cut-off end', 'aGVsbG8'],
    ['a character base64 does not have', 'aGVs*G8='],
    ['a URL-safe character', 'aGVs-G8='],
    ['padding in the middle', 'aGV=bG8='],
    ['too much padding', 'a==='],
    ['a data: address', 'data:image/png;base64,aGVsbG8='],
  ])('is null for %s', (_label, text) => {
    expect(base64PartSource(text)).toBeNull();
  });
});

describe('isBase64Zip', () => {
  it.each([
    ['a zip', Buffer.from('PK\x03\x04\x14').toString('base64'), true],
    [
      'a zip after a line break',
      '\r\n' + Buffer.from('PK\x03\x04\xff').toString('base64'),
      true,
    ],
    ['a zip without files', btoa('PK\x05\x06'), false],
    ['encrypted data', btoa('qortalGroupEncryptedData'), false],
    ['nothing', '', false],
  ])('knows %s', (_label, text, expected) => {
    expect(isBase64Zip(text)).toBe(expected);
  });
});
