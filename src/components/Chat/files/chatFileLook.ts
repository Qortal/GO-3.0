import { readAllBytes } from '../../../utils/imageCompression';
import { type ChatFileLook } from './chatFileLookDrawing';
import ChatFileLookWorker from './chatFileLook.worker?worker';

export type { ChatFileLook };

/** A file larger than this gets a small picture beside it. */
export const LARGEST_WITHOUT_SMALL = 150_000;
/** Opening a picture larger than this only for its preview takes too much. */
const LARGEST_PICTURE = 60_000_000;
const PICTURE_AT_MS = 1_000;
const LONGEST_WAIT_MS = 10_000;

const withinTime = <T>(work: Promise<T>, onLate: () => void): Promise<T> =>
  new Promise((resolve, reject) => {
    const timer = setTimeout(() => {
      onLate();
      reject(new Error('It took too long'));
    }, LONGEST_WAIT_MS);
    work.then(resolve, reject).finally(() => clearTimeout(timer));
  });

const draw = (
  picture: Blob | ImageBitmap,
  withSmall: boolean
): Promise<ChatFileLook> => {
  const worker = new ChatFileLookWorker();
  return withinTime(
    new Promise<ChatFileLook>((resolve, reject) => {
      worker.onmessage = (event: MessageEvent<ChatFileLook>) =>
        resolve(event.data ?? {});
      worker.onerror = () => reject(new Error('The worker failed'));
      worker.postMessage(
        { picture, withSmall },
        picture instanceof Blob ? [] : [picture]
      );
    }),
    () => undefined
  ).finally(() => worker.terminate());
};

/** A moving picture must keep moving: a small one of it would stand still. */
export async function isMovingPicture(file: Blob): Promise<boolean> {
  const start = new Uint8Array(await readAllBytes(file.slice(0, 64)));
  const text = String.fromCharCode(...start);
  return (
    text.startsWith('GIF8') ||
    (text.startsWith('\x89PNG') && text.includes('acTL')) ||
    (text.startsWith('RIFF') &&
      text.slice(8, 16) === 'WEBPVP8X' &&
      (start[20] & 2) !== 0)
  );
}

const when = (
  media: HTMLMediaElement,
  name: 'loadedmetadata' | 'loadeddata' | 'seeked'
) =>
  new Promise<void>((resolve, reject) => {
    media.addEventListener(name, () => resolve(), { once: true });
    media.addEventListener('error', () => reject(new Error('Not playable')), {
      once: true,
    });
  });

const lookOfPlayed = async (
  file: Blob,
  isVideo: boolean
): Promise<ChatFileLook> => {
  const media = document.createElement(isVideo ? 'video' : 'audio');
  const url = URL.createObjectURL(file);
  media.muted = true;
  media.preload = isVideo ? 'auto' : 'metadata';
  let isLate = false;
  try {
    return await withinTime(
      (async () => {
        const hasMetadata = when(media, 'loadedmetadata');
        media.src = url;
        await hasMetadata;
        // A recording made in a browser doesn't say how long it is.
        const durationMs = Number.isFinite(media.duration)
          ? Math.round(media.duration * 1000)
          : 0;
        const look: ChatFileLook = durationMs > 0 ? { durationMs } : {};
        // Without a width GO can't read the picture of this video.
        if (!(media instanceof HTMLVideoElement) || !media.videoWidth) {
          return look;
        }
        const isThere = when(media, 'seeked');
        media.currentTime = Math.min(durationMs / 10, PICTURE_AT_MS) / 1000;
        await isThere;
        if (isLate) return look;
        const picture = await createImageBitmap(media);
        return { ...look, ...(await draw(picture, true)) };
      })(),
      () => {
        isLate = true;
      }
    );
  } finally {
    media.removeAttribute('src');
    media.load();
    URL.revokeObjectURL(url);
  }
};

const lookOf = async (file: Blob): Promise<ChatFileLook> => {
  const { type } = file;
  if (type.startsWith('image/')) {
    if (file.size > LARGEST_PICTURE) return {};
    return draw(
      file,
      file.size > LARGEST_WITHOUT_SMALL && !(await isMovingPicture(file))
    );
  }
  return type.startsWith('video/') || type.startsWith('audio/')
    ? lookOfPlayed(file, type.startsWith('video/'))
    : {};
};

let last: Promise<unknown> = Promise.resolve();

/**
 * Makes what a file shows of itself in the chat before it is there: one
 * after the other, as ten at once are too much for a phone. Empty when there
 * is nothing to show, it can't be made, or nobody wants it any more by the
 * time it is its turn.
 */
export function makeChatFileLook(
  file: Blob,
  isWanted: () => boolean = () => true
): Promise<ChatFileLook> {
  const made = last
    .then(() => (isWanted() ? lookOf(file) : {}))
    .catch((): ChatFileLook => ({}));
  last = made;
  return made;
}
