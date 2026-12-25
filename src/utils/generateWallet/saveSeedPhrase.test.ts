import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const phone = vi.hoisted(() => ({
  on: true,
  files: new Map<string, string>(),
}));
const saveAs = vi.hoisted(() => vi.fn());

vi.mock('../platform', () => ({ isCapacitor: () => phone.on }));
vi.mock('file-saver', () => ({ default: { saveAs } }));
// As native saves them: a file of the same name is replaced.
vi.mock('../mobileFileSave', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../mobileFileSave')>()),
  saveTextToMobileDocuments: vi.fn(async (name: string, contents: string) => {
    phone.files.set(name, contents);
    return { path: '', uri: `content://media/${name}` };
  }),
}));

import { saveSeedPhraseToDisk } from './generateWallet';

describe('exporting a seed phrase', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 5, 9, 3, 7));
    phone.on = true;
    phone.files.clear();
    saveAs.mockClear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('keeps the phrase of the first account when a second one is exported', async () => {
    await saveSeedPhraseToDisk('first phrase');
    vi.setSystemTime(new Date(2026, 11, 6, 18, 45, 30));
    await saveSeedPhraseToDisk('second phrase');

    expect([...phone.files.entries()]).toEqual([
      ['qortal_seedphrase_2026-12-05_09-03-07.txt', 'first phrase'],
      ['qortal_seedphrase_2026-12-06_18-45-30.txt', 'second phrase'],
    ]);
  });

  it('says which folder and file it went to', async () => {
    await expect(saveSeedPhraseToDisk('phrase')).resolves.toEqual({
      folder: 'Documents/Qortal Go/Documents',
      name: 'qortal_seedphrase_2026-12-05_09-03-07.txt',
    });
  });

  it('is an ordinary download outside the phone app, as before', async () => {
    phone.on = false;
    await expect(saveSeedPhraseToDisk('phrase')).resolves.toBeUndefined();
    expect(saveAs).toHaveBeenCalledWith(
      expect.any(Blob),
      'qortal_seedphrase.txt'
    );
    expect(phone.files.size).toBe(0);
  });
});
