import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// The node takes only so many unconfirmed transactions of one account. A
// publish it has no room for is sent again, as it is signed, once a block
// made room: never uploaded, signed or paid for a second time.

const node = vi.hoisted(() => ({ base: 'http://node.test' }));
vi.mock('../../../background/background', () => ({
  createEndpoint: vi.fn(async (endpoint: string) => `${node.base}${endpoint}`),
  getBaseApi: vi.fn(async () => node.base),
}));
const keys = vi.hoisted(() => ({
  value: null as null | Record<string, string>,
}));
vi.mock('../../../utils/chromeStorage', () => ({
  getData: vi.fn(async () => keys.value),
}));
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
import {
  bindPublishAbort,
  clearPublishAbort,
} from '../../../utils/publishAbort';
import { publishData } from '../publish';
import { publishOrGoOn } from '../tryAgain';

const Base58 = Base58Untyped as unknown as {
  encode(bytes: Uint8Array): string;
  decode(text: string): Uint8Array;
};
const PAIR = tweetnacl.sign.keyPair.fromSeed(new Uint8Array(32).fill(1));
const SIG = '3'.repeat(88);
const NO_ROOM = () =>
  new Response(
    JSON.stringify({
      error: 312,
      message:
        'transaction invalid: account has too many unconfirmed transactions pending (TOO_MANY_UNCONFIRMED)',
    }),
    { status: 400 }
  );
const TAKEN = () =>
  new Response(JSON.stringify({ type: 'ARBITRARY', signature: SIG }));

/** `answers`: what /transactions/process says, in turn; then it takes it. */
function stubNode(answers: (() => Response)[]) {
  const steps: string[] = [];
  const sent: string[] = [];
  const upload = Base58.encode(
    serializeArbitraryTx(
      makeArbitraryTx({
        creatorPublicKey: PAIR.publicKey,
        timestamp: BigInt(Date.now()),
      })
    )
  );
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const { pathname } = new URL(url);
      if (pathname.startsWith('/names/'))
        return new Response(JSON.stringify({ name: 'Alice' }));
      if (pathname.startsWith('/arbitrary/')) {
        steps.push('upload');
        return new Response(upload);
      }
      if (pathname === '/transactions/convert') {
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
        sent.push(String(init?.body));
        return (answers.shift() ?? TAKEN)();
      }
      if (pathname.startsWith('/transactions/signature/')) {
        steps.push('look up');
        return new Response(JSON.stringify({ error: 311 }), { status: 404 });
      }
      throw new Error(`unexpected request ${url}`);
    })
  );
  return { steps, sent };
}

const stages: string[] = [];
const publish = () =>
  publishData({
    data: 'aGVsbG8=',
    identifier: 'vote-1',
    registeredName: 'Alice',
    service: 'DOCUMENT_PRIVATE',
    uploadType: 'base64',
    withFee: true,
    feeAmount: 1000000,
    onProgress: ({ stage }: { stage: string }) => stages.push(stage),
  });

beforeEach(() => {
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
  node.base = 'http://node.test';
  stages.length = 0;
  keys.value = {
    privateKey: Base58.encode(PAIR.secretKey),
    publicKey: Base58.encode(PAIR.publicKey),
  };
});
afterEach(() => {
  clearPublishAbort();
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe('a publish the node has no room for yet', () => {
  it('sends the same signed transaction again until a block made room', async () => {
    const { steps, sent } = stubNode([NO_ROOM, NO_ROOM]);
    const result = publish();
    await vi.advanceTimersByTimeAsync(10_000);
    expect(steps).toEqual(['upload', 'send']);
    expect(stages[stages.length - 1]).toBe('waiting-for-block');
    await vi.advanceTimersByTimeAsync(30_000);
    await expect(result).resolves.toMatchObject({ signature: SIG });
    expect(steps).toEqual(['upload', 'send', 'send', 'send']);
    expect(new Set(sent).size).toBe(1);
    expect(stages[stages.length - 1]).toBe('published');
  });

  it('gives up after a while, and goes on with the same one when asked', async () => {
    const { steps, sent } = stubNode(
      Array.from({ length: 200 }, () => NO_ROOM)
    );
    const result = publish().then(
      () => null,
      (error: unknown) => error
    );
    await vi.advanceTimersByTimeAsync(21 * 60_000);
    const error = await result;
    expect(String(error)).toContain('TOO_MANY_UNCONFIRMED');

    const again = stubNode([]);
    await expect(publishOrGoOn(error, publish)).resolves.toMatchObject({
      signature: SIG,
    });
    expect(steps.filter((step) => step === 'upload')).toHaveLength(1);
    expect(again.steps).toEqual(['send']);
    expect(again.sent[0]).toBe(sent[0]);
  });

  it('starts over on another node, which has none of the files', async () => {
    stubNode([NO_ROOM]);
    const result = publish().then(
      () => null,
      (error: unknown) => error
    );
    await vi.advanceTimersByTimeAsync(5_000);
    node.base = 'http://other.test';
    await vi.advanceTimersByTimeAsync(15_000);
    const error = await result;
    expect(String(error)).toContain('TOO_MANY_UNCONFIRMED');

    const again = stubNode([]);
    await publishOrGoOn(error, publish);
    expect(again.steps).toEqual(['look up', 'upload', 'send']);
  });

  it('stops waiting when the publish is cancelled', async () => {
    const abort = new AbortController();
    bindPublishAbort(abort.signal);
    const { steps } = stubNode([NO_ROOM]);
    const result = publish().then(
      () => null,
      (error: { name?: string }) => error.name
    );
    await vi.advanceTimersByTimeAsync(3_000);
    abort.abort();
    await vi.advanceTimersByTimeAsync(2_000);
    await expect(result).resolves.toBe('PublishAbortedError');
    expect(steps).toEqual(['upload', 'send']);
  });

  it('sends the same one again after answers that never came', async () => {
    const busy = () => new Response('busy', { status: 503 });
    const first = stubNode([busy, busy, busy]);
    const result = publish().then(
      () => null,
      (error: unknown) => error
    );
    await vi.advanceTimersByTimeAsync(60_000);
    const error = await result;
    expect(first.steps).toEqual(['upload', 'send', 'send', 'send']);

    const again = stubNode([]);
    await publishOrGoOn(error, publish);
    expect(again.steps).toEqual(['send']);
    expect(again.sent[0]).toBe(first.sent[0]);
  });
});
