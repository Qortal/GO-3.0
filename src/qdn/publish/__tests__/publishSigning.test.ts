import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../../background/background', () => ({
  createEndpoint: vi.fn(
    async (endpoint: string) => `http://node.test${endpoint}`
  ),
  getBaseApi: vi.fn(async () => 'http://node.test'),
}));

const keys = vi.hoisted(() => ({
  value: null as null | Record<string, string>,
}));
vi.mock('../../../utils/chromeStorage', () => ({
  getData: vi.fn(async () => keys.value),
}));

import tweetnacl from 'tweetnacl';
import '../../../i18n/i18n';
import Base58Untyped from '../../../encryption/Base58';
import { nacl } from '../../../qortalCard/cryptoDeps';
import { makeArbitraryTx } from '../../../transactions/__fixtures__/makeArbitraryTx';
import {
  arbitraryBytesForSigning,
  serializeArbitraryTx,
  type ArbitraryTx,
} from '../../../transactions/arbitraryTxBytes';
import { publishData } from '../publish';
import { QDN_PUBLISH_CHUNK_BYTES } from '../publishProgress';

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
  decode(text: string): Uint8Array;
};

const PAIR = tweetnacl.sign.keyPair();

const honestTx = (overrides: Parameters<typeof makeArbitraryTx>[0] = {}) =>
  makeArbitraryTx({
    creatorPublicKey: PAIR.publicKey,
    timestamp: BigInt(Date.now()),
    ...overrides,
  });
const b58 = (tx: ArbitraryTx) => Base58.encode(serializeArbitraryTx(tx));
const signing58 = (tx: ArbitraryTx) =>
  Base58.encode(arbitraryBytesForSigning(tx));

interface NodePlan {
  unitFee?: string;
  /** The unsigned transaction the upload (or /finalize) answers. */
  upload: string;
  /** What /transactions/convert answers; default: Core's answer. */
  convert?: string;
}

function stubNode(plan: NodePlan) {
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url);
    const method = init?.method ?? 'GET';
    if (pathname.startsWith('/names/')) {
      return new Response(JSON.stringify({ name: 'Alice' }));
    }
    if (pathname === '/transactions/unitfee') {
      return new Response(plan.unitFee ?? '1000000');
    }
    if (pathname === '/arbitrary/check/tmp') return new Response('true');
    if (pathname.endsWith('/chunk')) return new Response('true');
    if (pathname.startsWith('/arbitrary/') && method === 'POST') {
      return new Response(plan.upload);
    }
    if (pathname === '/transactions/convert') {
      const body = String(init?.body);
      return new Response(
        plan.convert ??
          signing58(
            // What Core would answer: the recipe over the posted bytes.
            (
              await import('../../../transactions/arbitraryTxBytes')
            ).parseArbitraryTx(Base58.decode(body))
          )
      );
    }
    if (pathname === '/transactions/process') {
      return new Response(JSON.stringify({ signature: 'node-sig' }));
    }
    return new Response('unexpected', { status: 500 });
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const calls = (fetchMock: ReturnType<typeof stubNode>, path: string) =>
  fetchMock.mock.calls.filter(([url]) => new URL(url).pathname === path);

const publishVote = (extra: Record<string, unknown> = {}) =>
  publishData({
    data: 'aGVsbG8=',
    identifier: 'vote-1',
    registeredName: 'Alice',
    service: 'DOCUMENT_PRIVATE',
    uploadType: 'base64',
    withFee: true,
    ...extra,
  });

describe('publishData signs only the transaction it asked for', () => {
  let detached: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    keys.value = {
      privateKey: Base58.encode(PAIR.secretKey),
      publicKey: Base58.encode(PAIR.publicKey),
    };
    detached = vi.spyOn(nacl.sign, 'detached');
  });
  afterEach(() => {
    detached.mockRestore();
    vi.unstubAllGlobals();
  });

  it('signs the honest publish over the bytes GO works out', async () => {
    const tx = honestTx();
    const fetchMock = stubNode({ upload: b58(tx) });

    await expect(publishVote()).resolves.toEqual({ signature: 'node-sig' });
    // The spy sees GO's signing, so "not called" below means nothing signed.
    expect(detached).toHaveBeenCalledTimes(1);

    const upload = fetchMock.mock.calls.find(([url]) =>
      new URL(url).pathname.endsWith('/base64')
    );
    expect(new URL(upload![0]).search).toBe('?fee=1000000');
    const [process] = calls(fetchMock, '/transactions/process');
    const sent = Base58.decode(String(process[1]!.body));
    const unsigned = serializeArbitraryTx(tx);
    expect(sent.slice(0, unsigned.length)).toEqual(unsigned);
    expect(
      tweetnacl.sign.detached.verify(
        arbitraryBytesForSigning(tx),
        sent.slice(unsigned.length),
        PAIR.publicKey
      )
    ).toBe(true);
  });

  const recipient = new Uint8Array(25).fill(58);
  it.each<[string, () => NodePlan]>([
    [
      'a payment added',
      () => ({
        upload: b58(
          honestTx({
            payments: [{ recipient, assetId: 0n, amount: 100_000_000_000n }],
          })
        ),
      }),
    ],
    [
      'another creator',
      () => ({
        upload: b58(
          honestTx({ creatorPublicKey: tweetnacl.sign.keyPair().publicKey })
        ),
      }),
    ],
    ['a higher fee', () => ({ upload: b58(honestTx({ fee: 2000000n })) })],
    [
      'PAYMENT bytes',
      () => {
        const bytes = serializeArbitraryTx(honestTx());
        new DataView(bytes.buffer).setInt32(0, 2);
        return { upload: Base58.encode(bytes) };
      },
    ],
    [
      'convert answering another transaction',
      () => ({
        upload: b58(honestTx()),
        convert: signing58(
          honestTx({
            payments: [{ recipient, assetId: 0n, amount: 1n }],
          })
        ),
      }),
    ],
    [
      'a trailing byte',
      () => ({
        upload: Base58.encode(
          new Uint8Array([...serializeArbitraryTx(honestTx()), 0])
        ),
      }),
    ],
    [
      'truncated bytes',
      () => ({
        upload: Base58.encode(serializeArbitraryTx(honestTx()).slice(0, 150)),
      }),
    ],
  ])('signs and sends nothing for %s', async (_label, plan) => {
    const fetchMock = stubNode(plan());

    const error = await publishVote().catch((e) => e);

    expect(error.code).toBe('NODE_TX_REFUSED');
    expect(error.message).toMatch(/GO signed nothing/);
    expect(calls(fetchMock, '/transactions/process')).toHaveLength(0);
    expect(detached).not.toHaveBeenCalled();
  });

  it('uploads nothing when the node asks a fee above the limit', async () => {
    const fetchMock = stubNode({
      unitFee: '100000000',
      upload: b58(honestTx()),
    });

    const error = await publishVote().catch((e) => e);

    expect(error.code).toBe('NODE_TX_REFUSED');
    expect(error.message).toMatch(/above the 0\.1 QORT limit/);
    expect(
      fetchMock.mock.calls.filter(
        ([url, init]) =>
          new URL(url).pathname.startsWith('/arbitrary/') &&
          init?.method === 'POST'
      )
    ).toHaveLength(0);
  });

  it('uses the fee the dialog showed, without asking the node again', async () => {
    const fetchMock = stubNode({ upload: b58(honestTx()) });

    await publishVote({ feeAmount: 1000000 });

    expect(calls(fetchMock, '/transactions/unitfee')).toHaveLength(0);
  });

  it('checks a file sent in parts too (the /finalize answer)', async () => {
    const fetchMock = stubNode({
      upload: b58(
        honestTx({
          identifierText: 'video-1',
          service: 500,
          payments: [{ recipient, assetId: 0n, amount: 1n }],
        })
      ),
    });

    const error = await publishData({
      data: new File([new Uint8Array(10)], 'clip.mp4'),
      identifier: 'video-1',
      registeredName: 'Alice',
      service: 'VIDEO',
      uploadType: 'file',
      withFee: true,
    }).catch((e) => e);

    expect(error.code).toBe('NODE_TX_REFUSED');
    expect(
      fetchMock.mock.calls.some(([url]) =>
        new URL(url).pathname.endsWith('/finalize')
      )
    ).toBe(true);
    expect(calls(fetchMock, '/transactions/process')).toHaveLength(0);
    expect(detached).not.toHaveBeenCalled();
  });

  it('checks long base64 data sent in parts too', async () => {
    const data = 'QUJD'.repeat(QDN_PUBLISH_CHUNK_BYTES / 4 + 1);
    const honest = stubNode({ upload: b58(honestTx()) });
    await expect(publishVote({ data })).resolves.toEqual({
      signature: 'node-sig',
    });
    expect(
      honest.mock.calls
        .map(([url]) => new URL(url).pathname)
        .filter((path) => /\/(base64|chunk|finalize)$/.test(path))
        .map((path) => path.split('/').pop())
    ).toEqual(['chunk', 'finalize']);
    detached.mockClear();

    const fetchMock = stubNode({
      upload: b58(honestTx({ nameText: 'Mallory' })),
    });
    const error = await publishVote({ data }).catch((e) => e);

    expect(error.code).toBe('NODE_TX_REFUSED');
    expect(calls(fetchMock, '/transactions/process')).toHaveLength(0);
    expect(detached).not.toHaveBeenCalled();
  });

  it('refuses an unknown service before uploading', async () => {
    const fetchMock = stubNode({ upload: b58(honestTx()) });

    const error = await publishVote({ service: 'NOT_A_SERVICE' }).catch(
      (e) => e
    );

    expect(error.code).toBe('NODE_TX_REFUSED');
    expect(
      fetchMock.mock.calls.filter(([, init]) => init?.method === 'POST')
    ).toHaveLength(0);
  });
});
