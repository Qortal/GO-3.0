import { useSyncExternalStore } from 'react';
import { type TFunction } from 'i18next';
import i18n from '../../../i18n/i18n';
import { holdStoredFiles, isFileStored } from '../../../messaging/storedFiles';
import { isAndroidApp } from '../../../utils/androidApp';
import { fileToBase64 } from '../../../utils/fileReading';
import { stripImageFileMetadata } from '../../../utils/imageCompression';
import { stageReticulumFilePath } from '../reticulumFileStaging';
import {
  compressReticulumImageFile,
  convertReticulumGifFile,
  isReticulumGifFile,
} from '../reticulumImagePreparation';
import { LARGEST_ALBUM, newTogetherId, SMALLEST_ALBUM } from './albums';
import {
  type ChatFileLook,
  isMovingPicture,
  LARGEST_WITHOUT_SMALL,
  makeChatFileLook,
} from './chatFileLook';
import {
  type ChatFileToSend,
  importChatFile,
  reasonOf,
  type SendingPlace,
} from './sendChatFile';

export type WaitingFileStatus = {
  /** 'going': its message is on its way, too late to take it out. */
  state: 'preparing' | 'ready' | 'sending' | 'going' | 'failed';
  /** Why it could not be prepared or sent. */
  error: string | null;
  /** It failed when it was sent: trying again means sending again. */
  wasSent: boolean;
  look: ChatFileLook | null;
};

type Together = { id: string; place: number };

/** What goes out, once it is ready. */
type Content = Pick<
  ChatFileToSend,
  'base64' | 'fileName' | 'filePath' | 'height' | 'isGif' | 'mimeType' | 'width'
> & {
  sizeBytes: number;
  /** A converted copy, let go of afterwards. */
  temporaryFilePath?: string;
};

/** A file that was picked and waits above the text to be sent. */
export type WaitingChatFile = {
  readonly id: string;
  readonly source: File;
  /** The chat can show it, so there is a choice. */
  readonly canBePicture: boolean;
  /** It goes as a picture, made smaller; otherwise as the file it is. */
  isImage: boolean;
  content: Promise<Content>;
  /** A copy it was made into is gone: it has to be made again. */
  isSpent: boolean;
  look: Promise<ChatFileLook>;
  status: WaitingFileStatus;
  /** Taken out: it isn't sent, also when the sending has begun. */
  isTakenOut: boolean;
  /** Its chat was left while it was sent: nobody waits for it any more. */
  isAbandoned: boolean;
  /**
   * What was handed over already. The store keeps it until it is let go of,
   * so that a message that did not go out can be sent again.
   */
  entry: {
    letGo: () => void;
    ownerId: string;
    value: Record<string, unknown>;
  } | null;
  /** Its place in the album it was handed over with. */
  album: Together | null;
  /** Others of that album have gone out: it still belongs to them. */
  isAlbumBegun: boolean;
  readonly listeners: Set<() => void>;
};

/** How many files wait at the most: each is a message of its own. */
export const MOST_WAITING_FILES = 20;
/** Content without a place on this device is held in memory. */
const LARGEST_IN_MEMORY = 100_000_000;
/** How long a file that is ready waits for the little picture of itself. */
const LONGEST_WAIT_FOR_LOOK_MS = 3_000;
/** The width compressReticulumImageFile gives a picture at the most. */
const PICTURE_WIDTH = 1200;

const update = (
  file: WaitingChatFile,
  patch: Partial<WaitingFileStatus>
): void => {
  file.status = { ...file.status, ...patch };
  file.listeners.forEach((listener) => listener());
};

const fail = (file: WaitingChatFile, error: unknown, wasSent = false): void =>
  update(file, {
    error: error instanceof Error ? error.message : String(error),
    state: 'failed',
    wasSent,
  });

export const useWaitingFileStatus = (
  file: WaitingChatFile
): WaitingFileStatus =>
  useSyncExternalStore(
    (listener) => {
      file.listeners.add(listener);
      return () => {
        file.listeners.delete(listener);
      };
    },
    () => file.status
  );

const pathOfFile = (file: File): string =>
  window.reticulumResources?.getPathForFile?.(file) ||
  (typeof (file as File & { path?: unknown }).path === 'string'
    ? String((file as File & { path?: unknown }).path)
    : '');

/** On a phone a picked file has no path until it is given one. */
const canGetPath = (): boolean =>
  typeof (
    window.reticulumResources as { stageFileForPath?: unknown } | undefined
  )?.stageFileForPath === 'function';

/** A pasted picture has no place on this device, but is small enough. */
const canBeSent = (file: File): boolean =>
  Boolean(pathOfFile(file)) ||
  canGetPath() ||
  (canBePicture(file) && file.size <= LARGEST_IN_MEMORY);

let lastMade: Promise<unknown> = Promise.resolve();

/** One after the other: ten large photos at once are too much for a phone. */
const inTurn = <T>(make: () => Promise<T>): Promise<T> => {
  const made = lastMade.then(make, make);
  lastMade = made.catch(() => undefined);
  return made;
};

const smallerPicture = async (
  source: File,
  look: Promise<ChatFileLook>
): Promise<Content | null> => {
  if (await isReticulumGifFile(source)) {
    const moving = await convertReticulumGifFile(source).catch((error) => {
      console.warn('Animated GIF conversion failed:', error);
      return null;
    });
    return moving?.success && moving.filePath
      ? {
          filePath: moving.filePath,
          height: moving.height || undefined,
          isGif: true,
          mimeType: moving.mimeType || 'image/webp',
          sizeBytes: moving.sizeBytes || 0,
          temporaryFilePath: moving.filePath,
          width: moving.width || undefined,
        }
      : null;
  }
  // Made smaller it would stand still.
  if (await isMovingPicture(source).catch(() => false)) return null;
  const picture = await compressReticulumImageFile(source);
  if (picture === source) return null;
  const { height, width } = await look;
  const scale = width ? Math.min(1, PICTURE_WIDTH / width) : 0;
  return {
    base64: (await fileToBase64(picture)) as string,
    mimeType: picture.type,
    sizeBytes: picture.size,
    ...(width && height
      ? {
          height: Math.max(1, Math.round(height * scale)),
          width: Math.round(width * scale),
        }
      : {}),
  };
};

const contentOf = async (
  { isImage, look, source }: WaitingChatFile,
  isWanted: () => boolean
): Promise<Content> => {
  if (!isWanted()) throw new Error('Not wanted any more');
  const smaller = isImage ? await smallerPicture(source, look) : null;
  if (smaller) return smaller;
  const facts = {
    fileName: source.name || 'resource.bin',
    mimeType: source.type || 'application/octet-stream',
    sizeBytes: source.size,
  };
  const filePath = pathOfFile(source);
  if (filePath) return { ...facts, filePath };
  if (!isImage && canGetPath()) {
    const staged = await stageReticulumFilePath(source);
    if (!staged) throw new Error(i18n.t('group:dm.file_source_not_streamable'));
    return { ...facts, filePath: staged };
  }
  // The bytes in hand are what goes out: never with the place a photo was
  // taken at, the camera or the time.
  const clean = canBePicture(source)
    ? await stripImageFileMetadata(source)
    : source;
  return {
    ...facts,
    base64: (await fileToBase64(clean)) as string,
    sizeBytes: clean.size,
  };
};

const prepare = (file: WaitingChatFile): void => {
  letGo(file);
  const content: Promise<Content> = inTurn(() =>
    contentOf(file, () => file.content === content && !file.isTakenOut)
  ).catch((error) => {
    throw new Error(reasonOf(error, i18n.t));
  });
  file.content = content;
  file.isSpent = false;
  update(file, { error: null, state: 'preparing', wasSent: false });
  content.then(
    () => {
      if (file.content !== content || file.status.state !== 'preparing') return;
      update(file, { state: 'ready' });
    },
    (error) => {
      if (file.content === content && file.status.state === 'preparing') {
        fail(file, error);
      }
    }
  );
};

/** Lets go of a converted copy and of what the store keeps for it. */
const letGo = (file: WaitingChatFile): void => {
  file.entry?.letGo();
  file.entry = null;
  letGoOfCopy(file);
};

const letGoOfCopy = (file: WaitingChatFile): void => {
  file.isSpent = true;
  void file.content.then(
    ({ temporaryFilePath }) => {
      if (!temporaryFilePath) return;
      void window.reticulumResources?.releaseConvertedMedia?.(
        temporaryFilePath
      );
    },
    () => undefined
  );
};

let count = 0;

export function newWaitingFile(
  source: File,
  { isImage }: { isImage: boolean }
): WaitingChatFile {
  count += 1;
  const file: WaitingChatFile = {
    album: null,
    canBePicture: canBePicture(source),
    content: Promise.reject(new Error('Not prepared')),
    entry: null,
    id: `waiting-${count}`,
    isAbandoned: false,
    isAlbumBegun: false,
    isImage,
    isSpent: false,
    isTakenOut: false,
    listeners: new Set(),
    look: Promise.resolve({}),
    source,
    status: { error: null, look: null, state: 'preparing', wasSent: false },
  };
  file.content.catch(() => undefined);
  file.look = makeChatFileLook(source, () => !file.isTakenOut);
  void file.look.then((look) => update(file, { look }));
  prepare(file);
  return file;
}

const canBePicture = (source: File): boolean =>
  source.type?.startsWith('image/') === true;

/** Whether pictures join these as pictures, or as the files they are. */
export const goAsPictures = (files: readonly WaitingChatFile[]): boolean =>
  !files.some((file) => file.canBePicture && !file.isImage);

export type WhyLeftOut = 'no_source' | 'only_pictures' | 'too_many';

export const leftOutText = (why: WhyLeftOut, t: TFunction): string => {
  if (why === 'no_source') return t('group:dm.file_source_not_streamable');
  return why === 'only_pictures'
    ? t('group:chat_files.tray.only_pictures_in_edit')
    : t('group:chat_files.tray.too_many', { count: MOST_WAITING_FILES });
};

const byName = new Intl.Collator(undefined, { numeric: true });
const secondOf = ({ lastModified }: File): number =>
  Math.floor((lastModified || 0) / 1000);

/**
 * Android's file window gives several files in no order at all: here they
 * come as they were taken, those of the same second by name.
 */
const inOrder = (sources: File[]): File[] =>
  isAndroidApp()
    ? sources.sort(
        (one, other) =>
          secondOf(one) - secondOf(other) ||
          byName.compare(one.name, other.name)
      )
    : sources;

/**
 * The picked files as ones that wait, after those that wait already.
 *
 * An edit takes one picture and nothing else: no app shows another file that
 * came with an edit, and the one the message has would be let go of.
 */
export function pickWaitingFiles(
  sources: readonly File[],
  {
    isForEdit = false,
    onLeftOut,
    waiting = [],
  }: {
    isForEdit?: boolean;
    onLeftOut: (why: WhyLeftOut) => void;
    waiting?: readonly WaitingChatFile[];
  }
): WaitingChatFile[] {
  const picked = inOrder(
    sources.filter((source) => source && source.size >= 0)
  );
  const wanted = isForEdit ? picked.slice(0, 1) : picked;
  if (isForEdit && !wanted.every(canBePicture)) {
    onLeftOut('only_pictures');
    return [];
  }
  const room = Math.max(0, MOST_WAITING_FILES - waiting.length);
  const sendable = wanted.filter(canBeSent);
  if (sendable.length < wanted.length) onLeftOut('no_source');
  else if (sendable.length > room) onLeftOut('too_many');
  const asPictures = isForEdit || goAsPictures(waiting);
  return sendable
    .slice(0, room)
    .map((source) =>
      newWaitingFile(source, { isImage: asPictures && canBePicture(source) })
    );
}

/** Makes a file ready again: it failed, or it goes another way now. */
export function restartWaitingFile(
  file: WaitingChatFile,
  how: Partial<Pick<WaitingChatFile, 'isImage'>> = {}
): void {
  Object.assign(file, how);
  prepare(file);
}

/** Leaves a file out, also while it is being sent. */
export function takeOutWaitingFile(file: WaitingChatFile): void {
  file.isTakenOut = true;
  letGo(file);
}

export const isBeingSent = ({ status: { state } }: WaitingChatFile): boolean =>
  state === 'sending' || state === 'going';

/** Their chat is gone, or they are thrown away. */
export function releaseWaitingFiles(files: readonly WaitingChatFile[]): void {
  files.forEach((file) => {
    // What is on its way is let go of when it has gone.
    if (isBeingSent(file)) file.isAbandoned = true;
    else letGo(file);
  });
}

/** Their messages went out, or are kept with their files by the queue. */
export function finishWaitingFiles(files: readonly WaitingChatFile[]): void {
  files.forEach(letGo);
}

/**
 * The messages of these files did not go out: they wait again and say so.
 * As the rest of what did, they still belong to the album that has begun.
 */
export const markNotSent = (
  files: readonly WaitingChatFile[],
  t: TFunction,
  { isRest = false }: { isRest?: boolean } = {}
): void =>
  files.forEach((file) => {
    if (isRest) file.isAlbumBegun = Boolean(file.album);
    if (!isBeingSent(file)) return;
    fail(file, new Error(t('group:chat_files.tray.not_sent')), true);
    if (file.isAbandoned) letGo(file);
    file.isAbandoned = false;
  });

const isAlbumFile = (file: WaitingChatFile): boolean =>
  file.isImage || file.source.type.startsWith('video/');

export type HandedOverFile = {
  entry: Record<string, unknown>;
  file: WaitingChatFile;
};

/** Whether the store still has what was handed over for this chat. */
const isHandedOver = async (
  { entry }: WaitingChatFile,
  { ownerId }: SendingPlace
): Promise<boolean> =>
  entry?.ownerId === ownerId &&
  (await isFileStored(String(entry.value.fileHash)));

/** What the file shows of itself, or nothing when that takes too long. */
const lookSoon = (file: WaitingChatFile): Promise<ChatFileLook> => {
  let timer: ReturnType<typeof setTimeout>;
  const tooLong = new Promise<ChatFileLook>((resolve) => {
    timer = setTimeout(() => resolve({}), LONGEST_WAIT_FOR_LOOK_MS);
  });
  return Promise.race([file.look, tooLong]).finally(() => clearTimeout(timer));
};

const handOver = async (
  file: WaitingChatFile,
  place: SendingPlace,
  t: TFunction
): Promise<void> => {
  if (await isHandedOver(file, place)) return;
  if (file.isSpent || file.status.wasSent) prepare(file);
  update(file, { error: null, state: 'sending' });
  const content = await file.content;
  const look = await lookSoon(file);
  if (file.isTakenOut) return;
  const { sizeBytes, temporaryFilePath: _temporary, ...rest } = content;
  const value = await importChatFile(
    {
      ...rest,
      isImage: file.isImage,
      look:
        file.isImage && sizeBytes <= LARGEST_WITHOUT_SMALL
          ? { ...look, small: undefined }
          : look,
    },
    place,
    t
  );
  const { small } = (value.metadata ?? {}) as {
    small?: { fileHash?: unknown };
  };
  const release = holdStoredFiles(
    [value.fileHash, small?.fileHash].filter(Boolean).map(String)
  );
  file.entry = { letGo: release, ownerId: place.ownerId, value };
  if (file.isTakenOut) letGo(file);
  else letGoOfCopy(file);
};

/**
 * Hands the waiting files over, one after the other, and gives their entries
 * for the messages. One that is taken out meanwhile is left out. When one
 * fails it says so and nothing is sent; what is handed over by then needn't
 * be again.
 */
export async function handOverWaitingFiles(
  files: readonly WaitingChatFile[],
  place: SendingPlace,
  t: TFunction
): Promise<HandedOverFile[]> {
  const waiting = files.filter((file) => !file.isTakenOut);
  waiting.forEach((file) => {
    // One that could not be made ready gets another try.
    if (file.status.state === 'failed' && !file.status.wasSent) prepare(file);
    update(file, { error: null, state: 'sending' });
  });
  try {
    for (const file of waiting) {
      if (file.isTakenOut) continue;
      try {
        await handOver(file, place, t);
      } catch (error) {
        if (file.isTakenOut) continue;
        fail(file, error, true);
        throw error;
      }
    }
  } catch (error) {
    waiting.forEach((file) => {
      if (file.status.state === 'sending') update(file, { state: 'ready' });
      if (file.isAbandoned) letGo(file);
    });
    throw error;
  }
  const going = waiting.filter((file) => !file.isTakenOut && file.entry);
  going.forEach((file) => update(file, { state: 'going' }));
  return tiedTogether(
    going.map((file) => ({ entry: file.entry!.value, file }))
  );
}

/**
 * Pictures and videos sent at once say so, and stand together as an album.
 * What is left of one that went out in part still belongs to it.
 */
const tiedTogether = (handedOver: HandedOverFile[]): HandedOverFile[] => {
  const untied = handedOver.filter(({ file }) => !file.isAlbumBegun);
  untied.forEach(({ file }) => {
    file.album = null;
  });
  const shown = untied.filter(({ file }) => isAlbumFile(file));
  for (let from = 0; from < shown.length; from += LARGEST_ALBUM) {
    const album = shown.slice(from, from + LARGEST_ALBUM);
    if (album.length < SMALLEST_ALBUM) continue;
    const id = newTogetherId();
    album.forEach(({ file }, place) => {
      file.album = { id, place };
    });
  }
  return handedOver.map(({ entry, file }) => {
    const together = isAlbumFile(file) ? file.album : null;
    const metadata = entry.metadata as Record<string, unknown> | undefined;
    return together
      ? { entry: { ...entry, metadata: { ...metadata, together } }, file }
      : { entry, file };
  });
};

/** What the message that carries this file says of it. */
export const mediaOf = (
  handedOver: HandedOverFile | undefined
): { attachments: Record<string, unknown>[]; images: unknown[] } => ({
  attachments: handedOver && !handedOver.file.isImage ? [handedOver.entry] : [],
  images: handedOver?.file.isImage ? [handedOver.entry] : [],
});

/** What the store has to keep for the message of this file. */
export const storedFilesOf = (handedOver: HandedOverFile | undefined) => {
  if (!handedOver) return [];
  const { fileHash, metadata } = handedOver.entry as {
    fileHash?: unknown;
    metadata?: { small?: { fileHash?: unknown } };
  };
  return [fileHash, metadata?.small?.fileHash].filter(Boolean).map(String);
};
