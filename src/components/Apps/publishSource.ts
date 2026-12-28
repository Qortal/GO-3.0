import { blobBytes } from './AppPage/blobBytes';

/** The zip to publish, as picked from the phone. */
export type PublishSource = {
  file: File;
  /** The zip's name, for display. */
  name: string;
};

export type PublishSourceProblem = 'too_large' | 'not_zip' | 'unreadable';

export const sourceFromFile = (file: File): PublishSource => ({
  file,
  name: file.name,
});

/**
 * What is wrong with a picked file, or null. Phones' file pickers offer more
 * than they are asked for and name types as they like, so a zip is told by
 * its first bytes: a file header ("PK\3\4") or an empty zip's end ("PK\5\6").
 */
export const publishFileProblem = async (
  file: File,
  maxSize: number
): Promise<PublishSourceProblem | null> => {
  if (file.size > maxSize) return 'too_large';
  let head: Uint8Array;
  try {
    head = await blobBytes(file.slice(0, 4));
  } catch {
    // Moved, deleted, or a cloud file that didn't come down.
    return 'unreadable';
  }
  const [first, second, third, fourth] = head;
  const isZip =
    first === 0x50 &&
    second === 0x4b &&
    ((third === 3 && fourth === 4) || (third === 5 && fourth === 6));
  return isZip ? null : 'not_zip';
};
