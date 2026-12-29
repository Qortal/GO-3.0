import { useCallback, useMemo, useRef, useState } from 'react';
import { albumsOf } from './albums';

const NONE: any[] = [];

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
 * the album stays one until it is gone. For an album it asks first.
 */
export function useDeleteWithAlbum(
  onDelete: ((message: any) => unknown) | undefined,
  rows: Row[],
  albums: ChatAlbums
) {
  const latestRef = useRef({ albums, onDelete, rows });
  latestRef.current = { albums, onDelete, rows };
  // Those the question is about, and no picture that joins them meanwhile.
  const [asked, setAsked] = useState<any[]>(NONE);
  const askedRef = useRef(NONE);

  const ask = useCallback((messages: any[]) => {
    askedRef.current = messages;
    setAsked(messages);
  }, []);
  const deleteWithAlbum = useCallback(
    (message: any) => {
      const { albums, onDelete, rows } = latestRef.current;
      const index = message.signature
        ? rows.findIndex((row) => row.message?.signature === message.signature)
        : -1;
      const others = albums.albumAt(index) ?? [];
      if (others.length > 0) ask([message, ...others]);
      else void onDelete?.(message);
    },
    [ask]
  );
  const answer = useCallback(
    async (isYes: boolean) => {
      const messages = askedRef.current;
      ask(NONE);
      if (!isYes) return;
      // The one of this chat, also when another is opened meanwhile.
      const { onDelete } = latestRef.current;
      for (const one of [...messages].reverse()) await onDelete?.(one);
    },
    [ask]
  );

  return {
    answer,
    deleteWithAlbum: onDelete ? deleteWithAlbum : undefined,
    /** How many the question is about, 0 while nothing is asked. */
    numberAsked: asked.length,
  };
}
