import { useRef, useState, type KeyboardEvent } from 'react';
import { flushSync } from 'react-dom';
import {
  AppCircle,
  AppCircleContainer,
  AppCircleLabel,
  AppLibrarySubTitle,
  AppsContainer,
} from './Apps-styles';
import {
  Box,
  ButtonBase,
  ClickAwayListener,
  InputBase,
  Paper,
  Popper,
  useTheme,
} from '@mui/material';
import AppsIcon from '@mui/icons-material/Apps';
import HomeRoundedIcon from '@mui/icons-material/HomeRounded';
import SearchIcon from '@mui/icons-material/Search';
import ArrowOutwardIcon from '@mui/icons-material/ArrowOutward';
import { BACK_PRIORITY, useAndroidBack } from '../../utils/androidBack';
import { executeEvent } from '../../utils/events';
import { Spacer } from '../../common/Spacer';
import { SortablePinnedApps } from './SortablePinnedApps';
import { useTranslation } from 'react-i18next';
import IconClearInput from '../../assets/svgs/ClearInput.svg';
import { useSoftKeyboardInset } from '../../hooks/useSoftKeyboardInset';
import {
  AppsSearchResults,
  type AppsSearchResultsHandle,
} from '../Mobile/appsSearch/AppsSearchResults';

export const AppsHomeDesktop = ({
  setMode,
  myApp,
  myWebsite,
  availableQapps = [],
  myName,
  isMobile = false,
  myAddress,
}) => {
  const [query, setQuery] = useState('');
  const [dropdownOpen, setDropdownOpen] = useState(false);
  const searchContainerRef = useRef(null);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const resultsRef = useRef<AppsSearchResultsHandle | null>(null);
  const keyboardInset = useSoftKeyboardInset();
  const theme = useTheme();
  const { t } = useTranslation(['auth', 'core', 'group', 'question']);

  // Something was opened: `shown` stays in the field. A window closed later
  // would give a field left focused the focus back, and the list with it.
  const handleOpened = (shown = '') => {
    inputRef.current?.blur();
    setQuery(shown);
    setDropdownOpen(false);
  };
  useAndroidBack(
    () => {
      setDropdownOpen(false);
      return true;
    },
    { priority: BACK_PRIORITY.overlay, enabled: dropdownOpen }
  );

  const handleSubmit = (newTab = false) => {
    if (!resultsRef.current) {
      if (!query.trim()) return;
      // Put away with Escape or a click elsewhere: what Enter opens shows
      // first.
      flushSync(() => setDropdownOpen(true));
    }
    resultsRef.current?.submit(newTab);
  };

  const handleKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      // Held down, it asks and answers only once.
      if (!e.repeat) handleSubmit(e.altKey);
    } else if (e.key === 'Escape') {
      setDropdownOpen(false);
    } else if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      if (!resultsRef.current) return;
      e.preventDefault();
      resultsRef.current.move(e.key === 'ArrowDown' ? 'down' : 'up');
    }
  };

  return (
    <>
      <AppsContainer
        sx={{
          justifyContent: 'space-between',
          alignItems: 'center',
        }}
      >
        <AppLibrarySubTitle
          sx={{
            fontSize: '30px',
          }}
        >
          {t('core:apps_dashboard', { postProcess: 'capitalizeFirstChar' })}
        </AppLibrarySubTitle>

        <ClickAwayListener onClickAway={() => setDropdownOpen(false)}>
          <Box
            ref={searchContainerRef}
            sx={{
              position: 'relative',
              width: '100%',
              maxWidth: '560px',
            }}
          >
            <Paper
              elevation={0}
              sx={{
                alignItems: 'center',
                backgroundColor: theme.palette.background.paper,
                borderRadius: '28px',
                border: `1px solid ${theme.palette.divider}`,
                display: 'flex',
                gap: '8px',
                padding: '6px 8px 6px 20px',
                transition: 'box-shadow 0.2s ease, border-color 0.2s ease',
                width: '100%',
                '&:hover': {
                  borderColor: theme.palette.text.secondary,
                },
                '&:focus-within': {
                  borderColor: theme.palette.primary.main,
                  boxShadow: `0 0 0 1px ${theme.palette.primary.main}`,
                },
              }}
            >
              <SearchIcon
                sx={{
                  color: theme.palette.text.secondary,
                  fontSize: 22,
                }}
              />
              <InputBase
                inputRef={inputRef}
                value={query}
                onChange={(e) => {
                  setQuery(e.target.value);
                  setDropdownOpen(true);
                }}
                onFocus={() => setDropdownOpen(true)}
                onKeyDown={handleKeyDown}
                placeholder={t('core:action.search_apps_or_link', {
                  postProcess: 'capitalizeFirstChar',
                })}
                autoComplete="off"
                autoCorrect="off"
                inputProps={{
                  enterKeyHint: 'go',
                  'aria-label': t('core:action.search_apps_or_link', {
                    postProcess: 'capitalizeFirstChar',
                  }),
                }}
                sx={{
                  flex: 1,
                  fontSize: '16px',
                  color: theme.palette.text.primary,
                  '& .MuiInputBase-input::placeholder': {
                    color: theme.palette.text.secondary,
                    opacity: 1,
                  },
                }}
              />
              {query && (
                <ButtonBase
                  onClick={() => {
                    setQuery('');
                  }}
                  sx={{ p: 0.5, borderRadius: '50%' }}
                  aria-label="Clear"
                >
                  <img
                    src={IconClearInput}
                    alt=""
                    style={{ width: 18, height: 18 }}
                  />
                </ButtonBase>
              )}
              <ButtonBase
                onClick={() => handleSubmit()}
                sx={{
                  p: 1,
                  borderRadius: '50%',
                  color: query
                    ? theme.palette.primary.main
                    : theme.palette.text.secondary,
                }}
                aria-label="Go"
              >
                <ArrowOutwardIcon sx={{ fontSize: 22 }} />
              </ButtonBase>
            </Paper>

            <Popper
              open={dropdownOpen}
              anchorEl={searchContainerRef.current}
              placement="bottom-start"
              style={{
                width: searchContainerRef.current?.offsetWidth ?? '100%',
                maxWidth: 560,
              }}
              modifiers={[{ name: 'offset', options: { offset: [0, 8] } }]}
            >
              <AppsSearchResults
                ref={resultsRef}
                // Down to the keyboard at most.
                maxHeight={`min(480px, calc(100dvh - ${keyboardInset + 200}px))`}
                onOpened={handleOpened}
                query={query}
              />
            </Popper>
          </Box>
        </ClickAwayListener>
      </AppsContainer>

      <Spacer height="45px" />

      <AppsContainer
        sx={{
          gap: '50px',
          justifyContent: 'flex-start',
        }}
      >
        <ButtonBase
          onClick={() => {
            executeEvent('open-home-mode', {});
          }}
        >
          <AppCircleContainer
            sx={{
              gap: '10px',
            }}
          >
            <AppCircle>
              <HomeRoundedIcon />
            </AppCircle>

            <AppCircleLabel>
              {t('core:home', { postProcess: 'capitalizeFirstChar' })}
            </AppCircleLabel>
          </AppCircleContainer>
        </ButtonBase>

        <ButtonBase
          onClick={() => {
            setMode('library');
          }}
        >
          <AppCircleContainer
            sx={{
              gap: '10px',
            }}
          >
            <AppCircle>
              <AppsIcon />
            </AppCircle>

            <AppCircleLabel>
              {t('core:explore', { postProcess: 'capitalizeFirstChar' })}
            </AppCircleLabel>
          </AppCircleContainer>
        </ButtonBase>

        <SortablePinnedApps
          isDesktop={!isMobile}
          availableQapps={availableQapps}
          myWebsite={myWebsite}
          myApp={myApp}
        />
      </AppsContainer>
    </>
  );
};
