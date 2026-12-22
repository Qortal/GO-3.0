import { beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  state: vi.fn(),
  request: vi.fn(),
  write: vi.fn(),
  events: [] as Array<{ name: string; detail: any }>,
  openSettings: vi.fn(async () => {}),
}));

vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...actual,
    Capacitor: { ...actual.Capacitor, isNativePlatform: () => true },
  };
});

vi.mock('../plugins/FileWriter', () => ({
  nativeStoragePermissionState: native.state,
  requestNativeStoragePermission: native.request,
  writeNativeDocumentFile: native.write,
  writeNativeDocumentBlob: vi.fn(),
  writeNativeDocumentBytes: vi.fn(),
  downloadNativeDocument: vi.fn(),
}));

// The module is loaded fresh for each test, so i18next would be too.
vi.mock('i18next', () => ({ default: { t: (key: string) => key } }));

vi.mock('./events', () => ({
  executeEvent: (name: string, detail: any) =>
    native.events.push({ name, detail }),
}));

vi.mock('./mobileBackgroundService', () => ({
  openAppBatterySettings: native.openSettings,
}));

// ensureStorageAccess keeps its answer for the run, so each test loads a
// fresh copy of the module.
const load = async () => {
  vi.resetModules();
  return import('./mobileFileSave');
};

const snacks = () =>
  native.events.filter((e) => e.name === 'openGlobalSnackBar');

describe('storage permission for a Documents save (Android 8/9)', () => {
  beforeEach(() => {
    native.events.length = 0;
    native.state.mockReset();
    native.request.mockReset();
    native.openSettings.mockClear();
    native.write.mockReset().mockResolvedValue({ path: 'p', uri: 'u' });
  });

  it('saves without asking when the permission is not needed', async () => {
    native.state.mockResolvedValue({ needed: false, state: 'granted' });
    const { saveTextToMobileDocuments } = await load();

    await expect(saveTextToMobileDocuments('a.txt', 'x')).resolves.toEqual({
      path: 'p',
      uri: 'u',
    });
    expect(native.request).not.toHaveBeenCalled();
    expect(snacks()).toHaveLength(0);
  });

  it('says what the permission is for before Android asks', async () => {
    native.state.mockResolvedValue({ needed: true, state: 'prompt' });
    native.request.mockImplementation(async () => {
      native.events.push({ name: 'android-asks', detail: null });
      return { granted: true, canAsk: true };
    });
    const { saveTextToMobileDocuments } = await load();

    await saveTextToMobileDocuments('a.txt', 'x');

    expect(native.request).toHaveBeenCalledTimes(1);
    expect(snacks()).toHaveLength(1);
    expect(snacks()[0].detail).toMatchObject({
      type: 'info',
      message: 'core:file_transfer.storage_permission_ask',
      sourceId: 'storage-permission-ask',
    });
    // Once Android has answered, that message goes, and only that one: a
    // save on the progress card shows nothing to replace it.
    expect(native.events.map((e) => e.name)).toEqual([
      'openGlobalSnackBar',
      'android-asks',
      'closeGlobalSnackBar',
    ]);
    expect(native.events[2].detail).toEqual({
      sourceId: 'storage-permission-ask',
    });
    expect(native.write).toHaveBeenCalledTimes(1);
  });

  it('closes that message when asking fails too', async () => {
    native.state.mockResolvedValue({ needed: true, state: 'prompt' });
    native.request.mockRejectedValue(new Error('no activity'));
    const { saveTextToMobileDocuments } = await load();

    await expect(saveTextToMobileDocuments('a.txt', 'x')).rejects.toThrow(
      'no activity'
    );
    expect(native.events.map((e) => e.name)).toEqual([
      'openGlobalSnackBar',
      'closeGlobalSnackBar',
    ]);
    expect(native.write).not.toHaveBeenCalled();
  });

  it('fails with an error that can be asked again after a plain no', async () => {
    native.state.mockResolvedValue({ needed: true, state: 'prompt' });
    native.request.mockResolvedValue({ granted: false, canAsk: true });
    const { saveTextToMobileDocuments, StoragePermissionError } = await load();

    const error = await saveTextToMobileDocuments('a.txt', 'x').catch((e) => e);

    expect(error).toBeInstanceOf(StoragePermissionError);
    expect(error.canAsk).toBe(true);
    expect(error.message).toBe('core:file_transfer.storage_permission');
    expect(native.write).not.toHaveBeenCalled();
    // Only the "what it is for" message: the save path reports the failure.
    expect(snacks().map((s) => s.detail.type)).toEqual(['info']);

    // The next save asks again.
    native.request.mockResolvedValue({ granted: true, canAsk: true });
    await expect(saveTextToMobileDocuments('a.txt', 'x')).resolves.toBeTruthy();
    expect(native.request).toHaveBeenCalledTimes(2);
  });

  it('points to Settings when the permission was refused for good', async () => {
    native.state.mockResolvedValue({ needed: true, state: 'denied' });
    native.request.mockResolvedValue({ granted: false, canAsk: false });
    const { saveTextToMobileDocuments } = await load();

    const error = await saveTextToMobileDocuments('a.txt', 'x').catch((e) => e);

    expect(error.name).toBe('StoragePermissionError');
    expect(error.canAsk).toBe(false);
    expect(error.message).toBe(
      'core:file_transfer.storage_permission_settings'
    );
    // No "what it is for" message: Android will not show its dialog.
    expect(snacks()).toHaveLength(1);
    expect(native.events.map((e) => e.name)).not.toContain(
      'closeGlobalSnackBar'
    );
    const shown = snacks()[0].detail;
    expect(shown).toMatchObject({
      type: 'error',
      message: 'core:file_transfer.storage_permission_settings',
      tapHint: 'core:file_transfer.storage_permission_open',
    });

    shown.onTap();
    // Loading the settings module can be slow on a busy machine.
    await vi.waitFor(() => expect(native.openSettings).toHaveBeenCalled(), {
      timeout: 10000,
    });
  });
});
