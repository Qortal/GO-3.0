import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  capacitor: true,
  saveFile: vi.fn(),
  saveBlob: vi.fn(),
  ensureAccess: vi.fn(),
  transferId: null as string | null,
  cancel: vi.fn(),
  decline: vi.fn(),
  fail: vi.fn(),
}));

vi.mock('../utils/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/platform')>()),
  isCapacitor: () => mocks.capacitor,
}));
vi.mock('../qortal/get', () => ({ saveFile: mocks.saveFile }));
vi.mock('../utils/mobileFileSave', () => ({
  isSilentSaveFile: vi.fn(() => false),
  mobileSaveLocationLabelFor: vi.fn(() => ''),
  describeMobileSave: vi.fn(() => ({ name: 'a', folder: 'b' })),
  saveBlobToMobileDocuments: mocks.saveBlob,
  ensureStorageAccess: mocks.ensureAccess,
}));
vi.mock('../utils/qdnDownloadNotifications', () => ({
  beginQdnSaveNotification: vi.fn(() => false),
  cancelQdnSaveNotification: mocks.cancel,
  claimQappFetchForSave: vi.fn(() => mocks.transferId),
  continueQdnSaveNotification: vi.fn(() => true),
  declineQdnSave: mocks.decline,
  failQdnSaveNotification: mocks.fail,
  finishQdnSaveNotification: vi.fn(),
  reportQdnTransferProgress: vi.fn(),
}));
vi.mock('../atoms/global', async () => {
  const { atom } = await import('jotai');
  return {
    infoSnackGlobalAtom: atom(null),
    navigationControllerAtom: atom({}),
    openSnackGlobalAtom: atom(false),
  };
});
vi.mock('i18next', () => ({
  default: { t: (key: string) => key },
}));

import {
  isSaveReported,
  showSaveFilePicker,
  useQortalMessageListener,
} from './useQortalMessageListener';

const APP_ORIGIN = 'http://node.test';

const snack = () => ({
  openSnackGlobal: false,
  setOpenSnackGlobal: vi.fn(),
  infoSnackCustom: null,
  setInfoSnackCustom: vi.fn(),
});

const blob = new Blob(['x'], { type: 'text/plain' });

beforeEach(() => {
  mocks.capacitor = true;
  mocks.transferId = null;
  mocks.saveFile.mockReset();
  mocks.saveBlob.mockReset();
  mocks.ensureAccess.mockReset().mockResolvedValue(undefined);
  mocks.cancel.mockReset();
  mocks.decline.mockReset();
  mocks.fail.mockReset();
  vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
  vi.restoreAllMocks();
});

describe('saving on the phone (showSaveFilePicker)', () => {
  it('finishes only once the file is written', async () => {
    let written: (v: unknown) => void = () => {};
    mocks.saveBlob.mockReturnValue(new Promise((r) => (written = r)));
    let done = false;
    const saving = showSaveFilePicker(
      { filename: 'a.txt', mimeType: 'text/plain', blob },
      snack()
    ).then(() => (done = true));

    await Promise.resolve();
    await Promise.resolve();
    expect(done).toBe(false);

    written({ path: 'p', uri: 'u' });
    await saving;
    expect(done).toBe(true);
  });

  it('fails, after saying so, when the write fails', async () => {
    mocks.saveBlob.mockRejectedValue(new Error('disk full'));
    const methods = snack();

    const error = await showSaveFilePicker(
      { filename: 'a.txt', mimeType: 'text/plain', blob },
      methods
    ).catch((e) => e);

    expect(error.message).toBe('disk full');
    expect(isSaveReported(error)).toBe(true);
    expect(methods.setInfoSnackCustom).toHaveBeenLastCalledWith(
      expect.objectContaining({ type: 'error' })
    );
  });

  it('fails the card it was continuing', async () => {
    mocks.saveBlob.mockRejectedValue(new Error('disk full'));

    await showSaveFilePicker(
      { filename: 'a.txt', blob, transferId: 'qdn-1' },
      snack()
    ).catch(() => {});

    expect(mocks.fail).toHaveBeenCalledWith('qdn-1', 'disk full');
  });

  it('asks for storage before saying it is saving', async () => {
    const order: string[] = [];
    mocks.ensureAccess.mockImplementation(async () => {
      order.push('ask');
    });
    mocks.saveBlob.mockResolvedValue({ path: 'p', uri: 'u' });
    const methods = snack();
    methods.setInfoSnackCustom.mockImplementation((info) =>
      order.push(info.type)
    );

    await showSaveFilePicker({ filename: 'a.txt', blob }, methods);

    expect(order.slice(0, 2)).toEqual(['ask', 'info']);
  });

  it('fails the card when storage is refused', async () => {
    mocks.ensureAccess.mockRejectedValue(new Error('no storage'));

    const error = await showSaveFilePicker(
      { filename: 'a.txt', blob, transferId: 'qdn-2' },
      snack()
    ).catch((e) => e);

    expect(error.message).toBe('no storage');
    expect(mocks.fail).toHaveBeenCalledWith('qdn-2', 'no storage');
    expect(mocks.saveBlob).not.toHaveBeenCalled();
  });

  it('adds no second message when the storage permission was refused for good', async () => {
    const refused = Object.assign(new Error('settings'), {
      name: 'StoragePermissionError',
      canAsk: false,
    });
    mocks.saveBlob.mockRejectedValue(refused);
    const methods = snack();

    const error = await showSaveFilePicker(
      { filename: 'a.txt', blob },
      methods
    ).catch((e) => e);

    expect(error).toBe(refused);
    expect(methods.setInfoSnackCustom).not.toHaveBeenCalledWith(
      expect.objectContaining({ type: 'error' })
    );
  });
});

describe('SAVE_FILE from a Q-App', () => {
  let iframe: HTMLIFrameElement;

  beforeEach(() => {
    iframe = document.createElement('iframe');
    document.body.appendChild(iframe);
    Object.defineProperty(iframe, 'src', {
      configurable: true,
      get: () => `${APP_ORIGIN}/render/APP/Some-App`,
    });
    renderHook(() =>
      useQortalMessageListener(
        window,
        { current: iframe },
        'tab-1',
        false,
        'Some-App',
        'APP',
        undefined
      )
    );
  });

  afterEach(() => iframe.remove());

  const saveFromApp = () => {
    const replies: unknown[] = [];
    const event = new MessageEvent('message', {
      data: {
        action: 'SAVE_FILE',
        requestedHandler: 'UI',
        filename: 'a.txt',
        blob,
      },
      origin: APP_ORIGIN,
      source: iframe.contentWindow,
    });
    Object.defineProperty(event, 'ports', {
      value: [{ postMessage: (reply: unknown) => replies.push(reply) }],
    });
    window.dispatchEvent(event);
    return replies;
  };

  it('answers true once the save is done', async () => {
    let saved: (v: unknown) => void = () => {};
    mocks.saveFile.mockReturnValue(new Promise((r) => (saved = r)));
    const replies = saveFromApp();

    await vi.waitFor(() => expect(mocks.saveFile).toHaveBeenCalled());
    expect(replies).toEqual([]);

    saved(undefined);
    await vi.waitFor(() =>
      expect(replies).toEqual([{ result: true, error: null }])
    );
  });

  it('answers with the error when the save fails', async () => {
    mocks.transferId = 'qdn-1';
    const failed = Object.assign(new Error('disk full'), {
      saveReported: true,
    });
    mocks.saveFile.mockRejectedValue(failed);
    const replies = saveFromApp();

    await vi.waitFor(() =>
      expect(replies).toEqual([{ result: null, error: 'disk full' }])
    );
    // The save already failed the card: it is not cancelled or re-offered.
    expect(mocks.cancel).not.toHaveBeenCalled();
    expect(mocks.decline).not.toHaveBeenCalled();
  });
});
