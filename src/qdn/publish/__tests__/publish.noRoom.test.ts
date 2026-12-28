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
import { canTryAgainByItself, publishOrGoOn } from '../tryAgain';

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
const publish = (
  waitForRoomUntil: number | undefined = Date.now() + 3_600_000
) =>
  publishData({
    waitForRoomUntil,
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
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'Date', 'performance'],
  });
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

  it('starts over nowhere while another node may hold it', async () => {
    const busy = () => new Response('busy', { status: 503 });
    stubNode([busy, busy, busy]);
    const result = publish().then(
      () => null,
      (error: unknown) => error
    );
    await vi.advanceTimersByTimeAsync(60_000);
    const error = await result;
    node.base = 'http://other.test';

    // The other node may have taken it and passed it on: a second one signed
    // here would be paid for too.
    const again = stubNode([]);
    await expect(publishOrGoOn(error, publish)).rejects.toBe(error);
    await expect(publishOrGoOn(error, publish)).rejects.toBe(error);
    expect(again.steps).toEqual(['look up', 'look up']);
  });

  it('sends nothing any more once the account signed out', async () => {
    const { steps } = stubNode([NO_ROOM]);
    const result = publish().then(
      () => null,
      (error: unknown) => error
    );
    await vi.advanceTimersByTimeAsync(5_000);
    keys.value = null;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(String(await result)).toContain('TOO_MANY_UNCONFIRMED');
    expect(steps).toEqual(['upload', 'send']);
  });

  it('does not wait for a screen that does not show it', async () => {
    const { steps } = stubNode([NO_ROOM]);
    await expect(publish(0)).rejects.toThrow('TOO_MANY_UNCONFIRMED');
    expect(steps).toEqual(['upload', 'send']);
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

describe('a file the node did not finish putting together', () => {
  const file = () => new File([new Uint8Array(64)], 'clip.mp4');
  const publishFile = () =>
    publishData({
      data: file(),
      identifier: 'vote-1',
      registeredName: 'Alice',
      service: 'DOCUMENT_PRIVATE',
      uploadType: 'file',
      withFee: true,
      feeAmount: 1000000,
      onProgress: ({ stage }: { stage: string }) => stages.push(stage),
    });

  /** What /finalize says, in turn; then it gives the transaction. */
  function stubFinalize(answers: (() => Response)[]) {
    const { steps } = stubNode([]);
    const node = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const { pathname } = new URL(url);
        if (pathname === '/arbitrary/check/tmp') return new Response('true');
        if (pathname.endsWith('/chunk')) {
          steps.push('part');
          return new Response('ok');
        }
        if (pathname.endsWith('/finalize')) {
          const answer = answers.shift();
          if (answer) {
            steps.push('finalize');
            return answer();
          }
        }
        return node(url, init);
      })
    );
    return steps;
  }
  const outcome = (publishing: Promise<unknown>) =>
    publishing.then(
      () => null,
      (error: unknown) => error
    );
  const cutOff = () => new Response('Gateway Timeout', { status: 504 });
  const core = (error: number, message: string, status: number) => () =>
    new Response(JSON.stringify({ error, message }), { status });

  it('is asked to finish again, not sent the parts while it may be at it', async () => {
    const steps = stubFinalize([cutOff]);
    const error = await outcome(publishFile());
    expect(steps).toEqual(['part', 'finalize']);
    expect(canTryAgainByItself(error)).toBe(true);
    await expect(publishOrGoOn(error, publishFile)).resolves.toMatchObject({
      signature: SIG,
    });
    // 'upload' is the stub's answer with the transaction.
    expect(steps).toEqual(['part', 'finalize', 'upload', 'send']);
  });

  it('gets the parts again once it has none left', async () => {
    const steps = stubFinalize([
      cutOff,
      core(125, 'No chunks found for upload', 400),
    ]);
    const error = await outcome(publishFile());
    await publishOrGoOn(error, publishFile);
    expect(steps).toEqual([
      'part',
      'finalize',
      'finalize',
      'part',
      'upload',
      'send',
    ]);
  });

  it('signs nothing once another node is chosen, and starts over there', async () => {
    const steps = stubFinalize([]);
    const answer = globalThis.fetch;
    vi.stubGlobal(
      'fetch',
      vi.fn(async (url: string, init?: RequestInit) => {
        const response = await answer(url, init);
        if (url.includes('/finalize')) node.base = 'http://other.test';
        return response;
      })
    );
    const error = await outcome(publishFile());
    // 'upload' is the stub's answer with the transaction.
    expect(steps).toEqual(['part', 'upload']);
    expect(canTryAgainByItself(error)).toBe(true);

    await expect(publishOrGoOn(error, publishFile)).resolves.toMatchObject({
      signature: SIG,
    });
    expect(steps).toEqual(['part', 'upload', 'part', 'upload', 'send']);
  });

  it('is not sent a file it does not take again by itself', async () => {
    const steps = stubFinalize([core(5, 'Validation failed', 500)]);
    const error = await outcome(publishFile());
    expect(String(error)).toContain('Validation failed');
    expect(canTryAgainByItself(error)).toBe(false);
    expect(steps).toEqual(['part', 'finalize']);
  });
});
