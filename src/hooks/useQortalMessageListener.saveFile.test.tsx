import { renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  capacitor: true,
  silent: false,
  isSilent: vi.fn(),
  claim: vi.fn(),
  saveFile: vi.fn(),
  saveBlob: vi.fn(),
  ensureAccess: vi.fn(),
  transferId: null as string | null,
  cancel: vi.fn(),
  decline: vi.fn(),
  fail: vi.fn(),
  finish: vi.fn(),
}));

vi.mock('../utils/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/platform')>()),
  isCapacitor: () => mocks.capacitor,
}));
vi.mock('../qortal/get', () => ({ saveFile: mocks.saveFile }));
vi.mock('../utils/mobileFileSave', () => ({
  isSilentSaveFile: mocks.isSilent,
  mobileSaveLocationLabelFor: vi.fn(() => ''),
  describeMobileSave: vi.fn((saved) => ({
    name: saved?.name ?? 'a',
    folder: 'b',
  })),
  saveBlobToMobileDocuments: mocks.saveBlob,
  ensureStorageAccess: mocks.ensureAccess,
}));
vi.mock('../utils/qdnDownloadNotifications', () => ({
  beginQdnSaveNotification: vi.fn(() => false),
  cancelQdnSaveNotification: mocks.cancel,
  claimQappFetchForSave: mocks.claim,
  continueQdnSaveNotification: vi.fn(() => true),
  declineQdnSave: mocks.decline,
  failQdnSaveNotification: mocks.fail,
  finishQdnSaveNotification: mocks.finish,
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
  default: {
    t: (key: string, options?: { location?: string }) =>
      options?.location ? `${key} ${options.location}` : key,
  },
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
  mocks.silent = false;
  mocks.isSilent.mockReset().mockImplementation(() => mocks.silent);
  mocks.transferId = null;
  mocks.claim.mockReset().mockImplementation(() => mocks.transferId);
  mocks.saveFile.mockReset();
  mocks.saveBlob.mockReset();
  mocks.ensureAccess.mockReset().mockResolvedValue(undefined);
  mocks.cancel.mockReset();
  mocks.decline.mockReset();
  mocks.fail.mockReset();
  mocks.finish.mockReset();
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

  it('gives the card the name the file got', async () => {
    mocks.saveBlob.mockResolvedValue({
      path: 'content://media/1',
      uri: 'content://media/1',
      name: 'a (1).txt',
    });

    await showSaveFilePicker(
      { filename: 'a.txt', blob, transferId: 'qdn-3' },
      snack()
    );

    expect(mocks.finish).toHaveBeenCalledWith(
      'qdn-3',
      '',
      expect.objectContaining({ filename: 'a (1).txt' })
    );
  });

  it('says the name the file got', async () => {
    mocks.saveBlob.mockResolvedValue({
      path: 'content://media/1',
      uri: 'content://media/1',
      name: 'a (1).txt',
    });
    const methods = snack();

    await showSaveFilePicker({ filename: 'a.txt', blob }, methods);

    expect(methods.setInfoSnackCustom).toHaveBeenLastCalledWith(
      expect.objectContaining({
        type: 'success',
        message: 'core:file_transfer.saved_to b/a (1).txt',
      })
    );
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

  const saveFromApp = (extra: Record<string, unknown> = {}) => {
    const replies: unknown[] = [];
    const event = new MessageEvent('message', {
      data: {
        action: 'SAVE_FILE',
        requestedHandler: 'UI',
        filename: 'a.txt',
        blob,
        ...extra,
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

  // The download was followed out of sight under the publisher's name; the
  // save names it as the Q-App saves it.
  it('claims the download under the name the Q-App saves it as', async () => {
    mocks.transferId = 'qapp-fetch:x';
    mocks.saveFile.mockRejectedValue(
      new Error('question:message.generic.user_declined_save_file')
    );
    const replies = saveFromApp();

    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(mocks.claim).toHaveBeenCalledWith(blob.size, 'a.txt');
    expect(mocks.decline).toHaveBeenCalledWith(
      'qapp-fetch:x',
      expect.any(Function)
    );
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  // A declined silent save was offered again on a card whose Save did
  // nothing, and the card never went.
  it('claims nothing for a save GO keeps silent', async () => {
    mocks.silent = true;
    mocks.transferId = 'qapp-fetch:y';
    mocks.saveFile.mockRejectedValue(
      new Error('question:message.generic.user_declined_save_file')
    );
    const replies = saveFromApp();

    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(mocks.isSilent).toHaveBeenCalledWith('a.txt');
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.decline).not.toHaveBeenCalled();
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  // A save from a location fetches the file again and does not use the
  // claimed download; declining it left a Save that only asked again.
  it('claims nothing for a save from a QDN location', async () => {
    mocks.transferId = 'qapp-fetch:loc';
    mocks.saveFile.mockRejectedValue(
      new Error('question:message.generic.user_declined_save_file')
    );
    const replies = saveFromApp({
      location: { service: 'VIDEO', name: 'Alice', identifier: 'clip' },
    });

    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(mocks.claim).not.toHaveBeenCalled();
    expect(mocks.saveFile.mock.calls[0][0].transferId).toBeUndefined();
    expect(mocks.decline).not.toHaveBeenCalled();
    expect(mocks.cancel).not.toHaveBeenCalled();
  });

  it("ignores a transfer id in the Q-App's own request", async () => {
    mocks.saveFile.mockResolvedValue(undefined);
    const replies = saveFromApp({ transferId: 'qdn-save:DOCUMENT/a/b' });

    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(mocks.saveFile.mock.calls[0][0].transferId).toBeUndefined();
  });

  it('passes on the id of the download it claimed', async () => {
    mocks.transferId = 'qapp-fetch:z';
    mocks.saveFile.mockResolvedValue(undefined);
    const replies = saveFromApp({ transferId: 'qdn-save:DOCUMENT/a/b' });

    await vi.waitFor(() => expect(replies).toHaveLength(1));
    expect(mocks.saveFile.mock.calls[0][0].transferId).toBe('qapp-fetch:z');
  });
});
