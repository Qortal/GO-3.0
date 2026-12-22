import { useMemo, useState } from 'react';
import {
  Box,
  Button,
  ButtonBase,
  InputBase,
  Typography,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import SearchRoundedIcon from '@mui/icons-material/SearchRounded';
import { useTranslation } from 'react-i18next';
import type { AccountNamesStatus } from '../../hooks/useAccountNames';
import {
  reloadAppOutsideStrip,
  useAppTabIdsOutsideStrip,
} from '../../hooks/useAppsOutsideStrip';
import {
  chooseName,
  filterNames,
  forgetNamesGivenToTabs,
  readNameUses,
  sortNamesForPicker,
  tabsGivenOtherName,
} from '../../utils/chosenName';
import { executeEvent } from '../../utils/events';
import { BACK_PRIORITY, useAndroidBack } from '../../utils/androidBack';
import { CachedUserAvatar } from '../Group/CachedAvatars';

/** With more names than this, the list gets a search field. */
export const NAME_SEARCH_FROM = 20;

/** Rows of the name list shown before it scrolls. */
const VISIBLE_NAME_ROWS = 5;
const ROW_PX = 44;

/**
 * The open Q-Apps (tabs, and those shown outside them: Q-Manager in a group,
 * the wallets app) that were given another name than the one in use, and a
 * way to reload them. Kept by the panel so it knows whether the names tile
 * has anything to show.
 */
export const useAppsWithEarlierName = (
  address: string,
  openTabIds: readonly string[],
  shownName: string
) => {
  // Bumped when the apps given an earlier name are reloaded.
  const [reloads, setReloads] = useState(0);
  const tabIdsOutsideStrip = useAppTabIdsOutsideStrip();
  const tabIds = useMemo(
    () =>
      shownName
        ? tabsGivenOtherName(
            address,
            [...new Set([...openTabIds, ...tabIdsOutsideStrip])],
            shownName
          )
        : [],
    // `reloads`: the apps were reloaded, and forgot the name they had.
    [address, openTabIds, reloads, shownName, tabIdsOutsideStrip]
  );
  const reload = () => {
    tabIds.forEach((tabId) => {
      if (!reloadAppOutsideStrip(tabId)) executeEvent('refreshApp', { tabId });
    });
    forgetNamesGivenToTabs(address, tabIds);
    setReloads((count) => count + 1);
  };
  return { tabIds, reload };
};

/** Whether the names tile has anything to show. */
export const hasAccountNamesTile = (
  names: readonly string[],
  status: AccountNamesStatus,
  appsWithEarlierName: number
) => names.length > 1 || status === 'failed' || appsWithEarlierName > 0;

type MobileAccountNamesProps = {
  address: string;
  /** The account's registered names, as Core lists them. */
  names: string[];
  status: AccountNamesStatus;
  onRetry: () => void;
  primaryName: string;
  /** The name in use: the chosen one, or the primary name. */
  shownName: string;
  /** How many open Q-Apps were given another name than `shownName`. */
  appsWithEarlierName: number;
  onReloadApps: () => void;
  /** The list of names opened or closed (the panel measures itself again). */
  onExpandedChange?: (expanded: boolean) => void;
};

/**
 * The name tile of GO's account panel, and of the account menu in the wide
 * layout: the name GO uses for the account, and the account's other
 * registered names to switch to. The choice is kept on this device; nothing
 * is sent to the chain.
 */
export const MobileAccountNames = ({
  address,
  names,
  status,
  onRetry,
  primaryName,
  shownName,
  appsWithEarlierName,
  onReloadApps,
  onExpandedChange,
}: MobileAccountNamesProps) => {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const isDark = theme.palette.mode === 'dark';
  const [expanded, setExpandedState] = useState(false);
  const [query, setQuery] = useState('');

  const hasOtherNames = names.length > 1;
  const failedWithoutNames = status === 'failed' && !hasOtherNames;
  const listOpen = expanded && hasOtherNames;

  const setExpanded = (open: boolean) => {
    setExpandedState(open);
    if (!open) setQuery('');
    onExpandedChange?.(open);
  };

  // Back closes the list before the panel.
  useAndroidBack(
    () => {
      setExpanded(false);
      return true;
    },
    { priority: BACK_PRIORITY.overlay + 1, enabled: listOpen }
  );

  const sortedNames = useMemo(
    () => sortNamesForPicker(names, readNameUses(address), primaryName),
    // `expanded`: the order is read again whenever the list opens.
    [address, expanded, names, primaryName]
  );
  const hasSearch = names.length > NAME_SEARCH_FROM;
  // A search left from before the list got shorter filters nothing.
  const shownNames = filterNames(sortedNames, hasSearch ? query : '');

  const choose = (name: string) => {
    chooseName(address, name, primaryName);
    setExpanded(false);
  };

  const secondaryText = {
    color: theme.palette.text.secondary,
    fontSize: '0.72rem',
    lineHeight: 1.4,
  } as const;

  const primaryChip = (
    <Box
      component="span"
      sx={{
        border: `1px solid ${theme.palette.divider}`,
        borderRadius: 999,
        color: theme.palette.text.secondary,
        flexShrink: 0,
        fontSize: '0.65rem',
        fontWeight: 700,
        lineHeight: 1.6,
        px: 0.75,
      }}
    >
      {t('core:account_names.primary', {
        postProcess: 'capitalizeFirstChar',
      })}
    </Box>
  );

  const nameAvatar = (name: string, size: number) => (
    <CachedUserAvatar
      name={name}
      countUse={false}
      priority="low"
      sx={{
        bgcolor: isDark
          ? alpha(theme.palette.common.white, 0.1)
          : alpha(theme.palette.common.black, 0.06),
        color: theme.palette.text.primary,
        flexShrink: 0,
        fontSize: size * 0.45,
        fontWeight: 700,
        height: size,
        width: size,
      }}
    >
      {name.charAt(0).toUpperCase()}
    </CachedUserAvatar>
  );

  const nameText = (name: string, bold: boolean) => (
    <Typography
      sx={{
        flexShrink: 1,
        fontSize: '0.88rem',
        fontWeight: bold ? 700 : 500,
        minWidth: 0,
        overflow: 'hidden',
        textOverflow: 'ellipsis',
        whiteSpace: 'nowrap',
      }}
    >
      {name}
    </Typography>
  );

  return (
    <Box data-testid="account-names" sx={{ px: 0.5, py: 0.5 }}>
      <Typography
        id="go-account-name-label"
        sx={{
          color: theme.palette.text.secondary,
          fontSize: '0.65rem',
          fontWeight: 700,
          letterSpacing: '0.04em',
          lineHeight: 1,
          pt: 0.5,
          px: 0.5,
          textTransform: 'uppercase',
        }}
      >
        {t('core:account_names.title')}
      </Typography>

      {hasOtherNames && (
        <ButtonBase
          role="menuitem"
          aria-expanded={listOpen}
          aria-controls="go-account-name-list"
          aria-label={t('core:account_names.switch_name', {
            postProcess: 'capitalizeFirstChar',
          })}
          onClick={() => setExpanded(!expanded)}
          sx={{
            alignItems: 'center',
            borderRadius: '10px',
            display: 'flex',
            gap: 1,
            justifyContent: 'flex-start',
            minHeight: ROW_PX,
            px: 0.5,
            textAlign: 'left',
            width: '100%',
            '&:active': { bgcolor: alpha(theme.palette.text.primary, 0.08) },
          }}
        >
          {nameAvatar(shownName, 28)}
          {nameText(shownName, true)}
          {shownName === primaryName && primaryChip}
          <Box
            component="span"
            sx={{
              alignItems: 'center',
              color: theme.palette.primary.main,
              display: 'inline-flex',
              flexShrink: 0,
              fontSize: '0.78rem',
              fontWeight: 700,
              gap: 0.25,
              ml: 'auto',
            }}
          >
            {t('core:account_names.switch', {
              postProcess: 'capitalizeFirstChar',
            })}
            <ExpandMoreRoundedIcon
              sx={{
                fontSize: 20,
                transform: listOpen ? 'rotate(180deg)' : 'none',
                transition: 'transform 140ms ease',
              }}
            />
          </Box>
        </ButtonBase>
      )}

      {failedWithoutNames && (
        <Box sx={{ alignItems: 'center', display: 'flex', gap: 1, px: 0.5 }}>
          <Typography sx={{ ...secondaryText, flex: 1, fontSize: '0.8rem' }}>
            {t('core:account_names.load_failed')}
          </Typography>
          <Button
            size="small"
            onClick={onRetry}
            sx={{ flexShrink: 0, minHeight: ROW_PX, textTransform: 'none' }}
          >
            {t('core:retry', { postProcess: 'capitalizeFirstChar' })}
          </Button>
        </Box>
      )}

      {listOpen && (
        <Box sx={{ pt: 0.5 }}>
          {hasSearch && (
            <Box
              sx={{
                alignItems: 'center',
                border: `1px solid ${theme.palette.divider}`,
                borderRadius: '10px',
                display: 'flex',
                gap: 0.75,
                mb: 0.5,
                minHeight: ROW_PX,
                px: 1,
              }}
            >
              <SearchRoundedIcon
                sx={{ color: theme.palette.text.secondary, fontSize: 18 }}
              />
              <InputBase
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder={t('core:account_names.search', {
                  postProcess: 'capitalizeFirstChar',
                })}
                inputProps={{
                  'aria-label': t('core:account_names.search', {
                    postProcess: 'capitalizeFirstChar',
                  }),
                }}
                sx={{ flex: 1, fontSize: '0.88rem' }}
              />
            </Box>
          )}
          <Box
            id="go-account-name-list"
            role="group"
            aria-label={t('core:account_names.list', {
              postProcess: 'capitalizeFirstChar',
            })}
            // A swipe here scrolls the names; it never closes the panel.
            onPointerDown={(event) => event.stopPropagation()}
            sx={{
              display: 'flex',
              flexDirection: 'column',
              gap: 0.25,
              maxHeight: VISIBLE_NAME_ROWS * (ROW_PX + 2) + ROW_PX / 2,
              overflowY: 'auto',
              overscrollBehavior: 'contain',
              touchAction: 'pan-y',
            }}
          >
            {shownNames.map((name) => {
              const isShown = name === shownName;
              return (
                <ButtonBase
                  key={name}
                  role="menuitemradio"
                  aria-checked={isShown}
                  onClick={() => choose(name)}
                  sx={{
                    alignItems: 'center',
                    bgcolor: isShown
                      ? alpha(theme.palette.primary.main, isDark ? 0.2 : 0.1)
                      : 'transparent',
                    borderRadius: '10px',
                    display: 'flex',
                    flexShrink: 0,
                    gap: 1,
                    justifyContent: 'flex-start',
                    minHeight: ROW_PX,
                    px: 0.75,
                    textAlign: 'left',
                    width: '100%',
                    '&:active': {
                      bgcolor: alpha(theme.palette.text.primary, 0.08),
                    },
                  }}
                >
                  {nameAvatar(name, 26)}
                  {nameText(name, isShown)}
                  {name === primaryName && primaryChip}
                  {isShown && (
                    <CheckRoundedIcon
                      aria-hidden="true"
                      sx={{
                        color: theme.palette.primary.main,
                        fontSize: 18,
                        ml: 'auto',
                      }}
                    />
                  )}
                </ButtonBase>
              );
            })}
            {shownNames.length === 0 && (
              <Typography sx={{ ...secondaryText, px: 0.75, py: 1.25 }}>
                {t('core:account_names.no_match')}
              </Typography>
            )}
          </Box>
          <Typography sx={{ ...secondaryText, mt: 0.75, px: 0.5 }}>
            {t('core:account_names.apps_note')}
          </Typography>
        </Box>
      )}

      {appsWithEarlierName > 0 && (
        <Box
          role="status"
          sx={{
            alignItems: 'center',
            bgcolor: alpha(theme.palette.primary.main, isDark ? 0.14 : 0.08),
            borderRadius: '10px',
            display: 'flex',
            gap: 1,
            mt: 0.5,
            pl: 1,
            pr: 0.5,
          }}
        >
          <Typography sx={{ flex: 1, fontSize: '0.78rem', lineHeight: 1.35 }}>
            {t('core:account_names.apps_use_other_name')}
          </Typography>
          <Button
            size="small"
            onClick={onReloadApps}
            sx={{ flexShrink: 0, minHeight: ROW_PX, textTransform: 'none' }}
          >
            {t('core:account_names.reload_apps', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Button>
        </Box>
      )}
    </Box>
  );
};
