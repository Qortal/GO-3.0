/** What the upload in parts reads from: a file, or base64 text seen as one. */
type PartSource = {
  size: number;
  slice: (start: number, end: number) => Blob;
};

/** Whether base64 text starts like a zip: "PK", then the bytes 3 and 4. */
export const isBase64Zip = (data: string): boolean => /^\s*UEsDB/.test(data);

/**
 * Base64 text (anything GO encrypts, a zip from a Q-App) as a file of the
 * bytes it stands for, to send in parts. One part is decoded at a time, so
 * the bytes are never in memory a second time as a whole. Each part must
 * start on a multiple of 3 bytes (4 characters), as QDN_PUBLISH_CHUNK_BYTES
 * makes sure.
 *
 * Null when the text is not proper base64: that is known before the first
 * part goes out.
 */
export function base64PartSource(data: string): PartSource | null {
  const text = /\s/.test(data) ? data.replace(/\s+/g, '') : data;
  if (text.length % 4 !== 0 || !/^[A-Za-z0-9+/]+={0,2}$/.test(text)) {
    return null;
  }
  const padding = text.endsWith('==') ? 2 : text.endsWith('=') ? 1 : 0;
  return {
    size: (text.length / 4) * 3 - padding,
    slice: (start, end) => {
      const binary = atob(text.slice((start / 3) * 4, Math.ceil(end / 3) * 4));
      const bytes = new Uint8Array(binary.length);
      for (let i = 0; i < binary.length; i += 1) {
        bytes[i] = binary.charCodeAt(i);
      }
      return new Blob([bytes]);
    },
  };
}
