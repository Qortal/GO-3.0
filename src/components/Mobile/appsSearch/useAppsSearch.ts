import { useEffect, useMemo, useRef } from 'react';
import { useAtom, useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import {
  appOpenCountsAtom,
  availableQappsAtom,
} from '../../../atoms/appsAtoms';
import { getBaseApiReact } from '../../../utils/globalApi';
import { namesOwnResources } from '../../Apps/libraryResources';
import {
  buildAppsSearchSuggestions,
  type AppsSearchSuggestion,
  type NamedTab,
} from '../appsDashboardSearch';
import { shellOfBookmark, shellOfPin } from '../goLauncher/goLauncherOps';
import { useGoLauncher } from '../goLauncher/useGoLauncher';
import {
  emptyOrganization,
  getOpenTabDisplayTitle,
} from '../mobileTabOrganization';
import { mobileTabOrganizationStateAtom } from '../mobileTabOrganizationStore';
import { useOpenAppTabs } from '../openAppTabCount';

const NO_OVERRIDES = emptyOrganization().tabOverrides;

/**
 * The search can open before the Apps library has filled the catalog. Fetch
 * it once so queries like "QWB" can match published apps.
 */
function useCatalog(): any[] {
  const [availableQapps, setAvailableQapps] = useAtom(availableQappsAtom);
  const fetchStartedRef = useRef(false);

  useEffect(() => {
    if (availableQapps.length > 0 || fetchStartedRef.current) return;
    fetchStartedRef.current = true;
    const controller = new AbortController();
    void (async () => {
      try {
        const base = getBaseApiReact();
        const [appsRes, websitesRes] = await Promise.all(
          ['APP', 'WEBSITE'].map((service) =>
            fetch(
              `${base}/arbitrary/resources/search?service=${service}&default=true&mode=ALL&limit=0&includestatus=true&includemetadata=true`,
              { signal: controller.signal }
            )
          )
        );
        if (!appsRes.ok || !websitesRes.ok) return;
        const [apps, websites] = await Promise.all([
          appsRes.json(),
          websitesRes.json(),
        ]);
        if (controller.signal.aborted) return;
        const combined = namesOwnResources([
          ...(apps || []),
          ...(websites || []),
        ]);
        if (combined.length > 0) setAvailableQapps(combined);
      } catch {
        /* network / abort — AppsDesktop poll may still fill the atom later */
        fetchStartedRef.current = false;
      }
    })();
    return () => controller.abort();
  }, [availableQapps.length, setAvailableQapps]);

  return availableQapps;
}

/** The pinned apps and the bookmarks, those in folders too, as saved tabs. */
function useSavedApps(): NamedTab[] {
  const { t } = useTranslation(['core']);
  const { items } = useGoLauncher();
  const pinLabelFallback = t('core:app_private', {
    postProcess: 'capitalizeFirstChar',
  });
  return useMemo(() => {
    const saved: NamedTab[] = [];
    const add = (tab: NamedTab['tab'] | null) => {
      if (tab) saved.push({ tab, title: String(tab.label || tab.name || '') });
    };
    for (const item of items) {
      if (item.type === 'folder') {
        item.children.forEach((child) => add(shellOfBookmark(child.bookmark)));
      } else if (item.type === 'bookmark') {
        add(shellOfBookmark(item.bookmark));
      } else {
        add(shellOfPin(item.pin, pinLabelFallback));
      }
    }
    return saved;
  }, [items, pinLabelFallback]);
}

/**
 * What the Apps search shows for `query`: the open tabs, the pinned apps and
 * bookmarks, the published apps and websites, and the link itself. Meant for
 * a component that is there only while the search is open.
 */
export function useAppsSearch(
  query: string,
  onScreenTabId?: string
): { availableQapps: any[]; suggestions: AppsSearchSuggestion[] } {
  const { t } = useTranslation(['core']);
  const availableQapps = useCatalog();
  const openCounts = useAtomValue(appOpenCountsAtom);
  const openTabs = useOpenAppTabs();
  const saved = useSavedApps();
  const overrides =
    useAtomValue(mobileTabOrganizationStateAtom).organization?.tabOverrides ??
    NO_OVERRIDES;
  const tabs = useMemo(
    () =>
      openTabs.map((tab) => ({
        tab,
        title: getOpenTabDisplayTitle(tab, overrides),
      })),
    [openTabs, overrides]
  );
  const openAsLinkLabel = t('core:action.open_as_qortal_link', {
    postProcess: 'capitalizeFirstChar',
  });
  const suggestions = useMemo(
    () =>
      buildAppsSearchSuggestions(
        query,
        availableQapps,
        openAsLinkLabel,
        openCounts,
        { tabs, saved, onScreenTabId }
      ),
    [
      availableQapps,
      onScreenTabId,
      openAsLinkLabel,
      openCounts,
      query,
      saved,
      tabs,
    ]
  );
  return { availableQapps, suggestions };
}
