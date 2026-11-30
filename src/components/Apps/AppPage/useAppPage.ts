import { useCallback, useEffect, useState } from 'react';
import { getBaseApiReact } from '../../../App';
import { normalizeAppService } from './appPageIds';

// The hooks of an app's page. GO has only the listing so far: a page opened
// from a link starts with only a name (AppInfoFromLink.tsx).

const enc = encodeURIComponent;

/**
 * Whether the app's own listing entry is known: 'found' also when the page
 * was opened with it (from a library card); 'missing' when the node answered
 * without it.
 */
export type ListingStatus = 'loading' | 'found' | 'missing' | 'failed';

/**
 * The app's listing as the node has it now: metadata, status, size and the
 * latest signature. A page opened from a link starts with only a name.
 */
export const useAppListing = (app: any) => {
  const [listing, setListing] = useState<any>(app);
  const [status, setStatus] = useState<ListingStatus>(
    app?.metadata ? 'found' : 'loading'
  );
  const [token, setToken] = useState(0);

  useEffect(() => {
    setListing(app);
    setStatus(app?.metadata ? 'found' : 'loading');
  }, [app]);

  // Asked for again when the app is given again (a link to the page on
  // screen), or its status would stay at loading.
  useEffect(() => {
    if (!app?.name) return;
    const controller = new AbortController();
    const service = normalizeAppService(app.service);
    const identifier = app.identifier || 'default';
    // A listing found once stays known while it is asked for again.
    const unlessFound = (next: ListingStatus) =>
      setStatus((previous) => (previous === 'found' ? previous : next));
    unlessFound('loading');
    // mode=ALL: by default Core keeps only one resource per name and service.
    fetch(
      `${getBaseApiReact()}/arbitrary/resources/search?service=${service}` +
        `&name=${enc(app.name)}&exactmatchnames=true&includemetadata=true` +
        `&includestatus=true&mode=ALL&limit=20`,
      { signal: controller.signal }
    )
      .then((response) => {
        if (!response.ok) throw new Error(`search ${response.status}`);
        return response.json();
      })
      .then((list) => {
        if (!Array.isArray(list)) {
          unlessFound('failed');
          return;
        }
        const entry =
          list.find(
            (item) =>
              item?.name?.toLowerCase() === app.name.toLowerCase() &&
              (item.identifier || 'default') === identifier
          ) || null;
        if (!entry) {
          unlessFound('missing');
          return;
        }
        // Core's search cache writes 'default' for the app's own resource;
        // the library opens it without an identifier, and so does the page.
        const { identifier: found, ...rest } = entry;
        setListing((previous: any) => ({
          ...previous,
          ...rest,
          identifier: found && found !== 'default' ? found : undefined,
          service,
          metadata: entry.metadata || previous?.metadata,
          status: entry.status || previous?.status,
        }));
        setStatus('found');
      })
      .catch(() => {
        if (!controller.signal.aborted) unlessFound('failed');
      });
    return () => controller.abort();
  }, [app, token]);

  const reload = useCallback(() => setToken((value) => value + 1), []);
  return { listing, status, reload };
};
