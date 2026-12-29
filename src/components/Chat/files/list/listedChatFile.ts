import {
  durationOf,
  filePreviewAddress,
  pictureSizeOf,
  smallFileOf,
} from '../../../../../electron/src/reticulum-chat-file-preview';
import { cleanFileName } from '../../../../utils/receivedFileName';
import { isLibraryGifImage } from '../../gifs/libraryGifs';
import { classifyFilePreview } from '../../reticulumFilePreview';
import { type AlbumFile, chatFileScopeOf } from '../albumFile';

/** A file of a message, as the list of a chat's files handles it. */
export type ListedChatFile = Omit<AlbumFile, 'kind'> & {
  kind: 'image' | 'video' | 'sound' | 'file';
  isGif: boolean;
  /** A GIF out of the library; it isn't passed on between members. */
  libraryGif: { identifier: string; name: string } | null;
  /** Closed with a key: only its own message opens it. */
  isSealed: boolean;
  mimeType: string;
};

const KINDS: Record<string, ListedChatFile['kind']> = {
  audio: 'sound',
  image: 'image',
  video: 'video',
};

const text = (value: unknown): string =>
  typeof value === 'string' ? value : '';

const isObject = (value: unknown): value is Record<string, any> =>
  Boolean(value) && typeof value === 'object';

/** All files of a message, its pictures first. */
export function listedChatFilesOf(
  message: Record<string, any>,
  myAddress: string
): ListedChatFile[] {
  const images: unknown[] = Array.isArray(message.images) ? message.images : [];
  const attachments: unknown[] = Array.isArray(message.attachments)
    ? message.attachments
    : [];
  const scope = chatFileScopeOf(message, myAddress, undefined);
  const eventId = text(message.signature);
  return [...images, ...attachments].flatMap(
    (manifest, index): ListedChatFile[] => {
      if (!isObject(manifest)) return [];
      const isPicture = index < images.length;
      const base = { eventId, manifest, scope };
      if (isPicture && isLibraryGifImage(manifest as never)) {
        const { identifier, name } = manifest;
        return [
          {
            ...base,
            durationMs: null,
            fileName: '',
            height: null,
            id: `gif:${name}/${identifier}`,
            isGif: true,
            isSealed: false,
            kind: 'image',
            libraryGif: { identifier: String(identifier), name: String(name) },
            mimeType: 'image/gif',
            previewUrl: null,
            sizeBytes: 0,
            small: null,
            width: null,
          },
        ];
      }
      if (manifest.reticulumResource !== true || !text(manifest.fileHash)) {
        return [];
      }
      const fileName = cleanFileName(text(manifest.fileName));
      const mimeType =
        text(manifest.mimeType) || text(manifest.metadata?.originalMimeType);
      const isSealed = manifest.encrypted === true;
      const size = pictureSizeOf(manifest) ?? pictureSizeOf(manifest.metadata);
      const kind = isSealed
        ? 'file'
        : isPicture
          ? 'image'
          : (KINDS[classifyFilePreview({ fileName, mimeType })] ?? 'file');
      return [
        {
          ...base,
          durationMs: durationOf(manifest.metadata),
          // Every picture that is sent as one is called the same.
          fileName:
            isPicture && /^picture\.[a-z0-9]{2,5}$/.test(fileName)
              ? ''
              : fileName,
          height: size?.height ?? null,
          id: manifest.fileHash,
          isGif:
            kind === 'image' &&
            /^image\/gif\b/i.test(
              text(manifest.metadata?.originalMimeType) || mimeType
            ),
          isSealed,
          isSentAsFile: !isPicture,
          kind,
          libraryGif: null,
          mimeType,
          previewUrl: filePreviewAddress(manifest.metadata),
          sizeBytes: Math.max(0, Number(manifest.sizeBytes) || 0),
          small: isSealed ? null : smallFileOf(manifest as never),
          width: size?.width ?? null,
        },
      ];
    }
  );
}
