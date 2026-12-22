import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://node',
  getArbitrarySearchSimpleEndpointReact: () =>
    '/arbitrary/resources/searchsimple',
}));

import { isNoAdminNames } from './adminKeyFiles';
import {
  getAllPublishesFromAdmins,
  getPublishesFromAdmins,
  groupKeyFileIdentifier,
  searchGroupKeyFiles,
} from './groupApi';

const file = (name: string, identifier: string, updated: number) => ({
  name,
  identifier,
  service: 'DOCUMENT_PRIVATE',
  created: updated,
  updated,
});

let fetchMock: ReturnType<typeof vi.fn>;
const originalFetch = globalThis.fetch;

function answer(results: unknown) {
  fetchMock.mockResolvedValueOnce({
    ok: true,
    json: async () => results,
  });
}

beforeEach(() => {
  fetchMock = vi.fn();
  globalThis.fetch = fetchMock as never;
});

afterEach(() => {
  globalThis.fetch = originalFetch;
});

describe('group key file search', () => {
  it('asks QDN for the admins by exact name, never by prefix', async () => {
    answer([]);
    await searchGroupKeyFiles(['Alice', 'Bob & Co'], '42');
    const url = String(fetchMock.mock.calls[0][0]);
    expect(url).toContain('service=DOCUMENT_PRIVATE');
    expect(url).toContain('identifier=symmetric-qchat-group-42');
    expect(url).toContain('exactmatchnames=true');
    expect(url).toContain('name=Alice');
    expect(url).toContain('name=Bob%20%26%20Co');
    expect(url).not.toContain('prefix');
  });

  it("keeps the current admins' files, newest first", async () => {
    answer([
      file('Alice', 'symmetric-qchat-group-42', 100),
      file('Bob', 'symmetric-qchat-group-42', 300),
    ]);
    const found = await searchGroupKeyFiles(['Alice', 'Bob'], '42');
    expect(isNoAdminNames(found)).toBe(false);
    expect((found as { name: string }[]).map((item) => item.name)).toEqual([
      'Bob',
      'Alice',
    ]);
  });

  it("drops files from anyone who isn't a current admin", async () => {
    answer([
      file('Mallory', 'symmetric-qchat-group-42', 900),
      file('Alice Smith', 'symmetric-qchat-group-42', 800),
      file('alice', 'symmetric-qchat-group-42', 700),
      file('Alice', 'symmetric-qchat-group-420', 600),
      file('Alice', 'symmetric-qchat-group-42', 100),
    ]);
    const newest = await getPublishesFromAdmins(['Alice'], '42');
    expect(newest).toMatchObject({
      name: 'Alice',
      identifier: 'symmetric-qchat-group-42',
      updated: 100,
    });
  });

  it('answers no file when only others published one', async () => {
    answer([file('Mallory', 'symmetric-qchat-group-42', 900)]);
    expect(await getPublishesFromAdmins(['Alice'], '42')).toBe(false);
  });

  it("doesn't search at all when no admin has a name", async () => {
    expect(isNoAdminNames(await getPublishesFromAdmins([], '42'))).toBe(true);
    expect(
      isNoAdminNames(await getAllPublishesFromAdmins(['', ''], '42'))
    ).toBe(true);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('reads the admin key file under its own identifier', async () => {
    expect(groupKeyFileIdentifier(42, 'a')).toBe(
      'admins-symmetric-qchat-group-42'
    );
    answer([
      file('Alice', 'symmetric-qchat-group-42', 500),
      file('Alice', 'admins-symmetric-qchat-group-42', 100),
    ]);
    const found = await searchGroupKeyFiles(['Alice'], '42', 'a');
    expect(String(fetchMock.mock.calls[0][0])).toContain(
      'identifier=admins-symmetric-qchat-group-42'
    );
    expect(found).toEqual([
      file('Alice', 'admins-symmetric-qchat-group-42', 100),
    ]);
  });

  it('treats a failed search as an error, never as "no key"', async () => {
    fetchMock.mockResolvedValueOnce({ ok: false, json: async () => [] });
    await expect(getPublishesFromAdmins(['Alice'], '42')).rejects.toThrow();
    answer({ error: 'busy' });
    await expect(getPublishesFromAdmins(['Alice'], '42')).rejects.toThrow();
  });
});
