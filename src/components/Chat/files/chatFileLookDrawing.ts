import { filePreviewFromWebp } from '../../../../electron/src/reticulum-chat-file-preview';

/** What a file shows of itself before it is here, made by who sends it. */
export type ChatFileLook = {
  width?: number;
  height?: number;
  /** Of a video or sound. */
  durationMs?: number;
  /** The tiny picture that stands in the message. */
  preview?: string;
  /** The small sharp picture, in base64: a file of its own. */
  small?: { base64: string; width: number; height: number };
};

const PREVIEW_SIDE = 32;
const PREVIEW_QUALITY = 0.4;
const SMALL_SIDE = 640;
const SMALL_QUALITY = 0.6;

export function sizeWithin(
  width: number,
  height: number,
  longest: number
): { width: number; height: number } {
  const scale = Math.min(1, longest / Math.max(width, height));
  return {
    height: Math.max(1, Math.round(height * scale)),
    width: Math.max(1, Math.round(width * scale)),
  };
}

const drawn = (
  picture: CanvasImageSource,
  size: { width: number; height: number },
  ground?: string
): OffscreenCanvas => {
  const canvas = new OffscreenCanvas(size.width, size.height);
  const context = canvas.getContext('2d');
  if (!context) throw new Error('No canvas to draw on');
  if (ground) {
    context.fillStyle = ground;
    context.fillRect(0, 0, size.width, size.height);
  }
  context.imageSmoothingQuality = 'high';
  context.drawImage(picture, 0, 0, size.width, size.height);
  return canvas;
};

const webpOf = async (
  canvas: OffscreenCanvas,
  quality: number
): Promise<Uint8Array> =>
  new Uint8Array(
    await (
      await canvas.convertToBlob({ quality, type: 'image/webp' })
    ).arrayBuffer()
  );

export const toBase64 = (bytes: Uint8Array): string => {
  let binary = '';
  for (let at = 0; at < bytes.length; at += 0x8000) {
    binary += String.fromCharCode(...bytes.subarray(at, at + 0x8000));
  }
  return btoa(binary);
};

/** Draws the tiny and, when wanted, the small picture of a picture. */
export async function drawChatFileLook(
  picture: ImageBitmap,
  withSmall: boolean
): Promise<ChatFileLook> {
  const { height, width } = picture;
  const smallSize = sizeWithin(width, height, SMALL_SIDE);
  const small = drawn(picture, smallSize);
  // On a middle grey: where a picture is clear, it would turn black.
  const tiny = drawn(small, sizeWithin(width, height, PREVIEW_SIDE), '#808080');
  const preview = filePreviewFromWebp(await webpOf(tiny, PREVIEW_QUALITY));
  return {
    height,
    width,
    ...(preview ? { preview } : {}),
    ...(withSmall
      ? {
          small: {
            base64: toBase64(await webpOf(small, SMALL_QUALITY)),
            ...smallSize,
          },
        }
      : {}),
  };
}
