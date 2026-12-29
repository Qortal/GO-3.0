import {
  type Dispatch,
  type RefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useRef,
} from 'react';
import { releaseWaitingFiles, type WaitingChatFile } from './waitingFiles';

/**
 * Editing a sent message borrows the composer. The files that waited there
 * are for the message that was being written, so they are set aside, and are
 * back once the edit has ended.
 */
export function useFilesHeldForEdit(
  isEditing: boolean,
  filesRef: RefObject<WaitingChatFile[]>,
  setFiles: Dispatch<SetStateAction<WaitingChatFile[]>>
) {
  const heldRef = useRef<WaitingChatFile[] | null>(null);

  /** An edit begins; one picked for an edit before it goes. */
  const holdFiles = useCallback(() => {
    if (heldRef.current) releaseWaitingFiles(filesRef.current);
    else heldRef.current = filesRef.current;
    filesRef.current = [];
    setFiles([]);
  }, [filesRef, setFiles]);

  /** The files of the message being written, when its chat is left. */
  const takeWrittenFiles = useCallback((): WaitingChatFile[] => {
    const held = heldRef.current;
    if (!held) return filesRef.current;
    heldRef.current = null;
    releaseWaitingFiles(filesRef.current);
    return held;
  }, [filesRef]);

  /** These have gone: none of them waits any more, set aside or not. */
  const dropFiles = useCallback(
    (gone: readonly WaitingChatFile[]) => {
      const isLeft = (file: WaitingChatFile) => !gone.includes(file);
      heldRef.current = heldRef.current?.filter(isLeft) ?? null;
      setFiles((files) => files.filter(isLeft));
    },
    [setFiles]
  );

  useEffect(() => {
    const held = heldRef.current;
    if (isEditing || !held) return;
    heldRef.current = null;
    if (held.length) setFiles((picked) => [...held, ...picked]);
  }, [isEditing, setFiles]);

  return { dropFiles, holdFiles, takeWrittenFiles };
}
