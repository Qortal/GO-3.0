import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { QDN_PUBLISH_CHUNK_BYTES } from '../publishProgress';

vi.mock('../../../background/background', () => ({
  createEndpoint: vi.fn(
    async (endpoint: string) => `http://node.test${endpoint}`
  ),
  getBaseApi: vi.fn(async () => 'http://node.test'),
}));

import { publishData } from '../publish';

// A streamed-v1 publish encrypts the file part by part. Each chunk's
// AES-CTR counter is the IV plus the chunk's offset in 16-byte blocks, so no
// two chunks share a counter, also past 2 GiB.
describe('publishData streamed-v1 encryption counter', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('gives every chunk of a file over 4 GiB its own counter', async () => {
    const counters: string[] = [];
    vi.stubGlobal('crypto', {
      subtle: {
        importKey: vi.fn(async () => ({})),
        encrypt: vi.fn(async (params: { counter: Uint8Array }) => {
          counters.push(Buffer.from(params.counter).toString('hex'));
          return new ArrayBuffer(16);
        }),
      },
    });
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string) =>
        String(url).includes('/names/')
          ? new Response(JSON.stringify({ name: 'Alice' }))
          : new Response('txbytes')
      )
    );

    // Only the size and the length of each slice matter here: the counter
    // is what is checked, not the ciphertext. One buffer serves every chunk.
    const totalChunks = Math.ceil(2 ** 32 / QDN_PUBLISH_CHUNK_BYTES) + 2;
    const chunk = new ArrayBuffer(QDN_PUBLISH_CHUNK_BYTES);
    const file = {
      name: 'large.bin',
      size: totalChunks * QDN_PUBLISH_CHUNK_BYTES,
      slice: () => ({ arrayBuffer: async () => chunk }),
    };
    const iv = randomBytes(16);

    await publishData({
      data: file,
      identifier: 'private-1',
      registeredName: 'Alice',
      service: 'FILE',
      uploadType: 'file',
      withFee: false,
      encryption: { key: randomBytes(32), iv },
    });

    const ivValue = BigInt('0x' + iv.toString('hex'));
    const expected = Array.from({ length: totalChunks }, (_, index) =>
      (
        (ivValue + BigInt((index * QDN_PUBLISH_CHUNK_BYTES) / 16)) %
        (1n << 128n)
      )
        .toString(16)
        .padStart(32, '0')
    );
    expect(counters).toEqual(expected);
    expect(new Set(counters).size).toBe(totalChunks);
  }, 30_000);
});
