import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../background/background', () => ({
  createEndpoint: async (path: string) => `http://node${path}`,
  getApiKeyFromStorage: async () => ({
    apikey: 'NODE_KEY',
    url: 'https://my-node.example',
  }),
  getBaseApi: async () => 'https://my-node.example',
}));

import {
  buildDownloadRequest,
  listPublishedBuilds,
  lookUpLatestPublishedBuild,
  pickUpdate,
  qShareSharePath,
  versionFromFilename,
} from './qdnAppUpdate';

const NAME = 'GO%203.0';

const share = (tag: string, created: number) => ({
  created,
  identifier: `qshare_file_go-30-${tag}_metadata`,
  service: 'DOCUMENT',
  size: 900,
});

const shareDoc = (version: string, extra: Record<string, unknown> = {}) => ({
  htmlDescription: `<p>Changes in ${version}</p>`,
  title: `GO 3.0 v${version}`,
  files: [
    {
      filename: `GO 3.0 v${version}.apk`,
      identifier: `qshare_file_go-30-${version}_file`,
      service: 'FILE',
      size: 128_000_000,
    },
  ],
  ...extra,
});

/** Routes a fake node: path -> JSON body, or a status for a failure. */
const serve = (routes: Record<string, unknown>) => {
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string) => {
      const path = String(url).replace('http://node', '');
      if (!(path in routes)) return { ok: false, json: async () => null };
      const body = routes[path];
      if (body instanceof Error) throw body;
      return { ok: true, json: async () => body };
    })
  );
};

const listPath = `/arbitrary/resources?service=DOCUMENT&name=${NAME}&limit=100&includemetadata=true`;
const docPath = (id: string) => `/arbitrary/DOCUMENT/${NAME}/${id}`;

describe('GO 3.0 builds on QDN', () => {
  beforeEach(() => {
    vi.useRealTimers();
  });
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads the version from the last dotted number in the filename', () => {
    expect(versionFromFilename('GO 3.0 v0.0.12.apk')).toBe('0.0.12');
    expect(versionFromFilename('notes.txt')).toBeNull();
  });

  it('lists every build newest first, one per version, with its share', async () => {
    const v12 = share('v0012_WAT6bz', 3000);
    const v11 = share('v0011_2wN9Vn', 2000);
    const v11again = share('v0011_Zzzzzz', 2500);
    const v9 = share('v009_yjlRBY', 1000);
    const notes = share('readme_aaaaaa', 500);
    serve({
      [listPath]: [
        v9,
        v11,
        v12,
        v11again,
        notes,
        { identifier: 'qortal_avatar', created: 9 },
      ],
      [docPath(v12.identifier)]: shareDoc('0.0.12'),
      [docPath(v11.identifier)]: shareDoc('0.0.11', { title: 'old' }),
      [docPath(v11again.identifier)]: shareDoc('0.0.11', { title: 'again' }),
      [docPath(v9.identifier)]: shareDoc('0.0.9'),
      [docPath(notes.identifier)]: {
        files: [{ filename: 'README.txt', identifier: 'x' }],
      },
    });

    const seen: string[][] = [];
    const result = await listPublishedBuilds((releases) =>
      seen.push(releases.map((release) => release.version))
    );

    expect(result.reachable).toBe(true);
    expect(result.missing).toBe(0);
    expect(result.releases.map((release) => release.version)).toEqual([
      '0.0.12',
      '0.0.11',
      '0.0.9',
    ]);
    // The later publish of the same version wins.
    expect(result.releases[1].title).toBe('again');
    expect(result.releases[0]).toMatchObject({
      filename: 'GO 3.0 v0.0.12.apk',
      notesHtml: '<p>Changes in 0.0.12</p>',
      publishedAt: 3000,
      shareIdentifier: v12.identifier,
    });
    // Reported as each document landed, always sorted.
    expect(seen.length).toBeGreaterThan(1);
    expect(seen[seen.length - 1]).toEqual(['0.0.12', '0.0.11', '0.0.9']);
  });

  it('counts shares the node could not deliver and tells a silent node apart', async () => {
    const v12 = share('v0012_WAT6bz', 3000);
    const v11 = share('v0011_2wN9Vn', 2000);
    serve({
      [listPath]: [v12, v11],
      [docPath(v11.identifier)]: shareDoc('0.0.11'),
    });
    const partial = await listPublishedBuilds();
    expect(partial).toMatchObject({ missing: 1, reachable: true });
    expect(partial.releases.map((release) => release.version)).toEqual([
      '0.0.11',
    ]);

    // The newest share is unavailable, so the latest known build is older.
    expect(await lookUpLatestPublishedBuild()).toMatchObject({
      reachable: true,
      release: { version: '0.0.11' },
    });

    serve({});
    expect(await listPublishedBuilds()).toEqual({
      missing: 0,
      pending: null,
      reachable: false,
      releases: [],
      unnamed: false,
    });
    expect(await lookUpLatestPublishedBuild()).toEqual({
      pending: null,
      reachable: false,
      release: null,
      unnamed: false,
    });
  });

  describe('a share whose document is not on the node yet', () => {
    const v22 = share('v0022_Abcdef', 4000);
    const v21 = share('v0021_Ghijkl', 3000);
    const v20 = share('v0020_Mnopqr', 2000);
    const named = (row: typeof v22, title: string, description = '') => ({
      ...row,
      metadata: { description, title },
    });
    const readable = {
      [docPath(v21.identifier)]: shareDoc('0.0.21'),
      [docPath(v20.identifier)]: shareDoc('0.0.20'),
    };

    it('leaves open what it holds', async () => {
      serve({ [listPath]: [v20, v21, v22], ...readable });
      const open = { pending: null, reachable: true, unnamed: true };
      expect(await lookUpLatestPublishedBuild()).toMatchObject({
        ...open,
        release: { version: '0.0.21' },
      });
      expect(await listPublishedBuilds()).toMatchObject({
        ...open,
        missing: 1,
      });
    });

    it.each([
      ['its title', 'GO 3.0 v0.0.22', ''],
      [
        'its description',
        'GO 3.0',
        '**cat:1;sub:102**GO 3.0 v0.0.22 — changes since v0.0.21',
      ],
    ])('is known by the version in %s', async (_where, title, description) => {
      serve({
        [listPath]: [v20, v21, named(v22, title, description)],
        ...readable,
      });
      const expected = {
        pending: {
          pending: true,
          publishedAt: 4000,
          shareIdentifier: v22.identifier,
          version: '0.0.22',
        },
        reachable: true,
        unnamed: false,
      };
      const latest = await lookUpLatestPublishedBuild();
      expect(latest).toMatchObject({
        ...expected,
        release: { version: '0.0.21' },
      });
      // The marker is for Q-Share, not for reading.
      expect(latest.pending?.notes).not.toContain('cat:');
      expect(await listPublishedBuilds()).toMatchObject(expected);
    });

    it('does not matter when it is not newer than what was read', async () => {
      serve({
        [listPath]: [named(v22, 'GO 3.0 v0.0.21'), v21, v20],
        [docPath(v21.identifier)]: shareDoc('0.0.21'),
      });
      const nothing = { pending: null, unnamed: false };
      expect(await lookUpLatestPublishedBuild()).toMatchObject(nothing);
      expect(await listPublishedBuilds()).toMatchObject({
        ...nothing,
        missing: 2,
      });
    });

    it('is taken from an earlier look', async () => {
      const routes = { [listPath]: [v22, v21, v20], ...readable };
      serve({ ...routes, [docPath(v22.identifier)]: shareDoc('0.0.22') });
      const known = (await listPublishedBuilds()).releases;
      serve(routes);
      expect(await lookUpLatestPublishedBuild(known)).toMatchObject({
        pending: null,
        release: { filename: 'GO 3.0 v0.0.22.apk', version: '0.0.22' },
        unnamed: false,
      });
      expect(await listPublishedBuilds(undefined, known)).toMatchObject({
        missing: 0,
        pending: null,
        unnamed: false,
      });
    });

    it('is not the update while there is one to install', async () => {
      serve({
        [listPath]: [v20, v21, named(v22, 'GO 3.0 v0.0.22')],
        ...readable,
      });
      const { pending, release } = await lookUpLatestPublishedBuild();
      expect(pickUpdate([pending, release], '0.0.20')).toBe(release);
      expect(pickUpdate([pending, release], '0.0.21')).toBe(pending);
      expect(pickUpdate([pending, release], '0.0.22')).toBeNull();
    });
  });

  it('builds the Q-Share share path for a build', () => {
    expect(
      qShareSharePath({
        shareIdentifier: 'qshare_file_go-30-v0012_WAT6bz_metadata',
      })
    ).toBe('share/GO%203.0/qshare_file_go-30-v0012_WAT6bz_metadata');
    expect(qShareSharePath({ shareIdentifier: '' })).toBeNull();
  });

  it('keeps the node API key out of the download URL', async () => {
    const request = await buildDownloadRequest(
      'FILE',
      'qshare_file_go-30-v0015_file',
      'GO 3.0 v0.0.15.apk'
    );
    expect(request).toEqual({
      apiKey: 'NODE_KEY',
      url:
        'https://my-node.example/arbitrary/FILE/GO%203.0/qshare_file_go-30-v0015_file' +
        '?attachment=true&attachmentFilename=GO%203.0%20v0.0.15.apk',
    });
  });
});
