import { readFileSync } from 'node:fs';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  finishWaitingFiles,
  goAsPictures,
  handOverWaitingFiles,
  markNotSent,
  mediaOf,
  MOST_WAITING_FILES,
  newWaitingFile,
  pickWaitingFiles,
  releaseWaitingFiles,
  restartWaitingFile,
  storedFilesOf,
  takeOutWaitingFile,
  type WaitingChatFile,
} from './waitingFiles';
import { groupSendingPlace } from './sendChatFile';

const media = vi.hoisted(() => ({
  isGif: vi.fn(async (_file: File) => false),
  convertGif: vi.fn(async (_file: File): Promise<any> => null),
  shrink: vi.fn(async (file: File) => file),
  look: vi.fn(async ({ type }: File) =>
    /^(image|video)\//.test(type)
      ? {
          height: 1800,
          preview: 'soft',
          small: { base64: 'small', height: 360, width: 640 },
          width: 2400,
        }
      : {}
  ),
}));
vi.mock('../reticulumImagePreparation', () => ({
  compressReticulumImageFile: media.shrink,
  convertReticulumGifFile: media.convertGif,
  isReticulumGifFile: media.isGif,
}));
vi.mock('./chatFileLook', () => ({
  isMovingPicture: async () => false,
  LARGEST_WITHOUT_SMALL: 150_000,
  makeChatFileLook: media.look,
}));

const phone = vi.hoisted(() => ({ isAndroid: false }));
vi.mock('../../../utils/androidApp', () => ({
  isAndroidApp: () => phone.isAndroid,
}));

type Import = { fileName: string; filePath?: string; metadata: any };
const importFilePath = vi.fn(
  async (input: Import): Promise<any> => ({
    manifest: {
      fileHash: `hash-${input.fileName}`,
      fileName: input.fileName,
      metadata: input.metadata,
      sizeBytes: 9,
    },
    success: true,
  })
);
const importBase64 = vi.fn(importFilePath.getMockImplementation()!);
/** What the store has, and what it is told to keep. */
const isStored = vi.fn((_hash: string) => true);
const held: string[] = [];
const hold = (hash: string) => {
  held.push(hash);
  return () => held.splice(held.indexOf(hash), 1);
};
const releaseConvertedMedia = vi.fn(async (_path: string) => undefined);

beforeEach(() => {
  vi.clearAllMocks();
  held.length = 0;
  phone.isAndroid = false;
  media.isGif.mockResolvedValue(false);
  media.shrink.mockImplementation(async (file: File) => file);
  (window as any).reticulumResources = {
    getPathForFile: (file: File) =>
      file.name === 'pasted.png' ? '' : `here/${file.name}`,
    getStatus: async (hash: string) => ({
      complete: isStored(hash),
      success: true,
    }),
    hold,
    importBase64,
    importFilePath,
    releaseConvertedMedia,
  };
});

const t = ((key: string) => key) as any;
const place = groupSendingPlace(7, 'Qme');
const source = (name: string, type = 'application/pdf') =>
  new File(['contents'], name, { type });
const waiting = (name: string, type?: string, isImage = false) =>
  newWaitingFile(source(name, type), { isImage });
const settled = (file: WaitingChatFile) =>
  vi.waitFor(() => expect(file.status.state).not.toBe('preparing'));
const names = (files: WaitingChatFile[]) =>
  files.map((file) => file.source.name);

const pick = (
  sources: File[],
  more: Partial<Parameters<typeof pickWaitingFiles>[1]> = {}
) => {
  const onLeftOut = vi.fn();
  const files = pickWaitingFiles(sources, { onLeftOut, ...more });
  return { files, onLeftOut };
};

describe('pickWaitingFiles', () => {
  it('takes them all, in order, pictures as pictures', async () => {
    const { files, onLeftOut } = pick([
      source('a.pdf'),
      source('b.png', 'image/png'),
      source('c.mp4', 'video/mp4'),
    ]);
    expect(names(files)).toEqual(['a.pdf', 'b.png', 'c.mp4']);
    expect(files.map((file) => file.isImage)).toEqual([false, true, false]);
    expect(onLeftOut).not.toHaveBeenCalled();
  });

  it('takes one picture for an edit, always as a picture', async () => {
    const forEdit = (...sources: File[]) =>
      pick(sources, {
        isForEdit: true,
        waiting: [waiting('b.png', 'image/png')],
      });
    const { files, onLeftOut } = forEdit(
      source('a.png', 'image/png'),
      source('b.png', 'image/png')
    );
    expect(names(files)).toEqual(['a.png']);
    expect(files[0].isImage).toBe(true);
    expect(onLeftOut).not.toHaveBeenCalled();
    const { files: none, onLeftOut: onOther } = forEdit(source('a.pdf'));
    expect(none).toEqual([]);
    expect(onOther).toHaveBeenCalledExactlyOnceWith('only_pictures');
  });

  it('sends pictures like the ones that wait already', () => {
    const { files } = pick([source('b.png', 'image/png')], {
      waiting: [waiting('a.png', 'image/png')],
    });
    expect(files[0].isImage).toBe(false);
    expect(goAsPictures(files)).toBe(false);
    expect(goAsPictures([waiting('a.pdf')])).toBe(true);
  });

  it('says what it leaves out', async () => {
    const before = Array.from({ length: MOST_WAITING_FILES - 1 }, () =>
      waiting('x.pdf')
    );
    const many = pick([source('a.pdf'), source('b.pdf')], { waiting: before });
    await Promise.all([...before, ...many.files].map(settled));
    expect(names(many.files)).toEqual(['a.pdf']);
    expect(many.onLeftOut).toHaveBeenCalledWith('too_many');
    (window as any).reticulumResources.getPathForFile = () => '';
    const placeless = pick([
      source('a.pdf'),
      source('pasted.png', 'image/png'),
    ]);
    expect(names(placeless.files)).toEqual(['pasted.png']);
    expect(placeless.onLeftOut).toHaveBeenCalledWith('no_source');
  });

  it('puts what Android gives in no order as it was taken, then by name', () => {
    const second = 1_800_000_000_000;
    const taken = (name: string, lastModified: number) =>
      new File(['contents'], name, { lastModified, type: 'image/jpeg' });
    const files = [
      taken('photo-10.jpg', second + 200),
      taken('last.jpg', second + 5000),
      taken('photo-2.jpg', second + 700),
      taken('first.jpg', second - 1),
    ];
    const names = () =>
      pickWaitingFiles(files, { onLeftOut: vi.fn() }).map(
        ({ source }) => source.name
      );
    expect(names()).toEqual(files.map(({ name }) => name));
    phone.isAndroid = true;
    expect(names()).toEqual([
      'first.jpg',
      'photo-2.jpg',
      'photo-10.jpg',
      'last.jpg',
    ]);
  });

  it('takes any file on a phone, where it gets a path of its own', async () => {
    const stageFileForPath = vi.fn(async (file: File) => `staged/${file.name}`);
    Object.assign((window as any).reticulumResources, {
      getPathForFile: undefined,
      stageFileForPath,
    });
    const { files, onLeftOut } = pick([
      source('a.pdf'),
      source('b.png', 'image/png'),
    ]);
    expect(onLeftOut).not.toHaveBeenCalled();
    await Promise.all(files.map(settled));
    expect(await files[0].content).toMatchObject({ filePath: 'staged/a.pdf' });
    // A picture goes from memory, as it is made smaller there.
    expect((await files[1].content).filePath).toBeUndefined();
    expect(stageFileForPath).toHaveBeenCalledTimes(1);
  });
});

describe('a waiting file', () => {
  it('is ready once it is made smaller', async () => {
    media.shrink.mockResolvedValue(
      new File(['tiny'], 'b.webp', { type: 'image/webp' })
    );
    const file = waiting('b.png', 'image/png', true);
    expect(file.status.state).toBe('preparing');
    await settled(file);
    expect(file.status.state).toBe('ready');
    expect(await file.content).toMatchObject({
      base64: btoa('tiny'),
      height: 900,
      width: 1200,
    });
  });

  it('says what went wrong and can be made again', async () => {
    media.shrink.mockRejectedValueOnce(new Error('No memory'));
    const file = waiting('b.png', 'image/png', true);
    await settled(file);
    expect(file.status).toMatchObject({
      error: 'No memory',
      state: 'failed',
      wasSent: false,
    });
    restartWaitingFile(file);
    await settled(file);
    expect(file.status).toMatchObject({ error: null, state: 'ready' });
  });

  it('follows the last choice when it changes while it is made', async () => {
    let finish!: (file: File) => void;
    media.shrink.mockReturnValueOnce(
      new Promise((done) => {
        finish = done;
      })
    );
    const file = waiting('b.png', 'image/png', true);
    await vi.waitFor(() => expect(media.shrink).toHaveBeenCalled());
    restartWaitingFile(file, { isImage: false });
    finish(new File(['tiny'], 'b.webp', { type: 'image/webp' }));
    await settled(file);
    const [{ entry }] = await handOverWaitingFiles([file], place, t);
    expect(entry.fileName).toBe('b.png');
  });

  it('is made smaller only after the ones before it', async () => {
    let running = 0;
    let most = 0;
    media.shrink.mockImplementation(async () => {
      running += 1;
      most = Math.max(most, running);
      await new Promise((done) => setTimeout(done, 2));
      running -= 1;
      return new File(['tiny'], 'b.webp', { type: 'image/webp' });
    });
    const files = ['a.png', 'b.png', 'c.png'].map((name) =>
      waiting(name, 'image/png', true)
    );
    takeOutWaitingFile(files[1]);
    await Promise.all([files[0], files[2]].map(settled));
    expect(most).toBe(1);
    // Nobody waits for the one that was taken out.
    expect(media.shrink).toHaveBeenCalledTimes(2);
  });

  it('lets go of a converted copy when it is taken out', async () => {
    media.isGif.mockResolvedValue(true);
    media.convertGif.mockResolvedValue({
      fileName: 'b.webp',
      filePath: 'copies/b.webp',
      success: true,
    });
    const file = waiting('b.gif', 'image/gif', true);
    await settled(file);
    takeOutWaitingFile(file);
    await vi.waitFor(() =>
      expect(releaseConvertedMedia).toHaveBeenCalledWith('copies/b.webp')
    );
  });
});

describe('handOverWaitingFiles', () => {
  it('hands each over in order', async () => {
    const files = [waiting('a.pdf'), waiting('b.pdf')];
    const seen: string[][] = [];
    importFilePath.mockImplementationOnce(async () => {
      seen.push(files.map(({ status }) => status.state));
      return { manifest: { fileHash: 'h' }, success: true };
    });
    const handedOver = await handOverWaitingFiles(files, place, t);
    expect(seen).toEqual([['sending', 'sending']]);
    expect(importFilePath.mock.calls.map(([input]) => input.fileName)).toEqual([
      'a.pdf',
      'b.pdf',
    ]);
    expect(handedOver.map(({ file }) => file)).toEqual(files);
    expect(files.map(({ status }) => status.state)).toEqual(['going', 'going']);
  });

  it('has the store keep them, with their small ones, until they went', async () => {
    const files = [waiting('a.pdf'), waiting('c.mp4', 'video/mp4')];
    const handedOver = await handOverWaitingFiles(files, place, t);
    const kept = ['hash-a.pdf', 'hash-c.mp4', 'hash-preview.webp'];
    expect([...held].sort()).toEqual(kept);
    expect(handedOver.flatMap(storedFilesOf).sort()).toEqual(kept);
    expect(storedFilesOf(undefined)).toEqual([]);
    markNotSent(files, t);
    expect([...held].sort()).toEqual(kept);
    finishWaitingFiles(files);
    expect(held).toEqual([]);
  });

  it('makes albums of ten at the most', async () => {
    const files = Array.from({ length: 11 }, (_, at) =>
      waiting(`${at}.png`, 'image/png', true)
    );
    const ties = (await handOverWaitingFiles(files, place, t)).map(
      ({ entry }) => (entry.metadata as any).together
    );
    expect(new Set(ties.slice(0, 10).map(({ id }) => id)).size).toBe(1);
    expect(ties.slice(0, 10).map(({ place: at }) => at)).toEqual([
      0, 1, 2, 3, 4, 5, 6, 7, 8, 9,
    ]);
    // One alone is no album.
    expect(ties[10]).toBeUndefined();
  });

  it('ties pictures and videos together, but no other file', async () => {
    const handedOver = await handOverWaitingFiles(
      [
        waiting('a.png', 'image/png', true),
        waiting('b.pdf'),
        waiting('c.mp4', 'video/mp4'),
      ],
      place,
      t
    );
    const ties = handedOver.map(
      ({ entry }) => (entry.metadata as any).together
    );
    expect(ties[0]).toEqual({
      id: expect.stringMatching(/^\w{18}$/),
      place: 0,
    });
    expect(ties[1]).toBeUndefined();
    expect(ties[2]).toEqual({ id: ties[0].id, place: 1 });
    expect(mediaOf(handedOver[0])).toEqual({
      attachments: [],
      images: [handedOver[0].entry],
    });
    expect(mediaOf(handedOver[1])).toEqual({
      attachments: [handedOver[1].entry],
      images: [],
    });
    expect(mediaOf(undefined)).toEqual({ attachments: [], images: [] });
  });

  it('ties the rest of an album to what went of it, also when tried twice', async () => {
    const files = ['a.png', 'b.png', 'c.png'].map((name) =>
      waiting(name, 'image/png', true)
    );
    const tiesOf = async (sent: WaitingChatFile[]) =>
      (await handOverWaitingFiles(sent, place, t)).map(
        ({ entry }) => (entry.metadata as any)?.together
      );
    const [first] = await tiesOf(files);
    markNotSent(files.slice(1), t, { isRest: true });
    const rest = [
      { id: first.id, place: 1 },
      { id: first.id, place: 2 },
    ];
    expect(await tiesOf(files.slice(1))).toEqual(rest);
    markNotSent(files.slice(1), t);
    expect(await tiesOf(files.slice(1))).toEqual(rest);

    // When none of it went, it is a new album.
    const others = ['d.png', 'e.png'].map((name) =>
      waiting(name, 'image/png', true)
    );
    const [before] = await tiesOf(others);
    markNotSent(others, t);
    const [after] = await tiesOf(others);
    expect(after.id).not.toBe(before.id);
    markNotSent(others, t);
    expect(await tiesOf(others.slice(0, 1))).toEqual([undefined]);
  });

  it('hands over a photo without the place it was taken at', async () => {
    const photo = readFileSync(
      'src/utils/__fixtures__/media-metadata/phone-exif-gps.jpg'
    );
    const file = newWaitingFile(
      new File([photo], 'pasted.png', { type: 'image/jpeg' }),
      { isImage: true }
    );
    await handOverWaitingFiles([file], place, t);
    const { base64 } = importBase64.mock.calls[0][0] as any;
    const body = Buffer.from(base64, 'base64').toString('latin1');
    expect(photo.toString('latin1')).toContain('GPSSECRET');
    expect(body.length).toBeGreaterThan(500);
    expect(body).not.toMatch(/GPSSECRET|PrivateModel|SecretPhoneCo|xmpmeta/);
  });

  it('doesn’t wait long for the little picture of one that is ready', async () => {
    vi.useFakeTimers();
    try {
      media.look.mockReturnValueOnce(new Promise(() => undefined));
      const file = waiting('slow.mp4', 'video/mp4');
      const handedOver = handOverWaitingFiles([file], place, t);
      await vi.advanceTimersByTimeAsync(3_000);
      expect(await handedOver).toHaveLength(1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('says nothing of an album for a picture that goes alone', async () => {
    const [{ entry }] = await handOverWaitingFiles(
      [waiting('a.png', 'image/png', true), waiting('b.pdf')],
      place,
      t
    );
    expect(entry.metadata).not.toHaveProperty('together');
  });

  it('leaves out one that is taken out meanwhile', async () => {
    const files = [waiting('a.pdf'), waiting('b.pdf'), waiting('c.pdf')];
    importFilePath.mockImplementationOnce(async () => {
      takeOutWaitingFile(files[0]);
      takeOutWaitingFile(files[1]);
      return { manifest: { fileHash: 'h' }, success: true };
    });
    const handedOver = await handOverWaitingFiles(files, place, t);
    expect(names(handedOver.map(({ file }) => file))).toEqual(['c.pdf']);
    expect(importFilePath).toHaveBeenCalledTimes(2);
  });

  it('stops at one that fails, marks it, and needs no other again', async () => {
    const files = [waiting('a.pdf'), waiting('b.pdf'), waiting('c.pdf')];
    importFilePath
      .mockImplementationOnce(importFilePath.getMockImplementation()!)
      .mockResolvedValueOnce({ error: 'Disk full', success: false });
    await expect(handOverWaitingFiles(files, place, t)).rejects.toThrow(
      'Disk full'
    );
    expect(files.map(({ status }) => status.state)).toEqual([
      'ready',
      'failed',
      'ready',
    ]);
    expect(files[1].status).toMatchObject({
      error: 'Disk full',
      wasSent: true,
    });

    importFilePath.mockClear();
    const handedOver = await handOverWaitingFiles(files, place, t);
    expect(handedOver).toHaveLength(3);
    expect(importFilePath.mock.calls.map(([input]) => input.fileName)).toEqual([
      'b.pdf',
      'c.pdf',
    ]);
  });

  it('hands one over again in another chat, or when the store lost it', async () => {
    const file = waiting('a.pdf');
    await handOverWaitingFiles([file], place, t);
    markNotSent([file], t);
    expect(file.status).toMatchObject({ state: 'failed', wasSent: true });
    await handOverWaitingFiles([file], place, t);
    expect(importFilePath).toHaveBeenCalledTimes(1);
    await handOverWaitingFiles([file], groupSendingPlace(8, 'Qme'), t);
    expect(importFilePath).toHaveBeenCalledTimes(2);
    isStored.mockReturnValueOnce(false);
    await handOverWaitingFiles([file], groupSendingPlace(8, 'Qme'), t);
    expect(importFilePath).toHaveBeenCalledTimes(3);
    // What was kept for the ones before is let go of.
    expect(held).toEqual(['hash-a.pdf']);
  });

  it('lets go of one nobody waits for when it did not go', async () => {
    const file = waiting('a.pdf');
    const handingOver = handOverWaitingFiles([file], place, t);
    releaseWaitingFiles([file]);
    await handingOver;
    expect(held).toEqual(['hash-a.pdf']);
    markNotSent([file], t);
    expect(held).toEqual([]);
  });

  it('keeps a converted copy until it is handed over', async () => {
    media.isGif.mockResolvedValue(true);
    media.convertGif.mockResolvedValue({
      fileName: 'b.webp',
      filePath: 'copies/b.webp',
      success: true,
    });
    const file = waiting('b.gif', 'image/gif', true);
    await settled(file);
    importFilePath.mockImplementationOnce(async () => {
      releaseWaitingFiles([file]);
      await Promise.resolve();
      expect(releaseConvertedMedia).not.toHaveBeenCalled();
      return { manifest: { fileHash: 'h' }, success: true };
    });
    await handOverWaitingFiles([file], place, t);
    await vi.waitFor(() =>
      expect(releaseConvertedMedia).toHaveBeenCalledTimes(1)
    );
    // It says that it was a GIF, although it is one no more.
    expect(importFilePath.mock.calls[0][0]).toMatchObject({
      metadata: { originalMimeType: 'image/gif' },
      mimeType: 'image/webp',
    });
  });

  it('gives only a picture of some size a small one beside it', async () => {
    await handOverWaitingFiles(
      [waiting('a.png', 'image/png', true), waiting('c.mp4', 'video/mp4')],
      place,
      t
    );
    // The video's own; the picture's 8 bytes are small enough.
    expect(importBase64).toHaveBeenCalledTimes(1);
  });
});
