import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../../i18n/i18n';
import { albumFileOf } from './albumFile';
import {
  chatFileMessage,
  hashOf,
  TINY_PREVIEW,
  TINY_WEBP,
} from './chatFileFixtures';
import {
  directSendingPlace,
  groupSendingPlace,
  importChatFile,
  type ChatFileToSend,
} from './sendChatFile';

const place = groupSendingPlace(7, 'Qme');
type Imported = { success: boolean; manifest?: unknown; error?: string };
const manifestOf = (letter: string, payload: any) => ({
  createdAt: 1,
  encrypted: payload.encrypted,
  fileHash: hashOf(letter),
  fileName: payload.fileName,
  metadata: payload.metadata,
  mimeType: payload.mimeType,
  namespace: payload.namespace,
  ownerId: payload.ownerId,
  sizeBytes: payload.base64 ? 40_000 : 9_000_000,
});
const importFilePath = vi.fn(
  async (payload: any): Promise<Imported> => ({
    manifest: manifestOf('a', payload),
    success: true,
  })
);
const importBase64 = vi.fn(
  async (payload: any): Promise<Imported> => ({
    manifest: manifestOf('b', payload),
    success: true,
  })
);
const film: ChatFileToSend = {
  fileName: 'film.mp4',
  filePath: '/tmp/film.mp4',
  isImage: false,
  look: {
    durationMs: 74_000,
    height: 1080,
    preview: TINY_PREVIEW,
    small: { base64: TINY_WEBP, height: 360, width: 640 },
    width: 1920,
  },
  mimeType: 'video/mp4',
};

beforeEach(() => {
  (window as any).reticulumResources = { importBase64, importFilePath };
});
afterEach(() => {
  vi.clearAllMocks();
  delete (window as any).reticulumResources;
});

describe('importChatFile', () => {
  it('sends a video so that the others see it before it is there', async () => {
    const entry = await importChatFile(film, place, i18n.t);
    expect(importBase64).toHaveBeenCalledWith(
      expect.objectContaining({
        base64: TINY_WEBP,
        encrypted: false,
        metadata: {
          attachmentKind: 'preview',
          feature: 'reticulum-chat',
          groupId: 7,
          height: 360,
          width: 640,
        },
        namespace: 'reticulum-group-resource',
        ownerId: '7:Qme',
      })
    );
    const file = albumFileOf(chatFileMessage('one', { attachments: [entry] }), {
      myAddress: 'Qother',
    });
    expect(file).toMatchObject({
      durationMs: 74_000,
      height: 1080,
      id: hashOf('a'),
      kind: 'video',
      previewUrl: `data:image/webp;base64,${TINY_WEBP}`,
      small: { fileHash: hashOf('b'), sizeBytes: 40_000 },
      width: 1920,
    });
  });

  it('sends it all the same without what is only there to look at', async () => {
    importBase64.mockRejectedValueOnce(new Error('disk'));
    const entry = await importChatFile(film, place, i18n.t);
    expect(entry.metadata).toMatchObject({ preview: TINY_PREVIEW });
    expect(entry.metadata).not.toHaveProperty('small');

    const { look: _look, ...plain } = film;
    expect((await importChatFile(plain, place, i18n.t)).metadata).toEqual({
      attachmentKind: 'file',
      feature: 'reticulum-chat',
      groupId: 7,
      originalMimeType: 'video/mp4',
    });
  });

  it('gives a picture no name of its own, but a file keeps it', async () => {
    const nameSent = async (more: Partial<ChatFileToSend>) => {
      const { fileName } = await importChatFile(
        {
          base64: 'AAAA',
          fileName: 'IMG_20261228_101733.jpg',
          isImage: true,
          mimeType: 'image/webp',
          ...more,
        },
        place,
        i18n.t
      );
      return fileName;
    };
    expect(await nameSent({})).toBe('picture.webp');
    // One that couldn't be made smaller goes as what it is.
    expect(await nameSent({ mimeType: 'image/jpeg' })).toBe('picture.jpg');
    expect(await nameSent({ mimeType: 'image/png' })).toBe('picture.png');
    expect(await nameSent({ filePath: 'copies/IMG_1.webp' })).toBe(
      'picture.webp'
    );
    expect(await nameSent({ isImage: false })).toBe('IMG_20261228_101733.jpg');
  });

  it('puts what a direct message needs beside it', async () => {
    const entry = await importChatFile(
      {
        base64: 'AAAA',
        fileName: 'a.webp',
        height: 9,
        isImage: true,
        mimeType: 'image/webp',
        width: 16,
      },
      directSendingPlace('c', 'Qme', 'Qpeer'),
      i18n.t
    );
    expect(importBase64.mock.calls[0][0]).toMatchObject({
      metadata: {
        attachmentKind: 'image',
        conversationId: 'c',
        feature: 'reticulum-direct-chat',
        recipientAddress: 'Qpeer',
        senderAddress: 'Qme',
        width: 16,
      },
      namespace: 'reticulum-dm-resource',
      ownerId: 'dm:c:Qme',
    });
    expect(entry).toMatchObject({
      conversationId: 'c',
      height: 9,
      recipientAddress: 'Qpeer',
      reticulumDirectResource: true,
      reticulumResource: true,
      width: 16,
    });
  });

  it('says why a file could not be handed over', async () => {
    importFilePath.mockResolvedValueOnce({ error: 'No room', success: false });
    await expect(importChatFile(film, place, i18n.t)).rejects.toThrow(
      'No room'
    );
    // Not in the system's own words, nor with a path of this computer.
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    for (const [error, said] of [
      ["ENOENT: no such file or directory, stat '/films/a.mp4'", 'no longer'],
      ["EACCES: permission denied, open '/films/a.mp4'", 'Unable to prepare'],
    ]) {
      importFilePath.mockResolvedValueOnce({ error, success: false });
      const failed = await importChatFile(film, place, i18n.t).catch(String);
      expect(failed).toContain(said);
      expect(failed).not.toContain('/films');
    }
    await expect(
      importChatFile({ ...film, filePath: '' }, place, i18n.t)
    ).rejects.toThrow('File attachments require a local file path');
  });
});
