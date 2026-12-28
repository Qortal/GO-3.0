import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({ data: new Map<string, unknown>() }));
vi.mock('../../../utils/chromeStorage', () => ({
  getData: vi.fn(async (key: string) => store.data.get(key) ?? null),
  storeData: vi.fn(async (key: string, value: unknown) => {
    store.data.set(key, JSON.parse(JSON.stringify(value)));
    return 'ok';
  }),
}));

import { getData, storeData } from '../../../utils/chromeStorage';
import {
  loadPublishProfile,
  prefillFromProfile,
  publishProfileKey,
  publishSignature,
  savePublishProfile,
} from '../publishProfiles';

const KEY = publishProfileKey('Qaddr', 'APP', 'Q-Notes');
const METADATA = {
  title: 'Q-Notes',
  description: 'Notes',
  category: 'tools',
  tags: ['a', 'b'],
};

describe('what the phone remembers of a publish', () => {
  beforeEach(() => {
    store.data.clear();
    vi.clearAllMocks();
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  });

  it("keys a name's own app as 'default', and needs an account and a name", () => {
    expect(KEY).toEqual({
      address: 'Qaddr',
      service: 'APP',
      name: 'Q-Notes',
      identifier: 'default',
    });
    expect(publishProfileKey('Qaddr', 'DOCUMENT', 'alice', 'q-notes')).toEqual(
      expect.objectContaining({ identifier: 'q-notes' })
    );
    expect(publishProfileKey(null, 'APP', 'Q-Notes')).toBeNull();
    expect(publishProfileKey('Qaddr', 'APP', '')).toBeNull();
  });

  it('has nothing for an app never published from here', async () => {
    expect(await loadPublishProfile(KEY)).toBeNull();
    expect(await loadPublishProfile(null)).toBeNull();
  });

  it('gives back what was saved, adding what a later save says', async () => {
    await savePublishProfile(KEY, { publishedAt: 5, metadata: METADATA });
    await savePublishProfile(KEY, { publishedAt: 9, signature: 'sig' });
    expect(await loadPublishProfile(KEY)).toEqual({
      publishedAt: 9,
      metadata: METADATA,
      signature: 'sig',
    });
    // A name is the same in any case.
    expect(
      (await loadPublishProfile(publishProfileKey('Qaddr', 'APP', 'q-NOTES')))
        ?.publishedAt
    ).toBe(9);
  });

  it('keeps accounts, and an app and a website of one name, apart', async () => {
    await savePublishProfile(KEY, { publishedAt: 5 });
    expect(
      await loadPublishProfile(publishProfileKey('Qother', 'APP', 'Q-Notes'))
    ).toBeNull();
    expect(
      await loadPublishProfile(publishProfileKey('Qaddr', 'WEBSITE', 'Q-Notes'))
    ).toBeNull();
  });

  it('stores nothing but the details: no zip, and not where it was', async () => {
    await savePublishProfile(KEY, {
      publishedAt: 5,
      metadata: METADATA,
      source: { path: '/sdcard/app.zip' },
      file: 'zip',
    } as never);
    expect(await loadPublishProfile(KEY)).toEqual({
      publishedAt: 5,
      metadata: METADATA,
    });
    expect(JSON.stringify([...store.data.values()])).not.toContain('app.zip');
  });

  it('loses neither of two saves made at once', async () => {
    const website = publishProfileKey('Qaddr', 'WEBSITE', 'Q-Notes');
    await Promise.all([
      savePublishProfile(KEY, { publishedAt: 5 }),
      savePublishProfile(website, { publishedAt: 6 }),
    ]);
    expect((await loadPublishProfile(KEY))?.publishedAt).toBe(5);
    expect((await loadPublishProfile(website))?.publishedAt).toBe(6);
  });

  it('forgets the oldest ones past 50', async () => {
    for (let index = 0; index < 52; index += 1) {
      await savePublishProfile(
        publishProfileKey('Qaddr', 'APP', `app-${index}`),
        { publishedAt: index + 1 }
      );
    }
    const load = (index: number) =>
      loadPublishProfile(publishProfileKey('Qaddr', 'APP', `app-${index}`));
    expect(await load(0)).toBeNull();
    expect(await load(1)).toBeNull();
    expect((await load(2))?.publishedAt).toBe(3);
    expect((await load(51))?.publishedAt).toBe(52);
  });

  it('treats a store that fails, or holds nonsense, as nothing remembered', async () => {
    vi.mocked(getData).mockRejectedValueOnce(new Error('corrupt'));
    expect(await loadPublishProfile(KEY)).toBeNull();
    vi.mocked(getData).mockResolvedValueOnce('not profiles');
    expect(await loadPublishProfile(KEY)).toBeNull();
    vi.mocked(storeData).mockRejectedValueOnce(new Error('disk full'));
    await expect(
      savePublishProfile(KEY, { publishedAt: 1 })
    ).resolves.toBeUndefined();
    // And the next save works again.
    await savePublishProfile(KEY, { publishedAt: 2 });
    expect((await loadPublishProfile(KEY))?.publishedAt).toBe(2);
  });

  it('turns the last details sent into a form prefill', () => {
    expect(prefillFromProfile({ metadata: METADATA })).toEqual(METADATA);
    expect(prefillFromProfile({ publishedAt: 1 })).toBeNull();
    expect(prefillFromProfile(null)).toBeNull();
  });

  it("finds the transaction signature in a publish's answer", () => {
    expect(publishSignature({ signature: 'abc' })).toBe('abc');
    expect(publishSignature('ok')).toBeUndefined();
    expect(publishSignature(null)).toBeUndefined();
  });
});
