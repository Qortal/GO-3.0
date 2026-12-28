import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import {
  Box,
  ButtonBase,
  CircularProgress,
  IconButton,
  Paper,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import AppsRoundedIcon from '@mui/icons-material/AppsRounded';
import ArrowOutwardIcon from '@mui/icons-material/ArrowOutward';
import BadgeOutlinedIcon from '@mui/icons-material/BadgeOutlined';
import LanguageRoundedIcon from '@mui/icons-material/LanguageRounded';
import LayersRoundedIcon from '@mui/icons-material/LayersRounded';
import LinkIcon from '@mui/icons-material/Link';
import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded';
import SearchIcon from '@mui/icons-material/Search';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import { navigationControllerAtom } from '../../../atoms/global';
import { AppThumbnailAvatar } from '../../Apps/AppThumbnailAvatar';
import {
  canOpenQueryAsQortalLink,
  normalizeQortalInput,
  openAppsSearchApp,
  openAppsSearchLink,
  openAppsSearchTab,
  openAppsSearchTabAgain,
  splitFirstMatch,
  type AppsSearchSuggestion,
} from '../appsDashboardSearch';
import { TabAvatar, colorFor } from '../MobileTabsOverlay.shared';
import { getOpenTabKey } from '../mobileTabOrganization';
import { getTabAppIdentity } from '../privateAppTabIdentity';
import { openTabPage } from '../tabQortalLink';
import { canOpenTabAgain, type OpenTab } from '../useOpenTabs';
import { findNameDestination, openNameDestination } from './nameDestination';
import { useAppsSearch } from './useAppsSearch';

export type AppsSearchResultsHandle = {
  /** Moves the mark one row on the screen. */
  move: (direction: 'up' | 'down') => void;
  /** Opens the marked row, or what was typed as a link. */
  submit: () => void;
};

type AppsSearchResultsProps = {
  query: string;
  /** The tab on screen: not offered as one to switch to. */
  onScreenTabId?: string;
  /** Something was opened: the search is done. */
  onOpened: () => void;
  /** The field is under the results: the best match comes next to it. */
  upward?: boolean;
  /** CSS max-height; the list scrolls inside. */
  maxHeight: string;
};

type Group = {
  key: string;
  type: AppsSearchSuggestion['type'];
  heading: string | null;
  rows: { item: AppsSearchSuggestion; index: number }[];
};

const MONO = 'ui-monospace, SFMono-Regular, SF Mono, Menlo, monospace';

const ellipsis = {
  minWidth: 0,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

/** The tab a row goes to, when what it names is open. */
const openTabOf = (item: AppsSearchSuggestion): OpenTab | undefined =>
  item.type === 'tab'
    ? item.tab
    : item.type === 'link' || item.type === 'name'
      ? undefined
      : item.openTab;

const rowKey = (item: AppsSearchSuggestion): string => {
  if (item.type === 'link') return 'qortal-link';
  if (item.type === 'name') return 'qortal-name';
  if (item.type === 'app') return `app-${item.app?.service}-${item.app?.name}`;
  return item.type === 'tab'
    ? `tab-${item.tab.tabId}`
    : `saved-${getOpenTabKey(item.tab)}`;
};

/**
 * The results of the Apps search, under the top bar's field and over the one
 * at the bottom of the Apps window. Grouped as the desktop Hub's search bar
 * does it: the open tabs, the pinned apps and bookmarks, the published apps
 * and websites, then the typed link. A row whose app is open goes to its
 * tab, and its + opens the app once more. A name typed on its own is looked
 * up when it is opened (nameDestination.ts), and its row says so when nobody
 * has it.
 */
export const AppsSearchResults = forwardRef<
  AppsSearchResultsHandle,
  AppsSearchResultsProps
>(function AppsSearchResults(
  { query, onScreenTabId, onOpened, upward = false, maxHeight },
  ref
) {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const { availableQapps, suggestions } = useAppsSearch(query, onScreenTabId);
  const navigationController = useAtomValue(navigationControllerAtom) as Record<
    string,
    { currentLink?: string } | undefined
  >;
  const isDark = theme.palette.mode === 'dark';
  const typed = query.trim();

  // The mark starts at the best match again with every letter.
  const [mark, setMark] = useState({ query, index: 0 });
  const marked = Math.min(
    mark.query === query ? mark.index : 0,
    Math.max(0, suggestions.length - 1)
  );

  const openLink = () => {
    if (openAppsSearchLink(query, availableQapps)) onOpened();
  };
  // The name being looked up, or what came of it.
  const [lookup, setLookup] = useState<{
    name: string;
    state: 'looking' | 'free' | 'failed';
  } | null>(null);
  const lookupRef = useRef<AbortController | null>(null);
  // Typed on, or closed: whatever it finds opens nothing any more.
  useEffect(
    () => () => {
      lookupRef.current?.abort();
      lookupRef.current = null;
      setLookup(null);
    },
    [query]
  );
  const openName = async (name: string) => {
    if (lookupRef.current) return;
    const controller = new AbortController();
    lookupRef.current = controller;
    setLookup({ name, state: 'looking' });
    const destination = await findNameDestination(
      name,
      availableQapps,
      controller.signal
    );
    if (controller.signal.aborted) return;
    lookupRef.current = null;
    if (openNameDestination(destination)) {
      onOpened();
      return;
    }
    setLookup({
      name,
      state: destination.kind === 'free' ? 'free' : 'failed',
    });
  };
  const open = (item: AppsSearchSuggestion) => {
    if (item.type === 'link') {
      openLink();
      return;
    }
    if (item.type === 'name') {
      void openName(item.name);
      return;
    }
    if (item.type === 'app') {
      if (item.openTab) openAppsSearchTab(item.openTab);
      else openAppsSearchApp(item.app);
    } else {
      openAppsSearchTab(openTabOf(item) ?? item.tab);
    }
    onOpened();
  };
  const openAgain = (item: AppsSearchSuggestion, tab: OpenTab) => {
    if (item.type === 'app') openAppsSearchApp(item.app);
    else openAppsSearchTabAgain(tab);
    onOpened();
  };

  useImperativeHandle(ref, () => ({
    move: (direction) => {
      if (suggestions.length === 0) return;
      const step = (direction === 'down') === upward ? -1 : 1;
      setMark({
        query,
        index: (marked + step + suggestions.length) % suggestions.length,
      });
    },
    submit: () => {
      if (!typed) return;
      const item = suggestions[marked];
      if (item) open(item);
      else if (canOpenQueryAsQortalLink(typed)) openLink();
    },
  }));

  const groups = useMemo<Group[]>(() => {
    const label = (key: string) =>
      t(key, { postProcess: 'capitalizeFirstChar' });
    const headings: Record<AppsSearchSuggestion['type'], string | null> = {
      tab: label('core:tabs_home.open_tabs'),
      saved: label('core:tabs.pinned'),
      app: label(
        typed ? 'core:search.apps_and_websites' : 'core:search.suggested'
      ),
      link: null,
      name: null,
    };
    const result: Group[] = [];
    suggestions.forEach((item, index) => {
      const last = result[result.length - 1];
      if (last?.type === item.type) {
        last.rows.push({ item, index });
        return;
      }
      result.push({
        key: `${item.type}-${result.length}`,
        type: item.type,
        heading: headings[item.type],
        rows: [{ item, index }],
      });
    });
    // The app typed in full stands on its own, ahead of the other groups.
    if (result.filter(({ type }) => type === 'app').length > 1) {
      result[0].heading = null;
    }
    return result;
  }, [suggestions, t, typed]);

  // Every letter shows the best match again, next to the field, also after
  // the list was scrolled. (0 is the field's end in either direction.)
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
  }, [query]);
  const markedRowRef = useRef<HTMLDivElement | null>(null);
  useEffect(() => {
    if (marked > 0)
      markedRowRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [marked]);

  // Nothing typed and nothing to suggest (the list of apps is not there
  // yet): no empty box.
  if (!typed && suggestions.length === 0) return null;

  // The typed letters stand out a little (brighter and bolder), the way a
  // search box marks them; the rest of the line keeps its colour.
  const highlightedText = (text: string): ReactNode => {
    const { before, match, after } = splitFirstMatch(text, query);
    if (!match) return text;
    return (
      <>
        {before}
        <Box
          component="span"
          sx={{ color: theme.palette.text.primary, fontWeight: 800 }}
        >
          {match}
        </Box>
        {after}
      </>
    );
  };

  const tag = (
    icon: ReactNode,
    text: string,
    tone: 'accent' | 'plain' | 'open'
  ) => {
    const color =
      tone === 'open'
        ? theme.palette.success.main
        : tone === 'accent'
          ? theme.palette.primary.main
          : theme.palette.text.secondary;
    return (
      <Box
        component="span"
        sx={{
          alignItems: 'center',
          backgroundColor:
            tone === 'plain'
              ? alpha(theme.palette.text.primary, 0.08)
              : alpha(color, 0.14),
          borderRadius: '6px',
          color,
          display: 'inline-flex',
          flexShrink: 0,
          fontSize: 10.5,
          fontWeight: 700,
          gap: 0.375,
          height: 18,
          letterSpacing: '0.02em',
          px: 0.75,
        }}
      >
        {icon}
        {text}
      </Box>
    );
  };
  const typeTag = (service: string) =>
    String(service || '').toUpperCase() === 'WEBSITE'
      ? tag(
          <LanguageRoundedIcon sx={{ fontSize: 12 }} />,
          t('core:website', { postProcess: 'capitalizeFirstChar' }),
          'plain'
        )
      : tag(
          <AppsRoundedIcon sx={{ fontSize: 12 }} />,
          t('core:app', { postProcess: 'capitalizeFirstChar' }),
          'accent'
        );
  const switchTag = () =>
    tag(
      <LayersRoundedIcon sx={{ fontSize: 12 }} />,
      t('core:search.switch_to_tab'),
      'open'
    );

  const tileSx = {
    alignItems: 'center',
    border: `1px solid ${alpha(theme.palette.text.primary, 0.08)}`,
    borderRadius: '12px',
    display: 'flex',
    flexShrink: 0,
    height: 42,
    justifyContent: 'center',
    overflow: 'hidden',
    width: 42,
  } as const;

  const lookupOf = (name: string) =>
    lookup?.name === name ? lookup.state : null;

  /** A row's picture, its name and the line under it. */
  const partsOf = (item: AppsSearchSuggestion) => {
    if (item.type === 'name') {
      const state = lookupOf(item.name);
      const isWarning = state === 'free' || state === 'failed';
      const color = isWarning
        ? theme.palette.warning.main
        : theme.palette.primary.main;
      return {
        picture: (
          <Box sx={{ ...tileSx, backgroundColor: alpha(color, 0.12), color }}>
            <BadgeOutlinedIcon sx={{ fontSize: 22 }} />
          </Box>
        ),
        title: t('core:search.open_name', {
          name: item.name,
          postProcess: 'capitalizeFirstChar',
        }) as ReactNode,
        tag: null,
        detail: (
          <Box
            aria-live="polite"
            component="span"
            sx={
              isWarning
                ? {
                    color: isDark ? color : theme.palette.text.primary,
                    fontWeight: 700,
                  }
                : undefined
            }
          >
            {t(
              state === 'looking'
                ? 'core:search.name_looking'
                : state === 'free'
                  ? 'core:search.name_free'
                  : state === 'failed'
                    ? 'core:search.name_failed'
                    : 'core:search.name_hint',
              { postProcess: 'capitalizeFirstChar' }
            )}
          </Box>
        ) as ReactNode,
        mono: false,
      };
    }
    if (item.type === 'link') {
      return {
        picture: (
          <Box
            sx={{
              ...tileSx,
              backgroundColor: alpha(theme.palette.primary.main, 0.12),
              color: theme.palette.primary.main,
            }}
          >
            <LinkIcon sx={{ fontSize: 22 }} />
          </Box>
        ),
        title: item.label as ReactNode,
        tag: null,
        detail: normalizeQortalInput(query) as ReactNode,
        mono: true,
      };
    }
    if (item.type === 'app') {
      const { app } = item;
      const title = app?.metadata?.title || app?.name || '';
      return {
        picture: (
          <Box sx={tileSx}>
            <AppThumbnailAvatar
              alt={title}
              appName={app?.privateAppProperties?.logo ? undefined : app?.name}
              fallbackSize={26}
              privateLogo={app?.privateAppProperties?.logo}
              sx={{ borderRadius: 0, height: 42, width: 42 }}
              variant="rounded"
            />
          </Box>
        ),
        title: highlightedText(title),
        tag: item.openTab ? switchTag() : typeTag(app?.service),
        detail: app?.name ? highlightedText(app.name) : null,
        mono: false,
      };
    }
    const { tab, title } = item;
    const { name, service } = getTabAppIdentity(tab);
    const page =
      item.type === 'saved'
        ? String(tab.path || '')
        : openTabPage(
            tab,
            navigationController?.[String(tab.tabId)]?.currentLink
          );
    return {
      picture: (
        <Box sx={tileSx}>
          <TabAvatar
            color={colorFor(title)}
            radius={0}
            size={42}
            tab={tab}
            title={title}
          />
        </Box>
      ),
      title: highlightedText(title),
      tag:
        item.type === 'tab' || item.openTab
          ? switchTag()
          : tab.path
            ? tag(
                <PushPinRoundedIcon sx={{ fontSize: 12 }} />,
                t('core:tabs.pinned', { postProcess: 'capitalizeFirstChar' }),
                'accent'
              )
            : typeTag(service),
      detail: page || (name ? highlightedText(name) : null),
      mono: false,
    };
  };

  const renderRow = (item: AppsSearchSuggestion, index: number) => {
    const parts = partsOf(item);
    const isMarked = index === marked;
    const live = openTabOf(item);
    return (
      <Box
        key={rowKey(item)}
        ref={isMarked ? markedRowRef : undefined}
        sx={{
          // Stagger the first rows like the account menu; cap so long lists
          // don't take forever to settle. `both` (not an `opacity: 0` base)
          // so rows stay visible on WebViews that never run CSS animations.
          '@keyframes searchItemIn': {
            from: {
              opacity: 0,
              transform: `translateY(${upward ? 8 : -8}px)`,
            },
            to: { opacity: 1, transform: 'translateY(0)' },
          },
          animation: `searchItemIn 200ms cubic-bezier(0.22, 1, 0.36, 1) ${
            40 + Math.min(index, 8) * 30
          }ms both`,
          alignItems: 'center',
          backgroundColor: isMarked
            ? alpha(theme.palette.primary.main, 0.12)
            : 'transparent',
          borderRadius: '14px',
          display: 'flex',
          flexShrink: 0,
          mx: 0.75,
          transition: 'background-color 120ms ease',
        }}
      >
        <ButtonBase
          data-search-row={item.type}
          onClick={() => open(item)}
          sx={{
            borderRadius: '14px',
            display: 'flex',
            flex: 1,
            gap: 1.5,
            justifyContent: 'flex-start',
            minHeight: 58,
            minWidth: 0,
            px: 1.25,
            py: 0.875,
            textAlign: 'left',
            '&:active': {
              backgroundColor: alpha(theme.palette.text.primary, 0.08),
            },
          }}
        >
          {parts.picture}
          <Box sx={{ flex: 1, minWidth: 0 }}>
            <Box
              sx={{
                ...ellipsis,
                color: theme.palette.text.primary,
                fontSize: 15,
                fontWeight: 600,
                lineHeight: 1.3,
              }}
            >
              {parts.title}
            </Box>
            <Box
              sx={{
                alignItems: 'center',
                display: 'flex',
                gap: 0.75,
                minWidth: 0,
                mt: 0.375,
              }}
            >
              {parts.tag}
              {parts.detail ? (
                <Box
                  component="span"
                  sx={{
                    ...ellipsis,
                    color: theme.palette.text.secondary,
                    fontFamily: parts.mono ? MONO : undefined,
                    fontSize: parts.mono ? 12 : 12.5,
                  }}
                >
                  {parts.detail}
                </Box>
              ) : null}
            </Box>
          </Box>
          {/* The row the keyboard's Go key opens. */}
          {item.type === 'name' && lookupOf(item.name) === 'looking' ? (
            <CircularProgress aria-hidden size={18} sx={{ flexShrink: 0 }} />
          ) : isMarked ? (
            <ArrowOutwardIcon
              aria-hidden
              sx={{
                color: theme.palette.primary.main,
                flexShrink: 0,
                fontSize: 18,
              }}
            />
          ) : null}
        </ButtonBase>
        {live && canOpenTabAgain(live) ? (
          <IconButton
            aria-label={t('core:search.new_tab')}
            onClick={() => openAgain(item, live)}
            sx={{
              color: theme.palette.text.secondary,
              flexShrink: 0,
              height: 44,
              mr: 0.5,
              width: 44,
            }}
            title={t('core:search.new_tab')}
          >
            <AddRoundedIcon sx={{ fontSize: 22 }} />
          </IconButton>
        ) : null}
      </Box>
    );
  };

  // With the field underneath, everything stacks up from it: the first
  // group at the bottom, its best match lowest, each heading over its rows.
  // Written in that order, so screen readers and Tab follow the screen.
  const inOrder = <T,>(items: T[]): T[] =>
    upward ? [...items].reverse() : items;

  return (
    <Paper
      elevation={0}
      sx={{
        '@keyframes searchPanelIn': {
          from: {
            opacity: 0,
            transform: `scale(0.97) translateY(${upward ? 8 : -8}px)`,
          },
          to: { opacity: 1, transform: 'scale(1) translateY(0)' },
        },
        animation:
          'searchPanelIn 220ms cubic-bezier(0.22, 1, 0.36, 1) forwards',
        backdropFilter: 'blur(18px) saturate(140%)',
        backgroundColor: isDark
          ? alpha('rgb(30, 32, 38)', 0.94)
          : alpha(theme.palette.background.paper, 0.96),
        backgroundImage: 'none',
        border: `1px solid ${alpha(theme.palette.text.primary, 0.08)}`,
        borderRadius: '20px',
        boxShadow: isDark
          ? `0 18px 48px ${alpha('#000', 0.5)}`
          : `0 16px 40px ${alpha('#1E3248', 0.16)}`,
        boxSizing: 'border-box',
        display: 'flex',
        flexDirection: 'column',
        maxHeight,
        overflow: 'hidden',
        transformOrigin: upward ? 'bottom center' : 'top center',
        width: '100%',
      }}
    >
      <Box
        ref={scrollerRef}
        sx={{
          display: 'flex',
          flex: 1,
          // Reversed around one child: it stays at its lower end as the
          // keyboard opens and the results change.
          flexDirection: upward ? 'column-reverse' : 'column',
          minHeight: 0,
          overflowX: 'hidden',
          overflowY: 'auto',
          overscrollBehavior: 'contain',
          py: 0.75,
          scrollbarWidth: 'thin',
          '&::-webkit-scrollbar': { width: 3 },
          '&::-webkit-scrollbar-thumb': {
            backgroundColor: alpha(theme.palette.text.primary, 0.2),
            borderRadius: 3,
          },
        }}
      >
        {suggestions.length === 0 ? (
          <Box
            sx={{
              alignItems: 'center',
              color: theme.palette.text.secondary,
              display: 'flex',
              fontSize: 14,
              gap: 1,
              px: 2,
              py: 1.5,
            }}
          >
            <SearchIcon sx={{ fontSize: 18, opacity: 0.7 }} />
            {t('core:message.generic.no_results', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Box>
        ) : null}
        <Box sx={{ display: 'flex', flexDirection: 'column', flexShrink: 0 }}>
          {inOrder(groups).map((group) => (
            <Box
              key={group.key}
              sx={{ display: 'flex', flexDirection: 'column', flexShrink: 0 }}
            >
              {group.heading ? (
                <Box
                  sx={{
                    color: theme.palette.text.secondary,
                    flexShrink: 0,
                    fontSize: 11.5,
                    fontWeight: 700,
                    letterSpacing: '0.06em',
                    pb: 0.5,
                    pt: 0.75,
                    px: 2,
                    textTransform: 'uppercase',
                  }}
                >
                  {group.heading}
                </Box>
              ) : null}
              {inOrder(group.rows).map(({ item, index }) =>
                renderRow(item, index)
              )}
            </Box>
          ))}
        </Box>
      </Box>
    </Paper>
  );
});
