import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A node joins whatever parts of a file it has. When another node is chosen
// during an upload, the file must not be put together from what is left of it
// there: it starts over from its first part.

const node = vi.hoisted(() => ({ base: 'http://node.test' }));
vi.mock('../../../background/background', () => ({
  createEndpoint: vi.fn(async (endpoint: string) => `${node.base}${endpoint}`),
  getBaseApi: vi.fn(async () => node.base),
}));

import '../../../i18n/i18n';
import {
  attachStreamedChunkUpload,
  createStreamedChunkUpload,
} from '../../../utils/streamedChunkUpload';
import { NodeNoAnswerError } from '../nodeAnswer';
import { publishData } from '../publish';
import { QDN_PUBLISH_CHUNK_BYTES } from '../publishProgress';
import { publishOrGoOn } from '../tryAgain';

const PART = QDN_PUBLISH_CHUNK_BYTES;
const OTHER = 'http://other.test';
const FOLDER = '/arbitrary/VIDEO/Alice/clip-1';

const readBlob = (blob: Blob): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(Buffer.from(reader.result as ArrayBuffer));
    reader.onerror = () => reject(reader.error);
    reader.readAsArrayBuffer(blob);
  });

const bytes = Buffer.concat([1, 2, 3, 4].map((n) => Buffer.alloc(PART, n)));
const ALL = ['chunk 0', 'chunk 1', 'chunk 2', 'chunk 3', 'finalize'];

const parts = new Map<string, Map<number, Blob>>();
const joined: Buffer[] = [];
/** What each node was sent, in turn. */
let sent: Record<string, string[]> = {};
/** Runs before the node takes this call; may answer in its place. */
let during: Record<string, () => Response | void> = {};

const storePart = (origin: string, index: number, part: Blob) => {
  (sent[origin] ??= []).push(`chunk ${index}`);
  if (!parts.has(origin)) parts.set(origin, new Map());
  parts.get(origin)!.set(index, part);
};

beforeEach(() => {
  node.base = 'http://node.test';
  parts.clear();
  joined.length = 0;
  sent = {};
  during = {};
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const { origin, pathname } = new URL(url);
      if (init?.method !== 'POST') {
        return new Response(JSON.stringify({ name: 'Alice' }));
      }
      // With a "/" at the end of the node's address there are two here.
      const path = pathname.replace(/^\/+/, '/');
      const form = init.body as FormData;
      const call =
        path === `${FOLDER}/chunk` ? `chunk ${form.get('index')}` : 'finalize';
      const event = during[call];
      delete during[call];
      const answer = event?.();
      if (answer) {
        (sent[origin] ??= []).push(call);
        return answer;
      }
      if (call !== 'finalize') {
        storePart(origin, Number(form.get('index')), form.get('chunk') as File);
        return new Response('ok');
      }
      (sent[origin] ??= []).push(call);
      const found = [...(parts.get(origin) ?? [])].sort(([a], [b]) => a - b);
      parts.delete(origin);
      joined.push(
        Buffer.concat(
          await Promise.all(found.map(([, part]) => readBlob(part)))
        )
      );
      return new Response('txbytes');
    })
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

const publish = (file: Blob = new File([bytes], 'clip.mp4')) =>
  publishData({
    data: file,
    identifier: 'clip-1',
    registeredName: 'Alice',
    service: 'VIDEO',
    uploadType: 'file',
    withFee: false,
  });
const outcome = (publishing: Promise<unknown>) =>
  publishing.then(
    () => null,
    (error: unknown) => error
  );
const chooseOther = () => {
  node.base = OTHER;
};
const noAnswer = () => new Response('Gateway Timeout', { status: 504 });

/** It stopped, nothing went to the other node, and a new try sends it all. */
const expectStartsOverThere = async (error: unknown) => {
  expect(error).toBeInstanceOf(NodeNoAnswerError);
  expect((error as Error).message).toContain('node changed');
  expect(sent[OTHER]).toBeUndefined();
  expect(joined).toHaveLength(0);

  await publishOrGoOn(error, publish);
  expect(sent[OTHER]).toEqual(ALL);
  expect(joined).toHaveLength(1);
  expect(joined[0].equals(bytes)).toBe(true);
};

describe('a file whose upload another node was chosen in', () => {
  it('starts over when that was between two parts', async () => {
    during['chunk 1'] = chooseOther;
    const error = await outcome(publish());
    expect(sent['http://node.test']).toEqual(['chunk 0', 'chunk 1']);
    await expectStartsOverThere(error);
  });

  it('starts over when that was in the wait before a new try', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    during['chunk 2'] = noAnswer;
    const publishing = outcome(publish());
    await vi.waitFor(() =>
      expect(sent['http://node.test']).toEqual([
        'chunk 0',
        'chunk 1',
        'chunk 2',
      ])
    );
    await vi.advanceTimersByTimeAsync(5_000);
    chooseOther();
    await vi.advanceTimersByTimeAsync(20_000);
    const error = await publishing;
    vi.useRealTimers();
    await expectStartsOverThere(error);
  });

  it('starts over when that was after the last part', async () => {
    during['chunk 3'] = chooseOther;
    const error = await outcome(publish());
    expect(sent['http://node.test']).toEqual(ALL.slice(0, 4));
    await expectStartsOverThere(error);
  });

  it('is finished by the first one when that is in use again', async () => {
    during['chunk 3'] = chooseOther;
    const error = await outcome(publish());
    node.base = 'http://node.test';
    await publishOrGoOn(error, publish);
    expect(sent['http://node.test']).toEqual(ALL);
    expect(joined[0].equals(bytes)).toBe(true);
  });

  it('starts over when part of it was sent while it was made', async () => {
    const file = new File([bytes], 'clip.mp4');
    const live = createStreamedChunkUpload({
      chunkPath: `${FOLDER}/chunk`,
      nodeInUse: async () => node.base,
      pollMs: 1,
      postChunk: async (_path, chunk, index, _signal, base) =>
        storePart(base, index, chunk),
      source: {
        size: async () => PART * 2 + 512 * 1024,
        read: async (_path, start, end) =>
          new Uint8Array(bytes.subarray(start, end)).buffer,
      },
    });
    live.follow('/out/clip.mp4');
    await vi.waitFor(() => expect(live.liveSentBytes()).toBe(PART));
    attachStreamedChunkUpload(file, live);
    chooseOther();

    await publish(file);
    expect(sent['http://node.test']).toEqual(['chunk 1']);
    expect(sent[OTHER]).toEqual([
      'chunk 1',
      'chunk 2',
      'chunk 3',
      'chunk 0',
      'finalize',
    ]);
    expect(joined[0].equals(bytes)).toBe(true);
  });

  it('starts over when the rest of such a file was on its way', async () => {
    const file = new File([bytes], 'clip.mp4');
    attachStreamedChunkUpload(
      file,
      createStreamedChunkUpload({
        chunkPath: `${FOLDER}/chunk`,
        nodeInUse: async () => node.base,
        postChunk: async () => undefined,
        source: { size: async () => null, read: async () => null },
      })
    );
    during['chunk 2'] = chooseOther;
    await expectStartsOverThere(await outcome(publish(file)));
  });
});

describe('a file whose node stays the same', () => {
  it('is sent once, each part, without a wait', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    await publish();
    expect(vi.getTimerCount()).toBe(0);
    expect(sent).toEqual({ 'http://node.test': ALL });
    expect(joined[0].equals(bytes)).toBe(true);
  });

  it('goes on when only the "/" at the end of its address changes', async () => {
    during['chunk 1'] = () => {
      node.base = 'http://node.test/';
    };
    during.finalize = () => {
      node.base = 'http://node.test';
    };
    await publish();
    expect(sent).toEqual({ 'http://node.test': ALL });
    expect(joined[0].equals(bytes)).toBe(true);
  });

  it('gets a part it did not answer for once more, and no other', async () => {
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
    during['chunk 2'] = noAnswer;
    const publishing = publish();
    await vi.waitFor(() => expect(vi.getTimerCount()).toBe(1));
    await vi.advanceTimersByTimeAsync(25_000);
    await publishing;
    expect(sent).toEqual({
      'http://node.test': [
        'chunk 0',
        'chunk 1',
        'chunk 2',
        'chunk 2',
        'chunk 3',
        'finalize',
      ],
    });
    expect(joined[0].equals(bytes)).toBe(true);
  });
});
