import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useAtomValue } from 'jotai';
import { getBaseApiReact } from '../../../App';
import { sortablePinnedAppsAtom } from '../../../atoms/global';
import { isPinOfPrivateApp } from '../../../hooks/privatePinnedApps';
import {
  isBrokenPinnedApp,
  type PinnedApp,
} from '../../../utils/pinnedAppsSettings';
import {
  buildMyPrivateAppsSearchUrl,
  type PrivateAppTarget,
  type PublishedPrivateApp,
  toPublishedPrivateApps,
} from '../privateAppMetadata';

/** How long the node may take to answer: then it counts as unreachable. */
export const MY_PRIVATE_APPS_TIMEOUT_MS = 20_000;

export type MyPrivateApp = PublishedPrivateApp & {
  /** From its pin; the rest of the world only sees the identifier. */
  appName: string;
  logo: string | null;
  /** Under one of the account's names: a new version can be published. */
  isMine: boolean;
};

const pinTarget = (pin: PinnedApp): PrivateAppTarget => ({
  groupId: Number(pin.privateAppProperties?.groupId),
  identifier: pin.privateAppProperties?.identifier ?? '',
  name: pin.privateAppProperties?.name ?? '',
  service: pin.privateAppProperties?.service ?? '',
});

/**
 * The account's private apps: those the node lists, with the name and logo
 * their pins show, and then the pinned ones it doesn't list. Those were
 * published before the listing existed, or a moment ago.
 */
export const withPinnedPrivateApps = (
  published: PublishedPrivateApp[],
  pins: PinnedApp[] | null | undefined,
  names: string[]
): MyPrivateApp[] => {
  const ownNames = new Set(names.map((name) => name.toLowerCase()));
  const privatePins = (pins ?? []).filter(
    (pin) => pin?.isPrivate && !isBrokenPinnedApp(pin)
  );
  const listed = published.map((app) => {
    const pin = privatePins.find((entry) => isPinOfPrivateApp(entry, app));
    return {
      ...app,
      appName: pin?.privateAppProperties?.appName ?? '',
      isMine: ownNames.has(app.name.toLowerCase()),
      logo: pin?.privateAppProperties?.logo ?? null,
    };
  });
  const unlisted = privatePins.flatMap((pin) => {
    const target = pinTarget(pin);
    const isListed = published.some((app) => isPinOfPrivateApp(pin, app));
    if (isListed || !names.includes(target.name) || !(target.groupId > 0)) {
      return [];
    }
    return [
      {
        ...target,
        appName: pin.privateAppProperties?.appName ?? '',
        isMine: true,
        logo: pin.privateAppProperties?.logo ?? null,
        timestamp: null,
      },
    ];
  });
  return [...listed, ...unlisted];
};

const getJson = async (url: string, signal: AbortSignal): Promise<unknown> => {
  const response = await fetch(url, { signal });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.json();
};

export type LoadStatus = 'loading' | 'ready' | 'failed';

/**
 * The account's Qortal names and the private apps published under them. Read
 * again each time the window comes up and after a publish; what was read
 * before stays meanwhile, and after a failure.
 */
export const useMyPrivateApps = (address: string, isShown: boolean) => {
  const pins = useAtomValue(sortablePinnedAppsAtom) as unknown as PinnedApp[];
  const [names, setNames] = useState<string[]>([]);
  const [published, setPublished] = useState<PublishedPrivateApp[]>([]);
  const [namesStatus, setNamesStatus] = useState<LoadStatus>('loading');
  const [status, setStatus] = useState<LoadStatus>('loading');
  const requestRef = useRef<AbortController | null>(null);

  const load = useCallback(async (): Promise<boolean> => {
    requestRef.current?.abort();
    const request = new AbortController();
    requestRef.current = request;
    const timer = setTimeout(() => request.abort(), MY_PRIVATE_APPS_TIMEOUT_MS);
    // A newer read took over, or the window went away for good.
    const isCurrent = () => requestRef.current === request;
    setStatus('loading');
    setNamesStatus('loading');
    let hasNames = false;
    try {
      const answer = address
        ? await getJson(
            `${getBaseApiReact()}/names/address/${address}?limit=0`,
            request.signal
          )
        : [];
      if (!Array.isArray(answer)) throw new Error('names: not a list');
      const ownNames = answer
        .map((item) => item?.name)
        .filter((name) => typeof name === 'string' && !!name);
      if (!isCurrent()) return false;
      hasNames = true;
      setNames(ownNames);
      setNamesStatus('ready');
      const apps = ownNames.length
        ? toPublishedPrivateApps(
            (await getJson(
              buildMyPrivateAppsSearchUrl(getBaseApiReact(), ownNames),
              request.signal
            )) as never
          )
        : [];
      if (!isCurrent()) return false;
      setPublished(apps);
      setStatus('ready');
      return true;
    } catch (error) {
      if (!isCurrent()) return false;
      console.error(error);
      if (!hasNames) setNamesStatus('failed');
      setStatus('failed');
      return false;
    } finally {
      clearTimeout(timer);
    }
  }, [address]);

  useEffect(() => {
    if (isShown) void load();
  }, [isShown, load]);
  useEffect(
    () => () => {
      const request = requestRef.current;
      requestRef.current = null;
      request?.abort();
    },
    []
  );

  const apps = useMemo(
    () => withPinnedPrivateApps(published, pins, names),
    [names, pins, published]
  );

  return { apps, names, namesStatus, reload: load, status };
};
