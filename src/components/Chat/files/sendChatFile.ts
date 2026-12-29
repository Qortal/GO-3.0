import { type TFunction } from 'i18next';
import { type ChatFileLook } from './chatFileLook';

/** A file ready to be handed over: where its content is, and what it is. */
export type ChatFileToSend = {
  /** What a file is called; a picture goes without its name. */
  fileName?: string;
  mimeType: string;
  /** A GIF, whatever it was made into. */
  isGif?: boolean;
  /** Sent as a picture, not as a file. */
  isImage: boolean;
  filePath?: string;
  /** The content of one that has no place on this device. */
  base64?: string;
  width?: number;
  height?: number;
  look?: ChatFileLook;
};

/** The chat a file is sent to. */
export type SendingPlace = {
  namespace: 'reticulum-dm-resource' | 'reticulum-group-resource';
  ownerId: string;
  /** Stands in what the store keeps about each of its files. */
  metadata: Record<string, unknown>;
  /** Stands beside that in the message. */
  entry?: Record<string, unknown>;
};

/** Where the files of a group's chat and of its conversations are sent. */
export const groupSendingPlace = (
  groupId: unknown,
  myAddress: string
): SendingPlace => ({
  metadata: { feature: 'reticulum-chat', groupId },
  namespace: 'reticulum-group-resource',
  ownerId: `${groupId}:${myAddress}`,
});

/** Where the files of a direct message are sent. */
export const directSendingPlace = (
  conversationId: string,
  senderAddress: string,
  recipientAddress: string
): SendingPlace => {
  const people = { conversationId, recipientAddress, senderAddress };
  return {
    entry: { ...people, reticulumDirectResource: true },
    metadata: { ...people, feature: 'reticulum-direct-chat' },
    namespace: 'reticulum-dm-resource',
    ownerId: `dm:${conversationId}:${senderAddress}`,
  };
};

const importSmall = async (
  { base64, height, width }: NonNullable<ChatFileLook['small']>,
  { metadata, namespace, ownerId }: SendingPlace
) => {
  const imported = await window.reticulumResources?.importBase64?.({
    base64,
    encrypted: false,
    fileName: 'preview.webp',
    metadata: { ...metadata, attachmentKind: 'preview', height, width },
    mimeType: 'image/webp',
    namespace,
    ownerId,
  });
  const manifest = imported?.manifest as Record<string, unknown> | undefined;
  return imported?.success && manifest?.fileHash
    ? {
        fileHash: manifest.fileHash,
        height,
        sizeBytes: manifest.sizeBytes,
        width,
      }
    : null;
};

/**
 * What a sent picture is called. Phones and programs write the day and the
 * time into its own name, so that stays here.
 */
const pictureName = (mimeType: string): string => {
  const ending = /^image\/(?:x-)?([a-z0-9]+)/i.exec(mimeType)?.[1];
  return `picture.${ending?.toLowerCase().replace('jpeg', 'jpg') ?? 'webp'}`;
};

/** The system's own words, like "ENOENT: no such file", are for the log. */
export const reasonOf = (error: unknown, t: TFunction): string => {
  const said = error instanceof Error ? error.message : String(error ?? '');
  const code = /\b(E[A-Z]{3,}): /.exec(said)?.[1];
  const isGone =
    code === 'ENOENT' ||
    // What a browser calls a picked file that is gone or changed.
    /^Not(?:Found|Readable)Error$/.test((error as Error | null)?.name ?? '');
  if (code || isGone) {
    console.warn('A chat file could not be handed over:', error);
  }
  if (isGone) return t('group:dm.file_gone');
  return !said || code ? t('group:chat_group.attachment_prepare_failed') : said;
};

/**
 * Hands a file to the store that gives it to the others, with what it shows
 * of itself before it is there. Gives its entry for the message.
 */
export async function importChatFile(
  file: ChatFileToSend,
  place: SendingPlace,
  t: TFunction
): Promise<Record<string, unknown>> {
  if (!file.filePath && !file.base64) {
    throw new Error(
      file.isImage
        ? t('group:chat_group.image_unavailable')
        : t('group:chat_group.attachments_need_local_path')
    );
  }
  const look = file.look ?? {};
  // Only a help to look at: without it the file goes all the same.
  const small = look.small
    ? await importSmall(look.small, place).catch(() => null)
    : null;
  const width = file.width ?? look.width;
  const height = file.height ?? look.height;
  const size = width && height ? { height, width } : {};
  const mimeType =
    file.mimeType || (file.isImage ? 'image/webp' : 'application/octet-stream');
  const content = {
    encrypted: false,
    fileName: file.isImage
      ? pictureName(mimeType)
      : file.fileName || `file-${Date.now()}`,
    metadata: {
      ...place.metadata,
      attachmentKind: file.isImage ? 'image' : 'file',
      originalMimeType: file.isGif ? 'image/gif' : mimeType,
      ...size,
      ...(look.durationMs ? { durationMs: look.durationMs } : {}),
      ...(look.preview ? { preview: look.preview } : {}),
      ...(small ? { small } : {}),
    },
    mimeType,
    namespace: place.namespace,
    ownerId: place.ownerId,
  };
  let imported: { success?: boolean; manifest?: unknown; error?: string };
  try {
    imported = file.filePath
      ? await window.reticulumResources?.importFilePath?.({
          ...content,
          filePath: file.filePath,
        })
      : await window.reticulumResources?.importBase64?.({
          ...content,
          base64: file.base64,
        });
  } catch (error) {
    throw new Error(reasonOf(error, t));
  }
  if (!imported?.success || !imported.manifest) {
    throw new Error(reasonOf(imported?.error, t));
  }
  return {
    ...(imported.manifest as Record<string, unknown>),
    ...size,
    ...place.entry,
    reticulumResource: true,
    timestamp: Date.now(),
  };
}
