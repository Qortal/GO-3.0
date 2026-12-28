import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ downloadFromLocation: vi.fn() }));

vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...actual,
    Capacitor: { ...actual.Capacitor, isNativePlatform: () => true },
  };
});
vi.mock('../utils/downloadFromLocation', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/downloadFromLocation')>()),
  downloadFromLocation: mocks.downloadFromLocation,
}));
vi.mock('../background/background.ts', () => ({ createEndpoint: vi.fn() }));
vi.mock('../utils/generateWallet/generateWallet', () => ({
  saveFileToDiskGeneric: vi.fn(),
}));
vi.mock('./qdnMedia', () => ({
  buildMediaStreamUrl: vi.fn(),
  waitForQdnResourceReady: vi.fn(async () => ({ url: '' })),
}));

import '../i18n/i18n';
import type { QdnMediaItem } from './qdnMedia';
import { saveQdnMediaToDevice } from './qortinoMediaActions';

const film = {
  kind: 'video',
  service: 'VIDEO',
  name: 'Publisher',
  identifier: 'film-1',
  title: 'Фильм (2024)',
} as QdnMediaItem;

describe('saving from the media viewers on the phone', () => {
  beforeEach(() => mocks.downloadFromLocation.mockReset());

  it("keeps the title's letters, and says the name the file got", async () => {
    mocks.downloadFromLocation.mockResolvedValue({
      success: true,
      filePath: 'content://media/5',
      fileName: 'Фильм (2024) (1).mp4',
    });

    await expect(saveQdnMediaToDevice(film)).resolves.toEqual({
      message: 'Saved to Documents/Qortal Go/Videos/Фильм (2024) (1).mp4',
    });
    expect(mocks.downloadFromLocation.mock.calls[0][0].filename).toBe(
      'Фильм (2024).mp4'
    );
  });

  it('says nothing when the person ended the save', async () => {
    mocks.downloadFromLocation.mockResolvedValue({
      success: false,
      cancelled: true,
    });
    await expect(saveQdnMediaToDevice(film)).resolves.toEqual({ message: '' });
  });
});
