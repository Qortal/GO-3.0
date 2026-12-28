import { useCallback, useEffect, useMemo, useState } from 'react';
import { filterAndSortApps } from '../../../atoms/appsAtoms';
import { officialAppList } from '../../Apps/config/officialApps';

/** Long enough that the list is not worked out anew for every letter. */
const SETTLE_MS = 160;

export type FilteredPage = 'official' | 'community';

/** The page an app is on; null for the website of an official app's name. */
const pageOf = (app: any): FilteredPage | null => {
  if (!officialAppList.includes(String(app?.name ?? '').toLowerCase())) {
    return 'community';
  }
  return app?.service === 'APP' ? 'official' : null;
};

/** Apps with `search` in their name or title before those that mention it. */
export function namedFirst<T>(apps: T[], search: string): T[] {
  const q = search.trim().toLowerCase();
  if (!q) return apps;
  const isNamed = (app: any) =>
    [app?.name, app?.metadata?.title].some((text) =>
      String(text ?? '')
        .toLowerCase()
        .includes(q)
    );
  return [...apps.filter(isNamed), ...apps.filter((app) => !isNamed(app))];
}

/**
 * GO: what is typed in the search at the bottom of the Official and Community
 * pages. It narrows the page's own list, where it stands. `applied` follows
 * `typed` a moment later. `elsewhere`: how many apps of the other page match,
 * for a page that has none.
 */
export function usePageFilter(page: FilteredPage | null, apps: any[]) {
  const [typed, setTyped] = useState('');
  const [settled, setSettled] = useState('');
  useEffect(() => {
    // Cleared: the whole list is back at once.
    if (!typed.trim()) {
      setSettled('');
      return;
    }
    const timer = setTimeout(() => setSettled(typed.trim()), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [typed]);
  const clear = useCallback(() => {
    setTyped('');
    setSettled('');
  }, []);

  const applied = page ? settled : '';
  const elsewhere = useMemo(() => {
    if (!applied) return 0;
    const other = page === 'official' ? 'community' : 'official';
    return filterAndSortApps(
      apps.filter((app) => pageOf(app) === other),
      { sort: undefined, category: 'all', status: 'all', search: applied }
    ).length;
  }, [applied, apps, page]);

  return { typed, setTyped, applied, elsewhere, clear };
}
