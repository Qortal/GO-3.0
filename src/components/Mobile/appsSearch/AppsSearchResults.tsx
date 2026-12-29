import {
  forwardRef,
  useCallback,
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
  Button,
  ButtonBase,
  CircularProgress,
  IconButton,
  Paper,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import AppsRoundedIcon from '@mui/icons-material/AppsRounded';
import BadgeOutlinedIcon from '@mui/icons-material/BadgeOutlined';
import KeyboardReturnRoundedIcon from '@mui/icons-material/KeyboardReturnRounded';
import LanguageRoundedIcon from '@mui/icons-material/LanguageRounded';
import LayersRoundedIcon from '@mui/icons-material/LayersRounded';
import LinkIcon from '@mui/icons-material/Link';
import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded';
import SearchIcon from '@mui/icons-material/Search';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import { navigationControllerAtom, userInfoAtom } from '../../../atoms/global';
import { appLockedAtom } from '../../../atoms/presence';
import { useNodeUrl } from '../../../hooks/useNodeUrl';
import { executeEvent } from '../../../utils/events';
import {
  findNameDestination,
  type NameDestination,
} from '../../../utils/nameDestination';
import { AppThumbnailAvatar } from '../../Apps/AppThumbnailAvatar';
import {
  findOpenTabOf,
  normalizeQortalInput,
  openAppsSearchApp,
  openAppsSearchLink,
  openAppsSearchTab,
  openAppsSearchTabAgain,
  openLibrarySearch,
  splitFirstMatch,
  typedNameOf,
  type AppsSearchSuggestion,
} from '../appsDashboardSearch';
import { TabAvatar, colorFor } from '../MobileTabsOverlay.shared';
import { getOpenTabKey } from '../mobileTabOrganization';
import { getTabAppIdentity } from '../privateAppTabIdentity';
import { openTabPage } from '../tabQortalLink';
import { useOpenAppTabs } from '../openAppTabCount';
import { canOpenTabAgain, type OpenTab } from '../useOpenTabs';
import { useAppsSearch } from './useAppsSearch';

export type AppsSearchResultsHandle = {
  /** Moves the mark one row on the screen. */
  move: (direction: 'up' | 'down') => void;
  /** Opens the marked row, in a tab of its own when asked to. */
  submit: (newTab?: boolean) => void;
};

type AppsSearchResultsProps = {
  query: string;
  /** The tab on screen: not offered as one to switch to. */
  onScreenTabId?: string;
  /** Something was opened: the search is done. `shown`: what stays typed. */
  onOpened: (shown?: string) => void;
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
    : item.type === 'app' || item.type === 'saved'
      ? item.openTab
      : undefined;

const rowKey = (item: AppsSearchSuggestion): string => {
  if (item.type === 'link') return 'qortal-link';
  if (item.type === 'name') return 'qortal-name';
  if (item.type === 'library') return 'library';
  if (item.type === 'app') return `app-${item.app?.service}-${item.app?.name}`;
  return item.type === 'tab'
    ? `tab-${item.tab.tabId}`
    : `saved-${getOpenTabKey(item.tab)}`;
};

/**
 * The results of the Apps search, under the top bar's field and over the one
 * at the bottom of the Apps window. Grouped as the desktop Hub's search bar
 * does it: the open tabs, the pinned apps and bookmarks, the published apps
 * and websites. The row that Enter opens carries the Enter sign: the first
 * one for a name or a link. For words that are neither, and for a name nobody
 * has, it is the last one, which searches the library. A row whose app is open
 * goes to its tab, and its + opens the app once more. A name typed on its own
 * that the library does not have is looked up when it is opened
 * (nameDestination.ts); when nobody has it, its row says so and offers to
 * register it.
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
  const openTabs = useOpenAppTabs();
  const address: string | undefined = useAtomValue(userInfoAtom)?.address;
  const isLocked = useAtomValue(appLockedAtom);
  const nodeUrl = useNodeUrl();
  const navigationController = useAtomValue(navigationControllerAtom) as Record<
    string,
    { currentLink?: string } | undefined
  >;
  const isDark = theme.palette.mode === 'dark';
  const typed = query.trim();

  // The name being looked up, or what came of it.
  const [lookup, setLookup] = useState<{
    name: string;
    state: 'looking' | 'free' | 'failed';
    isNodeBehind?: boolean;
  } | null>(null);
  const lookupRef = useRef<AbortController | null>(null);
  const dropLookup = useCallback(() => {
    if (!lookupRef.current) return;
    lookupRef.current.abort();
    lookupRef.current = null;
    setLookup(null);
  }, []);
  // Typed on, closed, locked, another account or node, or GO is no longer on
  // screen: whatever it finds opens nothing any more.
  useEffect(() => {
    const dropWhenHidden = () => {
      if (document.hidden) dropLookup();
    };
    document.addEventListener('visibilitychange', dropWhenHidden);
    return () => {
      document.removeEventListener('visibilitychange', dropWhenHidden);
      dropLookup();
      setLookup(null);
    };
  }, [address, dropLookup, isLocked, nodeUrl, query]);

  // The row Enter opens, until another is picked.
  const [first] = suggestions;
  const isEnterFirst =
    !typed ||
    first?.type === 'link' ||
    (typedNameOf(query) !== null &&
      !(first?.type === 'name' && lookup?.state === 'free'));
  const enterRow = isEnterFirst ? 0 : suggestions.length - 1;
  // Picked with the arrow keys. Every letter starts over.
  const [mark, setMark] = useState<{ query: string; index: number } | null>(
    null
  );
  const isPicked = mark?.query === query;
  const marked = isPicked
    ? Math.min(mark.index, suggestions.length - 1)
    : enterRow;
  // With nothing typed, only a suggestion that was picked.
  const canEnter = Boolean(typed) || isPicked;

  const openDestination = (destination: NameDestination, newTab: boolean) => {
    if (destination.kind === 'explorer') {
      executeEvent('openUserLookupDrawer', { addressOrName: destination.name });
      onOpened(destination.name);
      return true;
    }
    if (destination.kind !== 'published') return false;
    const tab = newTab
      ? undefined
      : findOpenTabOf(destination.app, openTabs, onScreenTabId);
    if (tab) openAppsSearchTab(tab);
    else openAppsSearchApp(destination.app);
    onOpened();
    return true;
  };
  const openName = async (name: string, newTab: boolean) => {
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
    if (openDestination(destination, newTab)) return;
    if (destination.kind !== 'free') {
      setLookup({ name, state: 'failed' });
      return;
    }
    setLookup({ name, state: 'free', isNodeBehind: destination.isNodeBehind });
    // Asked again, the name has no other answer: Enter goes on from here.
    setMark(null);
  };
  const openAgain = (item: AppsSearchSuggestion, tab: OpenTab) => {
    if (item.type === 'app') openAppsSearchApp(item.app);
    else openAppsSearchTabAgain(tab);
    onOpened();
  };
  const open = (item: AppsSearchSuggestion, newTab = false) => {
    if (item.type === 'link') {
      if (openAppsSearchLink(query)) onOpened();
      return;
    }
    if (item.type === 'name') {
      void openName(item.name, newTab);
      return;
    }
    if (item.type === 'library') {
      openLibrarySearch(item.query);
      onOpened();
      return;
    }
    const live = openTabOf(item);
    if (newTab && live && canOpenTabAgain(live)) {
      openAgain(item, live);
      return;
    }
    if (item.type === 'app') {
      if (item.openTab) openAppsSearchTab(item.openTab);
      else openAppsSearchApp(item.app);
    } else {
      openAppsSearchTab(live ?? item.tab);
    }
    onOpened();
  };
  const register = (name: string) => {
    executeEvent('openRegisterName', { name });
    onOpened(name);
  };

  useImperativeHandle(ref, () => ({
    move: (direction) => {
      if (suggestions.length === 0) return;
      // Another row is wanted: the name's answer would open over it.
      dropLookup();
      const step = (direction === 'down') === upward ? -1 : 1;
      setMark({
        query,
        index: (marked + step + suggestions.length) % suggestions.length,
      });
    },
    submit: (newTab = false) => {
      const item = canEnter ? suggestions[marked] : undefined;
      if (item) open(item, newTab);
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
      library: null,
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
    const [first, ...others] = result;
    if (others.some(({ type }) => type === first.type)) first.heading = null;
    return result;
  }, [suggestions, t, typed]);

  // Every letter shows the best match again, next to the field, also after
  // the list was scrolled. (0 is the field's end in either direction.)
  const scrollerRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (scrollerRef.current) scrollerRef.current.scrollTop = 0;
  }, [query]);
  const markedRowRef = useRef<HTMLDivElement | null>(null);
  // Only to a row that was picked: the last one can have the sign while the
  // first is what to read.
  useEffect(() => {
    if (isPicked) markedRowRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [isPicked, marked]);

  // Nothing typed and nothing to suggest (the list of apps is not there
  // yet): no empty box.
  if (!typed && suggestions.length === 0) return null;

  // The typed letters stand out a little (brighter and bolder), the way a
  // search box marks them; the rest of the line keeps its colour.
  const words = typedNameOf(query) ?? query;
  const highlightedText = (text: string): ReactNode => {
    const { before, match, after } = splitFirstMatch(text, words);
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
  const pinnedTag = () =>
    tag(
      <PushPinRoundedIcon sx={{ fontSize: 12 }} />,
      t('core:tabs.pinned', { postProcess: 'capitalizeFirstChar' }),
      'accent'
    );

  /** Beside the two tags of an open app its name only shows if it is another. */
  const nameLine = (
    name: string | undefined,
    title: string,
    isOpen: boolean
  ): ReactNode =>
    name && !(isOpen && name === title) ? highlightedText(name) : null;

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
        title: (
          <>
            {state === 'free'
              ? null
              : t('core:search.open_name', {
                  name: item.name,
                  postProcess: 'capitalizeFirstChar',
                })}
            <span aria-live="polite">
              {state === 'free'
                ? t('core:search.name_not_registered', { name: item.name })
                : null}
            </span>
          </>
        ) as ReactNode,
        tags: null,
        detail: (
          <Box
            aria-live="polite"
            component="span"
            sx={
              state === 'failed'
                ? {
                    color: isDark ? color : theme.palette.text.primary,
                    fontWeight: 700,
                  }
                : undefined
            }
          >
            {state === 'free'
              ? lookup?.isNodeBehind
                ? t('core:search.name_node_behind')
                : null
              : t(
                  state === 'looking'
                    ? 'core:search.name_looking'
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
        tags: null,
        detail: normalizeQortalInput(query) as ReactNode,
        mono: true,
      };
    }
    if (item.type === 'library') {
      return {
        picture: (
          <Box
            sx={{
              ...tileSx,
              backgroundColor: alpha(theme.palette.text.primary, 0.06),
              color: theme.palette.text.secondary,
            }}
          >
            <SearchIcon sx={{ fontSize: 22 }} />
          </Box>
        ),
        title: t('core:search.in_library', { query: item.query }) as ReactNode,
        tags: null,
        detail: null,
        mono: false,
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
        tags: (
          <>
            {typeTag(app?.service)}
            {item.openTab ? switchTag() : null}
          </>
        ),
        detail: nameLine(app?.name, title, Boolean(item.openTab)),
        mono: false,
      };
    }
    const { tab, title } = item;
    const { name, service } = getTabAppIdentity(tab);
    const isOpen = item.type === 'tab' || Boolean(item.openTab);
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
      // The type first: an app and a website can have the same name.
      tags: (
        <>
          {typeTag(service)}
          {isOpen ? switchTag() : tab.path ? pinnedTag() : null}
        </>
      ),
      detail: page || nameLine(name, title, isOpen),
      mono: false,
    };
  };

  const renderRow = (item: AppsSearchSuggestion, index: number) => {
    const parts = partsOf(item);
    const isMarked = index === marked;
    const live = openTabOf(item);
    const lookedUp = item.type === 'name' ? lookupOf(item.name) : null;
    // A sentence to read, not a name to recognise: all of it shows.
    const lineSx =
      lookedUp === 'free' || lookedUp === 'failed'
        ? { overflowWrap: 'anywhere' as const }
        : ellipsis;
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
                ...lineSx,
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
                // Beside two long tags the page of a tab gets its own line.
                flexWrap: 'wrap',
                gap: 0.75,
                minWidth: 0,
                mt: 0.375,
              }}
            >
              {parts.tags}
              {parts.detail ? (
                <Box
                  component="span"
                  sx={{
                    ...lineSx,
                    color: theme.palette.text.secondary,
                    flex: '1 1 56px',
                    fontFamily: parts.mono ? MONO : undefined,
                    fontSize: parts.mono ? 12 : 12.5,
                  }}
                >
                  {parts.detail}
                </Box>
              ) : null}
            </Box>
          </Box>
          {/* The row that Enter, or the phone keyboard's Go, opens. */}
          {lookedUp === 'looking' ? (
            <CircularProgress aria-hidden size={18} sx={{ flexShrink: 0 }} />
          ) : isMarked && canEnter && lookedUp !== 'free' ? (
            <KeyboardReturnRoundedIcon
              aria-hidden
              sx={{
                color: theme.palette.primary.main,
                flexShrink: 0,
                fontSize: 18,
              }}
            />
          ) : null}
        </ButtonBase>
        {item.type === 'name' && lookedUp === 'free' && address ? (
          <Button
            onClick={() => register(item.name)}
            size="small"
            sx={{
              borderRadius: 999,
              flexShrink: 0,
              fontSize: 13,
              fontWeight: 700,
              mr: 1,
              px: 1.75,
              textTransform: 'none',
            }}
            variant="contained"
          >
            {t('core:search.register_it')}
          </Button>
        ) : null}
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
