import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  ButtonBase,
  Dialog,
  IconButton,
  Typography,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import type { SvgIconComponent } from '@mui/icons-material';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import LockOpenRoundedIcon from '@mui/icons-material/LockOpenRounded';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import RocketLaunchRoundedIcon from '@mui/icons-material/RocketLaunchRounded';
import UploadRoundedIcon from '@mui/icons-material/UploadRounded';
import { useAtomValue, useSetAtom } from 'jotai';
import { useTranslation } from 'react-i18next';
import {
  groupsPropertiesAtom,
  infoSnackGlobalAtom,
  memberGroupsAtom,
  memberGroupsLoadedAddressAtom,
  myGroupsWhereIAmAdminAtom,
  openSnackGlobalAtom,
} from '../../atoms/global';
import { isSamePrivateApp } from '../../hooks/privatePinnedApps';
import { useHandlePrivateApps } from '../../hooks/useHandlePrivateApps';
import { useSortedMyNames } from '../../hooks/useSortedMyNames';
import { useSheetFullScreen } from '../../layout/goLayout';
import { BACK_PRIORITY, useAndroidBack } from '../../utils/androidBack';
import { useCloseWithGoWindows } from '../../utils/closeGoWindows';
import { executeEvent } from '../../utils/events';
import {
  SAFE_AREA_LEFT,
  SAFE_AREA_RIGHT,
  SAFE_AREA_TOP,
} from '../../utils/mobileSafeArea';
import { filterPrivateGroups } from './privateGroups';
import type { PrivateAppTarget } from './privateAppMetadata';
import type { PrivateAppPublish } from './privateAppPublish';
import {
  MyPrivateApps,
  type OpenPrivateApp,
} from './PrivateApps/MyPrivateApps';
import { OpenSharedApp, type PrivateGroup } from './PrivateApps/OpenSharedApp';
import { MISSING_ATTR } from './PrivateApps/PrivateAppFields';
import {
  LOW_WINDOW,
  Notice,
  PrivateAppsPage,
  accentText,
} from './PrivateApps/PrivateAppsParts';
import { PublishNewApp } from './PrivateApps/PublishNewApp';
import { UpdatePrivateApp } from './PrivateApps/UpdatePrivateApp';
import { useMyPrivateApps } from './PrivateApps/useMyPrivateApps';
import {
  usePrivateAppPublisher,
  usePublishFee,
} from './PrivateApps/usePrivateAppPublisher';

type Page = 'mine' | 'open' | 'publish';

const PAGES: { page: Page; labelKey: string; icon: SvgIconComponent }[] = [
  {
    page: 'mine',
    labelKey: 'core:tabs.my_apps_short',
    icon: RocketLaunchRoundedIcon,
  },
  { page: 'open', labelKey: 'core:action.open', icon: LockOpenRoundedIcon },
  { page: 'publish', labelKey: 'core:action.publish', icon: UploadRoundedIcon },
];

const TITLE_ID = 'private-apps-title';
const tabId = (page: Page) => `private-apps-tab-${page}`;
const pageId = (page: Page | 'update') => `private-apps-page-${page}`;

const capital = { postProcess: 'capitalizeFirstChar' };

type AppsPrivateProps = {
  myName: string;
  myAddress: string;
  /** What was typed and picked stays while the window is closed. */
  open: boolean;
  onClose: () => void;
  /** An app to publish a new version of, from outside the window. */
  updateRequest?: PrivateAppTarget | null;
  onUpdateRequestTaken?: () => void;
};

/**
 * GO: private apps, which only the members of a group can open. The account's
 * own, one that somebody shared, and publishing one, new or a new version. It
 * fills a phone's screen and is a rounded window on a larger one.
 */
export const AppsPrivate = ({
  myName,
  myAddress,
  open,
  onClose,
  updateRequest,
  onUpdateRequestTaken,
}: AppsPrivateProps) => {
  const theme = useTheme();
  const { t } = useTranslation(['core', 'group']);
  const fullScreen = useSheetFullScreen();
  const [page, setPage] = useState<Page>('mine');
  const [updating, setUpdating] = useState<PrivateAppTarget | null>(null);
  // A form starts anew after it published.
  const [draft, setDraft] = useState(0);
  const [notice, setNotice] = useState('');
  const paperRef = useRef<HTMLDivElement | null>(null);

  const setInfoSnackCustom = useSetAtom(infoSnackGlobalAtom);
  const setOpenSnackGlobal = useSetAtom(openSnackGlobalAtom);
  const openRef = useRef(open);
  openRef.current = open;
  // Closed meanwhile, the window can't show it.
  const tellIfClosed = useCallback(
    (message: string) => {
      if (openRef.current || !message) return;
      setInfoSnackCustom({ type: 'error', message } as never);
      setOpenSnackGlobal(true);
    },
    [setInfoSnackCustom, setOpenSnackGlobal]
  );

  const { openApp: openInTab, showPublishedOnPin } = useHandlePrivateApps();
  // One at a time: a second one would open a second tab.
  const isOpeningRef = useRef(false);
  const [isOpening, setIsOpening] = useState(false);
  const openApp = useCallback<OpenPrivateApp>(
    async (...args) => {
      if (isOpeningRef.current) return false;
      isOpeningRef.current = true;
      setIsOpening(true);
      try {
        return await openInTab(...args);
      } finally {
        isOpeningRef.current = false;
        setIsOpening(false);
      }
    },
    [openInTab]
  );
  const { progress, publish } = usePrivateAppPublisher(
    openApp,
    showPublishedOnPin
  );
  const isBusy = isOpening || !!progress;

  const memberGroups = useAtomValue(memberGroupsAtom) as PrivateGroup[] | null;
  const adminGroups = useAtomValue(myGroupsWhereIAmAdminAtom) as
    | PrivateGroup[]
    | null;
  const groupsProperties = useAtomValue(groupsPropertiesAtom);
  const myPrivateGroups = useMemo(
    () => filterPrivateGroups(memberGroups, groupsProperties),
    [memberGroups, groupsProperties]
  );
  const myPrivateAdminGroups = useMemo(
    () => filterPrivateGroups(adminGroups, groupsProperties),
    [adminGroups, groupsProperties]
  );
  // Which groups are private comes after the groups themselves.
  const groupsLoadedFor = useAtomValue(memberGroupsLoadedAddressAtom);
  const hasLoadedGroups =
    groupsLoadedFor === myAddress &&
    (!memberGroups?.length || Object.keys(groupsProperties ?? {}).length > 0);
  const groupNameOf = useCallback(
    (groupId: number) =>
      [...(adminGroups ?? []), ...(memberGroups ?? [])].find(
        (group) => Number(group?.groupId) === Number(groupId)
      )?.groupName || t('core:private_apps.group_id', { groupId, ...capital }),
    [adminGroups, memberGroups, t]
  );

  const { apps, names, namesStatus, reload, status } = useMyPrivateApps(
    myAddress,
    open
  );
  const sortedNames = useSortedMyNames(names, myName);
  // What the list says of the app to update: a pin may still know the group
  // or the version before.
  const listed = updating
    ? apps.find((app) => isSamePrivateApp(app, updating))
    : undefined;
  const groupOfNow = listed?.groupId;
  const appToUpdate = useMemo(
    () => updating && { ...updating, groupId: groupOfNow ?? updating.groupId },
    [groupOfNow, updating]
  );
  const fee = usePublishFee(open && (page === 'publish' || !!updating));

  useEffect(() => {
    if (!updateRequest) return;
    onUpdateRequestTaken?.();
    // A version on its way is shown, not replaced.
    if (progress) return;
    setNotice('');
    setUpdating(updateRequest);
  }, [onUpdateRequestTaken, progress, updateRequest]);

  const goTo = (next: Page) => {
    if (progress) return;
    setNotice('');
    setPage(next);
  };
  // The button that led to an update or back is gone then: focus goes to
  // the title of the update, or to the tabs that came back.
  const titleRef = useRef<HTMLHeadingElement | null>(null);
  const tabRef = useRef<HTMLButtonElement | null>(null);
  const wasUpdatingRef = useRef(false);
  useEffect(() => {
    if (wasUpdatingRef.current === !!updating) return;
    wasUpdatingRef.current = !!updating;
    if (!open) return;
    (updating ? titleRef : tabRef).current?.focus({ preventScroll: true });
  }, [open, updating]);
  const leaveUpdate = () => {
    if (progress) return;
    setUpdating(null);
  };

  useAndroidBack(
    () => {
      if (updating && !progress) leaveUpdate();
      else onClose();
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: open }
  );
  useCloseWithGoWindows(open, onClose);

  const closeAfterOpening = () => {
    setNotice('');
    onClose();
  };

  const publishAndShow = async (app: PrivateAppPublish, groupName: string) => {
    const result = await publish(app, groupName);
    if (result.status === 'failed') tellIfClosed(result.message);
    if (result.status !== 'opened' && result.status !== 'published') {
      return result;
    }
    if (updating) setUpdating(null);
    else setDraft((count) => count + 1);
    setPage('mine');
    if (result.status === 'opened') {
      closeAfterOpening();
      return result;
    }
    const text = [
      t('core:private_publish.published_not_opened', {
        name: app.appName,
        ...capital,
      }),
      result.message,
    ]
      .filter(Boolean)
      .join(' ');
    setNotice(text);
    tellIfClosed(text);
    void reload();
    return result;
  };

  /** Once the fields say what is missing, the first of them is brought up. */
  const showMissing = useCallback(() => {
    requestAnimationFrame(() => {
      const missing = paperRef.current?.querySelector<HTMLElement>(
        ['tabpanel', 'region']
          .map((role) => `[role=${role}]:not([hidden]) [${MISSING_ATTR}]`)
          .join()
      );
      missing?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
      missing
        ?.querySelector<HTMLElement>('input:not([hidden]), button, [tabindex]')
        ?.focus({ preventScroll: true });
    });
  }, []);

  const title = updating
    ? t('core:private_publish.update_title', {
        name: listed?.appName || updating.identifier,
        ...capital,
      })
    : t('core:private_apps.title', capital);
  const selectedIndex = PAGES.findIndex((item) => item.page === page);
  const isDark = theme.palette.mode === 'dark';

  const header = (
    <Box
      component="header"
      sx={{
        alignItems: 'center',
        display: 'flex',
        flexShrink: 0,
        gap: 1.25,
        pl: 2,
        pr: 1.25,
        py: 1,
      }}
    >
      {updating ? (
        <IconButton
          aria-label={t('core:action.back', capital)}
          disabled={!!progress}
          onClick={leaveUpdate}
          sx={{ height: 44, width: 44 }}
        >
          <ArrowBackRoundedIcon />
        </IconButton>
      ) : (
        <Box
          aria-hidden
          sx={{
            alignItems: 'center',
            backgroundColor: alpha(theme.palette.primary.main, 0.16),
            borderRadius: '13px',
            color: accentText(theme),
            display: 'flex',
            flexShrink: 0,
            height: 44,
            justifyContent: 'center',
            width: 44,
          }}
        >
          <LockRoundedIcon sx={{ fontSize: 23 }} />
        </Box>
      )}
      <Typography
        component="h2"
        id={TITLE_ID}
        noWrap
        ref={titleRef}
        sx={{
          flex: 1,
          fontSize: '1.15rem',
          fontWeight: 700,
          minWidth: 0,
          outline: 'none',
        }}
        tabIndex={-1}
      >
        {title}
      </Typography>
      <IconButton
        aria-label={t('core:action.close', capital)}
        onClick={onClose}
        sx={{ flexShrink: 0, height: 44, width: 44 }}
      >
        <CloseRoundedIcon />
      </IconButton>
    </Box>
  );

  const tabs = (
    <Box
      aria-labelledby={TITLE_ID}
      role="tablist"
      sx={{
        display: 'grid',
        flexShrink: 0,
        gap: 1,
        gridTemplateColumns: 'repeat(3, minmax(0, 1fr))',
        mb: 1,
        mx: 2,
        position: 'relative',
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
          bottom: 0,
          boxSizing: 'border-box',
          left: 0,
          pointerEvents: 'none',
          position: 'absolute',
          top: 0,
          transform: `translateX(calc(${selectedIndex} * (100% + 8px)))`,
          transition: 'transform 320ms cubic-bezier(0.2, 0.9, 0.25, 1)',
          width: 'calc((100% - 16px) / 3)',
          '@media (prefers-reduced-motion: reduce)': { transition: 'none' },
        }}
      />
      {PAGES.map(({ page: tab, labelKey, icon: Icon }) => (
        <ButtonBase
          aria-controls={pageId(tab)}
          aria-selected={tab === page}
          disabled={!!progress}
          id={tabId(tab)}
          key={tab}
          onClick={() => goTo(tab)}
          ref={tab === page ? tabRef : undefined}
          role="tab"
          sx={{
            backgroundColor: tab === page ? 'transparent' : 'background.paper',
            borderRadius: '16px',
            color: tab === page ? 'text.primary' : 'text.secondary',
            flexDirection: 'column',
            fontSize: '0.8rem',
            fontWeight: 600,
            gap: 0.25,
            lineHeight: 1.2,
            minHeight: 58,
            overflow: 'hidden',
            px: 0.5,
            textAlign: 'center',
            '&.Mui-disabled': { opacity: 0.6 },
          }}
        >
          <Icon
            sx={{
              color: tab === page ? accentText(theme) : 'inherit',
              fontSize: 22,
            }}
          />
          {t(labelKey, capital)}
        </ButtonBase>
      ))}
    </Box>
  );

  return (
    <Dialog
      aria-labelledby={TITLE_ID}
      fullScreen={fullScreen}
      fullWidth
      // What was typed and picked stays while the window is closed.
      keepMounted
      maxWidth="sm"
      onClose={(_event, reason) => {
        // A tap beside the window must not close a form.
        if (reason === 'escapeKeyDown') onClose();
      }}
      open={open}
      slotProps={{
        paper: {
          ref: paperRef,
          sx: {
            backgroundColor: 'background.default',
            backgroundImage: 'none',
            display: 'flex',
            flexDirection: 'column',
            overflow: 'hidden',
            [LOW_WINDOW]: { overflowY: 'auto' },
            ...(fullScreen
              ? {
                  pl: SAFE_AREA_LEFT,
                  pr: SAFE_AREA_RIGHT,
                  pt: SAFE_AREA_TOP,
                }
              : { borderRadius: '20px', height: 'min(760px, 86vh)' }),
          },
        },
      }}
    >
      {header}
      {appToUpdate ? (
        <UpdatePrivateApp
          app={appToUpdate}
          fee={fee}
          groupName={groupNameOf(appToUpdate.groupId)}
          id={pageId('update')}
          isBusy={isBusy}
          key={`${appToUpdate.service}/${appToUpdate.name}/${appToUpdate.identifier}`}
          labelledBy={TITLE_ID}
          listStatus={status}
          myAddress={myAddress}
          onPublish={publishAndShow}
          onRetryList={() => void reload()}
          progress={progress}
          publishedAt={listed?.timestamp ?? null}
          showMissing={showMissing}
        />
      ) : (
        tabs
      )}
      <PrivateAppsPage
        hidden={!!updating || page !== 'mine'}
        id={pageId('mine')}
        labelledBy={tabId('mine')}
      >
        {notice ? (
          <Notice role="alert" tone="warning">
            {notice}
          </Notice>
        ) : null}
        <MyPrivateApps
          apps={apps}
          groupNameOf={groupNameOf}
          hasNames={names.length > 0}
          isBusy={isBusy}
          onOpened={closeAfterOpening}
          onOpenShared={() => goTo('open')}
          onProblem={tellIfClosed}
          onPublish={() => goTo('publish')}
          onRetry={reload}
          onUpdate={(app) => {
            setNotice('');
            setUpdating(app);
            // The list may be from a while ago.
            void reload();
          }}
          openApp={openApp}
          status={status}
        />
      </PrivateAppsPage>
      <OpenSharedApp
        groups={myPrivateGroups}
        hasLoadedGroups={hasLoadedGroups}
        hidden={!!updating || page !== 'open'}
        id={pageId('open')}
        isBusy={isBusy}
        labelledBy={tabId('open')}
        onOpened={closeAfterOpening}
        onProblem={tellIfClosed}
        openApp={openApp}
        showMissing={showMissing}
      />
      <PublishNewApp
        apps={apps}
        fee={fee}
        groups={myPrivateAdminGroups}
        hasLoadedGroups={hasLoadedGroups}
        hidden={!!updating || page !== 'publish'}
        id={pageId('publish')}
        isBusy={isBusy}
        key={draft}
        labelledBy={tabId('publish')}
        myName={myName}
        names={sortedNames}
        namesStatus={namesStatus}
        onPublish={publishAndShow}
        onRegisterName={() => {
          onClose();
          executeEvent('openRegisterName', {});
        }}
        onRetryNames={() => void reload()}
        progress={updating ? null : progress}
        showMissing={showMissing}
      />
    </Dialog>
  );
};
