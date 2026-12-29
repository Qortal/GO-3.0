import {
  memo,
  useState,
  useEffect,
  useCallback,
  useLayoutEffect,
  useMemo,
  useRef,
} from 'react';
import {
  AppsDesktopLibraryBody,
  AppsDesktopLibraryHeader,
  AppsLibraryContainer,
  AppsWidthLimiter,
} from './Apps-styles';
import {
  Box,
  ButtonBase,
  IconButton,
  InputBase,
  Tooltip,
  styled,
  useTheme,
} from '@mui/material';
import RefreshIcon from '@mui/icons-material/Refresh';
import { QappLibraryText } from '../../assets/Icons/QappLibraryText.tsx';
import { Spacer } from '../../common/Spacer';
import { BACK_PRIORITY, useAndroidBack } from '../../utils/androidBack';
import { executeEvent } from '../../utils/events';
import { ComposeP, ShowMessageReturnButton } from '../Group/Forum/Mail-styles';
import { ReturnIcon } from '../../assets/Icons/ReturnIcon.tsx';
import { useTranslation } from 'react-i18next';
import SearchIcon from '@mui/icons-material/Search';
import IconClearInput from '../../assets/svgs/ClearInput.svg';
import { atom, useAtom, useAtomValue } from 'jotai';
import { appSortAtom } from '../../atoms/appsAtoms';
import { ratingsWithPendingVotesAtom } from './AppPage/optimisticRatings';
import type { AppRatingData } from '../../types/ratings';
import { filterAndSortApps } from '../../atoms/appsAtoms';
import {
  SortDropdown,
  CategoryFilter,
  StatusFilter,
  StatusFilterOption,
} from './Filters';
import {
  AppsTabs,
  AppsLibraryTabValue,
  OfficialAppsTab,
  CommunityAppsTab,
  CategoriesTab,
  MyAppsTab,
  PrivateTab,
} from './AppsLibrary';
import { LibraryTabPanel } from './AppsLibrary/LibraryTabPanel';
import { VirtualAppGrid } from './AppsLibrary/VirtualAppGrid';
import { AppCardEnhanced, AppCardListItem } from './AppCard';
import {
  APPS_SEARCH_BAR_GAP_PX,
  APPS_SEARCH_BAR_HEIGHT_PX,
  withTabBarSpace,
} from '../Mobile/mobileBarHeights';
import { AppsBottomSearch } from '../Mobile/appsSearch/AppsBottomSearch';
import { PageFilterEmpty } from '../Mobile/appsSearch/PageFilterEmpty';
import { usePageFilter } from '../Mobile/appsSearch/usePageFilter';
import { AppsTopBarActions } from '../Mobile/appsTopBar/AppsTopBarActions';
import { SECTION_SURFACE_TOUCH_ACTION } from '../Mobile/sectionSwipe/sectionSwipe';
import { PinnedHome } from '../Mobile/tabsHome/PinnedHome';
import { folderToOpenAtom } from '../Mobile/tabsHome/folderToOpen';
import { OpenTabsSection } from '../Mobile/tabsHome/OpenTabsSection';
import { getOpenAppTabCount } from '../Mobile/openAppTabCount';
import {
  libraryScrollerMaxWidth,
  selectGoLibraryWide,
} from '../Mobile/tabsHome/goTabsGrid';
import { useGoLayout, useShortLandscape } from '../../layout/goLayout';

const EMPTY_RATINGS_MAP = new Map<string, AppRatingData>();
const LIST_ITEM_HEIGHT = 72;

const SearchContainer = styled(Box)(({ theme }) => ({
  display: 'flex',
  alignItems: 'center',
  backgroundColor: theme.palette.background.paper,
  borderRadius: '8px',
  padding: '0 12px',
  height: '36px',
  width: '300px',
  minWidth: '200px',
}));

const AppsLibraryDesktopInner = ({
  availableQapps,
  setMode,
  myName,
  myAddress,
  isShow,
  // GO: the Apps window is up (no app over it), whichever of its pages
  // shows: the library, an app's info, a category or a publish form.
  isWindowOpen = isShow,
  isMobile = false,
  // Apps is the section on screen (phones keep the library laid out while
  // another section shows).
  isSectionActive = true,
  categories,
  getQapps,
  externalSearchRequest,
  contentHeight,
}) => {
  // GO: phones open on the open tabs with the pinned apps under them (and
  // land there again each time the window opens, below).
  const [currentTab, setCurrentTab] = useState<AppsLibraryTabValue>(
    isMobile ? 'home' : 'official'
  );
  // The open tabs follow the tab broadcasts from the start.
  const [mountedTabs, setMountedTabs] = useState<Set<AppsLibraryTabValue>>(
    () => new Set([isMobile ? 'home' : 'official'])
  );
  // Every tab shares one scroll container; remember each tab's position.
  const tabScrollTopRef = useRef<Partial<Record<AppsLibraryTabValue, number>>>(
    {}
  );
  const [searchValue, setSearchValue] = useState('');
  const [debouncedSearchValue, setDebouncedSearchValue] = useState('');
  const [sortOption, setSortOption] = useAtom(appSortAtom);
  const [categoryFilter, setCategoryFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<StatusFilterOption>('all');
  const [scrollParent, setScrollParent] = useState<HTMLDivElement | null>(null);
  const theme = useTheme();
  // In landscape the big library logo wastes scarce vertical space, so hide it
  // and let the app grid start higher. GO: only when the window is short, so
  // tablets in landscape keep the full header.
  const isShortLandscape = useShortLandscape();
  const compactHeader = isMobile && isShortLandscape;
  const wideLibrary = useGoLayout(selectGoLibraryWide);
  const isSearchActive = searchValue.trim().length > 0;
  const showLibraryScrollbar = currentTab === 'community' && !isSearchActive;
  const { t } = useTranslation(['auth', 'core', 'group', 'question']);

  useEffect(() => {
    const handler = setTimeout(() => {
      setDebouncedSearchValue(searchValue);
    }, 350);
    return () => clearTimeout(handler);
  }, [searchValue]);

  useEffect(() => {
    setSearchValue(externalSearchRequest?.query || '');
    setDebouncedSearchValue(externalSearchRequest?.query || '');
  }, [externalSearchRequest?.nonce]);

  // GO: on these two pages the search at the bottom filters the page itself.
  const filteredPage =
    isMobile && (currentTab === 'official' || currentTab === 'community')
      ? currentTab
      : null;
  const {
    typed: filterTyped,
    setTyped: setFilterTyped,
    applied: pageFilter,
    elsewhere: filterElsewhere,
    clear: clearPageFilter,
  } = usePageFilter(filteredPage, availableQapps);

  const clearSearch = useCallback(() => {
    setSearchValue('');
    setDebouncedSearchValue('');
  }, []);

  // Shows a section; search results, if any, stay over it.
  const showSection = useCallback((tab: AppsLibraryTabValue) => {
    setCurrentTab(tab);
    setMountedTabs((prev) => {
      if (prev.has(tab)) return prev;
      const next = new Set(prev);
      next.add(tab);
      return next;
    });
  }, []);

  // An urgent update on purpose: inside a transition the tab strip itself
  // did not move until the whole switch committed, and nothing did at all
  // while other work kept the transition lanes waiting.
  const handleTabChange = useCallback(
    (tab: AppsLibraryTabValue) => {
      // Picking a tab leaves search results; otherwise the click changed
      // nothing visible (every tab looks unselected while searching).
      clearSearch();
      clearPageFilter();
      showSection(tab);
    },
    [clearPageFilter, clearSearch, showSection]
  );
  // From a page without a match to the other one, with what was typed: all of
  // the matches it was offered for, from the first one on.
  const showFilterElsewhere = useCallback(() => {
    const target = currentTab === 'official' ? 'community' : 'official';
    if (target === 'community') {
      setCategoryFilter('all');
      setStatusFilter('all');
    }
    tabScrollTopRef.current[target] = 0;
    showSection(target);
  }, [currentTab, showSection]);

  // GO: each time the Apps window comes on screen on a phone (over an app,
  // or Apps coming back from another section), it opens on the open tabs and
  // pinned apps, at the top when tabs are open. Going to an app's info, a
  // category or a publish form and back is not opening it: the section the
  // user was in stays. A search from the top bar that opened it keeps its
  // results, until the window closes; the section is picked under them. The
  // count is read, not watched, so the library does not render for the tab
  // broadcasts.
  const windowOnScreen = Boolean(isWindowOpen) && isSectionActive;
  const wasOnScreenRef = useRef(windowOnScreen);
  const landOnOpenTabsRef = useRef(false);
  useLayoutEffect(() => {
    const wasOnScreen = wasOnScreenRef.current;
    wasOnScreenRef.current = windowOnScreen;
    if (!isMobile || windowOnScreen === wasOnScreen) return;
    if (!windowOnScreen) {
      clearSearch();
      return;
    }
    landOnOpenTabsRef.current = getOpenAppTabCount() > 0;
    clearPageFilter();
    showSection('home');
  }, [clearPageFilter, clearSearch, isMobile, showSection, windowOnScreen]);
  // A folder of the pinned apps was asked for from an app's link window: to
  // their page, without the results of an earlier search over it.
  const folderToOpen = useAtomValue(folderToOpenAtom);
  useEffect(() => {
    if (isMobile && folderToOpen) handleTabChange('home');
  }, [folderToOpen, handleTabChange, isMobile]);
  // The pinned apps' "browse apps" (memoized there too).
  const browseOfficialApps = useCallback(
    () => handleTabChange('official'),
    [handleTabChange]
  );
  const openTabsRef = useRef<HTMLDivElement | null>(null);
  const pinnedRef = useRef<HTMLDivElement | null>(null);
  // Phones and tablets with the round buttons at the bottom search from
  // there; with the buttons in the top bar (landscape), the search stays
  // there with them.
  const navInTopBar = useGoLayout((l) => l.navInTopBar);
  const isLibraryShown = isMobile && Boolean(isShow) && isSectionActive;
  const isHomeShown = isLibraryShown && currentTab === 'home';
  const bottomSearchSpace =
    isMobile && !navInTopBar
      ? APPS_SEARCH_BAR_HEIGHT_PX + APPS_SEARCH_BAR_GAP_PX
      : 0;
  // My apps, in the top bar: there, and back to the first page.
  const isMyAppsShown = currentTab === 'my-apps' && !isSearchActive;
  const toggleMyApps = useCallback(
    () => handleTabChange(isMyAppsShown ? 'home' : 'my-apps'),
    [handleTabChange, isMyAppsShown]
  );

  const handleTabReselect = useCallback(() => {
    scrollParent?.scrollTo({ top: 0, behavior: 'smooth' });
  }, [scrollParent]);

  const bindScrollContainer = useCallback((node: HTMLDivElement | null) => {
    setScrollParent(node);
  }, []);

  const isSearchResultsActive = debouncedSearchValue.trim().length > 0;
  // Phones: Back shows the page under the results, then leaves it.
  useAndroidBack(
    () => {
      clearSearch();
      return true;
    },
    {
      priority: BACK_PRIORITY.section,
      enabled: isLibraryShown && isSearchResultsActive,
    }
  );

  // Record each tab's position as it scrolls (not while search results fill
  // the container), and put it back when the tab or the results go away.
  const currentTabRef = useRef(currentTab);
  currentTabRef.current = currentTab;
  const searchResultsActiveRef = useRef(isSearchResultsActive);
  searchResultsActiveRef.current = isSearchResultsActive;

  useEffect(() => {
    if (!scrollParent) return;
    const onScroll = () => {
      if (searchResultsActiveRef.current) return;
      tabScrollTopRef.current[currentTabRef.current] = scrollParent.scrollTop;
    };
    scrollParent.addEventListener('scroll', onScroll, { passive: true });
    return () => scrollParent.removeEventListener('scroll', onScroll);
  }, [scrollParent]);

  // Phones: the section buttons hide while scrolling down and come back
  // on any scroll up (or near the top).
  const [sectionsHidden, setSectionsHidden] = useState(false);
  const ignoreScrollUntilRef = useRef(0);

  useLayoutEffect(() => {
    if (!scrollParent) return;
    // A jump to the tab's own place, or to the first result, is not the user
    // scrolling.
    ignoreScrollUntilRef.current = performance.now() + 150;
    setSectionsHidden(false);
    scrollParent.scrollTop = isSearchResultsActive
      ? 0
      : (tabScrollTopRef.current[currentTab] ?? 0);
  }, [currentTab, debouncedSearchValue, isSearchResultsActive, scrollParent]);

  // Another filter: the page from its first app on. Picking another page
  // clears the filter too, and that page keeps its own place.
  const filteredRef = useRef({ page: filteredPage, text: pageFilter });
  useLayoutEffect(() => {
    const last = filteredRef.current;
    filteredRef.current = { page: filteredPage, text: pageFilter };
    if (!scrollParent || last.page !== filteredPage) return;
    if (last.text === pageFilter) return;
    ignoreScrollUntilRef.current = performance.now() + 150;
    setSectionsHidden(false);
    scrollParent.scrollTop = 0;
  }, [filteredPage, pageFilter, scrollParent]);

  // The window opened with tabs open: up to them, once the library is laid
  // out (a hidden page takes no scroll position).
  useLayoutEffect(() => {
    if (!landOnOpenTabsRef.current || !isShow || !scrollParent) return;
    landOnOpenTabsRef.current = false;
    tabScrollTopRef.current.home = 0;
    if (currentTabRef.current !== 'home' || searchResultsActiveRef.current) {
      return;
    }
    ignoreScrollUntilRef.current = performance.now() + 150;
    setSectionsHidden(false);
    scrollParent.scrollTop = 0;
  }, [isShow, scrollParent, windowOnScreen]);

  useEffect(() => {
    if (!isMobile || !scrollParent) return;
    let last = scrollParent.scrollTop;
    let run = 0;
    const onScroll = () => {
      const top = scrollParent.scrollTop;
      const delta = top - last;
      last = top;
      if (performance.now() < ignoreScrollUntilRef.current) return;
      if (top < 96) {
        run = 0;
        setSectionsHidden(false);
        return;
      }
      // Count travel in one direction, so a small wobble changes nothing.
      run = Math.sign(delta) === Math.sign(run) ? run + delta : delta;
      if (run > 28) setSectionsHidden(true);
      else if (run < -28) setSectionsHidden(false);
    };
    scrollParent.addEventListener('scroll', onScroll, { passive: true });
    return () => scrollParent.removeEventListener('scroll', onScroll);
  }, [isMobile, scrollParent]);

  // Ratings only matter (and only re-render the library) for a rating sort
  // of search results. A vote the account just sent counts at once.
  const needsRatings =
    isSearchResultsActive &&
    (sortOption === 'highest_rated' || sortOption === 'most_rated');
  const searchRatingsAtom = useMemo(
    () =>
      atom((get) =>
        needsRatings ? get(ratingsWithPendingVotesAtom) : EMPTY_RATINGS_MAP
      ),
    [needsRatings]
  );
  const searchRatings = useAtomValue(searchRatingsAtom);

  const searchResults = useMemo(() => {
    if (!isSearchResultsActive) return [];
    return filterAndSortApps(availableQapps, {
      sort: sortOption,
      category: 'all',
      status: 'all',
      search: debouncedSearchValue,
      ratingsMap: searchRatings,
    });
  }, [
    availableQapps,
    debouncedSearchValue,
    isSearchResultsActive,
    searchRatings,
    sortOption,
  ]);

  const renderTabContent = () => {
    if (isSearchResultsActive) {
      return (
        <AppsWidthLimiter isMobile={isMobile}>
          <Box
            sx={{
              alignItems: 'center',
              display: 'flex',
              justifyContent: 'space-between',
              width: '100%',
            }}
          >
            <Box
              sx={{
                color: theme.palette.text.primary,
                fontSize: '20px',
                fontWeight: 600,
              }}
            >
              {/* A phone has no field here that shows the words. */}
              {isMobile
                ? debouncedSearchValue
                : t('core:action.search_apps', {
                    postProcess: 'capitalizeFirstChar',
                  })}{' '}
              ({searchResults.length})
            </Box>
          </Box>

          {/* Not before the library has its apps: nobody knows yet. */}
          {searchResults.length === 0 && availableQapps.length > 0 ? (
            <PageFilterEmpty />
          ) : null}
          {isMobile ? (
            // Hundreds of rows at once kept a phone busy for seconds, while
            // the keyboard's place stayed black: only those on screen.
            <VirtualAppGrid
              apps={searchResults}
              columns={1}
              enabled={Boolean(isShow)}
              gap={0}
              itemHeight={LIST_ITEM_HEIGHT}
              overscan={4}
              renderApp={(app) => <AppCardListItem app={app} myName={myName} />}
              scrollElement={scrollParent}
            />
          ) : (
            <Box
              sx={{
                display: 'grid',
                gap: '16px',
                gridTemplateColumns: 'repeat(auto-fill, minmax(320px, 1fr))',
                width: '100%',
              }}
            >
              {searchResults.map((app) => (
                <AppCardEnhanced
                  key={`${app?.service}-${app?.name}`}
                  app={app}
                  myName={myName}
                />
              ))}
            </Box>
          )}
        </AppsWidthLimiter>
      );
    }

    const isTabActive = (tab: AppsLibraryTabValue) => currentTab === tab;

    return (
      <>
        {isMobile ? (
          <LibraryTabPanel
            activeTab={currentTab}
            isMounted={mountedTabs.has('home')}
            isSearchActive={isSearchResultsActive}
            tab="home"
          >
            <Box ref={openTabsRef}>
              <OpenTabsSection
                isVisible={isHomeShown && !isSearchResultsActive}
              />
            </Box>
            <Box ref={pinnedRef}>
              <PinnedHome
                bottomSpacePx={bottomSearchSpace}
                isVisible={isHomeShown && !isSearchResultsActive}
                onBrowseApps={browseOfficialApps}
                scrollParent={scrollParent}
              />
            </Box>
          </LibraryTabPanel>
        ) : null}

        <LibraryTabPanel
          activeTab={currentTab}
          isMounted={mountedTabs.has('official')}
          isSearchActive={isSearchResultsActive}
          tab="official"
        >
          <OfficialAppsTab
            availableQapps={availableQapps}
            isActive={isTabActive('official')}
            isMobile={isMobile}
            elsewhere={filterElsewhere}
            myName={myName}
            onShowElsewhere={showFilterElsewhere}
            searchValue={isMobile ? pageFilter : debouncedSearchValue}
          />
        </LibraryTabPanel>

        <LibraryTabPanel
          activeTab={currentTab}
          isMounted={mountedTabs.has('community')}
          isSearchActive={isSearchResultsActive}
          tab="community"
        >
          <CommunityAppsTab
            availableQapps={availableQapps}
            categories={categories}
            categoryValue={categoryFilter}
            elsewhere={filterElsewhere}
            isActive={isTabActive('community')}
            isMobile={isMobile}
            myName={myName}
            onCategoryChange={setCategoryFilter}
            onShowElsewhere={showFilterElsewhere}
            onSortChange={setSortOption}
            onStatusChange={setStatusFilter}
            scrollParent={scrollParent}
            searchValue={isMobile ? pageFilter : debouncedSearchValue}
            sortValue={sortOption}
            statusValue={statusFilter}
          />
        </LibraryTabPanel>

        {/* On phones a filter of the community apps. */}
        <LibraryTabPanel
          activeTab={currentTab}
          isMounted={mountedTabs.has('categories')}
          isSearchActive={isSearchResultsActive}
          tab="categories"
        >
          <CategoriesTab
            availableQapps={availableQapps}
            categories={categories}
            isMobile={isMobile}
            myName={myName}
            searchValue={debouncedSearchValue}
          />
        </LibraryTabPanel>

        <LibraryTabPanel
          activeTab={currentTab}
          isMounted={mountedTabs.has('my-apps')}
          isSearchActive={isSearchResultsActive}
          tab="my-apps"
        >
          <MyAppsTab
            availableQapps={availableQapps}
            isMobile={isMobile}
            myName={myName}
            onReload={getQapps}
            searchValue={debouncedSearchValue}
            setMode={setMode}
          />
        </LibraryTabPanel>

        {/* On phones a button in the top bar. */}
        <LibraryTabPanel
          activeTab={currentTab}
          isMounted={mountedTabs.has('private')}
          isSearchActive={isSearchResultsActive}
          tab="private"
        >
          <PrivateTab myAddress={myAddress} myName={myName} />
        </LibraryTabPanel>
      </>
    );
  };

  return (
    <AppsLibraryContainer
      sx={{
        display: !isShow && 'none',
        padding: '0px',
        height: contentHeight || '100%',
        overflow: 'hidden',
        paddingTop: isMobile ? 0 : '30px',
        // The search bar at the bottom is placed in it.
        position: 'relative',
      }}
    >
      {/* Fixed Header Section (wide screens; phones put the section buttons
          in the scroller, see below) */}
      <Box
        sx={{
          position: 'sticky',
          top: 0,
          zIndex: 1,
          backgroundColor: 'background.default',
          width: '100%',
          display: isMobile ? 'none' : 'flex',
          flexDirection: 'column',
          alignItems: 'center',
        }}
      >
        <AppsDesktopLibraryHeader
          sx={{
            maxWidth: '1500px',
            width: isMobile ? '100%' : '90%',
            px: isMobile ? 1.5 : 0,
            mb: isMobile ? 0 : 0,
          }}
        >
          {isMobile ? (
            // Phones: no big title; the section buttons get the room.
            <Box sx={{ height: compactHeader ? 4 : 10 }} />
          ) : (
            <AppsWidthLimiter isMobile={isMobile}>
              <Box
                sx={{
                  alignItems: 'center',
                  display: 'flex',
                  justifyContent: 'flex-start',
                  width: '100%',
                }}
              >
                <QappLibraryText />
              </Box>
            </AppsWidthLimiter>
          )}
        </AppsDesktopLibraryHeader>

        <Box
          sx={{
            maxWidth: '1500px',
            width: isMobile ? '100%' : '90%',
            px: isMobile ? (compactHeader ? 3 : 1.5) : 0,
          }}
        >
          {!isMobile ? <Spacer height="20px" /> : null}

          {!isMobile ? (
            <ShowMessageReturnButton
              sx={{ padding: '2px' }}
              onClick={() => {
                executeEvent('navigateBack', {});
              }}
            >
              <ReturnIcon />
              <ComposeP sx={{ fontSize: '18px' }}>
                {t('core:action.return_apps_dashboard', {
                  postProcess: 'capitalizeFirstChar',
                })}
              </ComposeP>
            </ShowMessageReturnButton>
          ) : null}

          {!isMobile ? <Spacer height="20px" /> : null}

          {/* Tabs + Search/Filter — single column, shared center axis */}
          <Box
            sx={{
              alignItems: 'center',
              display: 'flex',
              flexDirection: 'column',
              gap: isMobile ? '12px' : '12px',
              width: '100%',
            }}
          >
            {!isMobile ? (
              <AppsTabs
                currentTab={currentTab}
                isSearchActive={isSearchActive}
                onTabChange={handleTabChange}
                onTabReselect={handleTabReselect}
              />
            ) : null}

            <Box
              sx={{
                alignItems: 'center',
                display: 'flex',
                flexWrap: 'wrap',
                gap: '12px',
                justifyContent: isMobile ? 'flex-start' : 'center',
                width: '100%',
              }}
            >
              {!isMobile && currentTab !== 'private' && (
                <>
                  <SearchContainer>
                    <SearchIcon sx={{ color: theme.palette.text.secondary }} />
                    <InputBase
                      value={searchValue}
                      onChange={(e) => setSearchValue(e.target.value)}
                      sx={{ flex: 1, ml: 1, fontSize: '14px' }}
                      placeholder={t('core:action.search_apps', {
                        postProcess: 'capitalizeFirstChar',
                      })}
                    />
                    {searchValue && (
                      <ButtonBase onClick={() => setSearchValue('')}>
                        <img src={IconClearInput} alt="clear" />
                      </ButtonBase>
                    )}
                  </SearchContainer>

                  {getQapps && (
                    <Tooltip
                      title={t('core:action.refetch_apps_websites_list', {
                        postProcess: 'capitalizeFirstChar',
                      })}
                    >
                      <IconButton
                        onClick={() => getQapps()}
                        aria-label={t(
                          'core:action.refetch_apps_websites_list',
                          {
                            postProcess: 'capitalizeFirstChar',
                          }
                        )}
                        sx={{ color: theme.palette.text.secondary }}
                      >
                        <RefreshIcon />
                      </IconButton>
                    </Tooltip>
                  )}
                </>
              )}

              {currentTab === 'community' && !isMobile ? (
                <Box
                  sx={{
                    alignItems: 'center',
                    display: 'flex',
                    flexWrap: 'wrap',
                    gap: '12px',
                    justifyContent: 'center',
                    width: '100%',
                  }}
                >
                  <SortDropdown value={sortOption} onChange={setSortOption} />
                  <CategoryFilter
                    value={categoryFilter}
                    onChange={setCategoryFilter}
                    categories={categories}
                  />
                  <StatusFilter
                    value={statusFilter}
                    onChange={setStatusFilter}
                  />
                </Box>
              ) : null}
            </Box>
          </Box>

          <Spacer height={isMobile ? '16px' : '20px'} />
        </Box>
      </Box>

      {/* Scrollable Content Section */}
      <AppsDesktopLibraryBody
        sx={{
          alignItems: 'center',
          flex: 1,
          overflow: 'hidden',
          padding: '0px',
        }}
      >
        <AppsDesktopLibraryBody
          ref={bindScrollContainer}
          sx={{
            alignItems: 'center',
            boxSizing: 'border-box',
            flex: 1,
            maxWidth: libraryScrollerMaxWidth(wideLibrary),
            minHeight: 0,
            msOverflowStyle: 'none',
            // Only scroll vertically; clipping horizontal overflow keeps app
            // cards inside the padded area (no spill past the right edge) and
            // stops the width jitter that made the community grid glitch.
            overflowX: 'hidden',
            overflowY: 'auto',
            // A sideways start is the section swipe's, never a scroll; the
            // carousels inside keep their own sideways scrolling.
            touchAction: isMobile ? SECTION_SURFACE_TOUCH_ACTION : undefined,
            // Landscape has spare width; pull the content in from the edges.
            px: isMobile ? (compactHeader ? 3 : 2) : 0,
            // Clear of the floating tab buttons while they are over it.
            pb: isMobile
              ? withTabBarSpace(
                  32 + bottomSearchSpace,
                  `calc(${32 + bottomSearchSpace}px + var(--safe-area-inset-bottom, env(safe-area-inset-bottom, 0px)))`
                )
              : 0,
            scrollbarWidth: showLibraryScrollbar ? 'auto' : 'none',
            width: isMobile ? '100%' : '90%',
            '& > *': isMobile
              ? {
                  maxWidth: '100%',
                  width: '100%',
                }
              : undefined,
            '&::-webkit-scrollbar': {
              display: showLibraryScrollbar ? 'initial' : 'none',
            },
          }}
        >
          {isMobile ? (
            // Phones: the section buttons scroll with the page and step
            // aside while scrolling down; scrolling up brings them back.
            <Box
              sx={{
                backgroundColor: 'background.default',
                pb: 1.5,
                position: 'sticky',
                pt: compactHeader ? 0.5 : 1.25,
                top: 0,
                transform: sectionsHidden ? 'translateY(-100%)' : 'none',
                transition: 'transform 280ms cubic-bezier(0.2, 0.9, 0.25, 1)',
                zIndex: 3,
              }}
            >
              <AppsTabs
                currentTab={currentTab}
                isMobile
                isSearchActive={isSearchActive}
                onTabChange={handleTabChange}
                onTabReselect={handleTabReselect}
              />
            </Box>
          ) : null}
          {renderTabContent()}
        </AppsDesktopLibraryBody>
      </AppsDesktopLibraryBody>
      {isMobile ? (
        <>
          <AppsBottomSearch
            canJump={currentTab === 'home' && !isSearchResultsActive}
            filterPage={isSearchResultsActive ? null : filteredPage}
            filterText={filterTyped}
            isInTopBar={navInTopBar}
            isVisible={isLibraryShown}
            onFilterText={setFilterTyped}
            openTabsRef={openTabsRef}
            pinnedRef={pinnedRef}
            scrollParent={scrollParent}
          />
          <AppsTopBarActions
            isMyAppsShown={isMyAppsShown}
            isShown={isLibraryShown}
            myAddress={myAddress}
            myName={myName}
            onToggleMyApps={toggleMyApps}
          />
        </>
      ) : null}
    </AppsLibraryContainer>
  );
};

/**
 * Memoized: AppsDesktop renders for its tabs, the selected tab and its mode
 * (opening a Q-App goes through several of those), and the library and
 * Pinned home behind the app need none of them.
 */
export const AppsLibraryDesktop = memo(AppsLibraryDesktopInner);
