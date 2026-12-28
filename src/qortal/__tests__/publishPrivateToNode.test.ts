import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// What reaches the node when a Q-App publishes to a private service, through
// the real publish code: only encrypted data, and never a zip that was
// encrypted, which the node would unpack to nothing.

// ── Module mocks (hoisted before any import) ────────────────────────────────

vi.mock('../qortal-requests', async () =>
  (await import('./common')).qortalRequestsFactory()
);
vi.mock('../../background/background', async () => ({
  ...(await import('./common')).backgroundFactory(),
  ensureAltcoinKeyPair: vi.fn(),
  resolveRecipient: vi.fn(),
}));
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
vi.mock('../../hooks/useQortalMessageListener', async () =>
  (await import('./common')).messageListenerFactory()
);

// ── Imports (after mocks) ────────────────────────────────────────────────────
import tweetnacl from 'tweetnacl';
import Base58Untyped from '../../encryption/Base58';
import { publishMultipleQDNResources, publishQDNResource } from '../get';
import { hasSessionPermission, isRunningGateway } from '../qortal-requests';
import {
  createEndpoint,
  getBalanceInfo,
  getBaseApi,
  getFee,
  getKeyPair,
} from '../../background/background';
import { getAllUserNames, getNameInfo } from '../../encryption/encryption';

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
};
const APP_INFO = { name: 'Q-Share', service: 'APP', tabId: 'tab-1' };
const PLAIN = 'my secret diary';
const ENCRYPTED = Buffer.from(
  'qortalGroupEncryptedDatanonce-and-boxes'
).toString('base64');
const ZIP_BYTES = Buffer.from('PK\x03\x04 the rest of the zip');

const readBlob = (blob: Blob): Promise<string> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () =>
      resolve(Buffer.from(reader.result as ArrayBuffer).toString('latin1'));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

/** Every upload the node is sent: its address and the bytes it stands for. */
const uploads: { call: string; bytes: string }[] = [];

const publishSeveral = (
  resource: Record<string, unknown>,
  extra: Record<string, unknown> = {}
) =>
  publishMultipleQDNResources(
    { ...extra, resources: [{ identifier: 'doc', ...resource }] },
    null,
    false,
    APP_INFO
  ) as unknown as Promise<{ error?: { unsuccessfulPublishes: unknown[] } }>;

beforeEach(() => {
  uploads.length = 0;
  vi.mocked(isRunningGateway).mockResolvedValue(false);
  vi.mocked(hasSessionPermission).mockReturnValue(true);
  vi.mocked(createEndpoint).mockImplementation(
    async (path: string) => `http://node.test${path}`
  );
  vi.mocked(getBaseApi).mockResolvedValue('http://node.test');
  const pair = tweetnacl.sign.keyPair();
  vi.mocked(getKeyPair).mockResolvedValue({
    privateKey: Base58.encode(pair.secretKey),
    publicKey: Base58.encode(pair.publicKey),
  });
  vi.mocked(getFee).mockResolvedValue({ timestamp: 1, fee: '0.01' });
  vi.mocked(getBalanceInfo).mockResolvedValue(100);
  vi.mocked(getNameInfo).mockResolvedValue('myname');
  vi.mocked(getAllUserNames).mockResolvedValue(['myname']);
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const { pathname } = new URL(url);
      if (init?.method !== 'POST') {
        return new Response(JSON.stringify({ name: 'myname' }));
      }
      const call = pathname.replace('/arbitrary/', '');
      const { body } = init;
      if (body instanceof FormData) {
        uploads.push({
          call,
          bytes: await readBlob(body.get('chunk') as Blob),
        });
      } else {
        uploads.push({
          call,
          bytes: Buffer.from(String(body ?? ''), 'base64').toString('latin1'),
        });
      }
      // Not a transaction: GO signs nothing, and what was sent is known.
      return new Response('txbytes');
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

describe('a private resource with encrypted text and a readable file', () => {
  const both = {
    service: 'FILE_PRIVATE',
    base64: ENCRYPTED,
    file: new File([PLAIN], 'diary.txt'),
  };

  it('publishes the encrypted text, not the file', async () => {
    await publishSeveral(both);

    expect(uploads).toEqual([
      {
        call: 'FILE_PRIVATE/myname/doc/base64',
        bytes: Buffer.from(ENCRYPTED, 'base64').toString('latin1'),
      },
    ]);
  });

  it('does so when only this resource is left unencrypted by GO', async () => {
    await publishSeveral(
      { ...both, disableEncrypt: true },
      { encrypt: true, publicKeys: [] }
    );

    expect(uploads.map(({ call }) => call)).toEqual([
      'FILE_PRIVATE/myname/doc/base64',
    ]);
    expect(uploads[0].bytes).not.toContain(PLAIN);
  });

  it('sends nothing when it is to be unpacked as a zip', async () => {
    const result = await publishSeveral({
      ...both,
      file: new File([ZIP_BYTES], 'diary.zip'),
      isMultiFileZip: true,
    });

    expect(uploads).toEqual([]);
    expect(result.error?.unsuccessfulPublishes).toHaveLength(1);
  });

  it('still sends a file that is encrypted on its way', async () => {
    // jsdom's Blob cannot give its bytes, which the encryption reads.
    const file = Object.assign(new File([PLAIN], 'diary.txt'), {
      slice: () => ({
        arrayBuffer: async () => new TextEncoder().encode(PLAIN),
      }),
    });

    await publishSeveral({
      ...both,
      file,
      encryption: {
        encryptionType: 'streamed-v1',
        iv: Buffer.alloc(16, 1).toString('base64'),
        key: Buffer.alloc(32, 2).toString('base64'),
      },
    });

    expect(uploads.map(({ call }) => call)).toEqual([
      'FILE_PRIVATE/myname/doc/chunk',
      'FILE_PRIVATE/myname/doc/finalize',
    ]);
    expect(uploads[0].bytes).toHaveLength(PLAIN.length);
    expect(uploads[0].bytes).not.toBe(PLAIN);
  });
});

it('publishes the file of a public resource that has text as well', async () => {
  await publishSeveral({
    service: 'IMAGE',
    base64: Buffer.from('a small preview').toString('base64'),
    file: new File(['the photo'], 'photo.jpg'),
  });

  expect(uploads).toEqual([
    { call: 'IMAGE/myname/doc/chunk', bytes: 'the photo' },
    { call: 'IMAGE/myname/doc/finalize', bytes: '' },
  ]);
});

describe('a zip that GO encrypts', () => {
  const zip = () => ({
    service: 'FILE_PRIVATE',
    file: new File([ZIP_BYTES], 'site.zip'),
    isMultiFileZip: true,
  });
  const recipients = () => ({
    encrypt: true,
    publicKeys: [Base58.encode(tweetnacl.sign.keyPair().publicKey)],
  });

  it('is not sent to be unpacked, among several resources', async () => {
    const result = await publishSeveral(zip(), recipients());

    expect(uploads).toEqual([]);
    expect(result.error?.unsuccessfulPublishes).toHaveLength(1);
  });

  it('is not sent to be unpacked, as a single resource', async () => {
    await expect(
      publishQDNResource(
        { ...zip(), ...recipients(), name: 'myname', identifier: 'doc' },
        null,
        false,
        APP_INFO
      )
    ).rejects.toThrow('Upload failed');

    expect(uploads).toEqual([]);
  });

  it('goes as one encrypted file when it is not to be unpacked', async () => {
    await publishSeveral({ ...zip(), isMultiFileZip: false }, recipients());

    expect(uploads.map(({ call }) => call)).toEqual([
      'FILE_PRIVATE/myname/doc/base64',
    ]);
    expect(uploads[0].bytes).toMatch(/^qortalGroupEncryptedData/);
  });
});
