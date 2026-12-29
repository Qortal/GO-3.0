import {
  durationOf,
  filePreviewAddress,
  pictureSizeOf,
  smallFileOf,
} from '../../../../electron/src/reticulum-chat-file-preview';
import { cleanFileName } from '../../../utils/receivedFileName';
import { mediaKindOf } from '../chatMediaGallery';

/** Where a file belongs, and with that who can be asked for it. */
export type ChatFileScope =
  | { type: 'group'; groupId: number }
  | { type: 'direct'; myAddress: string; peerAddress: string };

/** A picture or video that can stand in an album. */
export type AlbumFile = {
  /** The hash of its content. */
  id: string;
  kind: 'image' | 'video';
  /** Empty when it came without one. */
  fileName: string;
  sizeBytes: number;
  width: number | null;
  height: number | null;
  durationMs: number | null;
  /** The address of the tiny picture that stands in the message. */
  previewUrl: string | null;
  /** What the message says about it, passed on to the engine as it is. */
  manifest: Record<string, any>;
  /** The small sharp picture of it, a file of its own. */
  small: Record<string, any> | null;
  scope: ChatFileScope | null;
  /** The message it came with. */
  eventId: string;
  /** Sent as the file it is: fetched only once somebody taps it. */
  isSentAsFile?: boolean;
};

const text = (value: unknown): string =>
  typeof value === 'string' ? value : '';

export const chatFileScopeOf = (
  message: any,
  myAddress: string,
  shownGroupId: unknown
): ChatFileScope | null => {
  if (message.reticulumDirect === true) {
    const peerAddress = text(
      message.sender === myAddress ? message.recipientAddress : message.sender
    );
    return myAddress && peerAddress
      ? { type: 'direct', myAddress, peerAddress }
      : null;
  }
  const groupId = Number(
    message.groupId ?? message.decryptedData?.groupId ?? shownGroupId
  );
  return Number.isInteger(groupId) && groupId > 0
    ? { type: 'group', groupId }
    : null;
};

/**
 * The picture or video of a message that has this one file and nothing else.
 * A picture that was sent as a file stays a file, and an encrypted one is
 * opened by its own message only.
 */
export function albumFileOf(
  message: any,
  { groupId, myAddress }: { groupId?: unknown; myAddress: string }
): AlbumFile | null {
  if (message?.reticulumChat !== true && message?.reticulumDirect !== true) {
    return null;
  }
  const images = Array.isArray(message.images) ? message.images : [];
  const attachments = Array.isArray(message.attachments)
    ? message.attachments
    : [];
  if (images.length + attachments.length !== 1) return null;
  const manifest = images[0] ?? attachments[0];
  if (
    manifest?.reticulumResource !== true ||
    manifest.encrypted === true ||
    !text(manifest.fileHash)
  ) {
    return null;
  }
  const fileName = cleanFileName(text(manifest.fileName));
  const mimeType =
    text(manifest.mimeType) || text(manifest.metadata?.originalMimeType);
  const kind = images.length ? 'image' : mediaKindOf(mimeType, fileName);
  if (kind === null || (kind === 'image' && !images.length)) return null;
  const size = pictureSizeOf(manifest) ?? pictureSizeOf(manifest.metadata);
  return {
    id: manifest.fileHash,
    kind,
    fileName,
    sizeBytes: Math.max(0, Number(manifest.sizeBytes) || 0),
    width: size?.width ?? null,
    height: size?.height ?? null,
    durationMs: durationOf(manifest.metadata),
    previewUrl: filePreviewAddress(manifest.metadata),
    manifest,
    small: smallFileOf(manifest),
    scope: chatFileScopeOf(message, myAddress, groupId),
    eventId: text(message.signature) || text(message.tempSignature),
  };
}
