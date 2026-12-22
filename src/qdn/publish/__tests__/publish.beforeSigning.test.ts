import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// publishData against a fake node: it uploads, has Core turn the transaction
// into the bytes to sign, reads the key pair, and only then signs and sends.
// `beforeSigning` is the caller's last word on the key that signs. The node
// answers the way Core does, so the signing checks
// (transactions/nodeTxCheck.ts) pass.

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
// src/test/setup.ts stubs asmcrypto out; the signer's address needs the
// real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
vi.mock('../../../utils/events', () => ({ executeEvent: vi.fn() }));

import tweetnacl from 'tweetnacl';
import '../../../i18n/i18n';
import Base58Untyped from '../../../encryption/Base58';
import { makeArbitraryTx } from '../../../transactions/__fixtures__/makeArbitraryTx';
import {
  arbitraryBytesForSigning,
  parseArbitraryTx,
  serializeArbitraryTx,
} from '../../../transactions/arbitraryTxBytes';
import { publishData } from '../publish';

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
  decode(text: string): Uint8Array;
};

const PAIR = tweetnacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(1));
const OWN_PUBLIC_KEY = Base58.encode(PAIR.publicKey);
const SIG = '3'.repeat(88);

/** The node, answering by path; `steps` records what it was asked to do. */
function stubNode(steps: string[]) {
  const upload = Base58.encode(
    serializeArbitraryTx(
      makeArbitraryTx({
        creatorPublicKey: PAIR.publicKey,
        timestamp: BigInt(Date.now()),
      })
    )
  );
  const fetchMock = vi.fn(async (url: string, init?: RequestInit) => {
    const { pathname } = new URL(url);
    const method = init?.method ?? 'GET';
    if (pathname.startsWith('/names/'))
      return new Response(JSON.stringify({ name: 'Alice' }));
    if (pathname === '/transactions/unitfee') return new Response('1000000');
    if (pathname.startsWith('/arbitrary/') && method === 'POST') {
      steps.push('upload');
      return new Response(upload);
    }
    if (pathname === '/transactions/convert') {
      steps.push('convert');
      return new Response(
        Base58.encode(
          arbitraryBytesForSigning(
            parseArbitraryTx(Base58.decode(String(init?.body)))
          )
        )
      );
    }
    if (pathname === '/transactions/process') {
      steps.push('send');
      return new Response(
        JSON.stringify({ type: 'ARBITRARY', signature: SIG })
      );
    }
    throw new Error(`unexpected request ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const publish = (beforeSigning?: (publicKey: string) => void) =>
  publishData({
    data: 'aGVsbG8=',
    identifier: 'vote-1',
    registeredName: 'Alice',
    service: 'DOCUMENT_PRIVATE',
    uploadType: 'base64',
    withFee: true,
    feeAmount: 1000000,
    beforeSigning,
  });

beforeEach(() => {
  keys.value = {
    privateKey: Base58.encode(PAIR.secretKey),
    publicKey: OWN_PUBLIC_KEY,
  };
});
afterEach(() => {
  vi.unstubAllGlobals();
});

describe('publishData and the key that signs', () => {
  it('gives the caller the public key it signs with, after the upload and before it signs', async () => {
    const steps: string[] = [];
    stubNode(steps);
    const beforeSigning = vi.fn((publicKey: string) => {
      steps.push(`check ${publicKey}`);
    });
    await expect(publish(beforeSigning)).resolves.toMatchObject({
      signature: SIG,
    });
    expect(steps).toEqual([
      'upload',
      'convert',
      `check ${OWN_PUBLIC_KEY}`,
      'send',
    ]);
  });

  it('signs and sends nothing when the caller refuses the key', async () => {
    const steps: string[] = [];
    stubNode(steps);
    await expect(
      publish(() => {
        throw new Error('not the account that asked');
      })
    ).rejects.toThrow('not the account that asked');
    expect(steps).toEqual(['upload', 'convert']);
  });

  it('publishes as before for a caller with nothing to check', async () => {
    const steps: string[] = [];
    stubNode(steps);
    await expect(publish()).resolves.toMatchObject({ signature: SIG });
    expect(steps).toEqual(['upload', 'convert', 'send']);
  });
});
