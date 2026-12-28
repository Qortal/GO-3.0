import { beforeEach, describe, expect, it, vi } from 'vitest';

const storage = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));

vi.mock('./chromeStorage', () => ({
  getData: vi.fn(async (key: string) => storage.values[key]),
  storeData: vi.fn(async (key: string, value: unknown) => {
    storage.values[key] = value;
  }),
}));

import { loadPrivateNodeDraft, savePrivateNodeDraft } from './privateNodeDraft';

beforeEach(() => {
  storage.values = {};
});

describe('the last private node', () => {
  it('comes back as it was saved', async () => {
    await savePrivateNodeDraft({
      url: 'http://192.168.1.5:12391/',
      apikey: ' key ',
    });
    await expect(loadPrivateNodeDraft()).resolves.toEqual({
      url: 'http://192.168.1.5:12391',
      apikey: 'key',
    });
  });

  it('is not offered again when its address is no longer a Qortal node', async () => {
    storage.values.qortalGoLastPrivateNode = {
      url: 'https://apinode.qortalnodes.live',
      apikey: 'key',
    };
    await expect(loadPrivateNodeDraft()).resolves.toBeNull();
  });
});
