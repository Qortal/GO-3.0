import i18n from '../i18n/i18n';

/**
 * The engine's stored copy of a photo or file, made when its message is sent.
 * It deletes a copy no message refers to after half an hour, and a message
 * that was not sent refers to nothing.
 */

/** Keeps these copies until the returned function is called. */
export const holdStoredFiles = (
  fileHashes: readonly string[]
): (() => void) => {
  const releases = fileHashes.map((fileHash) =>
    window.reticulumResources?.hold?.(fileHash)
  );
  return () => releases.splice(0).forEach((release) => release?.());
};

/** Whether the copy is still there. Throws when the engine can't tell. */
export const isFileStored = async (fileHash: string): Promise<boolean> => {
  const status = await window.reticulumResources?.getStatus?.(fileHash);
  if (status?.success === false) {
    throw new Error(status.error || i18n.t('group:dm.file_gone'));
  }
  return status?.complete === true;
};

/** Refuses a message whose photo or file is gone: nobody could load it. */
export const requireStoredFiles = async (
  fileHashes: readonly string[]
): Promise<void> => {
  for (const fileHash of fileHashes) {
    if (!(await isFileStored(fileHash))) {
      throw new Error(i18n.t('group:dm.file_gone'));
    }
  }
};
