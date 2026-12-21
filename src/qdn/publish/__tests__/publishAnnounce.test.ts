import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// publishData against a fake node: once the node takes the QDN transaction,
// it is announced to the ongoing transactions window. The node answers the
// way Core does, so the signing checks (transactions/nodeTxCheck.ts) pass.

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
import { SENT_TRANSACTION_EVENT } from '../../../transactions/sentTransactions';
import { executeEvent } from '../../../utils/events';
import publicKeyToAddressUntyped from '../../../utils/generateWallet/publicKeyToAddress';
import { isAlreadyOnNode, nodeAnswerError } from '../nodeAnswer';
import { publishData } from '../publish';

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
  decode(text: string): Uint8Array;
};
const publicKeyToAddress = publicKeyToAddressUntyped as unknown as (
  publicKey: Uint8Array
) => string;

const PAIR = tweetnacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(1));
const SIG = '3'.repeat(88);
const TAKEN = {
  type: 'ARBITRARY',
  signature: SIG,
  name: 'Alice',
  service: 801,
  identifier: 'vote-1',
};
const ALREADY_EXISTS = JSON.stringify({
  error: 312,
  message:
    'transaction invalid: transaction already exists (TRANSACTION_ALREADY_EXISTS)',
});

/** The node, answering like Core; `process` answers the signed send. */
function stubNode(
  process: () => Response,
  copy?: (signature: string) => object
) {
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
    if (pathname.startsWith('/arbitrary/') && method === 'POST')
      return new Response(upload);
    if (pathname === '/transactions/convert')
      return new Response(
        Base58.encode(
          arbitraryBytesForSigning(
            parseArbitraryTx(Base58.decode(String(init?.body)))
          )
        )
      );
    if (pathname === '/transactions/process') return process();
    if (copy && pathname.startsWith('/transactions/signature/'))
      return new Response(
        JSON.stringify(copy(pathname.slice('/transactions/signature/'.length)))
      );
    throw new Error(`unexpected request ${url}`);
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

const publish = () =>
  publishData({
    data: 'aGVsbG8=',
    identifier: 'vote-1',
    registeredName: 'Alice',
    service: 'DOCUMENT_PRIVATE',
    uploadType: 'base64',
    withFee: true,
    feeAmount: 1000000,
  });

const announcedTx = () =>
  vi
    .mocked(executeEvent)
    .mock.calls.find(([event]) => event === SENT_TRANSACTION_EVENT)?.[1]?.tx;

beforeEach(() => {
  keys.value = {
    privateKey: Base58.encode(PAIR.secretKey),
    publicKey: Base58.encode(PAIR.publicKey),
  };
  vi.mocked(executeEvent).mockClear();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('isAlreadyOnNode', () => {
  it('knows Core saying it already holds the transaction', () => {
    expect(isAlreadyOnNode(nodeAnswerError(400, ALREADY_EXISTS))).toBe(true);
  });

  it('is false for any other refusal or no answer', () => {
    expect(
      isAlreadyOnNode(
        nodeAnswerError(
          400,
          JSON.stringify({ error: 312, message: 'invalid (NO_BALANCE)' })
        )
      )
    ).toBe(false);
    expect(isAlreadyOnNode(nodeAnswerError(400, 'not json'))).toBe(false);
    expect(isAlreadyOnNode(nodeAnswerError(504, ALREADY_EXISTS))).toBe(false);
    expect(isAlreadyOnNode(new Error(ALREADY_EXISTS))).toBe(false);
  });

  it('keeps the answer as the message of a refusal', () => {
    const body = JSON.stringify({ error: 2, message: 'invalid signature' });
    expect(nodeAnswerError(400, body).message).toBe(body);
  });
});

describe('a QDN publish the node took', () => {
  it('is announced to the ongoing transactions window', async () => {
    stubNode(() => new Response(JSON.stringify(TAKEN)));
    await publish();
    expect(executeEvent).toHaveBeenCalledWith(SENT_TRANSACTION_EVENT, {
      tx: TAKEN,
    });
  });

  it('is not announced when the node refuses it', async () => {
    stubNode(
      () =>
        new Response(JSON.stringify({ error: 1200, message: 'invalid data' }), {
          status: 400,
        })
    );
    await publish().catch(() => {});
    expect(announcedTx()).toBeUndefined();
  });
});

describe('a QDN publish whose first answer was lost', () => {
  // The node takes the transaction, its answer is lost on the way, and the
  // try 25 seconds later hears that the node already has it.
  let tries = 0;
  const lostThenAlreadyThere = () => {
    tries += 1;
    if (tries === 1)
      return new Response('<html>504 Gateway Time-out</html>', {
        status: 504,
      });
    return new Response(ALREADY_EXISTS, { status: 400 });
  };
  const publishThroughLostAnswer = async () => {
    const outcome = publish().then(
      (value) => ({ published: true as const, value }),
      (error: unknown) => ({ published: false as const, error })
    );
    await vi.advanceTimersByTimeAsync(30_000);
    return await outcome;
  };

  beforeEach(() => {
    tries = 0;
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  });

  it('is published, with the node’s own copy as its answer', async () => {
    const copyOf = (signature: string) => ({
      ...TAKEN,
      signature,
      creatorAddress: publicKeyToAddress(PAIR.publicKey),
      timestamp: 1_700_000_000_000,
    });
    stubNode(lostThenAlreadyThere, copyOf);
    const outcome = await publishThroughLostAnswer();
    expect(tries).toBe(2);
    // Not a failure: trying again would be a second transaction and fee.
    expect(outcome).toEqual({
      published: true,
      value: copyOf(announcedTx()?.signature),
    });
    expect(announcedTx()).toEqual(copyOf(announcedTx()?.signature));
  });

  it('is announced as it was signed when the copy can’t be read', async () => {
    stubNode(lostThenAlreadyThere, () => ({ error: 311 }));
    const sentAt = Date.now();
    const outcome = await publishThroughLostAnswer();
    expect(tries).toBe(2);
    expect(outcome).toEqual({ published: true, value: announcedTx() });
    expect(announcedTx()).toEqual({
      type: 'ARBITRARY',
      name: 'Alice',
      service: 'DOCUMENT_PRIVATE',
      identifier: 'vote-1',
      signature: expect.stringMatching(/^[1-9A-HJ-NP-Za-km-z]{86,90}$/),
      // Whose it is: the account whose key signed it.
      creatorAddress: publicKeyToAddress(PAIR.publicKey),
      // When it was first sent, not when the node said it already had it.
      timestamp: expect.any(Number),
    });
    expect(announcedTx()?.timestamp).toBeGreaterThanOrEqual(sentAt);
    expect(announcedTx()?.timestamp).toBeLessThan(sentAt + 25_000);
  });

  it('still fails on any other refusal after the lost answer', async () => {
    stubNode(() => {
      tries += 1;
      if (tries === 1) return new Response('<html>504</html>', { status: 504 });
      return new Response(
        JSON.stringify({ error: 312, message: 'invalid (NO_BALANCE)' }),
        { status: 400 }
      );
    });
    const outcome = await publishThroughLostAnswer();
    expect(outcome.published).toBe(false);
    expect(announcedTx()).toBeUndefined();
  });
});
