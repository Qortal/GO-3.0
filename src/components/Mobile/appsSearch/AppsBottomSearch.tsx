import {
  memo,
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent,
  type RefObject,
} from 'react';
import {
  Box,
  ButtonBase,
  ClickAwayListener,
  InputBase,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import ArrowOutwardIcon from '@mui/icons-material/ArrowOutward';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import LayersRoundedIcon from '@mui/icons-material/LayersRounded';
import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded';
import SearchIcon from '@mui/icons-material/Search';
import { useSetAtom } from 'jotai';
import { useTranslation } from 'react-i18next';
import IconClearInput from '../../../assets/svgs/ClearInput.svg';
import { BACK_PRIORITY, useAndroidBack } from '../../../utils/androidBack';
import { immersiveMotionReduced } from '../immersive/useImmersiveBars';
import {
  APPS_SEARCH_BAR_GAP_PX as GAP_PX,
  APPS_SEARCH_BAR_HEIGHT_PX as BAR_HEIGHT_PX,
  APPS_COVERED_BOTTOM_PX,
  GO_TAB_BAR_SPACE,
} from '../mobileBarHeights';
import { useOpenAppTabCount } from '../openAppTabCount';
import { SECTION_SWIPE_IGNORE_ATTR } from '../sectionSwipe/sectionSwipe';
import {
  AppsSearchResults,
  type AppsSearchResultsHandle,
} from './AppsSearchResults';
import { appsBottomSearchShownAtom } from './bottomSearchState';
import type { FilteredPage } from './usePageFilter';

/** Over the page and the save offer beside it, under every dialog. */
const BAR_Z = 1101;

type AppsBottomSearchProps = {
  /** The Apps window is on screen, on any of the library's pages. */
  isVisible: boolean;
  /** Its page with the open tabs and pinned apps shows, to jump between. */
  canJump: boolean;
  /** This page's own list is filtered with what is typed, where it stands. */
  filterPage?: FilteredPage | null;
  filterText?: string;
  onFilterText?: (text: string) => void;
  /** The top bar has the search (landscape). */
  isInTopBar?: boolean;
  scrollParent: HTMLElement | null;
  openTabsRef: RefObject<HTMLElement | null>;
  pinnedRef: RefObject<HTMLElement | null>;
};

/**
 * Which part of the page the round button beside the field leads to: the
 * pinned apps while they are further down, the open tabs once they have
 * scrolled away, neither while both show.
 */
function useJumpTarget(
  scrollParent: HTMLElement | null,
  openTabsRef: RefObject<HTMLElement | null>,
  pinnedRef: RefObject<HTMLElement | null>,
  enabled: boolean
): 'tabs' | 'pinned' | null {
  const [target, setTarget] = useState<'tabs' | 'pinned' | null>(null);
  useEffect(() => {
    const tabs = openTabsRef.current;
    const pinned = pinnedRef.current;
    if (
      !enabled ||
      !scrollParent ||
      !tabs ||
      !pinned ||
      typeof IntersectionObserver === 'undefined'
    ) {
      setTarget(null);
      return;
    }
    const shows = new Map<Element, boolean>();
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) =>
          shows.set(entry.target, entry.isIntersecting)
        );
        setTarget(
          !shows.get(pinned) ? 'pinned' : !shows.get(tabs) ? 'tabs' : null
        );
      },
      {
        root: scrollParent,
        // Not counting the gap a jump leaves over the pinned apps, where the
        // tabs' section ends.
        rootMargin: `-${GAP_PX + 24}px 0px -${APPS_COVERED_BOTTOM_PX}px 0px`,
      }
    );
    observer.observe(tabs);
    observer.observe(pinned);
    return () => observer.disconnect();
  }, [enabled, openTabsRef, pinnedRef, scrollParent]);
  return target;
}

/**
 * GO: the search bar at the bottom of the Apps window, in reach of the
 * thumb. It finds the open tabs, the pinned apps and bookmarks, and every
 * published app and website; the results stack up over it, the best match
 * next to the field. The round button beside it goes to the pinned apps, or
 * back to the open tabs, and closes the search while it is open. On the pages
 * of official and community apps the field filters the page instead: nothing
 * comes up over it.
 */
function AppsBottomSearchInner({
  isVisible,
  canJump,
  filterPage = null,
  filterText = '',
  onFilterText,
  isInTopBar = false,
  scrollParent,
  openTabsRef,
  pinnedRef,
}: AppsBottomSearchProps) {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const [searchOpen, setOpen] = useState(false);
  const [searchQuery, setQuery] = useState('');
  const isFilter = Boolean(filterPage);
  const open = searchOpen && !isFilter;
  const query = isFilter ? filterText : searchQuery;
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<AppsSearchResultsHandle>(null);
  const openTabCount = useOpenAppTabCount();
  const isDark = theme.palette.mode === 'dark';

  // The top bar's own field comes and goes in the same frame.
  const setShown = useSetAtom(appsBottomSearchShownAtom);
  // A search left open when the phone is turned stays here with its text.
  const isShown = isVisible && (!isInTopBar || open || Boolean(query));
  useLayoutEffect(() => {
    setShown(isShown);
    return () => setShown(false);
  }, [isShown, setShown]);

  const close = useCallback(() => {
    setOpen(false);
    setQuery('');
    inputRef.current?.blur();
  }, []);
  // Leaving the window ends the search, and so does going to a page that is
  // filtered.
  useEffect(() => {
    if (!isVisible || isFilter) close();
  }, [close, isFilter, isVisible]);
  // Back shows the whole page again, then leaves it.
  useAndroidBack(
    () => {
      onFilterText?.('');
      return true;
    },
    {
      priority: BACK_PRIORITY.overlay,
      enabled: isFilter && Boolean(filterText) && isShown,
    }
  );
  useAndroidBack(
    () => {
      close();
      return true;
    },
    { priority: BACK_PRIORITY.overlay, enabled: open && isVisible }
  );

  const jumpTarget = useJumpTarget(
    scrollParent,
    openTabsRef,
    pinnedRef,
    isVisible && canJump && openTabCount > 0
  );
  const jump = () => {
    const pinned = pinnedRef.current;
    if (!scrollParent || !pinned) return;
    scrollParent.scrollTo({
      behavior: immersiveMotionReduced() ? 'auto' : 'smooth',
      top:
        jumpTarget === 'tabs'
          ? 0
          : scrollParent.scrollTop +
            pinned.getBoundingClientRect().top -
            scrollParent.getBoundingClientRect().top -
            GAP_PX,
    });
  };

  const onKeyDown = (event: KeyboardEvent) => {
    if (isFilter) {
      // The page has followed every letter: the keyboard makes room for it.
      if (event.key === 'Enter') inputRef.current?.blur();
      else if (event.key === 'Escape') onFilterText?.('');
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      // Held down, it asks and answers only once.
      if (!event.repeat) resultsRef.current?.submit(event.altKey);
    } else if (event.key === 'Escape') {
      close();
    } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      resultsRef.current?.move(event.key === 'ArrowDown' ? 'down' : 'up');
    }
  };

  // The page under the dimmed layer is out of reach for screen readers too.
  useEffect(() => {
    if (!open || !isShown || !scrollParent) return;
    scrollParent.inert = true;
    return () => {
      scrollParent.inert = false;
    };
  }, [isShown, open, scrollParent]);

  if (!isShown) return null;

  const fieldLabel = t(
    filterPage === 'official'
      ? 'core:search.official_apps'
      : filterPage === 'community'
        ? 'core:search.community_apps'
        : 'core:search.apps_and_tabs'
  );
  const isActive = open || Boolean(query);
  const surface = {
    backdropFilter: 'blur(18px) saturate(150%)',
    backgroundColor: isDark
      ? alpha('rgb(38, 41, 49)', 0.86)
      : alpha(theme.palette.background.paper, 0.9),
    boxShadow: isDark
      ? `0 8px 24px ${alpha('#000', 0.42)}`
      : `0 8px 24px ${alpha('#1E3248', 0.18)}`,
  } as const;
  const side = open
    ? {
        icon: <CloseRoundedIcon sx={{ fontSize: 22 }} />,
        label: t('core:search.close'),
        onClick: close,
      }
    : jumpTarget === 'pinned'
      ? {
          icon: <PushPinRoundedIcon sx={{ fontSize: 21 }} />,
          label: t('core:tabs_home.go_to_pinned', {
            postProcess: 'capitalizeFirstChar',
          }),
          onClick: jump,
        }
      : jumpTarget === 'tabs'
        ? {
            icon: <LayersRoundedIcon sx={{ fontSize: 22 }} />,
            label: t('core:tabs_home.go_to_open_tabs', {
              postProcess: 'capitalizeFirstChar',
            }),
            onClick: jump,
          }
        : null;

  return (
    <>
      {open ? (
        <Box
          aria-hidden
          onClick={close}
          onTouchMove={close}
          onWheel={close}
          sx={{
            backgroundColor: alpha(
              theme.palette.background.default,
              isDark ? 0.5 : 0.45
            ),
            inset: 0,
            position: 'absolute',
            zIndex: BAR_Z,
          }}
        />
      ) : null}
      {/* On the click, not the touch before it: with the dimmed layer gone by
          then, the click would press what was under it. */}
      <ClickAwayListener onClickAway={() => open && close()} touchEvent={false}>
        <Box
          {...{ [SECTION_SWIPE_IGNORE_ATTR]: open ? '' : undefined }}
          sx={{
            bottom: `calc(${GO_TAB_BAR_SPACE} + ${GAP_PX}px)`,
            display: 'flex',
            flexDirection: 'column',
            gap: `${GAP_PX}px`,
            justifyContent: 'flex-end',
            left: 0,
            // Up to the top of the window; the results scroll inside.
            maxHeight: `calc(100% - ${GO_TAB_BAR_SPACE} - ${2 * GAP_PX}px)`,
            mx: 'auto',
            pointerEvents: 'none',
            position: 'absolute',
            px: 1.5,
            right: 0,
            width: 'min(640px, 100%)',
            zIndex: BAR_Z,
            '& > *': { pointerEvents: 'auto' },
          }}
        >
          {open ? (
            <Box
              sx={{
                display: 'flex',
                flex: '0 1 auto',
                flexDirection: 'column',
                justifyContent: 'flex-end',
                minHeight: 0,
              }}
            >
              <AppsSearchResults
                ref={resultsRef}
                maxHeight="100%"
                onOpened={close}
                query={query}
                upward
              />
            </Box>
          ) : null}
          <Box sx={{ display: 'flex', flexShrink: 0, gap: `${GAP_PX}px` }}>
            <Box
              onClick={(event) => {
                // Its buttons do their own: Open closes the search.
                if ((event.target as Element).closest('button')) return;
                inputRef.current?.focus();
              }}
              sx={{
                ...surface,
                alignItems: 'center',
                border: `1px solid ${
                  isActive
                    ? theme.palette.primary.main
                    : alpha(theme.palette.text.primary, 0.1)
                }`,
                borderRadius: 999,
                boxSizing: 'border-box',
                cursor: 'text',
                display: 'flex',
                flex: 1,
                gap: 1,
                height: BAR_HEIGHT_PX,
                minWidth: 0,
                pl: 1.75,
                pr: isActive ? 0.5 : 1.75,
                transition: 'border-color 180ms ease',
              }}
            >
              <SearchIcon
                sx={{
                  color: isActive ? 'primary.main' : 'text.secondary',
                  flexShrink: 0,
                  fontSize: 21,
                }}
              />
              <InputBase
                autoComplete="off"
                autoCorrect="off"
                inputProps={{
                  'aria-label': fieldLabel,
                  enterKeyHint: isFilter ? 'search' : 'go',
                }}
                inputRef={inputRef}
                onChange={(event) => {
                  if (isFilter) {
                    onFilterText?.(event.target.value);
                    return;
                  }
                  setQuery(event.target.value);
                  setOpen(true);
                }}
                onFocus={() => !isFilter && setOpen(true)}
                onKeyDown={onKeyDown}
                placeholder={fieldLabel}
                sx={{
                  color: 'text.primary',
                  flex: 1,
                  fontSize: 15,
                  minWidth: 0,
                  '& .MuiInputBase-input': {
                    height: BAR_HEIGHT_PX - 2,
                    overflow: 'hidden',
                    p: 0,
                    textOverflow: 'ellipsis',
                    whiteSpace: 'nowrap',
                  },
                  '& .MuiInputBase-input::placeholder': {
                    color: 'text.secondary',
                    opacity: 1,
                  },
                }}
                value={query}
              />
              {query && (open || isFilter) ? (
                <>
                  <ButtonBase
                    aria-label={t('core:search.clear')}
                    onClick={() => {
                      if (isFilter) onFilterText?.('');
                      else setQuery('');
                      inputRef.current?.focus();
                    }}
                    sx={{ borderRadius: '50%', flexShrink: 0, p: 1.25 }}
                  >
                    <img
                      alt=""
                      src={IconClearInput}
                      style={{ height: 16, width: 16 }}
                    />
                  </ButtonBase>
                  {isFilter ? null : (
                    <ButtonBase
                      aria-label={t('core:action.open', {
                        postProcess: 'capitalizeFirstChar',
                      })}
                      onClick={() => resultsRef.current?.submit()}
                      sx={{
                        borderRadius: '50%',
                        color: 'primary.main',
                        flexShrink: 0,
                        p: 1,
                      }}
                    >
                      <ArrowOutwardIcon sx={{ fontSize: 22 }} />
                    </ButtonBase>
                  )}
                </>
              ) : null}
            </Box>
            {side ? (
              <ButtonBase
                aria-label={side.label}
                onClick={side.onClick}
                sx={{
                  ...surface,
                  border: `1px solid ${alpha(theme.palette.text.primary, 0.1)}`,
                  borderRadius: '50%',
                  boxSizing: 'border-box',
                  color: open ? 'text.secondary' : 'primary.main',
                  flexShrink: 0,
                  height: BAR_HEIGHT_PX,
                  width: BAR_HEIGHT_PX,
                  '&:active': { transform: 'scale(0.94)' },
                }}
                title={side.label}
              >
                {side.icon}
              </ButtonBase>
            ) : null}
          </Box>
        </Box>
      </ClickAwayListener>
    </>
  );
}

/** Memoized: the library renders for its own searches and filters. */
export const AppsBottomSearch = memo(AppsBottomSearchInner);
