import { useEffect, useMemo, useRef, useState } from 'react';
import {
  followListedFiles,
  type ListedFilesState,
  type ListedReading,
  NO_LISTED_FILES,
} from './followListedFiles';
import { type ListedBase, type ListedPlace } from './listedFileItems';

/** How often what has expired is taken out. */
const EXPIRY_EVERY_MS = 30_000;

/**
 * The files and links of a chat, kept current while something shows them.
 * `readerKey`: who reads, and with which rights; another one reads anew.
 * `reading` stays the same object.
 */
export function useListedFiles<Item extends ListedBase>(
  reading: ListedReading<Item>,
  place: ListedPlace,
  myAddress: string,
  readerKey = ''
) {
  const placeKey = JSON.stringify([place, myAddress, readerKey]);
  const [read, setRead] = useState<{
    key: string;
    state: ListedFilesState<Item>;
  }>({ key: '', state: NO_LISTED_FILES });
  const [now, setNow] = useState(() => Date.now());
  const followedRef = useRef<ReturnType<typeof followListedFiles> | null>(null);

  useEffect(() => {
    const [ofPlace, ofReader] = JSON.parse(placeKey) as [ListedPlace, string];
    const followed = followListedFiles(
      ofPlace,
      ofReader,
      (state) => setRead({ key: placeKey, state }),
      reading
    );
    followedRef.current = followed;
    return () => {
      followedRef.current = null;
      followed.stop();
    };
  }, [placeKey, reading]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), EXPIRY_EVERY_MS);
    return () => clearInterval(timer);
  }, []);

  // Never those of another chat, also not for one moment.
  const state: ListedFilesState<Item> =
    read.key === placeKey ? read.state : NO_LISTED_FILES;
  const items = useMemo(
    () =>
      state.items.some(({ expiresAt }) => expiresAt && expiresAt <= now)
        ? state.items.filter(({ expiresAt }) => !expiresAt || expiresAt > now)
        : state.items,
    [now, state.items]
  );
  const actions = useMemo(
    () => ({
      lookFurtherBack: () => void followedRef.current?.lookFurtherBack(),
      retry: () => followedRef.current?.retry(),
    }),
    []
  );
  return { ...state, ...actions, items };
}
