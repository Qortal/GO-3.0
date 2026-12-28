import { describe, expect, it, vi } from 'vitest';

vi.mock('../../Group/groupApi', () => ({
  getGroupAdminsAddress: vi.fn(),
}));

import { buildPrivateAppDataUrl } from '../privateAppMetadata';
import {
  checkGroupAdmin,
  loadPrivateAppCurrentVersion,
  isPinnedVersionCurrent,
  pinnedPrivateAppVersion,
} from '../privateAppUpdate';

const app = {
  name: 'Minter Helper',
  service: 'DOCUMENT',
  identifier: 'q-notes',
  groupId: 42,
};

const encode = (value: unknown) => btoa(JSON.stringify(value));

describe('loading the published version of a private app', () => {
  it('asks for the resource with every part encoded', () => {
    expect(buildPrivateAppDataUrl('http://node', app)).toBe(
      'http://node/arbitrary/DOCUMENT/Minter%20Helper/q-notes?encoding=base64'
    );
  });

  it('decrypts it with the group key and keeps only the app name and logo', async () => {
    const fetchFn = vi.fn(async () => ({
      ok: true,
      text: async () => 'RU5DUllQVEVE',
    }));
    const decrypt = vi.fn(async () =>
      encode({ app: 'UEsDBA==', logo: 'iVBORw0K', name: 'Q-Notes' })
    );

    const current = await loadPrivateAppCurrentVersion('http://node', app, {
      fetchFn,
      decrypt,
    });

    expect(decrypt).toHaveBeenCalledWith('RU5DUllQVEVE', 42);
    expect(current).toEqual({ appName: 'Q-Notes', logo: 'iVBORw0K' });
  });

  it('has nothing when the node has no data or it cannot be decrypted', async () => {
    const decrypt = vi.fn();
    expect(
      await loadPrivateAppCurrentVersion('http://node', app, {
        fetchFn: async () => ({ ok: false, status: 404, text: async () => '' }),
        decrypt,
      })
    ).toBeNull();
    expect(decrypt).not.toHaveBeenCalled();
    expect(
      await loadPrivateAppCurrentVersion('http://node', app, {
        fetchFn: async () => ({ ok: true, text: async () => 'RU5DUllQVEVE' }),
        decrypt: async () => ({ error: 'no key' }),
      })
    ).toBeNull();
  });

  it('never takes an error page for the app', async () => {
    const decrypt = vi.fn();
    expect(
      await loadPrivateAppCurrentVersion('http://node', app, {
        fetchFn: async () => ({
          ok: true,
          text: async () => '<html>Bad gateway</html>',
        }),
        decrypt,
      })
    ).toBeNull();
    expect(decrypt).not.toHaveBeenCalled();
  });
});

describe('the version of a private app its pin shows', () => {
  const pin = (changes: Record<string, unknown> = {}) => ({
    isPrivate: true,
    privateAppProperties: {
      ...app,
      appName: 'Q-Notes',
      logo: 'data:image/png;base64,iVBORw0K',
      ...changes,
    },
  });

  it('is its app name and its logo as the app holds it', () => {
    expect(
      pinnedPrivateAppVersion([{ name: 'Q-Mail', service: 'APP' }, pin()], app)
    ).toEqual({ appName: 'Q-Notes', logo: 'iVBORw0K' });
  });

  it('is the same app with its name written in another case', () => {
    expect(
      pinnedPrivateAppVersion([pin({ name: 'minter helper' })], app)?.appName
    ).toBe('Q-Notes');
  });

  it('has no logo for a pin that came without one', () => {
    expect(pinnedPrivateAppVersion([pin({ logo: undefined })], app)).toEqual({
      appName: 'Q-Notes',
      logo: null,
    });
    expect(
      pinnedPrivateAppVersion([pin({ logo: 'https://x/logo.png' })], app)?.logo
    ).toBeNull();
  });

  it('is nothing when the app is not pinned', () => {
    expect(pinnedPrivateAppVersion([pin()], { ...app, identifier: 'x' })).toBe(
      null
    );
    expect(pinnedPrivateAppVersion(null, app)).toBeNull();
  });
});

describe('whether a pin shows the version published now', () => {
  const pinned = { appName: 'Q-Notes', logo: 'iVBORw0K', publishedAt: 1000 };

  it('does until a newer version is out', () => {
    expect(isPinnedVersionCurrent(pinned, 1000)).toBe(true);
    // Just published here: the node still lists the one before.
    expect(isPinnedVersionCurrent(pinned, 900)).toBe(true);
    expect(isPinnedVersionCurrent(pinned, 1001)).toBe(false);
  });

  it('is not said when it can not be told', () => {
    expect(isPinnedVersionCurrent(null, 1000)).toBe(false);
    expect(isPinnedVersionCurrent(pinned, null)).toBe(false);
    expect(
      isPinnedVersionCurrent({ ...pinned, publishedAt: undefined }, 1000)
    ).toBe(false);
    expect(isPinnedVersionCurrent({ ...pinned, logo: null }, 1000)).toBe(false);
    expect(isPinnedVersionCurrent({ ...pinned, appName: '' }, 1000)).toBe(
      false
    );
  });
});

describe('checking that the account is still an admin of the group', () => {
  it("answers from the node's list of admins", async () => {
    const getAdmins = vi.fn(async () => ['Qme', 'Qother']);
    expect(await checkGroupAdmin(42, 'Qme', { getAdmins })).toBe('admin');
    expect(getAdmins).toHaveBeenCalledWith(42);
    expect(
      await checkGroupAdmin(42, 'Qformer', {
        getAdmins,
        knownAdminGroupIds: [42],
      })
    ).toBe('not_admin');
  });

  it('falls back to the admin groups from sign-in when the node cannot say', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const failing = vi.fn(async () => {
      throw new Error('offline');
    });
    const empty = vi.fn(async () => []);
    expect(
      await checkGroupAdmin(42, 'Qme', {
        getAdmins: failing,
        knownAdminGroupIds: ['42'],
      })
    ).toBe('admin');
    expect(
      await checkGroupAdmin(42, 'Qme', {
        getAdmins: empty,
        knownAdminGroupIds: [7],
      })
    ).toBe('unknown');
  });

  it('does not wait for a node that never answers', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(
      await checkGroupAdmin(42, 'Qme', {
        getAdmins: () => new Promise(() => undefined),
        knownAdminGroupIds: [42],
        timeoutMs: 5,
      })
    ).toBe('admin');
  });
});
