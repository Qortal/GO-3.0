import { memo, useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Box, CircularProgress, useTheme } from '@mui/material';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import CloudDownloadOutlinedIcon from '@mui/icons-material/CloudDownloadOutlined';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import RocketLaunchRoundedIcon from '@mui/icons-material/RocketLaunchRounded';
import { useAtom, useAtomValue, useSetAtom } from 'jotai';
import { useTranslation } from 'react-i18next';
import { AppsPrivate } from '../../Apps/AppsPrivate';
import { appsBottomSearchShownAtom } from '../appsSearch/bottomSearchState';
import { DevModeButton } from '../devMode/DevModeButton';
import { canOpenDevZips, goDevModeEnabledAtom } from '../devMode/devModeApp';
import { RestoreLayoutSheet } from '../goLauncher/RestoreLayoutFromQdn';
import {
  appsTopBarSlotAtom,
  layoutRestoresStartedAtom,
  layoutSheetOpenAtom,
  privateAppToUpdateAtom,
} from './appsTopBarState';
import { TopBarIconButton, topBarTextSx } from './TopBarIconButton';
import { useLayoutSync } from './useLayoutSync';
import { useTextRoom } from './useTextRoom';

type AppsTopBarActionsProps = {
  /** The library is on screen, on any of its pages. */
  isShown: boolean;
  isMyAppsShown: boolean;
  /** To My apps, or back to the first page from there. */
  onToggleMyApps: () => void;
  myAddress: string;
  myName: string;
};

/**
 * GO: the Apps window's small buttons, in the top bar where its search field
 * was, spread over it evenly: the layout on QDN (with a tick while this phone
 * shows what is saved there), Dev Mode when it is on, My apps, and private
 * apps. The last two say what they are, in place of their icons when there
 * is no room for both; with Dev Mode on, all are icons.
 */
function AppsTopBarActionsInner({
  isShown,
  isMyAppsShown,
  onToggleMyApps,
  myAddress,
  myName,
}: AppsTopBarActionsProps) {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const slot = useAtomValue(appsTopBarSlotAtom);
  const showDevMode = useAtomValue(goDevModeEnabledAtom) && canOpenDevZips();
  const [layoutOpen, setLayoutOpen] = useAtom(layoutSheetOpenAtom);
  const { address, hasSavedLayout, hasUnsaved, isSaving, onPhone, save } =
    useLayoutSync({ isSheetOpen: layoutOpen && isShown, isShown });
  const countRestore = useSetAtom(layoutRestoresStartedAtom);
  const [privateOpen, setPrivateOpen] = useState(false);
  // From its first opening the window stays, closed: what was typed in it
  // (names, the chosen zip) is there again when it is opened next.
  const [privateFor, setPrivateFor] = useState('');
  const [privateAppToUpdate, setPrivateAppToUpdate] = useAtom(
    privateAppToUpdateAtom
  );
  const openPrivate = useCallback(() => {
    setPrivateFor(myAddress);
    setPrivateOpen(true);
  }, [myAddress]);
  const forgetUpdate = useCallback(
    () => setPrivateAppToUpdate(null),
    [setPrivateAppToUpdate]
  );
  // From the menu of a pinned one.
  useEffect(() => {
    if (privateAppToUpdate && isShown) openPrivate();
  }, [isShown, openPrivate, privateAppToUpdate]);

  // Both are the library's: they go with it (an app opened, from the private
  // app window too, or another section).
  useEffect(() => {
    if (isShown) return;
    setLayoutOpen(false);
    setPrivateOpen(false);
  }, [isShown, setLayoutOpen]);
  const closeLayout = useCallback(() => setLayoutOpen(false), [setLayoutOpen]);
  const closePrivate = useCallback(() => setPrivateOpen(false), []);

  const layoutLabel = `${t('core:launcher.restore', {
    postProcess: 'capitalizeFirstChar',
  })}: ${t(hasUnsaved ? 'core:launcher.not_synced' : 'core:launcher.synced')}`;
  const myAppsText = t('core:tabs.my_apps_short');
  const privateText = t('core:tabs.private_short');
  const privateShortText = t('core:tabs.private_shorter');
  const wordsRef = useRef<HTMLElement | null>(null);
  // In landscape the search field has the room.
  const hasRoomForWords = useAtomValue(appsBottomSearchShownAtom);
  const wantsWords = isShown && hasRoomForWords && !showDevMode;
  const textRoom = useTextRoom(
    slot,
    wordsRef,
    hasSavedLayout ? 1 : 0,
    wantsWords,
    `${myAppsText} ${privateText} ${privateShortText}`
  );
  const textOnly = textRoom === 'bare' || textRoom === 'bare-short';
  const ring = `2px solid ${theme.palette.background.default}`;

  return (
    <>
      {isShown && slot
        ? createPortal(
            <>
              {hasSavedLayout ? (
                <TopBarIconButton
                  badge={
                    isSaving ? (
                      <CircularProgress
                        size={38}
                        sx={{ left: -2, position: 'absolute', top: -2 }}
                        thickness={2.5}
                      />
                    ) : (
                      <Box
                        component="span"
                        data-testid={
                          hasUnsaved ? 'layout-not-synced' : 'layout-synced'
                        }
                        sx={{
                          alignItems: 'center',
                          backgroundColor: hasUnsaved
                            ? 'warning.main'
                            : 'success.main',
                          border: ring,
                          borderRadius: '50%',
                          bottom: -3,
                          boxSizing: 'content-box',
                          color: 'success.contrastText',
                          display: 'flex',
                          height: hasUnsaved ? 9 : 13,
                          justifyContent: 'center',
                          position: 'absolute',
                          right: -3,
                          width: hasUnsaved ? 9 : 13,
                        }}
                      >
                        {hasUnsaved ? null : (
                          <CheckRoundedIcon
                            sx={{
                              fontSize: 11,
                              stroke: 'currentColor',
                              strokeWidth: 1.5,
                            }}
                          />
                        )}
                      </Box>
                    )
                  }
                  icon={CloudDownloadOutlinedIcon}
                  label={layoutLabel}
                  onClick={() => setLayoutOpen(true)}
                  tone={theme.palette.primary.main}
                />
              ) : null}
              {/* Settings → System: open a Q-App zip from the phone. */}
              {showDevMode ? <DevModeButton /> : null}
              <TopBarIconButton
                icon={RocketLaunchRoundedIcon}
                label={t('core:tabs.my_apps', {
                  postProcess: 'capitalizeFirstChar',
                })}
                onClick={onToggleMyApps}
                selected={isMyAppsShown}
                text={textRoom === 'none' ? undefined : myAppsText}
                textOnly={textOnly}
                tone={theme.palette.warning.main}
              />
              <TopBarIconButton
                icon={LockRoundedIcon}
                label={t('core:private_apps.title', {
                  postProcess: 'capitalizeFirstChar',
                })}
                onClick={openPrivate}
                text={
                  textRoom === 'none'
                    ? undefined
                    : textRoom === 'full' || textRoom === 'bare'
                      ? privateText
                      : privateShortText
                }
                textOnly={textOnly}
                tone={theme.palette.error.light}
              />
              {wantsWords ? (
                // Only measured: how much room the words would take.
                <Box
                  aria-hidden
                  ref={wordsRef}
                  sx={{
                    ...topBarTextSx,
                    display: 'flex',
                    pointerEvents: 'none',
                    position: 'absolute',
                    visibility: 'hidden',
                  }}
                >
                  <span>{myAppsText}</span>
                  <span>{privateText}</span>
                  <span>{privateShortText}</span>
                </Box>
              ) : null}
            </>,
            slot
          )
        : null}

      <RestoreLayoutSheet
        address={address}
        hasUnsaved={hasUnsaved}
        onBeforeRestore={() => countRestore((count) => count + 1)}
        onClose={closeLayout}
        onPhone={onPhone}
        onSave={() => {
          setLayoutOpen(false);
          void save();
        }}
        open={layoutOpen && isShown}
      />
      {privateFor && privateFor === myAddress ? (
        <AppsPrivate
          key={myAddress}
          myAddress={myAddress}
          myName={myName}
          onClose={closePrivate}
          onUpdateRequestTaken={forgetUpdate}
          open={privateOpen}
          updateRequest={privateAppToUpdate}
        />
      ) : null}
    </>
  );
}

/** Memoized: the library renders for its own searches and filters. */
export const AppsTopBarActions = memo(AppsTopBarActionsInner);
