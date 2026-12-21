import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  AppPageError,
  fetchAppPage,
  fetchHiddenState,
  fetchShotsManifest,
  findAppPageResources,
  publishOnQdn,
  shotImageUrl,
} from './appPageQdn';

const BASE = 'http://node';
const APP = { service: 'APP', name: 'Q-Blog' };

type Route = (url: string) => unknown;

/** fetch answering by URL; unknown URLs fail the test. */
const routeFetch = (routes: Record<string, Route | unknown>) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    const url = String(input);
    const key = Object.keys(routes).find((pattern) => url.includes(pattern));
    if (!key) throw new Error(`unexpected fetch ${url}`);
    const value =
      typeof routes[key] === 'function'
        ? (routes[key] as Route)(url)
        : routes[key];
    if (value instanceof Response) return value;
    if (value === 404) return new Response('', { status: 404 });
    if (value instanceof Uint8Array) return new Response(value as BodyInit);
    return new Response(
      typeof value === 'string' ? value : JSON.stringify(value)
    );
  });

afterEach(() => {
  vi.restoreAllMocks();
});

describe('finding the page resources', () => {
  it("picks this service's page and screenshots of this name", async () => {
    routeFetch({
      // Without mode=ALL, Core keeps one resource per name and service, so
      // a newer JSON or IMAGE of the name would hide the page's.
      '/arbitrary/resources/search': (url: string) =>
        !url.includes('mode=ALL')
          ? 404
          : [
              {
                name: 'q-blog',
                service: 'JSON',
                identifier: 'qhub_app_page_v1_APP',
                latestSignature: 'S1',
                updated: 5,
              },
              {
                name: 'Q-Blog',
                service: 'IMAGE',
                identifier: 'qhub_app_shots_v1_APP',
                latestSignature: 'S2',
                created: 3,
              },
              {
                name: 'Q-Blog',
                service: 'JSON',
                identifier: 'qhub_app_page_v1_WEBSITE',
              },
              {
                name: 'Other',
                service: 'JSON',
                identifier: 'qhub_app_page_v1_APP',
              },
            ],
    });
    expect(await findAppPageResources(BASE, APP)).toEqual({
      page: { identifier: 'qhub_app_page_v1_APP', signature: 'S1', updated: 5 },
      shots: {
        identifier: 'qhub_app_shots_v1_APP',
        signature: 'S2',
        updated: 3,
      },
      hidden: null,
    });
  });

  it('finds its hidden-from-the-library record, and reads its title', async () => {
    const fetch = routeFetch({
      '/arbitrary/resources/search': [
        {
          name: 'Q-Blog',
          service: 'JSON',
          identifier: 'qhub_app_hidden_v1_APP',
          latestSignature: 'H1',
          updated: 9,
          metadata: { title: 'hidden' },
        },
        // A website's record of the same name is another app's.
        {
          name: 'Q-Blog',
          service: 'JSON',
          identifier: 'qhub_app_hidden_v1_WEBSITE',
          metadata: { title: 'shown' },
        },
      ],
    });
    const found = await findAppPageResources(BASE, APP);
    expect(found.hidden).toEqual({
      identifier: 'qhub_app_hidden_v1_APP',
      signature: 'H1',
      updated: 9,
      isHidden: true,
    });
    // The title comes with the search only when metadata is asked for.
    expect(String(fetch.mock.calls[0][0])).toContain('includemetadata=true');
  });
});

describe('reading the screenshots', () => {
  it('reads the list from the resource', async () => {
    routeFetch({
      '/arbitrary/resource/status/': { status: 'READY' },
      'filepath=shots.json': {
        v: 1,
        shots: [{ file: '1.webp', caption: 'Home' }],
        updated: 9,
      },
    });
    expect(await fetchShotsManifest(BASE, APP)).toEqual({
      shots: [{ file: '1.webp', caption: 'Home' }],
      updated: 9,
    });
  });

  it('reads a list-only resource, which QDN keeps as one file', async () => {
    routeFetch({
      '/arbitrary/resource/status/': { status: 'READY' },
      'filepath=shots.json': 404,
      '/arbitrary/IMAGE/Q-Blog/qhub_app_shots_v1_APP': {
        v: 1,
        shots: [],
        updated: 9,
      },
    });
    expect(await fetchShotsManifest(BASE, APP)).toEqual({
      shots: [],
      updated: 9,
    });
  });

  it('gives up on a resource that is not published', async () => {
    routeFetch({ '/arbitrary/resource/status/': { status: 'NOT_PUBLISHED' } });
    expect(await fetchShotsManifest(BASE, APP)).toBeNull();
  });

  it('builds image URLs with a version to avoid stale copies', () => {
    expect(
      shotImageUrl(
        BASE,
        { service: 'APP', name: 'My App' },
        '1.webp',
        'abcdefghijklmnopqrstuvwxyz'
      )
    ).toBe(
      'http://node/arbitrary/IMAGE/My%20App/qhub_app_shots_v1_APP?filepath=1.webp&v=abcdefghijklmnop'
    );
  });
});

describe('reading the page text', () => {
  it('reads the JSON once the node has it ready', async () => {
    routeFetch({
      '/arbitrary/resource/status/JSON/Q-Blog/qhub_app_page_v1_APP': {
        status: 'READY',
      },
      '/arbitrary/JSON/Q-Blog/qhub_app_page_v1_APP': {
        v: 1,
        about: 'A longer story.',
        whatsNew: 'Faster.',
        version: '2.1.0',
        links: { website: 'https://blog.example/', source: 'javascript:x' },
        updated: 7,
      },
    });
    expect(await fetchAppPage(BASE, APP)).toEqual({
      about: 'A longer story.',
      whatsNew: 'Faster.',
      version: '2.1.0',
      // Only http(s) and qortal:// links are kept.
      links: { website: 'https://blog.example/' },
      appSignature: '',
      updated: 7,
    });
  });

  it('gives up on a page that is not published', async () => {
    routeFetch({ '/arbitrary/resource/status/': { status: 'NOT_PUBLISHED' } });
    expect(await fetchAppPage(BASE, APP)).toBeNull();
  });

  it('reads the hidden-from-the-library record', async () => {
    routeFetch({
      '/arbitrary/resource/status/JSON/Q-Blog/qhub_app_hidden_v1_APP': {
        status: 'READY',
      },
      '/arbitrary/JSON/Q-Blog/qhub_app_hidden_v1_APP': {
        v: 1,
        app: APP,
        hidden: true,
        replaced: true,
        updated: 9,
      },
    });
    expect(await fetchHiddenState(BASE, APP)).toEqual({
      hidden: true,
      replaced: true,
      updated: 9,
    });
  });
});

describe('publishing through the background', () => {
  it("passes the background's answer on", async () => {
    window.sendMessage = vi.fn().mockResolvedValue({ signature: 'TX' });
    await expect(publishOnQdn({ service: 'COMMENT' })).resolves.toEqual({
      signature: 'TX',
    });
    expect(window.sendMessage).toHaveBeenCalledWith('publishOnQDN', {
      service: 'COMMENT',
    });
  });

  it("fails with the background's error", async () => {
    window.sendMessage = vi.fn().mockResolvedValue({ error: 'No balance' });
    const error: any = await publishOnQdn({}).catch((cause) => cause);
    expect(error).toBeInstanceOf(AppPageError);
    expect(error.code).toBe('PUBLISH_FAILED');
    expect(error.message).toBe('No balance');
  });

  it('fails with the message of a request that timed out', async () => {
    window.sendMessage = vi.fn().mockRejectedValue({
      error: 'timeout',
      message: 'Request timed out',
    });
    const error: any = await publishOnQdn({}).catch((cause) => cause);
    expect(error.code).toBe('PUBLISH_FAILED');
    expect(error.message).toBe('Request timed out');
  });
});
