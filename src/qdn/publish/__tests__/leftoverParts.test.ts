import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const node = vi.hoisted(() => ({ base: 'http://node.test' }));
vi.mock('../../../background/background', () => ({
  createEndpoint: vi.fn(async (endpoint: string) => `${node.base}${endpoint}`),
  getBaseApi: vi.fn(async () => node.base),
}));

import { publishData } from '../publish';
import { QDN_PUBLISH_CHUNK_BYTES } from '../publishProgress';

const PART = QDN_PUBLISH_CHUNK_BYTES;

const readBlob = (blob: Blob): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(Buffer.from(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

// The node keeps the parts of each address until /finalize, which joins all it
// finds in order and removes them, as Core does.
describe('publishData after an upload that stopped', () => {
  const folders = new Map<string, Map<number, Blob>>();
  const joined: Buffer[] = [];
  let posts: string[] = [];
  /** Refuses the part with this index, or /finalize. */
  let refuse: number | 'finalize' | null = null;

  beforeEach(() => {
    folders.clear();
    joined.length = 0;
    posts = [];
    refuse = null;
    node.base = 'http://node.test';
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const { origin, pathname } = new URL(url);
        if (init?.method !== 'POST') {
          return new Response(JSON.stringify({ name: 'Alice' }));
        }
        const [, folder, call] = /^(.*)\/([a-z0-9]+)$/.exec(pathname)!;
        const key = origin + folder;
        if (call === 'chunk') {
          const form = init.body as FormData;
          const index = Number(form.get('index'));
          posts.push(`chunk ${index}`);
          if (refuse === index) return new Response('no', { status: 400 });
          if (!folders.has(key)) folders.set(key, new Map());
          folders.get(key)!.set(index, form.get('chunk') as File);
        } else {
          posts.push(call);
          if (refuse === 'finalize') return new Response('no', { status: 401 });
        }
        if (call === 'finalize') {
          const parts = [...folders.get(key)!].sort(([a], [b]) => a - b);
          folders.delete(key);
          joined.push(
            Buffer.concat(
              await Promise.all(parts.map(([, part]) => readBlob(part)))
            )
          );
        }
        return new Response('txbytes');
      })
    );
  });

  afterEach(() => vi.unstubAllGlobals());

  const publish = (identifier: string, bytes: Buffer) =>
    publishData({
      data: bytes.toString('base64'),
      identifier,
      registeredName: 'Alice',
      service: 'FILE_PRIVATE',
      uploadType: 'base64',
      withFee: false,
    });
  const long = Buffer.alloc(PART * 4 + 5, 1);
  const short = Buffer.alloc(PART + 7, 2);

  it('publishes the shorter one without the end of the longer', async () => {
    refuse = 3;
    await expect(publish('doc-1', long)).rejects.toThrow();
    refuse = null;
    posts = [];

    await publish('doc-1', short);

    // Part 3 was refused, but a node may keep one it does not answer for.
    expect(posts).toEqual([
      'chunk 0',
      'chunk 1',
      'chunk 2',
      'chunk 3',
      'finalize',
    ]);
    expect(joined).toHaveLength(1);
    expect(joined[0].equals(short)).toBe(true);
  });

  it('does the same for a file', async () => {
    refuse = 'finalize';
    await expect(publish('doc-2', long)).rejects.toThrow();
    refuse = null;

    await publishData({
      data: new File([short], 'short.bin'),
      identifier: 'doc-2',
      registeredName: 'Alice',
      service: 'FILE_PRIVATE',
      uploadType: 'file',
      withFee: false,
    });

    expect(joined).toHaveLength(1);
    expect(joined[0].equals(short)).toBe(true);
  });

  it('sends nothing extra once the node has joined the parts', async () => {
    await publish('doc-3', long);
    posts = [];

    await publish('doc-3', short);

    expect(posts).toEqual(['chunk 0', 'chunk 1', 'finalize']);
  });

  it('knows which node and which resource the parts were for', async () => {
    refuse = 3;
    await expect(publish('doc-4', long)).rejects.toThrow();
    refuse = null;
    posts = [];

    await publish('doc-5', short);
    node.base = 'http://other.test';
    await publish('doc-4', short);
    expect(posts).toEqual([
      'chunk 0',
      'chunk 1',
      'finalize',
      'chunk 0',
      'chunk 1',
      'finalize',
    ]);

    node.base = 'http://node.test';
    await publish('doc-4', short);
    expect(joined).toHaveLength(3);
    expect(joined.every((bytes) => bytes.equals(short))).toBe(true);
  });
});
