import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../i18n/i18n';
import type { QappPressReport } from './qappPressFrame';

const mocks = vi.hoisted(() => {
  const listeners: ((event: unknown) => void)[] = [];
  return {
    listeners,
    save: vi.fn(),
    saveSoundM4a: vi.fn(),
    videoFrame: vi.fn(),
    read: vi.fn(),
    addListener: vi.fn(
      async (_name: string, listener: (e: unknown) => void) => {
        listeners.push(listener);
        return { remove: vi.fn(async () => {}) };
      }
    ),
    executeEvent: vi.fn(),
    ensureStorageAccess: vi.fn(async () => {}),
    begin: vi.fn(() => true),
    progress: vi.fn(),
    finish: vi.fn(),
    fail: vi.fn(),
    openQortalLink: vi.fn(async () => true),
    openHttpUrlExternally: vi.fn(() => true),
    writeClipboardImage: vi.fn(async (_blob: Blob) => true),
    openSavedFileActions: vi.fn(),
  };
});

vi.mock('../../../plugins/QappPress', () => ({
  QappPress: {
    save: mocks.save,
    saveSoundM4a: mocks.saveSoundM4a,
    videoFrame: mocks.videoFrame,
    read: mocks.read,
    addListener: mocks.addListener,
  },
}));
vi.mock('../../../utils/events', () => ({ executeEvent: mocks.executeEvent }));
vi.mock('../../../utils/mobileFileSave', async () => {
  class StoragePermissionError extends Error {
    readonly canAsk: boolean;
    constructor(canAsk: boolean) {
      super(canAsk ? 'allow storage' : 'allow storage in settings');
      this.canAsk = canAsk;
    }
  }
  return {
    ensureStorageAccess: mocks.ensureStorageAccess,
    StoragePermissionError,
  };
});
vi.mock('../../../utils/qdnDownloadNotifications', () => ({
  beginQdnSaveNotification: mocks.begin,
  reportQdnTransferProgress: mocks.progress,
  finishQdnSaveNotification: mocks.finish,
  failQdnSaveNotification: mocks.fail,
}));
vi.mock('../../../utils/qortalLink/openQortalLink', () => ({
  openQortalLink: mocks.openQortalLink,
}));
vi.mock('../../../utils/openExternalHttp', () => ({
  openHttpUrlExternally: mocks.openHttpUrlExternally,
}));
vi.mock('../../../utils/nativeClipboardImage', () => ({
  writeClipboardImage: mocks.writeClipboardImage,
}));
vi.mock('../../Mobile/SavedFileActionsSheet', () => ({
  openSavedFileActions: mocks.openSavedFileActions,
}));
// src/test/setup.ts stubs asmcrypto out; address checks need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);

import { StoragePermissionError } from '../../../utils/mobileFileSave';
import { pictureType, runQAppMenuAction } from './qappMenuActions';

const NODE = 'http://127.0.0.1:12391';
const NOW = new Date(2026, 10, 20, 15, 49, 7);

const menu = (parts: Partial<QappPressReport> = {}) => ({
  menuId: 'menu-1',
  app: { nodeOrigin: NODE, appName: 'Opened-App', service: 'APP' },
  report: {
    x: 1,
    y: 2,
    link: null,
    download: null,
    picture: null,
    video: null,
    audio: null,
    name: null,
    selection: '',
    ...parts,
  },
});

const SAVED = {
  path: 'content://media/external/file/9',
  uri: 'content://media/external/file/9',
  name: 'pic-1.png',
  folder: 'Documents/Qortal Go/Images',
  mimeType: 'image/png',
  bytesWritten: 12,
};

const snacks = () =>
  mocks.executeEvent.mock.calls
    .filter(([name]) => name === 'openGlobalSnackBar')
    .map(([, detail]) => detail);
const lastSnack = () => snacks()[snacks().length - 1];

let writeText: ReturnType<typeof vi.fn>;

beforeEach(() => {
  writeText = vi.fn(async () => {});
  Object.defineProperty(navigator, 'clipboard', {
    configurable: true,
    value: { writeText },
  });
});

afterEach(() => {
  vi.clearAllMocks();
  mocks.listeners.length = 0;
});

describe('runQAppMenuAction', () => {
  it('opens a name in the Explorer, and nothing that is no name', async () => {
    await runQAppMenuAction(
      'lookUp',
      menu({ name: { kind: 'name', value: 'Publisher' } })
    );
    expect(mocks.executeEvent).toHaveBeenCalledWith('openUserLookupDrawer', {
      addressOrName: 'Publisher',
    });
    mocks.executeEvent.mockClear();
    await runQAppMenuAction(
      'lookUp',
      menu({ name: { kind: 'name', value: '../admin' } })
    );
    expect(mocks.executeEvent).not.toHaveBeenCalled();
  });

  it('opens app links in GO and web links in the browser', async () => {
    await runQAppMenuAction(
      'openLink',
      menu({ link: `${NODE}/render/APP/Other-App/page` })
    );
    expect(mocks.openQortalLink).toHaveBeenCalledWith(
      'qortal://APP/Other-App/page'
    );
    await runQAppMenuAction(
      'openQortalLink',
      menu({ link: 'qortal://use-group/action-join/groupid-7' })
    );
    expect(mocks.openQortalLink).toHaveBeenLastCalledWith(
      'qortal://use-group/action-join/groupid-7'
    );
    await runQAppMenuAction(
      'openWebLink',
      menu({ link: 'https://example.org/a' })
    );
    expect(mocks.openHttpUrlExternally).toHaveBeenCalledWith(
      'https://example.org/a'
    );
  });

  it('says when a link could not open', async () => {
    mocks.openQortalLink.mockResolvedValueOnce(false);
    await runQAppMenuAction(
      'openQortalLink',
      menu({ link: 'qortal://use-group/action-join/groupid-7' })
    );
    expect(snacks()).toEqual([
      expect.objectContaining({
        type: 'error',
        message: "Couldn't open the link",
      }),
    ]);
  });

  it('copies links as qortal:// links, and the text a press selected', async () => {
    await runQAppMenuAction(
      'copyLink',
      menu({ link: `${NODE}/render/APP/Other-App` })
    );
    expect(writeText).toHaveBeenCalledWith('qortal://APP/Other-App');
    await runQAppMenuAction(
      'copyPictureLink',
      menu({
        picture: {
          src: `${NODE}/arbitrary/IMAGE/Publisher/pic-1`,
          loaded: true,
        },
      })
    );
    expect(writeText).toHaveBeenLastCalledWith(
      'qortal://use-embed/IMAGE?name=Publisher&identifier=pic-1&service=IMAGE'
    );
    await runQAppMenuAction('copy', menu({ selection: ' Publisher ' }));
    expect(writeText).toHaveBeenLastCalledWith('Publisher');
    expect(snacks().map((snack) => snack.type)).toEqual([
      'success',
      'success',
      'success',
    ]);
  });

  it('saves a picture, then says where it went and opens it on a tap', async () => {
    mocks.save.mockResolvedValueOnce(SAVED);
    await runQAppMenuAction(
      'savePicture',
      menu({
        picture: {
          src: `${NODE}/arbitrary/IMAGE/Publisher/pic-1`,
          loaded: true,
        },
      }),
      NOW
    );
    expect(mocks.ensureStorageAccess).toHaveBeenCalled();
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        menuId: 'menu-1',
        url: `${NODE}/arbitrary/IMAGE/Publisher/pic-1`,
        fileName: 'pic-1',
      })
    );
    expect(mocks.begin).not.toHaveBeenCalled();
    const done = lastSnack();
    expect(done).toMatchObject({
      type: 'success',
      message: 'Saved to Documents/Qortal Go/Images/pic-1.png',
    });
    done.onTap();
    expect(mocks.openSavedFileActions).toHaveBeenCalledWith({
      fileName: 'pic-1.png',
      folder: 'Documents/Qortal Go/Images',
      uri: SAVED.uri,
      mimeType: 'image/png',
    });
  });

  it("shows a video's save on GO's save card, with its progress", async () => {
    mocks.save.mockImplementationOnce(async ({ saveId }) => {
      for (const listener of mocks.listeners) {
        listener({ saveId, bytes: 50, total: 100 });
        listener({ saveId: 'another', bytes: 1, total: 2 });
      }
      return { ...SAVED, name: 'vid-1.mp4', mimeType: 'video/mp4' };
    });
    await runQAppMenuAction(
      'saveVideo',
      menu({
        video: {
          src: `blob:${NODE}/0f8a`,
          stream: false,
          hasAudio: true,
          error: false,
          frame: true,
        },
      }),
      NOW
    );
    const saveId = mocks.save.mock.calls[0][0].saveId;
    expect(mocks.begin).toHaveBeenCalledWith(
      saveId,
      'Opened-App 2026-11-20 15-49-07',
      { stage: 'saving' }
    );
    expect(mocks.progress).toHaveBeenCalledTimes(1);
    expect(mocks.progress).toHaveBeenCalledWith(saveId, 50, 100);
    expect(mocks.finish).toHaveBeenCalledWith(
      saveId,
      'Documents/Qortal Go/Images',
      expect.objectContaining({
        uri: SAVED.uri,
        filename: 'vid-1.mp4',
        mimeType: 'video/mp4',
      })
    );
  });

  it("saves a video's sound as M4A, named after the video", async () => {
    mocks.saveSoundM4a.mockImplementationOnce(async ({ saveId }) => {
      for (const listener of mocks.listeners) {
        // The video comes in, then its sound is taken out of it.
        listener({ saveId, bytes: 50, total: 200 });
        listener({ saveId, bytes: 200, total: 200 });
        listener({ saveId, bytes: 0, total: 200, step: 'sound' });
        listener({ saveId, bytes: 100, total: 200, step: 'sound' });
      }
      return {
        ...SAVED,
        name: 'vid-1.m4a',
        folder: 'Documents/Qortal Go/Audio',
        mimeType: 'audio/mp4',
      };
    });
    const src = `${NODE}/arbitrary/VIDEO/Publisher/vid-1`;
    await runQAppMenuAction(
      'saveSoundM4a',
      menu({
        video: {
          src,
          stream: false,
          hasAudio: true,
          error: false,
          frame: true,
        },
      })
    );
    expect(mocks.save).not.toHaveBeenCalled();
    const request = mocks.saveSoundM4a.mock.calls[0][0];
    expect(request).toMatchObject({
      menuId: 'menu-1',
      url: src,
      fileName: 'vid-1.m4a',
    });
    expect(mocks.begin).toHaveBeenCalledWith(request.saveId, 'vid-1.m4a', {
      stage: 'saving',
    });
    // One bar for both steps, never going back.
    expect(mocks.progress.mock.calls).toEqual([
      [request.saveId, 50, 200, 20],
      [request.saveId, 200, 200, 80],
      [request.saveId, 200, 200, 80],
      [request.saveId, 200, 200, 90],
    ]);
    expect(mocks.finish).toHaveBeenCalledWith(
      request.saveId,
      'Documents/Qortal Go/Audio',
      expect.objectContaining({ mimeType: 'audio/mp4' })
    );
  });

  it('says when a video has no sound to save', async () => {
    mocks.saveSoundM4a.mockRejectedValueOnce(
      Object.assign(new Error('This video has no sound'), { code: 'no-sound' })
    );
    await runQAppMenuAction(
      'saveSoundM4a',
      menu({
        video: {
          src: `blob:${NODE}/1`,
          stream: false,
          hasAudio: null,
          error: false,
          frame: true,
        },
      })
    );
    expect(mocks.fail).toHaveBeenCalledWith(
      expect.any(String),
      'This video has no sound'
    );
  });

  it("copies the video's frame as a picture", async () => {
    mocks.videoFrame.mockResolvedValueOnce({
      base64: btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47)),
      mimeType: 'image/png',
    });
    const video = {
      src: `blob:${NODE}/1`,
      stream: true,
      hasAudio: true,
      error: false,
      frame: true,
    };
    await runQAppMenuAction('copyVideoFrame', menu({ video }));
    expect(mocks.videoFrame).toHaveBeenCalledWith({
      menuId: 'menu-1',
      save: false,
    });
    expect(mocks.read).not.toHaveBeenCalled();
    const blob = mocks.writeClipboardImage.mock.calls[0][0];
    expect(blob.type).toBe('image/png');
    expect(lastSnack()).toMatchObject({ type: 'success' });
  });

  it("saves the video's frame as a PNG named after the app", async () => {
    mocks.videoFrame.mockResolvedValueOnce({
      ...SAVED,
      name: 'Opened-App 2026-11-20 15-49-07.png',
    });
    await runQAppMenuAction(
      'saveVideoFrame',
      menu({
        video: {
          src: `blob:${NODE}/1`,
          stream: false,
          hasAudio: true,
          error: false,
          frame: true,
        },
      }),
      NOW
    );
    expect(mocks.ensureStorageAccess).toHaveBeenCalled();
    expect(mocks.videoFrame).toHaveBeenCalledWith(
      expect.objectContaining({
        menuId: 'menu-1',
        save: true,
        fileName: 'Opened-App 2026-11-20 15-49-07.png',
      })
    );
    expect(mocks.begin).not.toHaveBeenCalled();
    expect(lastSnack()).toMatchObject({
      type: 'success',
      message:
        'Saved to Documents/Qortal Go/Images/Opened-App 2026-11-20 15-49-07.png',
    });
  });

  it("saves a linked file under the link's own download name", async () => {
    mocks.save.mockResolvedValueOnce({
      ...SAVED,
      name: 'invoice.pdf',
      folder: 'Documents/Qortal Go/Documents',
      mimeType: 'application/pdf',
    });
    await runQAppMenuAction(
      'saveLinkedFile',
      menu({ link: `blob:${NODE}/0f8a`, download: 'invoice.pdf' }),
      NOW
    );
    expect(mocks.save).toHaveBeenCalledWith(
      expect.objectContaining({
        url: `blob:${NODE}/0f8a`,
        fileName: 'invoice.pdf',
      })
    );
  });

  it('says when a save failed', async () => {
    mocks.save.mockRejectedValueOnce(new Error('network'));
    await runQAppMenuAction(
      'saveSound',
      menu({
        audio: { src: `blob:${NODE}/0f8a`, stream: false, error: false },
      })
    );
    expect(mocks.fail).toHaveBeenCalledWith(
      expect.any(String),
      "Couldn't save"
    );
    mocks.save.mockRejectedValueOnce(new Error('network'));
    await runQAppMenuAction(
      'savePicture',
      menu({ picture: { src: `blob:${NODE}/1`, loaded: true } })
    );
    expect(lastSnack()).toMatchObject({
      type: 'error',
      message: "Couldn't save",
    });
  });

  it('saves nothing without storage access', async () => {
    mocks.ensureStorageAccess.mockRejectedValueOnce(
      new StoragePermissionError(false)
    );
    await runQAppMenuAction(
      'savePicture',
      menu({ picture: { src: `blob:${NODE}/1`, loaded: true } })
    );
    expect(mocks.save).not.toHaveBeenCalled();
    // GO already said where to allow it.
    expect(snacks()).toEqual([]);
  });

  it("copies a picture's own bytes to Android's clipboard", async () => {
    // A PNG sent without a type.
    mocks.read.mockResolvedValueOnce({
      base64: btoa(String.fromCharCode(0x89, 0x50, 0x4e, 0x47, 1, 2)),
      mimeType: '',
    });
    await runQAppMenuAction(
      'copyPicture',
      menu({ picture: { src: `blob:${NODE}/1`, loaded: true } })
    );
    expect(mocks.read).toHaveBeenCalledWith({
      menuId: 'menu-1',
      url: `blob:${NODE}/1`,
    });
    const blob = mocks.writeClipboardImage.mock.calls[0][0] as Blob;
    expect(blob.type).toBe('image/png');
    expect(blob.size).toBe(6);
    expect(lastSnack()).toMatchObject({
      type: 'success',
      message: 'Picture copied',
    });
  });

  it('copies nothing that is no picture', async () => {
    mocks.read.mockResolvedValueOnce({ base64: btoa('<html>'), mimeType: '' });
    await runQAppMenuAction(
      'copyPicture',
      menu({ picture: { src: `blob:${NODE}/1`, loaded: true } })
    );
    expect(mocks.writeClipboardImage).not.toHaveBeenCalled();
    expect(lastSnack()).toMatchObject({ type: 'error' });
  });
});

describe('pictureType', () => {
  it('takes the type a picture came with, else reads it from its bytes', () => {
    expect(pictureType(new Uint8Array([1]), 'image/WEBP')).toBe('image/webp');
    expect(pictureType(new Uint8Array([0xff, 0xd8, 0xff, 0]), '')).toBe(
      'image/jpeg'
    );
    expect(pictureType(new Uint8Array([0x47, 0x49, 0x46, 0x38]), '')).toBe(
      'image/gif'
    );
    const riff = [0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0];
    expect(
      pictureType(new Uint8Array([...riff, 0x57, 0x45, 0x42, 0x50]), '')
    ).toBe('image/webp');
    // A sound is RIFF too.
    expect(
      pictureType(new Uint8Array([...riff, 0x57, 0x41, 0x56, 0x45]), '')
    ).toBe('');
    expect(pictureType(new Uint8Array([60, 104]), 'text/html')).toBe('');
  });
});
