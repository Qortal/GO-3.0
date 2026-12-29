/**
 * What a chat file's entry says about how it looks, before the file itself is
 * here. It comes from somebody else, so each part is checked.
 */

/** Longest base64 text of the tiny picture that stands in the message. */
export const LONGEST_FILE_PREVIEW = 1000;
/** The tiny picture's longest side at the most. */
export const LARGEST_FILE_PREVIEW_SIDE = 64;

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;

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
