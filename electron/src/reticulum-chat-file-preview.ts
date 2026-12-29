/**
 * What a chat file's entry says about how it looks, before the file itself is
 * here. Read on both sides: by the page, to draw it, and by the main process,
 * to keep the small picture as long as its file and give it to the same
 * people. It comes from somebody else, so each part is checked.
 */

/** Longest base64 text of the tiny picture that stands in the message. */
export const LONGEST_FILE_PREVIEW = 1000;
/** The tiny picture's longest side at the most. */
export const LARGEST_FILE_PREVIEW_SIDE = 64;
/** More than a small picture of 640 pixels ever has. */
export const LARGEST_SMALL_PICTURE_BYTES = 500_000;
const LARGEST_SMALL_PICTURE_SIDE = 2000;
const LARGEST_SIDE = 20_000;
const LONGEST_DURATION_MS = 7 * 24 * 60 * 60 * 1000;

type FileEntry = {
  fileHash: string;
  metadata?: Record<string, unknown>;
};

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

const wholeNumber = (value: unknown, largest: number): number | null =>
  typeof value === 'number' &&
  Number.isInteger(value) &&
  value >= 1 &&
  value <= largest
    ? value
    : null;

/** Width and height of a file's picture, when both make sense. */
export function pictureSizeOf(
  metadata: unknown
): { width: number; height: number } | null {
  const width = wholeNumber(record(metadata)?.width, LARGEST_SIDE);
  const height = wholeNumber(record(metadata)?.height, LARGEST_SIDE);
  return width && height ? { width, height } : null;
}

/** How long a video or sound is, in milliseconds. */
export function durationOf(metadata: unknown): number | null {
  return wholeNumber(record(metadata)?.durationMs, LONGEST_DURATION_MS);
}

/**
 * The small picture of a picture, a video or a PDF's first page: a file of
 * its own, described like the file it belongs to, so that it stands in the
 * same chat.
 */
export function smallFileOf<T extends FileEntry>(entry: T): T | null {
  const metadata = record(entry.metadata);
  const small = record(metadata?.small);
  if (!metadata || !small) return null;
  const fileHash =
    typeof small.fileHash === 'string' ? small.fileHash.toLowerCase() : '';
  const sizeBytes = wholeNumber(small.sizeBytes, LARGEST_SMALL_PICTURE_BYTES);
  const width = wholeNumber(small.width, LARGEST_SMALL_PICTURE_SIDE);
  const height = wholeNumber(small.height, LARGEST_SMALL_PICTURE_SIDE);
  if (
    !/^[0-9a-f]{64}$/.test(fileHash) ||
    fileHash === entry.fileHash.toLowerCase() ||
    !sizeBytes ||
    !width ||
    !height
  ) {
    return null;
  }
  const {
    durationMs: _durationMs,
    originalMimeType: _originalMimeType,
    pages: _pages,
    preview: _preview,
    small: _small,
    ...where
  } = metadata;
  return {
    ...entry,
    encrypted: false,
    fileHash,
    fileName: 'preview.webp',
    metadata: { ...where, attachmentKind: 'preview', height, width },
    mimeType: 'image/webp',
    sizeBytes,
    thumbnail: undefined,
  };
}

const BASE64 =
  /^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/;

/**
 * The tiny picture that stands in the message, as the address of a WebP
 * picture. Only the picture data itself is sent; its frame is put around it
 * here, so nothing else can come with it.
 */
export function filePreviewAddress(metadata: unknown): string | null {
  const preview = record(metadata)?.preview;
  if (
    typeof preview !== 'string' ||
    preview.length < 16 ||
    preview.length > LONGEST_FILE_PREVIEW ||
    !BASE64.test(preview)
  ) {
    return null;
  }
  const data = Uint8Array.from(atob(preview), (char) => char.charCodeAt(0));
  // The start of a key frame: three bytes of flags, the start code 9D 01 2A,
  // then width and height with 14 bits each.
  if (
    data.length < 10 ||
    (data[0] & 1) !== 0 ||
    data[3] !== 0x9d ||
    data[4] !== 0x01 ||
    data[5] !== 0x2a
  ) {
    return null;
  }
  const width = (data[6] | (data[7] << 8)) & 0x3fff;
  const height = (data[8] | (data[9] << 8)) & 0x3fff;
  if (
    !width ||
    !height ||
    width > LARGEST_FILE_PREVIEW_SIDE ||
    height > LARGEST_FILE_PREVIEW_SIDE
  ) {
    return null;
  }
  const paddedLength = data.length + (data.length % 2);
  const webp = new Uint8Array(20 + paddedLength);
  const view = new DataView(webp.buffer);
  const tag = (text: string, at: number) =>
    [...text].forEach((char, index) => {
      webp[at + index] = char.charCodeAt(0);
    });
  tag('RIFF', 0);
  view.setUint32(4, webp.length - 8, true);
  tag('WEBPVP8 ', 8);
  view.setUint32(16, data.length, true);
  webp.set(data, 20);
  return `data:image/webp;base64,${btoa(String.fromCharCode(...webp))}`;
}

/** The picture data of a WebP file, as it goes into a message, or null. */
export function filePreviewFromWebp(webp: Uint8Array): string | null {
  const view = new DataView(webp.buffer, webp.byteOffset, webp.byteLength);
  const tagAt = (at: number) =>
    String.fromCharCode(...webp.subarray(at, at + 4));
  if (webp.length < 20 || tagAt(0) !== 'RIFF' || tagAt(8) !== 'WEBP') {
    return null;
  }
  for (let at = 12; at + 8 <= webp.length; ) {
    const length = view.getUint32(at + 4, true);
    if (tagAt(at) === 'VP8 ') {
      const data = webp.subarray(at + 8, at + 8 + length);
      const preview = btoa(String.fromCharCode(...data));
      return filePreviewAddress({ preview }) ? preview : null;
    }
    at += 8 + length + (length % 2);
  }
  return null;
}
