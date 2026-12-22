import { useEffect, useState } from 'react';
import { getBaseApiReact } from '../../utils/globalApi';
import { primaryName } from './groupAccessCore';

/**
 * Members named in a group key's notes: their primary names, read from Core
 * for each address, and their pictures.
 */

// Names Core gave, kept for the session (public data). A failed read isn't
// kept: it is asked again next time.
const knownNames = new Map<string, string>();

/** The primary names of `addresses` ('' for none), filled in as they come. */
export function useMemberNames(addresses: string[]): Record<string, string> {
  const key = addresses.join(',');
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    const list = key ? key.split(',') : [];
    let alive = true;
    const fromCache = () =>
      Object.fromEntries(
        list
          .filter((address) => knownNames.has(address))
          .map((address) => [address, knownNames.get(address) as string])
      );
    setNames(fromCache());
    const missing = list.filter((address) => !knownNames.has(address));
    if (missing.length === 0) return;
    void Promise.all(
      missing.map(async (address) => {
        const name = await primaryName(address);
        if (name !== null) knownNames.set(address, name);
      })
    ).then(() => {
      if (alive) setNames(fromCache());
    });
    return () => {
      alive = false;
    };
  }, [key]);
  return names;
}

/** A member's picture: the avatar published under their name. */
export const memberAvatarUrl = (name: string) =>
  `${getBaseApiReact()}/arbitrary/THUMBNAIL/${encodeURIComponent(
    name
  )}/qortal_avatar?async=true`;
