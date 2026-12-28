import { createCipheriv, randomBytes, webcrypto } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  downloadUrlToMobileDocuments: vi.fn(
    async (..._args: unknown[]) =>
      ({ path: '/x', uri: 'content://x', bytesWritten: 3 }) as const
  ),
  stored: { url: 'https://node.example', apikey: 'SECRETKEY' } as {
    url?: string;
    apikey?: string;
  } | null,
  // Drains what the phone would write, as the native file sink does.
  saved: [] as Uint8Array[],
  saveStreamToMobileDocuments: vi.fn(
    async (_filename: string, chunks: AsyncIterable<Uint8Array>) => {
      let bytesWritten = 0;
      for await (const chunk of chunks) {
        mocks.saved.push(chunk);
        bytesWritten += chunk.length;
      }
      return { path: '/x', uri: 'content://x', bytesWritten };
    }
  ),
}));

vi.mock('../background/background.ts', () => ({
  createEndpoint: vi.fn(
    async (endpoint: string) =>
      `https://node.example${endpoint}${endpoint.includes('?') ? '&' : '?'}apiKey=SECRETKEY`
  ),
  getApiKeyFromStorage: vi.fn(async () => mocks.stored),
  getBaseApi: vi.fn(async () => 'https://ext-node.qortal.link'),
}));
vi.mock('./platform', () => ({ isCapacitor: () => true }));
vi.mock('./qdnResourceFetch', () => ({
  waitForQdnResource: vi.fn(async () => ({ end: 'ready', atLeastBytes: -1 })),
}));
vi.mock('./qdnDownloadNotifications', () => ({
  beginQdnSaveNotification: vi.fn(() => false),
  cancelQdnSaveNotification: vi.fn(),
  failQdnSaveNotification: vi.fn(),
  finishQdnSaveNotification: vi.fn(),
  qdnSaveTrayEntry: vi.fn(),
  reportQdnGatherProgress: vi.fn(),
  reportQdnTransferProgress: vi.fn(),
  reportQdnTransferWaiting: vi.fn(),
  restoreQdnTransfer: vi.fn(),
}));
vi.mock('./mobileFileSave', () => ({
  downloadUrlToMobileDocuments: mocks.downloadUrlToMobileDocuments,
  isSilentSaveFile: () => true,
  mobileSaveLocationLabelFor: () => 'Documents/Qortal Go/Docs',
  saveStreamToMobileDocuments: mocks.saveStreamToMobileDocuments,
}));

import { downloadFromLocation } from './downloadFromLocation';

// C2 / GO-32: the native downloader sends the node API key as a header, so
// the URL it is given (which it may log or show in an error) carries none.
describe('downloadFromLocation on the phone', () => {
  beforeEach(() => {
    mocks.downloadUrlToMobileDocuments.mockClear();
    mocks.stored = { url: 'https://node.example', apikey: 'SECRETKEY' };
  });

  it('hands native a URL without the key, and the key separately', async () => {
    const result = await downloadFromLocation({
      filename: 'report.pdf',
      location: { service: 'FILE', name: 'Alice Bob', identifier: 'doc 1' },
    });
    expect(result.success).toBe(true);
    const [filename, url, , , apiKey] =
      mocks.downloadUrlToMobileDocuments.mock.calls[0];
    expect(filename).toBe('report.pdf');
    expect(url).toBe(
      'https://node.example/arbitrary/FILE/Alice%20Bob/doc%201?attachment=true&attachmentFilename=report.pdf'
    );
    expect(String(url)).not.toContain('SECRETKEY');
    expect(apiKey).toBe('SECRETKEY');
  });

  // Only the address needs a name in plain letters. The file was saved under
  // that one too: "Фильм.mp4" became "mp4".
  it.each([
    ['Фильм.mp4', 'file.mp4'],
    ['电影.mp4', 'file.mp4'],
    ['فيلم', 'file'],
    ['Отчёт 2024 (итог).pdf', '2024.pdf'],
    ['My.file.v2 (final).pdf', 'Myfilev2_final.pdf'],
  ])('saves %s under its own name', async (filename, inAddress) => {
    await downloadFromLocation({
      filename,
      location: { service: 'FILE', name: 'Alice', identifier: 'x' },
    });
    const [savedAs, url] = mocks.downloadUrlToMobileDocuments.mock.calls[0];
    expect(savedAs).toBe(filename);
    expect(String(url)).toMatch(
      new RegExp(`attachmentFilename=${inAddress.replace('.', '\\.')}$`)
    );
  });

  it('cleans the name it saves under', async () => {
    await downloadFromLocation({
      filename: '../a/b\u202E.mp4',
      location: { service: 'FILE', name: 'Alice', identifier: 'x' },
    });
    expect(mocks.downloadUrlToMobileDocuments.mock.calls[0][0]).toBe(
      '_a_b.mp4'
    );
  });

  it('sends no key when no custom node is configured', async () => {
    mocks.stored = null;
    await downloadFromLocation({
      filename: 'a.txt',
      location: { service: 'FILE', name: 'Alice', identifier: 'x' },
    });
    const [, url, , , apiKey] =
      mocks.downloadUrlToMobileDocuments.mock.calls[0];
    expect(url).toBe(
      'https://ext-node.qortal.link/arbitrary/FILE/Alice/x?attachment=true&attachmentFilename=a.txt'
    );
    expect(apiKey).toBeUndefined();
  });
});

// A Q-App's SAVE_FILE of a streamed-v1 (encrypted) resource on the phone:
// GO fetches the ciphertext and decrypts each network read before it is
// written. Reads are not 16-byte aligned, so each one is decrypted at its
// byte offset.
describe('downloadFromLocation on the phone, encrypted', () => {
  beforeEach(() => {
    mocks.saved.length = 0;
    mocks.saveStreamToMobileDocuments.mockClear();
    mocks.downloadUrlToMobileDocuments.mockClear();
  });
  afterEach(() => vi.unstubAllGlobals());

  const serve = (encrypted: Buffer, cuts: number[]) =>
    vi.fn(
      async (..._args: unknown[]) =>
        new Response(
          new ReadableStream({
            start(controller) {
              let start = 0;
              for (const end of [...cuts, encrypted.length]) {
                controller.enqueue(
                  new Uint8Array(encrypted.subarray(start, end))
                );
                start = end;
              }
              controller.close();
            },
          }),
          { headers: { 'Content-Length': String(encrypted.length) } }
        )
    );

  it.each([true, false])(
    'saves the plaintext from reads that split AES blocks (WebCrypto: %s)',
    async (native) => {
      vi.stubGlobal('crypto', native ? webcrypto : {});
      const key = randomBytes(32);
      const iv = randomBytes(16);
      const plain = randomBytes(1000);
      const cipher = createCipheriv('aes-256-ctr', key, iv);
      const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
      const fetchMock = serve(encrypted, [1, 18, 65, 300, 301, 777]);
      vi.stubGlobal('fetch', fetchMock);

      const result = await downloadFromLocation({
        filename: 'Секрет.bin',
        location: { service: 'FILE', name: 'Alice', identifier: 'secret' },
        encryption: {
          encryptionType: 'streamed-v1',
          key: key.toString('base64'),
          iv: iv.toString('base64'),
        },
      });

      expect(result).toMatchObject({ success: true, bytesWritten: 1000 });
      expect(mocks.saveStreamToMobileDocuments.mock.calls[0][0]).toBe(
        'Секрет.bin'
      );
      // Decrypted in the WebView, never handed to native as a URL.
      expect(mocks.downloadUrlToMobileDocuments).not.toHaveBeenCalled();
      expect(String(fetchMock.mock.calls[0][0])).toContain(
        '/arbitrary/FILE/Alice/secret'
      );
      expect(mocks.saved).toHaveLength(7);
      expect(Buffer.concat(mocks.saved)).toEqual(plain);
    }
  );
});
