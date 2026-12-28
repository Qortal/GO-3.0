import { afterEach, describe, expect, it, vi } from 'vitest';
import { checkNameAvailability } from './nameAvailability';

vi.mock('./globalApi', () => ({ getBaseApiReact: () => 'http://node' }));

const answer = (status: number, body: unknown) => {
  const fetchMock = vi.fn(async (_url: string) => ({
    status,
    json: async () => {
      if (typeof body === 'string') throw new SyntaxError('not JSON');
      return body;
    },
  }));
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

describe('checkNameAvailability', () => {
  afterEach(() => vi.unstubAllGlobals());

  it.each(['name unknown', 'Name unbekannt', 'имя неизвестно'])(
    'a name nobody has is free, whatever language the node answers in (%s)',
    async (message) => {
      answer(404, { error: 401, message });
      expect(await checkNameAvailability('alice')).toBe('available');
    }
  );

  it('a name somebody has is not free', async () => {
    answer(200, { name: 'alice', owner: 'Qalice' });
    expect(await checkNameAvailability('alice')).toBe('not-available');
  });

  it.each([
    ['another error', 500, { error: 5, message: 'repository issue' }],
    ['a refusal that is not Core’s', 401, { error: 401 }],
    ['a page', 502, '<html>Bad gateway</html>'],
    ['an empty answer', 200, null],
  ])('%s says nothing about the name', async (_what, status, body) => {
    answer(status, body);
    expect(await checkNameAvailability('alice')).toBe('check-failed');
  });

  it('no answer says nothing about the name', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => {
        throw new TypeError('Failed to fetch');
      })
    );
    expect(await checkNameAvailability('alice')).toBe('check-failed');
  });

  it('asks about the whole name as it would be registered', async () => {
    const fetchMock = answer(404, { error: 401 });
    await checkNameAvailability(' abc?x  #y ');
    expect(fetchMock).toHaveBeenCalledWith('http://node/names/abc%3Fx%20%23y');
  });

  it.each(['ab', 'a'.repeat(41), 'Ж'.repeat(21)])(
    'does not ask about %s, which the chain has no room for',
    async (name) => {
      const fetchMock = answer(404, { error: 401 });
      expect(await checkNameAvailability(name)).toBe('bad-length');
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );
});
