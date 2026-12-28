import { Box, ButtonBase, Tab, Tabs, styled, useTheme } from '@mui/material';
import { alpha, type Theme } from '@mui/material/styles';
import LayersRoundedIcon from '@mui/icons-material/LayersRounded';
import VerifiedRoundedIcon from '@mui/icons-material/VerifiedRounded';
import PublicRoundedIcon from '@mui/icons-material/PublicRounded';
import type { SvgIconComponent } from '@mui/icons-material';
import { useTranslation } from 'react-i18next';
import { useOpenAppTabCount } from '../../Mobile/openAppTabCount';
import { MOUSE_QUERY } from '../../../utils/pointerMedia';

export type AppsLibraryTabValue =
  // GO: the phone's open tabs and pinned apps, first in the Apps window.
  'home' | 'official' | 'community' | 'categories' | 'my-apps' | 'private';

interface AppsTabsProps {
  currentTab: AppsLibraryTabValue;
  isMobile?: boolean;
  isSearchActive?: boolean;
  onTabChange: (tab: AppsLibraryTabValue) => void;
  /** Tapping the tab that is already selected (MUI fires no onChange). */
  onTabReselect?: (tab: AppsLibraryTabValue) => void;
}

const StyledTabs = styled(Tabs, {
  shouldForwardProp: (prop) => prop !== 'isMobile',
})<{ isMobile?: boolean }>(({ theme, isMobile }) => ({
  backgroundColor: theme.palette.background.paper,
  borderRadius: '8px',
  minHeight: isMobile ? '40px' : '42px',
  padding: isMobile ? '3px' : '4px',
  width: isMobile ? '100%' : 'auto',
  '& .MuiTabs-indicator': {
    display: 'none',
  },
  '& .MuiTabs-flexContainer': {
    gap: isMobile ? '2px' : '4px',
  },
  '& .MuiTabs-scroller': {
    overflow: 'visible !important',
  },
}));

const StyledTab = styled(Tab, {
  shouldForwardProp: (prop) => prop !== 'isMobile',
})<{ isMobile?: boolean }>(({ theme, isMobile }) => ({
  borderRadius: '6px',
  color: theme.palette.text.secondary,
  cursor: 'default',
  flexShrink: isMobile ? 1 : 0,
  fontSize: isMobile ? '10.5px' : '14px',
  fontWeight: 500,
  lineHeight: isMobile ? 1.15 : 1.4,
  minHeight: isMobile ? '36px' : '34px',
  minWidth: isMobile ? 0 : 'auto',
  padding: isMobile ? '6px 3px' : '8px 16px',
  textAlign: isMobile ? 'center' : 'inherit',
  textTransform: 'none',
  transition: 'all 0.2s ease',
  whiteSpace: isMobile ? 'normal' : 'nowrap',
  '&.Mui-selected': {
    backgroundColor: theme.palette.background.default,
    color: theme.palette.text.primary,
  },
  // Touch WebViews keep :hover on the last tapped element, which painted the
  // newly selected tab in the hover colour instead of the selected one.
  [`@media ${MOUSE_QUERY}`]: {
    '&:hover:not(.Mui-selected)': {
      backgroundColor: theme.palette.action.hover,
    },
  },
  '&:active:not(.Mui-selected)': {
    backgroundColor: theme.palette.action.hover,
  },
}));

const TabsContainer = styled(Box, {
  shouldForwardProp: (prop) => prop !== 'isMobile',
})<{ isMobile?: boolean }>(({ theme, isMobile }) => ({
  alignItems: 'center',
  backgroundColor: theme.palette.background.default,
  display: 'flex',
  justifyContent: 'center',
  overflowX: 'visible',
  padding: isMobile ? '4px 0 4px' : '16px 0',
  width: '100%',
}));

type MobileTabItem = {
  value: AppsLibraryTabValue;
  labelKey: string;
  icon: SvgIconComponent;
  tone: (theme: Theme) => string;
};

const MOBILE_TABS: MobileTabItem[] = [
  {
    value: 'home',
    labelKey: 'core:tabs_home.tabs_and_pinned',
    icon: LayersRoundedIcon,
    tone: (theme) => theme.palette.warning.main,
  },
  {
    value: 'official',
    labelKey: 'core:tabs.official_apps',
    icon: VerifiedRoundedIcon,
    tone: (theme) => theme.palette.primary.main,
  },
  {
    value: 'community',
    labelKey: 'core:tabs.community_apps',
    icon: PublicRoundedIcon,
    tone: (theme) => theme.palette.success.main,
  },
];

const MOBILE_TAB_GAP = 8;

/**
 * Phones: the library's main sections as one row of buttons, each with its
 * own coloured icon. A soft highlight glides to the chosen one. The open tabs
 * and pinned apps come first, with the number of open tabs on the corner. My
 * apps and private apps are small buttons in the top bar
 * (AppsTopBarActions), the categories a filter of the community apps.
 */
const MobileLibraryTabs = ({
  currentTab,
  isSearchActive,
  onTabChange,
  onTabReselect,
}: Omit<AppsTabsProps, 'isMobile'>) => {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const openTabCount = useOpenAppTabCount();
  const selectedIndex = isSearchActive
    ? -1
    : MOBILE_TABS.findIndex((item) => item.value === currentTab);
  const columns = MOBILE_TABS.length;
  const isDark = theme.palette.mode === 'dark';

  return (
    <Box
      role="tablist"
      aria-label={t('core:aria.apps_library_tabs', {
        defaultValue: 'Apps library navigation tabs',
      })}
      sx={{
        display: 'grid',
        gap: `${MOBILE_TAB_GAP}px`,
        gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))`,
        position: 'relative',
        py: 0.5,
        width: '100%',
      }}
    >
      {/* The highlight behind the chosen button, one cell in size. */}
      <Box
        aria-hidden
        sx={{
          backgroundColor: alpha(
            theme.palette.primary.main,
            isDark ? 0.16 : 0.12
          ),
          border: `1px solid ${alpha(theme.palette.primary.main, 0.55)}`,
          borderRadius: '16px',
          boxShadow: `0 6px 18px ${alpha(theme.palette.primary.main, 0.18)}`,
          boxSizing: 'border-box',
          bottom: theme.spacing(0.5),
          left: 0,
          opacity: selectedIndex === -1 ? 0 : 1,
          pointerEvents: 'none',
          position: 'absolute',
          top: theme.spacing(0.5),
          transform: `translateX(calc(${Math.max(0, selectedIndex)} * (100% + ${MOBILE_TAB_GAP}px)))`,
          transition:
            'transform 320ms cubic-bezier(0.2, 0.9, 0.25, 1), opacity 160ms ease',
          width: `calc((100% - ${
            (columns - 1) * MOBILE_TAB_GAP
          }px) / ${columns})`,
          zIndex: 0,
        }}
      />
      {MOBILE_TABS.map((item, index) => {
        const selected = index === selectedIndex;
        const Icon = item.icon;
        const tone = item.tone(theme);
        const badge = item.value === 'home' ? openTabCount : 0;
        return (
          <ButtonBase
            key={item.value}
            role="tab"
            aria-selected={selected}
            data-tab-value={item.value}
            onClick={() => {
              if (selected) onTabReselect?.(item.value);
              else onTabChange(item.value);
            }}
            sx={{
              alignItems: 'center',
              backgroundColor: selected
                ? 'transparent'
                : alpha(theme.palette.text.primary, isDark ? 0.05 : 0.04),
              border: `1px solid ${
                selected
                  ? 'transparent'
                  : alpha(theme.palette.text.primary, isDark ? 0.06 : 0.05)
              }`,
              borderRadius: '16px',
              color: selected ? 'text.primary' : 'text.secondary',
              display: 'flex',
              // The name under the icon has the button's whole width, so it
              // breaks between words, not inside one.
              flexDirection: 'column',
              gap: 0.5,
              justifyContent: 'center',
              minHeight: 54,
              minWidth: 0,
              position: 'relative',
              px: 0.5,
              py: 0.75,
              textAlign: 'center',
              transition:
                'background-color 200ms ease, border-color 200ms ease, color 200ms ease, transform 140ms ease',
              zIndex: 1,
              '&:active': { transform: 'scale(0.96)' },
              // Beside it where the buttons are wide (landscape, tablets).
              '@media (min-width: 600px)': {
                flexDirection: 'row',
                gap: 1,
                minHeight: 44,
              },
            }}
          >
            <Box
              sx={{
                alignItems: 'center',
                backgroundColor: alpha(tone, selected ? 0.24 : 0.14),
                borderRadius: '9px',
                color: tone,
                display: 'flex',
                flexShrink: 0,
                height: 25,
                justifyContent: 'center',
                position: 'relative',
                transition: 'background-color 200ms ease, transform 260ms ease',
                transform: selected ? 'scale(1.06)' : 'none',
                width: 25,
              }}
            >
              <Icon sx={{ fontSize: 16 }} />
            </Box>
            <Box
              component="span"
              sx={{
                display: '-webkit-box',
                // A little smaller on the narrowest phones; one weight, so
                // choosing a button never makes its name wrap.
                fontSize: 'clamp(10px, 3.2vw, 11.5px)',
                fontWeight: 600,
                hyphens: 'auto',
                lineHeight: 1.2,
                maxWidth: '100%',
                minWidth: 0,
                overflow: 'hidden',
                overflowWrap: 'break-word',
                WebkitBoxOrient: 'vertical',
                // Three for the longer languages; the buttons grow alike.
                WebkitLineClamp: 3,
              }}
            >
              {t(item.labelKey, { postProcess: 'capitalizeFirstChar' })}
            </Box>
            {/* On the button's corner, clear of the icon and the name. */}
            {badge > 0 ? (
              <Box
                component="span"
                aria-hidden
                data-testid="open-tabs-count"
                sx={{
                  alignItems: 'center',
                  backgroundColor: 'primary.main',
                  border: `2px solid ${theme.palette.background.default}`,
                  borderRadius: 999,
                  boxSizing: 'content-box',
                  color: 'primary.contrastText',
                  display: 'flex',
                  fontSize: 10,
                  fontWeight: 700,
                  height: 16,
                  justifyContent: 'center',
                  lineHeight: 1,
                  minWidth: 16,
                  position: 'absolute',
                  px: 0.4,
                  right: 6,
                  top: -9,
                }}
              >
                {badge > 99 ? '99+' : badge}
              </Box>
            ) : null}
          </ButtonBase>
        );
      })}
    </Box>
  );
};

export const AppsTabs = ({
  currentTab,
  isMobile = false,
  isSearchActive = false,
  onTabChange,
  onTabReselect,
}: AppsTabsProps) => {
  const { t } = useTranslation(['core']);

  if (isMobile) {
    return (
      <MobileLibraryTabs
        currentTab={currentTab}
        isSearchActive={isSearchActive}
        onTabChange={onTabChange}
        onTabReselect={onTabReselect}
      />
    );
  }

  const handleChange = (_event: React.SyntheticEvent, newValue: string) => {
    onTabChange(newValue as AppsLibraryTabValue);
  };

  const handleClick = (event: React.MouseEvent<HTMLElement>) => {
    const value = event.currentTarget.getAttribute('data-tab-value');
    if (!isSearchActive && value === currentTab) {
      onTabReselect?.(currentTab);
    }
  };

  return (
    <TabsContainer isMobile={isMobile}>
      <StyledTabs
        isMobile={isMobile}
        value={isSearchActive ? false : currentTab}
        onChange={handleChange}
        variant={isMobile ? 'fullWidth' : 'standard'}
        scrollButtons={false}
        aria-label={t('core:aria.apps_library_tabs', {
          defaultValue: 'Apps library navigation tabs',
        })}
        sx={{
          maxWidth: '100%',
          minHeight: isMobile ? '40px' : '42px',
          width: isMobile ? '100%' : 'auto',
        }}
      >
        <StyledTab
          isMobile={isMobile}
          value="official"
          data-tab-value="official"
          onClick={handleClick}
          label={t('core:tabs.official_apps', {
            postProcess: 'capitalizeFirstChar',
          })}
        />
        <StyledTab
          isMobile={isMobile}
          value="community"
          data-tab-value="community"
          onClick={handleClick}
          label={t('core:tabs.community_apps', {
            postProcess: 'capitalizeFirstChar',
          })}
        />
        <StyledTab
          isMobile={isMobile}
          value="categories"
          data-tab-value="categories"
          onClick={handleClick}
          label={t('core:tabs.categories', {
            postProcess: 'capitalizeFirstChar',
          })}
        />
        <StyledTab
          isMobile={isMobile}
          value="my-apps"
          data-tab-value="my-apps"
          onClick={handleClick}
          label={t('core:tabs.my_apps', {
            postProcess: 'capitalizeFirstChar',
          })}
        />
        <StyledTab
          isMobile={isMobile}
          value="private"
          data-tab-value="private"
          onClick={handleClick}
          label={t('core:tabs.add_private', {
            postProcess: 'capitalizeFirstChar',
          })}
        />
      </StyledTabs>
    </TabsContainer>
  );
};
