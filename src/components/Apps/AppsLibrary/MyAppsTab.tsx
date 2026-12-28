import {
  ReactNode,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
} from 'react';
import {
  alpha,
  Box,
  Button,
  ButtonBase,
  LinearProgress,
  Skeleton,
  Typography,
} from '@mui/material';
import { useTranslation } from 'react-i18next';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import AppsRoundedIcon from '@mui/icons-material/AppsRounded';
import BadgeRoundedIcon from '@mui/icons-material/BadgeRounded';
import CloudOffRoundedIcon from '@mui/icons-material/CloudOffRounded';
import EditNoteRoundedIcon from '@mui/icons-material/EditNoteRounded';
import LanguageRoundedIcon from '@mui/icons-material/LanguageRounded';
import SearchOffRoundedIcon from '@mui/icons-material/SearchOffRounded';
import { useAtomValue, useSetAtom } from 'jotai';
import { userInfoAtom } from '../../../atoms/global';
import { publishEditTargetAtom } from '../../../atoms/appsAtoms';
import { getBaseApiReact } from '../../../App';
import { executeEvent } from '../../../utils/events';
import { AppsWidthLimiter } from '../Apps-styles';
import { PublishedAppCard } from '../AppCard';
import { unfinishedPublishAtom } from '../publishFormState';
import { accentButtonSx, accentText } from '../publishStyles';

/** How long an empty library counts as still on its way. */
export const LIBRARY_WAIT_MS = 15_000;

const capital = { postProcess: 'capitalizeFirstChar' } as const;

interface MyAppsTabProps {
  myName: string;
  availableQapps: any[];
  /** Asks the node for the library again. */
  onReload?: () => unknown;
  setMode: (mode: string) => void;
  searchValue?: string;
  isMobile?: boolean;
}

/** A part of the page: a card with its title. */
const Section = ({
  icon,
  title,
  count,
  hint,
  children,
}: {
  icon: ReactNode;
  title: string;
  count?: number;
  hint?: ReactNode;
  children: ReactNode;
}) => {
  const titleId = useId();
  return (
    <Box
      aria-labelledby={titleId}
      component="section"
      sx={{
        backgroundColor: (theme) => alpha(theme.palette.background.paper, 0.72),
        border: (theme) => `1px solid ${theme.palette.divider}`,
        borderRadius: '18px',
        boxSizing: 'border-box',
        minWidth: 0,
        p: { xs: 1.5, sm: 2.5 },
        width: '100%',
      }}
    >
      <Box sx={{ alignItems: 'center', display: 'flex', gap: 1.25 }}>
        <Box
          aria-hidden
          sx={{
            alignItems: 'center',
            backgroundColor: (theme) => alpha(theme.palette.primary.main, 0.16),
            borderRadius: '12px',
            color: accentText,
            display: 'flex',
            flexShrink: 0,
            height: 36,
            justifyContent: 'center',
            width: 36,
            '& .MuiSvgIcon-root': { fontSize: 20 },
          }}
        >
          {icon}
        </Box>
        <Typography
          component="h2"
          id={titleId}
          sx={{
            flex: 1,
            fontSize: '17px',
            fontWeight: 650,
            lineHeight: 1.3,
            minWidth: 0,
            overflowWrap: 'anywhere',
          }}
        >
          {title}
        </Typography>
        {!!count && (
          <Box
            aria-hidden
            component="span"
            sx={{
              backgroundColor: (theme) =>
                alpha(theme.palette.text.primary, 0.07),
              borderRadius: '999px',
              color: 'text.secondary',
              fontSize: '12px',
              fontWeight: 600,
              lineHeight: '22px',
              minWidth: 22,
              px: 0.75,
              textAlign: 'center',
            }}
          >
            {count}
          </Box>
        )}
      </Box>
      {hint}
      <Box sx={{ mt: 1.5 }}>{children}</Box>
    </Box>
  );
};

/** What a part shows when it has nothing: why, and what to do. */
const Notice = ({
  icon,
  title,
  text,
  action,
}: {
  icon: ReactNode;
  title: string;
  text?: string;
  action?: ReactNode;
}) => (
  <Box
    sx={{
      alignItems: 'center',
      display: 'flex',
      flexDirection: 'column',
      gap: 1,
      px: 1,
      py: 3,
      textAlign: 'center',
      '& > .MuiSvgIcon-root': { color: 'text.secondary', fontSize: 40 },
    }}
  >
    {icon}
    <Typography sx={{ fontSize: '16px', fontWeight: 600 }}>{title}</Typography>
    {text && (
      <Typography
        sx={{ color: 'text.secondary', fontSize: '14px', maxWidth: 420 }}
      >
        {text}
      </Typography>
    )}
    {action && <Box sx={{ mt: 1 }}>{action}</Box>}
  </Box>
);

const Hint = ({ children }: { children: ReactNode }) => (
  <Typography sx={{ color: 'text.secondary', fontSize: '13.5px', mt: 1 }}>
    {children}
  </Typography>
);

const listSx = {
  display: 'grid',
  gap: 1,
  gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 340px), 1fr))',
} as const;

const bigButtonSx = {
  borderRadius: '14px',
  fontWeight: 600,
  minHeight: 48,
  px: 2.5,
  textTransform: 'none',
} as const;

const isWebsite = (app: any) => !!app.service?.includes?.('WEBSITE');

/**
 * The account's own apps and websites, with Update, and the way to publish a
 * new one.
 */
export const MyAppsTab = ({
  myName,
  availableQapps,
  onReload,
  setMode,
  searchValue = '',
  isMobile = false,
}: MyAppsTabProps) => {
  const { t } = useTranslation(['core']);
  const userInfo = useAtomValue(userInfoAtom);
  const setPublishEditTarget = useSetAtom(publishEditTargetAtom);
  const unfinished = useAtomValue(unfinishedPublishAtom);
  const myAddress = userInfo?.address ?? null;
  // null: not known yet.
  const [myNames, setMyNames] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [waitedLong, setWaitedLong] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const askedRef = useRef(0);

  const getNames = useCallback(async () => {
    const asked = ++askedRef.current;
    setFailed(false);
    setMyNames(null);
    if (!myAddress) return;
    try {
      const res = await fetch(
        `${getBaseApiReact()}/names/address/${myAddress}?limit=0`
      );
      if (!res.ok) throw new Error(`names: ${res.status}`);
      const data = await res.json();
      if (!Array.isArray(data)) throw new Error('names: no list');
      if (asked !== askedRef.current) return;
      setMyNames(data.map((item: { name: string }) => item.name));
    } catch (error) {
      console.error(error);
      // No answer isn't the same as no name.
      if (asked === askedRef.current) setFailed(true);
    }
  }, [myAddress]);

  useEffect(() => {
    getNames();
  }, [getNames]);

  const libraryLoaded = !!availableQapps?.length;
  useEffect(() => {
    if (libraryLoaded) return;
    setWaitedLong(false);
    const timer = setTimeout(() => setWaitedLong(true), LIBRARY_WAIT_MS);
    return () => clearTimeout(timer);
  }, [attempt, libraryLoaded]);

  const reload = () => {
    setAttempt((value) => value + 1);
    if (failed) getNames();
    if (!libraryLoaded) onReload?.();
  };

  const mine = useMemo(() => {
    const names = new Set(myNames ?? []);
    return (availableQapps ?? []).filter((app) => names.has(app.name));
  }, [availableQapps, myNames]);
  const search = searchValue.trim().toLowerCase();
  const found = useMemo(
    () =>
      search
        ? mine.filter((app) =>
            [app.name, app.metadata?.title, app.metadata?.description].some(
              (text) => text?.toLowerCase().includes(search)
            )
          )
        : mine,
    [mine, search]
  );

  const update = (app: any) => {
    setPublishEditTarget({
      name: app.name,
      service: isWebsite(app) ? 'WEBSITE' : 'APP',
    });
    setMode('publish');
  };

  const page = (content: ReactNode) => (
    <AppsWidthLimiter
      isMobile={isMobile}
      sx={{ alignItems: 'stretch', gap: 1.5, pb: 2 }}
    >
      {content}
    </AppsWidthLimiter>
  );

  if (!myAddress || myNames?.length === 0) {
    return page(
      <Section
        icon={<AppsRoundedIcon />}
        title={t('core:tabs.my_apps', capital)}
      >
        <Notice
          action={
            <Button
              disableElevation
              onClick={() => executeEvent('openRegisterName', {})}
              sx={bigButtonSx}
              variant="contained"
            >
              {t('core:action.register_name', capital)}
            </Button>
          }
          icon={<BadgeRoundedIcon />}
          text={t('core:launcher.library.no_name_text', capital)}
          title={t('core:message.generic.name_publish', capital)}
        />
      </Section>
    );
  }

  const isLoading = !myNames || !libraryLoaded;
  const cannotLoad = failed || (!libraryLoaded && waitedLong);

  const list = (kind: 'app' | 'website') => {
    if (isLoading) {
      return (
        <Box aria-busy="true" sx={listSx}>
          <Skeleton
            height={86}
            sx={{ borderRadius: '16px' }}
            variant="rounded"
          />
        </Box>
      );
    }
    const isKind = (app: any) => isWebsite(app) === (kind === 'website');
    const shown = found.filter(isKind);
    if (shown.length > 0) {
      return (
        <Box sx={listSx}>
          {shown.map((app) => (
            <PublishedAppCard
              app={app}
              key={`${app.service}-${app.name}`}
              myName={myName}
              onUpdate={() => update(app)}
            />
          ))}
        </Box>
      );
    }
    // Hidden by the search, or none at all.
    const isFilteredOut = mine.some(isKind);
    return (
      <Box
        sx={{
          alignItems: 'center',
          color: 'text.secondary',
          display: 'flex',
          gap: 1,
          py: 0.5,
          '& .MuiSvgIcon-root': { fontSize: 20 },
        }}
      >
        {isFilteredOut && <SearchOffRoundedIcon />}
        <Typography sx={{ fontSize: '14px' }}>
          {isFilteredOut
            ? t('core:message.generic.no_results', capital)
            : kind === 'app'
              ? t('core:developer.no_apps_yet', capital)
              : t('core:developer.no_sites_yet', capital)}
        </Typography>
      </Box>
    );
  };
  const count = (kind: 'app' | 'website') =>
    isLoading
      ? undefined
      : found.filter((app) => isWebsite(app) === (kind === 'website')).length;

  const publishNew = (kind: 'app' | 'website') => (
    <ButtonBase
      onClick={() =>
        setMode(kind === 'app' ? 'publish-app' : 'publish-website')
      }
      sx={{
        backgroundColor: 'background.paper',
        border: (theme) =>
          `1px solid ${alpha(theme.palette.text.primary, 0.12)}`,
        borderRadius: '16px',
        color: 'text.primary',
        flex: '1 1 0',
        flexDirection: 'column',
        gap: 1,
        minHeight: 104,
        minWidth: 0,
        p: 1.5,
        '& .MuiSvgIcon-root': { color: accentText, fontSize: 32 },
        '&:hover, &.Mui-focusVisible': { borderColor: 'primary.main' },
      }}
    >
      {kind === 'app' ? <AppsRoundedIcon /> : <LanguageRoundedIcon />}
      <Typography
        component="span"
        sx={{ fontSize: '15px', fontWeight: 600, textAlign: 'center' }}
      >
        {kind === 'app'
          ? t('core:developer.publish_app', capital)
          : t('core:developer.publish_site', capital)}
      </Typography>
    </ButtonBase>
  );

  return page(
    <>
      {unfinished && (
        <Box
          sx={{
            backgroundColor: (theme) => alpha(theme.palette.primary.main, 0.1),
            border: (theme) =>
              `1px solid ${alpha(theme.palette.primary.main, 0.5)}`,
            borderRadius: '18px',
            overflow: 'hidden',
          }}
        >
          {unfinished.publishing && <LinearProgress />}
          <Box sx={{ alignItems: 'center', display: 'flex', gap: 1.5, p: 1.5 }}>
            <EditNoteRoundedIcon aria-hidden sx={{ color: accentText }} />
            <Box sx={{ flex: 1, minWidth: 0 }}>
              <Typography
                sx={{
                  fontSize: '15px',
                  fontWeight: 600,
                  overflowWrap: 'anywhere',
                }}
              >
                {unfinished.name ||
                  t(
                    unfinished.service === 'WEBSITE'
                      ? 'core:developer.publish_site'
                      : 'core:developer.publish_app',
                    capital
                  )}
              </Typography>
              <Typography sx={{ color: 'text.secondary', fontSize: '13.5px' }}>
                {unfinished.publishing
                  ? t('core:publish_form.publishing_now', capital)
                  : `${t('core:publish_form.unfinished_title', capital)}. ${t(
                      'core:publish_form.unfinished_text',
                      capital
                    )}`}
              </Typography>
            </Box>
            <Button
              disableElevation
              onClick={() => {
                setPublishEditTarget(unfinished.edit);
                setMode(unfinished.mode);
              }}
              sx={{ ...bigButtonSx, flexShrink: 0, minHeight: 44, px: 2 }}
              variant="contained"
            >
              {unfinished.publishing
                ? t('core:publish_form.show_publishing', capital)
                : t('core:action.continue', capital)}
            </Button>
          </Box>
        </Box>
      )}

      {cannotLoad ? (
        <Section
          icon={<AppsRoundedIcon />}
          title={t('core:tabs.my_apps', capital)}
        >
          <Notice
            action={
              <Button
                onClick={reload}
                sx={{ ...bigButtonSx, ...accentButtonSx }}
                variant="outlined"
              >
                {t('core:retry', capital)}
              </Button>
            }
            icon={<CloudOffRoundedIcon />}
            text={t('core:my_apps.load_failed_text', capital)}
            title={t('core:my_apps.load_failed', capital)}
          />
        </Section>
      ) : (
        <>
          <Section
            count={count('app')}
            icon={<AppsRoundedIcon />}
            title={t('core:developer.your_published_apps', capital)}
          >
            {list('app')}
          </Section>
          <Section
            count={count('website')}
            icon={<LanguageRoundedIcon />}
            title={t('core:developer.your_published_websites', capital)}
          >
            {list('website')}
          </Section>
        </>
      )}

      <Section
        hint={<Hint>{t('core:my_apps.publish_hint', capital)}</Hint>}
        icon={<AddRoundedIcon />}
        title={t('core:developer.publish_new', capital)}
      >
        <Box sx={{ display: 'flex', gap: 1, maxWidth: 480 }}>
          {publishNew('app')}
          {publishNew('website')}
        </Box>
        <Hint>{t('core:message.generic.one_app_per_name', capital)}</Hint>
      </Section>
    </>
  );
};
