import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const PUBLIC = 'https://ext-node.qortal.link';

vi.mock('../../../utils/globalApi', () => ({
  getBaseApiReact: () => 'https://ext-node.qortal.link',
  getBaseApiReactForAvatar: () => 'https://ext-node.qortal.link',
}));

import {
  configurePublicNodeWatch,
  resetPublicNodeWatchForTests,
  setPublicNodeWatchEnabled,
} from '../../../publicNode/publicNodeWatch';
import { fetchQuitterFollowedNames } from './quitterFeedApi';

const followDoc = {
  created: 1_700_000_000_000,
  identifier: 'gY.TWOeB25Co.7follow1',
  latestSignature: 'sig1',
  name: 'Reader',
  service: 'DOCUMENT',
  size: 96,
};

/**
 * The public node lists one follow document; its follow data read gets
 * `followDataStatus` (nginx answers 502 when the node behind it is gone).
 * /admin/status is the node watch asking whether the node is there.
 */
const mockPublicNode = (followDataStatus: number) => {
  const fetchMock = vi.fn(
    async (url: string, init?: { method?: string; body?: string }) => {
      if (url === `${PUBLIC}/admin/status`) {
        return { ok: true, status: 200, json: async () => ({}) };
      }
      if (init?.method === 'POST') {
        return {
          ok: followDataStatus === 200,
          status: followDataStatus,
          json: async () => [
            {
              identifier: followDoc.identifier,
              data: btoa(JSON.stringify({ followedName: 'Followed 1' })),
            },
          ],
        };
      }
      return { ok: true, status: 200, json: async () => [followDoc] };
    }
  );
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
};

const statusChecks = (fetchMock: ReturnType<typeof mockPublicNode>) =>
  fetchMock.mock.calls.filter(([url]) => url === `${PUBLIC}/admin/status`);

beforeEach(() => {
  configurePublicNodeWatch({ nodeUrl: () => PUBLIC });
  setPublicNodeWatchEnabled(true);
});

afterEach(() => {
  resetPublicNodeWatchForTests();
  vi.unstubAllGlobals();
});

describe('the Torq follow list read on the public node', () => {
  it('tells GO the public node did not answer the follow data read', async () => {
    const fetchMock = mockPublicNode(502);

    await expect(fetchQuitterFollowedNames('Gateway Reader')).rejects.toThrow(
      'Request failed with status 502'
    );

    // GO checks the node, as it does for the feed's other loads.
    await vi.waitFor(() => expect(statusChecks(fetchMock)).toHaveLength(1));
  });

  it('still returns the follows when the node answers', async () => {
    const fetchMock = mockPublicNode(200);

    expect(await fetchQuitterFollowedNames('Answered Reader')).toEqual([
      'Followed 1',
    ]);
    expect(statusChecks(fetchMock)).toHaveLength(0);
  });
});
