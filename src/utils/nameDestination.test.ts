import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('./globalApi', () => ({
  getBaseApiReact: () => 'http://node.test',
}));
// src/test/setup.ts stubs asmcrypto out; addresses need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);

import {
  findNameDestination,
  nameTyped,
  NAME_LOOKUP_LIMIT_MS,
} from './nameDestination';
import {
  stubNameNode,
  type Answer,
  type NameService,
  type NameTestNode,
} from './nameTestNode';

let node: NameTestNode;
const register = (name: string, ...services: NameService[]) =>
  node.register(name, ...services);

const FREE = { kind: 'free', isNodeBehind: false };

beforeEach(() => {
  node = stubNameNode();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

describe('findNameDestination', () => {
  it('opens the app, also when the name has a website', async () => {
    register('Torq', 'WEBSITE', 'APP');
    expect(await findNameDestination('torq', [])).toMatchObject({
      kind: 'published',
      app: { service: 'APP', name: 'Torq' },
    });
  });

  it('opens the website of a name with no app', async () => {
    register('Torq', 'WEBSITE');
    expect(await findNameDestination('torq', [])).toMatchObject({
      kind: 'published',
      app: { service: 'WEBSITE', name: 'Torq' },
    });
  });

  it('goes to the Explorer for a name with neither, as it is written', async () => {
    register('Wallet');
    expect(await findNameDestination('wallet', [])).toEqual({
      kind: 'explorer',
      name: 'Wallet',
    });
  });

  it('is free only when the node knows the name to be nobody’s', async () => {
    expect(await findNameDestination('nobody-yet', [])).toEqual(FREE);
    for (const other of [
      { status: 500, body: { error: 1 } },
      { status: 404, body: null },
      { status: 200, body: {} },
      'error',
    ] as Answer[]) {
      node.instead = { names: other };
      expect(await findNameDestination('nobody-yet', [])).toEqual({
        kind: 'failed',
      });
    }
  });

  it('asks nothing for a name in the library, the app before the website', async () => {
    const app = { service: 'APP', name: 'Torq', metadata: { title: 'x' } };
    const website = { service: 'WEBSITE', name: 'Torq' };
    expect(await findNameDestination('TORQ', [website, app])).toEqual({
      kind: 'published',
      app,
    });
    expect(await findNameDestination('torq', [website])).toEqual({
      kind: 'published',
      app: website,
    });
    expect(node.asked).toEqual([]);
  });

  it('opens the app without waiting for the other answers', async () => {
    register('Torq', 'APP');
    node.instead = { names: 'silent', WEBSITE: 'silent' };
    vi.useFakeTimers();
    const found = vi.fn();
    void findNameDestination('torq', []).then(found);
    await vi.advanceTimersByTimeAsync(0);
    expect(found).toHaveBeenCalledWith({
      kind: 'published',
      app: { service: 'APP', name: 'Torq' },
    });
  });

  it('finds the same app when the node says it is the default one', async () => {
    node.instead = {
      APP: {
        status: 200,
        body: [{ service: 'APP', name: 'Torq', identifier: 'default' }],
      },
    };
    // With an identifier it would be another tab than the open one.
    expect(await findNameDestination('torq', [])).toEqual({
      kind: 'published',
      app: { service: 'APP', name: 'Torq' },
    });
  });

  it('takes no website for the answer while the app is not known', async () => {
    register('Torq', 'WEBSITE', 'APP');
    node.instead = { APP: 'error' };
    expect(await findNameDestination('torq', [])).toEqual({ kind: 'failed' });
  });

  it('says when the node may not know the name yet', async () => {
    node.newestBlock = Date.now() - 5 * 60_000 - 1_000;
    expect(await findNameDestination('nobody-yet', [])).toEqual({
      kind: 'free',
      isNodeBehind: true,
    });
    node.newestBlock = Date.now() - 4 * 60_000;
    expect(await findNameDestination('nobody-yet', [])).toEqual(FREE);
    // Not known: nothing is said about it.
    node.instead = { tip: 'error' };
    expect(await findNameDestination('nobody-yet', [])).toEqual(FREE);
  });

  it('takes an answer that is no list for none', async () => {
    register('Torq', 'APP');
    node.instead = { APP: { status: 200, body: { error: 1 } } };
    expect(await findNameDestination('torq', [])).toEqual({ kind: 'failed' });
  });

  it('knows a free name without the answers about its app', async () => {
    node.instead = { APP: 'error', WEBSITE: 'error' };
    expect(await findNameDestination('nobody-yet', [])).toEqual(FREE);
  });

  describe('a name that only looks like one that is taken', () => {
    it('stands for the one that is taken', async () => {
      register('Torq', 'WEBSITE', 'APP');
      expect(await findNameDestination('t0rq', [])).toMatchObject({
        kind: 'published',
        app: { service: 'APP', name: 'Torq' },
      });
      register('wallet');
      expect(await findNameDestination('wa11et', [])).toEqual({
        kind: 'explorer',
        name: 'wallet',
      });
    });

    it('is looked for in the library under that name too', async () => {
      register('Torq', 'APP');
      const app = { service: 'APP', name: 'Torq', metadata: {} };
      expect(await findNameDestination('t0rq', [app])).toEqual({
        kind: 'published',
        app,
      });
      expect(node.asked).toHaveLength(3);
    });

    it('is found within the same three seconds', async () => {
      vi.useFakeTimers();
      register('Torq', 'APP');
      const answers = globalThis.fetch;
      vi.stubGlobal('fetch', async (...args: Parameters<typeof fetch>) => {
        await new Promise((done) => setTimeout(done, 1_800));
        if (args[1]?.signal?.aborted) throw new Error('Aborted');
        return answers(...args);
      });
      const found = vi.fn();
      void findNameDestination('t0rq', []).then(found);
      await vi.advanceTimersByTimeAsync(NAME_LOOKUP_LIMIT_MS + 1_000);
      expect(found).toHaveBeenCalledWith({ kind: 'failed' });
    });
  });

  it.each(['Simon James', '%reset -f', 'rip#3088', 'mis siin toimub?', 'a/b'])(
    'asks for %s with its signs escaped once',
    async (name) => {
      register(name, 'APP');
      expect(await findNameDestination(name, [])).toMatchObject({
        app: { service: 'APP', name },
      });
      node.published = [];
      expect(await findNameDestination(name, [])).toEqual({
        kind: 'explorer',
        name,
      });
      expect(node.asked).toContain(`/names/${encodeURIComponent(name)}`);
    }
  );

  it('asks for a name, not for the list /names has under the same word', async () => {
    register('search');
    expect(await findNameDestination('search', [])).toEqual({
      kind: 'explorer',
      name: 'search',
    });
    expect(await findNameDestination('forsale', [])).toEqual(FREE);
    expect(node.asked).toContain('/names/SEARCH');
    expect(node.asked).not.toContain('/names/search');
  });

  it('goes to the Explorer with an address, and asks nothing', async () => {
    const address = 'QdSnUy6sUiEnaN87dWmE92g1uQjrvPgrWG';
    expect(await findNameDestination(address, [])).toEqual({
      kind: 'explorer',
      name: address,
    });
    expect(node.asked).toEqual([]);
    // One that only looks like an address is a name like any other.
    register('QdSnUy6sUiEnaN87dWmE92g1uQjrvPgrWH', 'APP');
    expect(
      await findNameDestination('QdSnUy6sUiEnaN87dWmE92g1uQjrvPgrWH', [])
    ).toMatchObject({ kind: 'published' });
  });

  it('waits three seconds for a node that does not answer', async () => {
    vi.useFakeTimers();
    node.instead = { names: 'silent', APP: 'silent', WEBSITE: 'silent' };
    const found = vi.fn();
    void findNameDestination('torq', []).then(found);
    expect(node.asked).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(NAME_LOOKUP_LIMIT_MS - 1);
    expect(found).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(found).toHaveBeenCalledWith({ kind: 'failed' });
    expect(NAME_LOOKUP_LIMIT_MS).toBe(3000);
  });

  it('keeps what the node did say when the time is up', async () => {
    vi.useFakeTimers();
    node.instead = { APP: 'silent' };
    const found = vi.fn();
    void findNameDestination('nobody-yet', []).then(found);
    await vi.advanceTimersByTimeAsync(NAME_LOOKUP_LIMIT_MS);
    expect(found).toHaveBeenCalledWith(FREE);
  });

  it('gives up at once when it is told to', async () => {
    vi.useFakeTimers();
    node.instead = { names: 'silent', APP: 'silent', WEBSITE: 'silent' };
    const controller = new AbortController();
    const found = vi.fn();
    void findNameDestination('torq', [], controller.signal).then(found);
    controller.abort();
    await vi.advanceTimersByTimeAsync(0);
    expect(found).toHaveBeenCalledWith({ kind: 'failed' });
  });
});

describe('nameTyped', () => {
  it('is the name as Core writes it', () => {
    expect(nameTyped('  Simon   James ')).toBe('Simon James');
    expect(nameTyped('%reset -f')).toBe('%reset -f');
    expect(nameTyped('rip#3088')).toBe('rip#3088');
  });

  it('is null for what nobody can register', () => {
    expect(nameTyped('')).toBeNull();
    expect(nameTyped('qt')).toBeNull();
    expect(nameTyped('x'.repeat(41))).toBeNull();
    // Counted in bytes, as Core does.
    expect(nameTyped('é'.repeat(21))).toBeNull();
    expect(nameTyped('é'.repeat(20))).toBe('é'.repeat(20));
  });
});
