import { useCallback, useMemo, useRef } from 'react';
import { albumsOf } from './albums';

type Row = { message: any; reactions?: object | null };

export type ChatAlbums = {
  /** The other messages of the album that a row draws. */
  albumAt: (index: number) => any[] | undefined;
  /** The row that shows a message: its own, or the one of its album. */
  rowOf: (index: number) => number;
  /** The last row that shows anything. */
  lastRow: number;
};

/** The albums among a chat's rows; see albumsOf. */
export function useChatAlbums(
  rows: Row[],
  myAddress: string,
  isAnswered?: (message: any) => boolean
): ChatAlbums {
  const lastRef = useRef(new Map<number, any[]>());
  return useMemo(() => {
    const messagesAt = new Map<number, any[]>();
    const rowAt = new Map<number, number>();
    albumsOf(rows, myAddress, isAnswered).forEach((others, first) => {
      const messages = others.map((index) => rows[index].message);
      const last = lastRef.current.get(first);
      // The same list again, so that its row needn't be drawn again.
      messagesAt.set(
        first,
        last?.length === messages.length &&
          last.every((message, index) => message === messages[index])
          ? last
          : messages
      );
      others.forEach((index) => rowAt.set(index, first));
    });
    lastRef.current = messagesAt;
    let lastRow = rows.length - 1;
    while (rowAt.has(lastRow)) lastRow -= 1;
    return {
      albumAt: (index) => messagesAt.get(index),
      lastRow,
      rowOf: (index) => rowAt.get(index) ?? index,
    };
  }, [isAnswered, myAddress, rows]);
}

/**
 * Deletes a message with the others of its album, the last one first, so that
 * the album stays one until it is gone.
 */
export function useDeleteWithAlbum(
  onDelete: ((message: any) => unknown) | undefined,
  rows: Row[],
  albums: ChatAlbums
): ((message: any) => Promise<void>) | undefined {
  const latestRef = useRef({ albums, rows });
  latestRef.current = { albums, rows };
  const deleteAll = useCallback(
    async (message: any) => {
      const { albums, rows } = latestRef.current;
      const index = message.signature
        ? rows.findIndex((row) => row.message?.signature === message.signature)
        : -1;
      const others = albums.albumAt(index) ?? [];
      for (const one of [message, ...others].reverse()) await onDelete?.(one);
    },
    [onDelete]
  );
  return onDelete ? deleteAll : undefined;
}
