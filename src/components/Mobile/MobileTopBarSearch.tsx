import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
} from 'react';
import {
  Box,
  ButtonBase,
  ClickAwayListener,
  IconButton,
  InputBase,
  Paper,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import SearchIcon from '@mui/icons-material/Search';
import ArrowOutwardIcon from '@mui/icons-material/ArrowOutward';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import LinkIcon from '@mui/icons-material/Link';
import ShareRoundedIcon from '@mui/icons-material/ShareRounded';
import ContentCopyRoundedIcon from '@mui/icons-material/ContentCopyRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import PushPinRoundedIcon from '@mui/icons-material/PushPinRounded';
import { Capacitor } from '@capacitor/core';
import { Share } from '@capacitor/share';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import { availableQappsAtom } from '../../atoms/appsAtoms';
import IconClearInput from '../../assets/svgs/ClearInput.svg';
import { executeEvent } from '../../utils/events';
import { MOBILE_TOP_BAR_HEIGHT_PX } from './mobileBarHeights';
import { useSoftKeyboardInset } from '../../hooks/useSoftKeyboardInset';
import { isGoLayout, useGoLayout } from '../../layout/goLayout';
import { computeSearchResultsMaxHeight } from './goShellLayout';
import type { TopBarPin } from './useTopBarPin';
import {
  SAFE_AREA_LEFT,
  SAFE_AREA_RIGHT,
  SAFE_AREA_TOP,
} from '../../utils/mobileSafeArea';
import {
  MOBILE_APPS_SEARCH_PLACEHOLDER,
  canOpenQueryAsQortalLink,
  openAppsSearchLink,
} from './appsDashboardSearch';
import {
  AppsSearchResults,
  type AppsSearchResultsHandle,
} from './appsSearch/AppsSearchResults';

const readSafeAreaBottom = () => {
  try {
    const value = Number.parseFloat(
      getComputedStyle(document.documentElement).getPropertyValue(
        '--safe-area-inset-bottom'
      )
    );
    return Number.isFinite(value) ? value : 0;
  } catch {
    return 0;
  }
};

type MobileTopBarSearchProps = {
  activeTabUrl?: string;
  activeTabTitle?: string;
  activeTabId?: string;
  onRefreshActiveTab?: () => void;
  expanded: boolean;
  onExpandedChange: (expanded: boolean) => void;
  showActiveTabUrl?: boolean;
  /** Pins the app on screen to the pinned apps and bookmarks, as the
   * desktop Hub's search bar does; shown with the address. */
  pin?: TopBarPin | null;
  /** The bar floats see-through on a page's own colour (immersive mode):
   * the field is a neutral tint of it, not GO's paper. */
  floating?: boolean;
};

export const MobileTopBarSearch = ({
  activeTabUrl = '',
  activeTabTitle = '',
  activeTabId = '',
  onRefreshActiveTab,
  expanded,
  onExpandedChange,
  showActiveTabUrl = false,
  pin = null,
  floating = false,
}: MobileTopBarSearchProps) => {
  const theme = useTheme();
  // Tablet tier (600-900px): give the collapsed search more room.
  const isTablet = useMediaQuery(theme.breakpoints.between('sm', 'md'));
  const availableQapps = useAtomValue(availableQappsAtom);
  const [query, setQuery] = useState('');
  const [draftTouched, setDraftTouched] = useState(false);
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const searchContainerRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const resultsRef = useRef<AppsSearchResultsHandle>(null);
  const { t } = useTranslation(['core']);

  const showDropdown =
    expanded &&
    dropdownOpen &&
    !showActiveTabUrl &&
    !(activeTabUrl && !draftTouched);

  useEffect(() => {
    if (draftTouched) return;
    if (showActiveTabUrl && activeTabUrl) {
      setQuery(activeTabUrl);
      return;
    }
    if (!expanded) {
      setQuery('');
    }
  }, [activeTabUrl, draftTouched, expanded, showActiveTabUrl]);

  useEffect(() => {
    if (!expanded) {
      setDraftTouched(false);
    }
  }, [expanded]);

  useEffect(() => {
    if (!expanded) {
      setDropdownOpen(false);
      return;
    }
    // Active-tab address editing: show the Share/Copy/Edit/Refresh card first;
    // open suggestions only once the user starts changing the draft.
    if (showActiveTabUrl || (activeTabUrl && !draftTouched)) {
      setDropdownOpen(false);
      const timer = window.setTimeout(() => {
        inputRef.current?.focus();
        if (activeTabUrl && !draftTouched) {
          inputRef.current?.select();
        }
      }, 60);
      return () => window.clearTimeout(timer);
    }
    setDropdownOpen(true);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 60);
    return () => window.clearTimeout(timer);
  }, [activeTabUrl, draftTouched, expanded, showActiveTabUrl]);

  const collapse = useCallback(() => {
    setDraftTouched(false);
    setQuery(showActiveTabUrl && activeTabUrl ? activeTabUrl : '');
    setDropdownOpen(false);
    onExpandedChange(false);
  }, [activeTabUrl, onExpandedChange, showActiveTabUrl]);

  const currentUrl = (query.trim() || activeTabUrl).trim();
  // Only while the address field is open for editing — never while browsing.
  const showUrlActions = expanded && Boolean(activeTabUrl);

  // The results reach down to just above the keyboard (the visible part of
  // the screen), or above the round tab buttons while it is closed.
  const keyboardInset = useSoftKeyboardInset();
  // GO: no bottom bar to clear while the nav sits in the top bar.
  const navInTopBar = useGoLayout((l) => l.navInTopBar);
  const resultsBoxRef = useRef<HTMLDivElement | null>(null);
  const [panelMaxHeight, setPanelMaxHeight] = useState<number | null>(null);
  useLayoutEffect(() => {
    if (!showDropdown) return;
    const measure = () => {
      const box = resultsBoxRef.current;
      if (!box) return;
      const top = box.getBoundingClientRect().top;
      const viewport = window.visualViewport;
      const visibleBottom = viewport
        ? viewport.offsetTop + viewport.height
        : window.innerHeight;
      setPanelMaxHeight(
        computeSearchResultsMaxHeight({
          visibleBottom,
          top,
          keyboardInset,
          navInTopBar,
          safeBottom: readSafeAreaBottom(),
          go: isGoLayout(),
        })
      );
    };
    measure();
    const viewport = window.visualViewport;
    viewport?.addEventListener('resize', measure);
    viewport?.addEventListener('scroll', measure);
    window.addEventListener('resize', measure);
    return () => {
      viewport?.removeEventListener('resize', measure);
      viewport?.removeEventListener('scroll', measure);
      window.removeEventListener('resize', measure);
    };
  }, [keyboardInset, navInTopBar, showDropdown, showUrlActions]);
  // GO tablets and landscape: a readable column, not a full-width strip.
  const resultsNarrow = useGoLayout((l) => l.go && l.widthClass !== 'compact');
  const displayTitle =
    activeTabTitle.trim() ||
    (activeTabUrl ? activeTabUrl.replace(/^qortal:\/\//i, '') : '');

  // Share / Copy / Refresh each close the address window once tapped.
  const handleCopyUrl = useCallback(async () => {
    if (!currentUrl) return;
    try {
      await navigator.clipboard.writeText(currentUrl);
    } catch {
      // Clipboard can fail in locked WebViews; ignore quietly.
    }
    collapse();
  }, [collapse, currentUrl]);

  const handleShareUrl = useCallback(async () => {
    if (!currentUrl) return;
    // Close first so the share sheet opens over the page, not the edit bar.
    collapse();
    try {
      // Native Android/iOS share sheet (chooser). Prefer Capacitor over
      // navigator.share — WebView often lacks a real OS share target list.
      if (Capacitor.isNativePlatform()) {
        await Share.share({
          title: displayTitle || 'Qortal',
          text: currentUrl,
          dialogTitle: 'Share link',
        });
        return;
      }
      if (typeof navigator.share === 'function') {
        await navigator.share({
          title: displayTitle || 'Qortal',
          text: currentUrl,
        });
      }
    } catch {
      // User cancelled the share sheet — do nothing.
    }
  }, [collapse, currentUrl, displayTitle]);

  const handleRefresh = useCallback(() => {
    if (onRefreshActiveTab) {
      onRefreshActiveTab();
    } else if (activeTabId) {
      executeEvent('refreshApp', { tabId: activeTabId });
    } else {
      return;
    }
    collapse();
  }, [activeTabId, collapse, onRefreshActiveTab]);

  const urlActionButtonSx = {
    borderRadius: '50%',
    color: theme.palette.text.secondary,
    flexShrink: 0,
    p: 0.85,
    '&:active': {
      backgroundColor: alpha(theme.palette.text.primary, 0.08),
      color: theme.palette.text.primary,
    },
  } as const;

  const urlActions = showUrlActions ? (
    <Box
      sx={{
        alignItems: 'center',
        display: 'inline-flex',
        flexShrink: 0,
        gap: 0.25,
        width: 'auto',
      }}
      onClick={(event) => event.stopPropagation()}
      onMouseDown={(event) => event.stopPropagation()}
    >
      <IconButton
        aria-label="Share link"
        size="medium"
        onClick={() => void handleShareUrl()}
        sx={urlActionButtonSx}
      >
        <ShareRoundedIcon sx={{ fontSize: 24 }} />
      </IconButton>
      <IconButton
        aria-label="Copy link"
        size="medium"
        onClick={() => void handleCopyUrl()}
        sx={urlActionButtonSx}
      >
        <ContentCopyRoundedIcon sx={{ fontSize: 24 }} />
      </IconButton>
      <IconButton
        aria-label="Refresh"
        size="medium"
        onClick={handleRefresh}
        disabled={!activeTabId && !onRefreshActiveTab}
        sx={urlActionButtonSx}
      >
        <RefreshRoundedIcon sx={{ fontSize: 24 }} />
      </IconButton>
    </Box>
  ) : null;

  // Something was opened from the results.
  const onOpened = useCallback(() => {
    setQuery('');
    collapse();
  }, [collapse]);

  const handleSubmit = useCallback(() => {
    if (resultsRef.current) {
      resultsRef.current.submit();
      return;
    }
    // The address as it stands, not typed in yet: no results to pick from.
    if (
      canOpenQueryAsQortalLink(query) &&
      openAppsSearchLink(query, availableQapps)
    ) {
      onOpened();
    }
  }, [availableQapps, onOpened, query]);

  const handleKeyDown = useCallback(
    (event: React.KeyboardEvent) => {
      if (event.key === 'Enter') {
        event.preventDefault();
        handleSubmit();
      } else if (event.key === 'Escape') {
        collapse();
      } else if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        if (!resultsRef.current) return;
        event.preventDefault();
        resultsRef.current.move(event.key === 'ArrowDown' ? 'down' : 'up');
      }
    },
    [collapse, handleSubmit]
  );

  const pinLabel = pin
    ? t(pin.pinned ? 'core:action.unpin' : 'core:action.pin', {
        postProcess: 'capitalizeFirstChar',
      })
    : '';
  const pinButton =
    pin && showActiveTabUrl && !expanded ? (
      <ButtonBase
        aria-label={pinLabel}
        aria-pressed={pin.pinned}
        title={pinLabel}
        // The address opens for editing on a tap; the pin is a tap of its own.
        onClick={(event) => {
          event.stopPropagation();
          pin.toggle();
        }}
        onMouseDown={(event) => event.stopPropagation()}
        sx={{
          alignItems: 'center',
          borderRadius: '50%',
          color: pin.pinned
            ? theme.palette.primary.main
            : theme.palette.text.secondary,
          display: 'flex',
          flexShrink: 0,
          height: 28,
          justifyContent: 'center',
          // Into the bar's right padding: a 28 px target that doesn't take
          // room from the address.
          mr: -0.75,
          width: 28,
          '&:active': {
            backgroundColor: alpha(theme.palette.text.primary, 0.08),
          },
        }}
      >
        <PushPinRoundedIcon
          sx={{
            fontSize: 17,
            transform: pin.pinned ? 'rotate(-18deg)' : 'rotate(0deg)',
            transition: 'transform 140ms ease',
          }}
        />
      </ButtonBase>
    ) : null;

  const searchField = (
    <Paper
      elevation={0}
      sx={{
        alignItems: 'center',
        backgroundColor:
          theme.palette.mode === 'dark'
            ? 'rgba(255,255,255,0.06)'
            : floating && !expanded
              ? alpha(theme.palette.common.black, 0.045)
              : theme.palette.background.paper,
        border: `1px solid ${
          expanded ? theme.palette.primary.main : theme.palette.divider
        }`,
        borderRadius: expanded ? '14px' : '999px',
        boxShadow: expanded
          ? `0 0 0 1px ${theme.palette.primary.main}22`
          : 'none',
        display: 'flex',
        gap: 0.75,
        minWidth: 0,
        px: expanded ? 1 : 1.25,
        py: expanded ? 0.35 : 0.25,
        transition:
          'border-color 180ms ease, box-shadow 180ms ease, border-radius 180ms ease',
        width: '100%',
      }}
    >
      {!expanded ? (
        showActiveTabUrl ? (
          <LinkIcon
            sx={{
              color: theme.palette.primary.main,
              flexShrink: 0,
              fontSize: 16,
            }}
          />
        ) : (
          <SearchIcon
            sx={{ color: theme.palette.text.secondary, fontSize: 16 }}
          />
        )
      ) : null}
      <InputBase
        inputRef={inputRef}
        readOnly={showActiveTabUrl && !expanded}
        value={query}
        onChange={(event) => {
          setDraftTouched(true);
          setQuery(event.target.value);
          setDropdownOpen(true);
        }}
        onFocus={() => {
          if (!expanded) {
            onExpandedChange(true);
            return;
          }
          if (!showActiveTabUrl) {
            setDropdownOpen(true);
          }
        }}
        onKeyDown={handleKeyDown}
        placeholder={
          showActiveTabUrl ? undefined : MOBILE_APPS_SEARCH_PLACEHOLDER
        }
        autoComplete="off"
        autoCorrect="off"
        inputProps={{
          'aria-label': t('core:action.search_apps_or_link', {
            postProcess: 'capitalizeFirstChar',
          }),
        }}
        sx={{
          flex: 1,
          fontSize: expanded ? '15px' : '12px',
          minWidth: 0,
          color: theme.palette.text.primary,
          '& .MuiInputBase-input': {
            fontFamily: showActiveTabUrl
              ? 'ui-monospace, SFMono-Regular, SF Mono, Menlo, monospace'
              : undefined,
            fontSize: showActiveTabUrl && !expanded ? '11px' : undefined,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            py: expanded ? 0.85 : 0.55,
          },
          '& .MuiInputBase-input::placeholder': {
            color: theme.palette.text.secondary,
            opacity: 1,
          },
        }}
      />
      {pinButton}
      {expanded && query ? (
        <ButtonBase
          onClick={() => {
            setQuery('');
            inputRef.current?.focus();
          }}
          sx={{ borderRadius: '50%', p: 0.5, flexShrink: 0 }}
          aria-label={t('core:search.clear')}
        >
          <img src={IconClearInput} alt="" style={{ width: 16, height: 16 }} />
        </ButtonBase>
      ) : null}
      {expanded ? (
        <ButtonBase
          onClick={handleSubmit}
          sx={{
            borderRadius: '50%',
            color: query
              ? theme.palette.primary.main
              : theme.palette.text.secondary,
            flexShrink: 0,
            p: 0.75,
          }}
          aria-label="Search"
        >
          <ArrowOutwardIcon sx={{ fontSize: 20 }} />
        </ButtonBase>
      ) : null}
    </Paper>
  );

  const searchChromeZ = 1300 + 4;
  const resultsTop = showUrlActions
    ? `calc(${MOBILE_TOP_BAR_HEIGHT_PX}px + ${SAFE_AREA_TOP} + 48px)`
    : `calc(${MOBILE_TOP_BAR_HEIGHT_PX}px + ${SAFE_AREA_TOP})`;

  const resultsPanel = showDropdown ? (
    <Box
      ref={resultsBoxRef}
      sx={{
        left: `max(10px, ${SAFE_AREA_LEFT})`,
        position: 'fixed',
        right: resultsNarrow ? 'auto' : `max(10px, ${SAFE_AREA_RIGHT})`,
        top: `calc(${resultsTop} + 6px)`,
        width: resultsNarrow ? 'min(640px, calc(100% - 20px))' : undefined,
        zIndex: searchChromeZ + 2,
      }}
    >
      <AppsSearchResults
        ref={resultsRef}
        // Down to just above the keyboard, or above the round tab buttons
        // while it is closed (measured, see panelMaxHeight).
        maxHeight={
          panelMaxHeight !== null
            ? `${panelMaxHeight}px`
            : `calc(100dvh - ${MOBILE_TOP_BAR_HEIGHT_PX}px - ${SAFE_AREA_TOP} - 72px)`
        }
        onOpened={onOpened}
        // Only the app over the page is on screen; from Home it can be
        // switched to.
        onScreenTabId={activeTabUrl ? activeTabId : undefined}
        query={query}
      />
    </Box>
  ) : null;

  const actionsBarBackground =
    theme.palette.mode === 'dark'
      ? 'rgb(34, 36, 42)'
      : theme.palette.background.paper;

  const urlActionsCard = showUrlActions ? (
    <Paper
      elevation={0}
      sx={{
        alignItems: 'center',
        backgroundColor: actionsBarBackground,
        backgroundImage: 'none',
        border: `1px solid ${theme.palette.divider}`,
        borderRadius: '999px',
        display: 'inline-flex',
        mt: 0.75,
        px: 0.5,
        py: 0.2,
        position: 'absolute',
        right: 0,
        top: `calc(100% + 2px)`,
        width: 'fit-content',
        zIndex: 2,
      }}
    >
      {urlActions}
    </Paper>
  ) : null;

  if (expanded) {
    return (
      <>
        {/* Covers the open app/page below so scroll/touch dismisses search.
            Also keeps immersive mode's bars out while search is open. */}
        <Box
          aria-hidden
          data-immersive-hold
          onClick={collapse}
          onWheel={collapse}
          onTouchMove={collapse}
          sx={{
            backgroundColor: 'transparent',
            bottom: 0,
            left: 0,
            position: 'fixed',
            right: 0,
            top: `calc(${MOBILE_TOP_BAR_HEIGHT_PX}px + ${SAFE_AREA_TOP})`,
            zIndex: searchChromeZ,
          }}
        />
        {/* On the click, not the touch before it: with the layer above gone
            by then, the click would press the page under it. */}
        <ClickAwayListener onClickAway={collapse} touchEvent={false}>
          <Box
            ref={searchContainerRef}
            sx={{
              '@keyframes searchOverlayIn': {
                from: {
                  opacity: 0,
                  transform: 'scaleX(0.92)',
                },
                to: {
                  opacity: 1,
                  transform: 'scaleX(1)',
                },
              },
              animation:
                'searchOverlayIn 220ms cubic-bezier(0.22, 1, 0.36, 1) forwards',
              backgroundColor:
                theme.palette.mode === 'dark'
                  ? 'rgb(28, 30, 36)'
                  : theme.palette.background.paper,
              // Fixed chrome so the action strip stays above the dismiss layer
              // (absolute-inside-top-bar was stacking under the fixed backdrop).
              left: 0,
              paddingLeft: `max(10px, ${SAFE_AREA_LEFT})`,
              paddingRight: `max(10px, ${SAFE_AREA_RIGHT})`,
              paddingTop: SAFE_AREA_TOP,
              position: 'fixed',
              right: 0,
              top: 0,
              transformOrigin: 'center right',
              zIndex: searchChromeZ + 1,
            }}
          >
            <Box
              sx={{
                alignItems: 'center',
                display: 'flex',
                gap: 0.75,
                minHeight: MOBILE_TOP_BAR_HEIGHT_PX,
                position: 'relative',
                width: '100%',
              }}
            >
              <IconButton
                aria-label={t('core:search.close')}
                edge="start"
                onClick={collapse}
                size="small"
                sx={{ flexShrink: 0 }}
              >
                <CloseRoundedIcon sx={{ fontSize: 20 }} />
              </IconButton>
              <Box sx={{ flex: 1, minWidth: 0 }}>{searchField}</Box>
              {urlActionsCard}
            </Box>
            {resultsPanel}
          </Box>
        </ClickAwayListener>
      </>
    );
  }

  return (
    <ClickAwayListener onClickAway={() => setDropdownOpen(false)}>
      <Box
        ref={searchContainerRef}
        onClick={() => {
          if (showActiveTabUrl && !expanded) {
            onExpandedChange(true);
            return;
          }
          if (!showActiveTabUrl) {
            onExpandedChange(true);
          }
        }}
        sx={{
          cursor: 'text',
          flex: 1,
          maxWidth: showActiveTabUrl
            ? '100%'
            : expanded
              ? '100%'
              : isTablet
                ? 420
                : 240,
          minWidth: showActiveTabUrl ? 0 : 64,
          mx: showActiveTabUrl ? 0 : 0.25,
          transition: 'max-width 220ms ease, margin 220ms ease',
        }}
      >
        {searchField}
      </Box>
    </ClickAwayListener>
  );
};
