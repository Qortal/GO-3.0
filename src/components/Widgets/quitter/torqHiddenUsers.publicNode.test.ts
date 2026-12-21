import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PUBLIC = 'https://ext-node.qortal.link';

vi.mock('../../../utils/globalApi', () => ({
  getBaseApiReact: () => 'https://ext-node.qortal.link',
}));

import {
  configurePublicNodeWatch,
  resetPublicNodeWatchForTests,
  setPublicNodeWatchEnabled,
} from '../../../publicNode/publicNodeWatch';
import {
  fetchTorqHiddenUsers,
  resetTorqHiddenUsersCache,
} from './torqHiddenUsers';

/**
 * The public node answers the Hidden users settings read with
 * `settingsStatus` (nginx answers 502 when the node behind it is gone).
 * /admin/status is the node watch asking whether the node is there.
 */
const mockPublicNode = (settingsStatus: number) => {
  const fetchMock = vi.fn(async (url: string) => {
    if (url === `${PUBLIC}/admin/status`) {
      return { ok: true, status: 200, json: async () => ({}) };
    }
    return {
      ok: settingsStatus === 200,
      status: settingsStatus,
      text: async () =>
        JSON.stringify({ version: 1, hiddenUsers: ['Bob'], hiddenWords: [] }),
    };
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const statusChecks = (fetchMock: ReturnType<typeof mockPublicNode>) =>
  fetchMock.mock.calls.filter(([url]) => url === `${PUBLIC}/admin/status`);

beforeEach(() => {
  resetTorqHiddenUsersCache();
  configurePublicNodeWatch({ nodeUrl: () => PUBLIC });
  setPublicNodeWatchEnabled(true);
});

afterEach(() => {
  resetPublicNodeWatchForTests();
  vi.unstubAllGlobals();
});

describe('the Torq Hidden users read on the public node', () => {
  it('tells GO the public node did not answer the settings read', async () => {
    const fetchMock = mockPublicNode(502);

    // The feed still loads, with nobody hidden.
    expect(await fetchTorqHiddenUsers('Gateway Reader')).toEqual([]);

    // GO checks the node, as it does for the feed's other loads.
    await vi.waitFor(() => expect(statusChecks(fetchMock)).toHaveLength(1));
  });

  it('asks nothing more when the node answers', async () => {
    const answered = mockPublicNode(200);
    expect(await fetchTorqHiddenUsers('Answered Reader')).toEqual(['Bob']);

    // A 404 is the node's answer too: this account saved no Torq settings.
    const notSaved = mockPublicNode(404);
    expect(
      await fetchTorqHiddenUsers('Answered Reader', { force: true })
    ).toEqual([]);

    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(statusChecks(answered)).toHaveLength(0);
    expect(statusChecks(notSaved)).toHaveLength(0);
  });

  it('says nothing when the read is cancelled', async () => {
    const fetchMock = vi.fn(
      (url: string, init?: { signal?: AbortSignal }) =>
        new Promise((resolve, reject) => {
          if (url === `${PUBLIC}/admin/status`) {
            resolve({ ok: true, status: 200, json: async () => ({}) });
            return;
          }
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('Aborted', 'AbortError'))
          );
        })
    );
    vi.stubGlobal('fetch', fetchMock);
    const feedLoad = new AbortController();

    const read = fetchTorqHiddenUsers('Closed Reader', {
      signal: feedLoad.signal,
    });
    await vi.waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(1));
    feedLoad.abort();

    expect(await read).toEqual([]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(statusChecks(fetchMock)).toHaveLength(0);
  });
});
