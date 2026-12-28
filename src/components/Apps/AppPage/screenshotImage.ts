import { SHOT_LIMITS } from './appPageData';

/**
 * Pictures for an app's page are re-encoded here: WebP (JPEG where the browser
 * can't make WebP), at most SHOT_LIMITS.maxSide on the longest side. Drawing
 * them on a canvas also drops everything but the pixels (camera data,
 * location, names).
 */

export interface EncodedImage {
  blob: Blob;
  width: number;
  height: number;
}

/** A part of a picture, as shares (0 to 1) of its width and height. */
export interface CropArea {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The part in whole pixels, inside the picture and never empty. */
export const cropInPixels = (
  crop: CropArea | null | undefined,
  width: number,
  height: number
) => {
  const within = (value: number, max: number) =>
    Math.min(max, Math.max(0, Math.round(value)));
  const x = within((crop?.x ?? 0) * width, width - 1);
  const y = within((crop?.y ?? 0) * height, height - 1);
  return {
    x,
    y,
    width: Math.max(1, within((crop?.width ?? 1) * width, width - x)),
    height: Math.max(1, within((crop?.height ?? 1) * height, height - y)),
  };
};

export const fitInside = (width: number, height: number, maxSide: number) => {
  const scale = Math.min(1, maxSide / Math.max(width, height, 1));
  return {
    width: Math.max(1, Math.round(width * scale)),
    height: Math.max(1, Math.round(height * scale)),
  };
};

const canvasToBlob = (
  canvas: HTMLCanvasElement,
  type: string,
  quality: number
): Promise<Blob> =>
  new Promise((resolve, reject) => {
    canvas.toBlob(
      (blob) => (blob ? resolve(blob) : reject(new Error('IMAGE_ENCODE'))),
      type,
      quality
    );
  });

const loadBitmap = async (source: Blob): Promise<ImageBitmap> => {
  try {
    return await createImageBitmap(source);
  } catch {
    throw new Error('IMAGE_UNREADABLE');
  }
};

/**
 * A screenshot, or a part of it, as WebP that fits SHOT_LIMITS.maxSide. Safari
 * can't make WebP and hands back a PNG, many times larger: a JPEG then.
 */
export const encodeScreenshot = async (
  source: Blob,
  {
    crop = null,
    maxSide = SHOT_LIMITS.maxSide,
    quality = 0.86,
  }: { crop?: CropArea | null; maxSide?: number; quality?: number } = {}
): Promise<EncodedImage> => {
  const bitmap = await loadBitmap(source);
  try {
    const part = cropInPixels(crop, bitmap.width, bitmap.height);
    const { width, height } = fitInside(part.width, part.height, maxSide);
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const context = canvas.getContext('2d');
    if (!context) throw new Error('IMAGE_ENCODE');
    context.imageSmoothingQuality = 'high';
    context.drawImage(
      bitmap,
      part.x,
      part.y,
      part.width,
      part.height,
      0,
      0,
      width,
      height
    );
    let blob = await canvasToBlob(canvas, 'image/webp', quality);
    if (blob.type !== 'image/webp') {
      // JPEG has no transparency; without this it would turn black.
      context.globalCompositeOperation = 'destination-over';
      context.fillStyle = 'white';
      context.fillRect(0, 0, width, height);
      blob = await canvasToBlob(canvas, 'image/jpeg', quality);
    }
    return { blob, width, height };
  } finally {
    bitmap.close?.();
  }
};

/** An app icon: the middle square of the picture, `size` pixels, WebP. */
export const encodeSquareIcon = async (
  source: Blob,
  size = 256
): Promise<Blob> => {
  const bitmap = await loadBitmap(source);
  const side = Math.min(bitmap.width, bitmap.height);
  const canvas = document.createElement('canvas');
  const target = Math.min(size, side);
  canvas.width = target;
  canvas.height = target;
  const context = canvas.getContext('2d');
  if (!context) throw new Error('IMAGE_ENCODE');
  context.imageSmoothingQuality = 'high';
  context.drawImage(
    bitmap,
    (bitmap.width - side) / 2,
    (bitmap.height - side) / 2,
    side,
    side,
    0,
    0,
    target,
    target
  );
  bitmap.close?.();
  return canvasToBlob(canvas, 'image/webp', 0.9);
};

export const MAX_IMAGE_FILE_BYTES = 15 * 1024 * 1024;
