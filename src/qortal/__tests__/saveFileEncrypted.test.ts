import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Module mocks (hoisted before any import) ────────────────────────────────
// Factories live in ./common.ts; async dynamic import is used because vi.mock()
// is hoisted before regular imports.

vi.mock('../qortal-requests', async () =>
  (await import('./common')).qortalRequestsFactory()
);
vi.mock('../../background/background', async () =>
  (await import('./common')).backgroundFactory()
);
vi.mock('../../encryption/encryption', async () =>
  (await import('./common')).encryptionFactory()
);
vi.mock('../../components/Chat/AdminSpaceInner', async () =>
  (await import('./common')).adminSpaceFactory()
);
vi.mock('../../components/Chat/MessageDisplay', async () =>
  (await import('./common')).messageDisplayFactory()
);
vi.mock('../../components/Group/groupApi', async () =>
  (await import('./common')).groupApiFactory()
);
vi.mock('../../components/Group/groupDataPublishes', async () =>
  (await import('./common')).groupDataPublishesFactory()
);
vi.mock('../../components/Group/groupValidation', async () =>
  (await import('./common')).groupValidationFactory()
);
vi.mock('../../qdn/encryption/group-encryption', async () =>
  (await import('./common')).groupEncryptionFactory()
);
vi.mock('../../qdn/publish/publish', async () =>
  (await import('./common')).publishFactory()
);
vi.mock('../../transactions/TradeBotCreateRequest', async () =>
  (await import('./common')).tradeBotCreateFactory()
);
vi.mock('../../transactions/TradeBotDeleteRequest', async () =>
  (await import('./common')).tradeBotDeleteFactory()
);
vi.mock('../../transactions/signTradeBotTransaction', async () =>
  (await import('./common')).signTradeBotFactory()
);
vi.mock('../../transactions/transactions', async () =>
  (await import('./common')).transactionsFactory()
);
vi.mock('../../utils/events', async () =>
  (await import('./common')).eventsFactory()
);
vi.mock('../../utils/fileReading/index', async () =>
  (await import('./common')).fileReadingFactory()
);
vi.mock('../../utils/memeTypes', async () =>
  (await import('./common')).mimeTypesFactory()
);
vi.mock('../../utils/queue/queue', async () =>
  (await import('./common')).queueFactory()
);
vi.mock('../../utils/utils', async () =>
  (await import('./common')).utilsFactory()
);
vi.mock('short-unique-id', async () =>
  (await import('./common')).shortUidFactory()
);
vi.mock('../../utils/decode', async () =>
  (await import('./common')).decodeFactory()
);
vi.mock('i18next', async () => (await import('./common')).i18nFactory());
vi.mock('aes-js', async () => (await import('./common')).aesFactory());
vi.mock('../../encryption/Base58', async () =>
  (await import('./common')).base58Factory()
);
vi.mock('../../encryption/ed2curve', async () =>
  (await import('./common')).ed2curveFactory()
);
vi.mock('../../encryption/nacl-fast', async () =>
  (await import('./common')).naclFactory()
);
vi.mock('asmcrypto.js', async () =>
  (await import('./common')).asmcryptoFactory()
);
vi.mock('../../hooks/useQortalMessageListener', async () =>
  (await import('./common')).messageListenerFactory()
);

// ── Imports (after mocks) ────────────────────────────────────────────────────

import { Blob as NodeBlob } from 'node:buffer';
import { createCipheriv, randomBytes, webcrypto } from 'node:crypto';
import { saveFile } from '../get';
import { createEndpoint } from '../../background/background';
import { base64ToUint8Array } from '../../qdn/encryption/group-encryption';
import { simulatePermission } from './common';

// SAVE_FILE of a streamed-v1 (encrypted) resource on the desktop: each network
// read is decrypted at its byte offset, so reads that split a 16-byte AES
// block still save the plaintext. 'blob' is the fallback with neither Electron
// nor File System Access (Firefox, Safari): decrypted in memory, then a link.
describe('saveFile from a location, encrypted', () => {
  const { createObjectURL, revokeObjectURL } = URL;
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
    vi.restoreAllMocks();
    delete (window as any).showSaveFilePicker;
    Object.assign(URL, { createObjectURL, revokeObjectURL });
  });

  it.each(['electron', 'browser', 'blob'])(
    'decrypts irregular network reads into the %s writer',
    async (platform) => {
      vi.mocked(createEndpoint).mockImplementation(
        async (path: string) => `http://localhost${path}`
      );
      vi.mocked(base64ToUint8Array).mockImplementation(
        (value: string) => new Uint8Array(Buffer.from(value, 'base64'))
      );
      simulatePermission(true);
      const key = randomBytes(32);
      const iv = randomBytes(16);
      const plain = randomBytes(700);
      const cipher = createCipheriv('aes-256-ctr', key, iv);
      const encrypted = Buffer.concat([cipher.update(plain), cipher.final()]);
      const writes: Uint8Array[] = [];
      const write = vi.fn(async (value: Uint8Array) => {
        writes.push(value);
      });
      const cleanup = vi.fn();
      vi.stubGlobal('crypto', webcrypto);
      vi.stubGlobal(
        'electron',
        platform === 'electron'
          ? {
              startStreamSave: async () => ({
                canceled: false,
                filePath: 'selected.bin',
              }),
              writeChunk: async (_path: string, value: Uint8Array) =>
                write(value),
              deleteFile: cleanup,
            }
          : undefined
      );
      if (platform === 'browser') {
        (window as any).showSaveFilePicker = vi.fn(async () => ({
          createWritable: async () => ({
            write,
            close: vi.fn(),
            abort: cleanup,
          }),
        }));
      }
      // jsdom's Blob has no arrayBuffer(); Node's lets the test read it back.
      vi.stubGlobal('Blob', NodeBlob);
      let saved: Blob | undefined;
      Object.assign(URL, {
        createObjectURL: vi.fn((blob: Blob) => {
          saved = blob;
          return 'blob:saved';
        }),
        revokeObjectURL: vi.fn(),
      });
      vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(
        () => {}
      );
      vi.stubGlobal(
        'fetch',
        vi.fn(
          async () =>
            new Response(
              new ReadableStream({
                start(controller) {
                  let start = 0;
                  for (const end of [3, 20, 21, 333, 700]) {
                    controller.enqueue(
                      new Uint8Array(encrypted.subarray(start, end))
                    );
                    start = end;
                  }
                  controller.close();
                },
              }),
              { headers: { 'Content-Length': String(plain.length) } }
            )
        )
      );

      await expect(
        saveFile(
          {
            filename: 'private.bin',
            location: { service: 'FILE', name: 'Alice', identifier: 'x' },
            encryption: {
              encryptionType: 'streamed-v1',
              key: key.toString('base64'),
              iv: iv.toString('base64'),
            },
          },
          null,
          false,
          null
        )
      ).resolves.toBe(true);
      if (platform === 'blob') {
        expect(write).not.toHaveBeenCalled();
        expect(Buffer.from(await saved!.arrayBuffer())).toEqual(plain);
      } else {
        expect(write).toHaveBeenCalledTimes(5);
        expect(Buffer.concat(writes)).toEqual(plain);
      }
      expect(cleanup).not.toHaveBeenCalled();
    }
  );
});
