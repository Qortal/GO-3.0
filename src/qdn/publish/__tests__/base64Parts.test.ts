import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../background/background', () => ({
  createEndpoint: vi.fn(
    async (endpoint: string) => `http://node.test${endpoint}`
  ),
  getBaseApi: vi.fn(async () => 'http://node.test'),
}));

import '../../../i18n/i18n';
import { publishData } from '../publish';
import {
  QDN_PUBLISH_CHUNK_BYTES,
  type PublishProgress,
} from '../publishProgress';

const readBlob = (blob: Blob): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(Buffer.from(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

/** A node that keeps the parts it gets and notes every call. */
function stubNode() {
  const parts: { index: number; blob: File }[] = [];
  const posts: { path: string; query: string; body: unknown }[] = [];
  const checked: string[] = [];
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const { pathname, search } = new URL(url);
      if (init?.method !== 'POST') {
        if (pathname === '/arbitrary/check/tmp') checked.push(search);
        return new Response(JSON.stringify({ name: 'Alice' }));
      }
      posts.push({ path: pathname, query: search, body: init.body });
      if (pathname.endsWith('/chunk')) {
        const form = init.body as FormData;
        parts.push({
          index: Number(form.get('index')),
          blob: form.get('chunk') as File,
        });
      }
      return new Response('txbytes');
    })
  );
  const joined = async () =>
    Buffer.concat(
      await Promise.all(
        [...parts]
          .sort((a, b) => a.index - b.index)
          .map(({ blob }) => readBlob(blob))
      )
    );
  return { parts, posts, checked, joined };
}

const bytesOf = (length: number) => {
  const bytes = Buffer.alloc(length);
  for (let i = 0; i < length; i += 1) bytes[i] = (i * 31 + (i >> 8)) & 0xff;
  return bytes;
};

const publish = (extra: Record<string, unknown>) =>
  publishData({
    identifier: 'mail-1',
    registeredName: 'Alice',
    service: 'MAIL_PRIVATE',
    uploadType: 'base64',
    withFee: false,
    ...extra,
  });

const PATH = '/arbitrary/MAIL_PRIVATE/Alice/mail-1';

describe('publishData base64 data', () => {
  afterEach(() => vi.unstubAllGlobals());

  // The longest text that still goes in one request, in bytes.
  const LARGEST_IN_ONE = (QDN_PUBLISH_CHUNK_BYTES / 4) * 3;

  it('goes in one request, as it is, up to the size of a part', async () => {
    const node = stubNode();
    const data = bytesOf(LARGEST_IN_ONE).toString('base64');
    expect(data.length).toBe(QDN_PUBLISH_CHUNK_BYTES);

    await publish({ data });

    expect(node.posts).toEqual([
      { path: `${PATH}/base64`, query: '?fee=null', body: data },
    ]);
    expect(node.checked).toEqual([]);
  });

  it('goes in parts, with the same details, once it is longer', async () => {
    const details = {
      title: 'Hello & bye',
      description: 'A mail',
      category: 'games',
      tag1: 'one',
      tag2: 'two',
      filename: 'mail.txt',
    };
    const small = stubNode();
    await publish({ ...details, data: 'aGVsbG8=' });

    const node = stubNode();
    const bytes = bytesOf(LARGEST_IN_ONE + 1);
    await publish({ ...details, data: bytes.toString('base64') });

    expect(node.posts.map((post) => post.path)).toEqual([
      `${PATH}/chunk`,
      `${PATH}/finalize`,
    ]);
    expect(node.posts[1].query).toBe(small.posts[0].query);
    expect(node.checked).toEqual([`?totalSize=${bytes.length}`]);
    expect((await node.joined()).equals(bytes)).toBe(true);
  });

  it('keeps every request of a large private file under 1 MiB', async () => {
    const node = stubNode();
    const seen: PublishProgress[] = [];
    const bytes = bytesOf(QDN_PUBLISH_CHUNK_BYTES * 2 + 7);

    await publish({
      data: bytes.toString('base64'),
      service: 'FILE_PRIVATE',
      onProgress: (progress: PublishProgress) => seen.push(progress),
    });

    expect(node.parts.map(({ index, blob }) => [index, blob.size])).toEqual([
      [0, QDN_PUBLISH_CHUNK_BYTES],
      [1, QDN_PUBLISH_CHUNK_BYTES],
      [2, 7],
    ]);
    expect((await node.joined()).equals(bytes)).toBe(true);
    expect(seen).toContainEqual({
      stage: 'uploading',
      sentChunks: 2,
      totalChunks: 3,
    });
  });

  it('leaves it to the node to refuse text that is not base64', async () => {
    const node = stubNode();
    const data = '*'.repeat(QDN_PUBLISH_CHUNK_BYTES + 4);

    await publish({ data });

    expect(node.posts.map((post) => post.path)).toEqual([`${PATH}/base64`]);
  });

  it('sends a zip given as base64 in parts, to be unzipped', async () => {
    const node = stubNode();
    const bytes = Buffer.concat([Buffer.from('PK\x03\x04'), bytesOf(996)]);

    await publish({
      data: bytes.toString('base64'),
      service: 'APP',
      uploadType: 'zip',
    });

    expect(node.checked).toEqual(['?totalSize=1000']);
    expect(node.posts.map((post) => [post.path, post.query])).toEqual([
      ['/arbitrary/APP/Alice/mail-1/chunk', ''],
      ['/arbitrary/APP/Alice/mail-1/finalize', '?fee=null&isZip=true'],
    ]);
    expect((await node.joined()).equals(bytes)).toBe(true);
  });

  it.each([
    ['is not base64', 'not base64'],
    ['breaks off', 'UEsDB'],
    ['was encrypted', btoa('qortalGroupEncryptedData and the rest')],
    ['has no files', btoa('PK\x05\x06' + '\0'.repeat(18))],
  ])('refuses a zip that %s before anything is sent', async (_label, data) => {
    const node = stubNode();

    await expect(
      publish({ data, service: 'APP', uploadType: 'zip' })
    ).rejects.toThrow('Upload failed');

    expect(node.posts).toEqual([]);
  });

  it('sends a file given along with base64 data as a file', async () => {
    const node = stubNode();
    const bytes = bytesOf(500);

    await publish({ data: new File([bytes], 'photo.jpg'), service: 'IMAGE' });

    expect(node.posts.map((post) => post.path)).toEqual([
      '/arbitrary/IMAGE/Alice/mail-1/chunk',
      '/arbitrary/IMAGE/Alice/mail-1/finalize',
    ]);
    expect((await node.joined()).equals(bytes)).toBe(true);
  });
});
