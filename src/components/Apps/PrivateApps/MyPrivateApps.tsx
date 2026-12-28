import { useRef, useState } from 'react';
import {
  Box,
  Button,
  CircularProgress,
  Skeleton,
  Typography,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import { useTranslation } from 'react-i18next';
import type { useHandlePrivateApps } from '../../../hooks/useHandlePrivateApps';
import {
  BusyLine,
  Notice,
  PrivateAppLogo,
  SecondaryButton,
  accentText,
  bigButtonSx,
} from './PrivateAppsParts';
import type { LoadStatus, MyPrivateApp } from './useMyPrivateApps';

export type OpenPrivateApp = ReturnType<typeof useHandlePrivateApps>['openApp'];

const capital = { postProcess: 'capitalizeFirstChar' };

const appKey = (app: MyPrivateApp) =>
  `${app.service}/${app.name}/${app.identifier}`;

const lineSx = {
  color: 'text.secondary',
  fontSize: '0.82rem',
  lineHeight: 1.4,
  overflow: 'hidden',
  textOverflow: 'ellipsis',
  whiteSpace: 'nowrap',
} as const;

type MyPrivateAppsProps = {
  apps: MyPrivateApp[];
  groupNameOf: (groupId: number) => string;
  /** The account has a Qortal name to publish under. */
  hasNames: boolean;
  /** Something is being opened or published already. */
  isBusy: boolean;
  onOpened: () => void;
  onOpenShared: () => void;
  /** Tells what went wrong when the window was closed meanwhile. */
  onProblem: (message: string) => void;
  onPublish: () => void;
  onRetry: () => Promise<boolean>;
  onUpdate: (app: MyPrivateApp) => void;
  openApp: OpenPrivateApp;
  status: LoadStatus;
};

/** What the account published privately: open it, or publish a new version. */
export const MyPrivateApps = ({
  apps,
  groupNameOf,
  hasNames,
  isBusy,
  onOpened,
  onOpenShared,
  onProblem,
  onPublish,
  onRetry,
  onUpdate,
  openApp,
  status,
}: MyPrivateAppsProps) => {
  const theme = useTheme();
  const { t, i18n } = useTranslation(['core']);
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const [opening, setOpening] = useState<{ key: string; text: string } | null>(
    null
  );
  const [failed, setFailed] = useState<{ key: string; text: string } | null>(
    null
  );
  const isLoading = status === 'loading';

  const open = async (app: MyPrivateApp) => {
    if (opening || isBusy) return;
    const key = appKey(app);
    setFailed(null);
    setOpening({ key, text: '' });
    try {
      const opened = await openApp(
        {
          name: app.name,
          service: app.service,
          identifier: app.identifier,
          groupId: app.groupId,
        },
        true,
        undefined,
        {
          onError: (text) => {
            setFailed({ key, text });
            onProblem(text);
          },
          onProgress: (text) => setOpening({ key, text }),
        }
      );
      if (opened) onOpened();
    } finally {
      setOpening(null);
    }
  };

  const retry = async () => {
    // Retry goes once the apps are there: focus moves to the title, not to
    // the start of the page.
    if (await onRetry()) headingRef.current?.focus();
  };

  const dateOf = (timestamp: number | null) =>
    timestamp
      ? new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium' }).format(
          new Date(timestamp)
        )
      : '';

  const row = (app: MyPrivateApp) => {
    const key = appKey(app);
    const title = app.appName || app.identifier;
    const titleId = `private-app-${key}`;
    const isOpening = opening?.key === key;
    // Members need the identifier to open it, so it is always there.
    const more = [app.appName ? app.identifier : '', dateOf(app.timestamp)]
      .filter(Boolean)
      .join(' · ');
    return (
      <Box
        aria-labelledby={titleId}
        component="li"
        key={key}
        sx={{
          backgroundColor: 'background.paper',
          border: `1px solid ${theme.palette.divider}`,
          borderRadius: '18px',
          display: 'flex',
          flexDirection: 'column',
          p: 1.75,
        }}
      >
        <Box sx={{ alignItems: 'center', display: 'flex', gap: 1.5 }}>
          <PrivateAppLogo size={52} src={app.logo} />
          <Box sx={{ minWidth: 0 }}>
            <Typography
              component="h4"
              id={titleId}
              sx={{
                display: '-webkit-box',
                fontSize: '1rem',
                fontWeight: 700,
                lineHeight: 1.3,
                overflow: 'hidden',
                overflowWrap: 'anywhere',
                WebkitBoxOrient: 'vertical',
                WebkitLineClamp: 2,
              }}
            >
              {title}
            </Typography>
            <Typography sx={lineSx}>
              {t('core:private_apps.details', {
                group: groupNameOf(app.groupId),
                name: app.name,
              })}
            </Typography>
            {more ? <Typography sx={lineSx}>{more}</Typography> : null}
          </Box>
        </Box>
        {failed?.key === key ? (
          <Box sx={{ mt: 1.5, '& > *': { mb: 0 } }}>
            <Notice role="alert" tone="error">
              {failed.text}
            </Notice>
          </Box>
        ) : null}
        {isOpening && opening.text ? (
          <Box sx={{ mt: 1.5, '& > *': { mb: 0 } }}>
            <BusyLine>{opening.text}</BusyLine>
          </Box>
        ) : null}
        <Box sx={{ display: 'flex', gap: 1, mt: 'auto', pt: 1.5 }}>
          {app.isMine ? (
            <SecondaryButton
              aria-describedby={titleId}
              fullWidth
              disabled={isBusy}
              onClick={() => onUpdate(app)}
            >
              {t('core:developer.update', capital)}
            </SecondaryButton>
          ) : null}
          <Button
            aria-describedby={titleId}
            disabled={!!opening || isBusy}
            fullWidth
            onClick={() => void open(app)}
            sx={bigButtonSx}
            variant="contained"
          >
            {t('core:action.open', capital)}
          </Button>
        </Box>
      </Box>
    );
  };

  let content;
  if (apps.length === 0 && status === 'failed') {
    content = null;
  } else if (apps.length === 0 && isLoading) {
    content = (
      <Box aria-hidden data-testid="private-apps-loading">
        {[0, 1].map((item) => (
          <Skeleton
            height={132}
            key={item}
            sx={{ borderRadius: '18px', mb: 1.25 }}
            variant="rounded"
          />
        ))}
      </Box>
    );
  } else if (apps.length === 0) {
    content = (
      <Box
        sx={{
          alignItems: 'center',
          backgroundColor: 'background.paper',
          border: `1px solid ${theme.palette.divider}`,
          borderRadius: '18px',
          display: 'flex',
          flexDirection: 'column',
          px: 2.25,
          py: 3,
          textAlign: 'center',
        }}
      >
        <Box
          aria-hidden
          sx={{
            alignItems: 'center',
            backgroundColor: alpha(theme.palette.primary.main, 0.14),
            borderRadius: '50%',
            color: accentText(theme),
            display: 'flex',
            height: 64,
            justifyContent: 'center',
            mb: 1.75,
            width: 64,
          }}
        >
          <LockRoundedIcon sx={{ fontSize: 30 }} />
        </Box>
        <Typography sx={{ fontSize: '1rem', fontWeight: 700 }}>
          {t('core:private_apps.empty', capital)}
        </Typography>
        <Typography
          sx={{
            color: 'text.secondary',
            fontSize: '0.88rem',
            lineHeight: 1.5,
            mb: 2.25,
            mt: 0.75,
          }}
        >
          {t('core:private_apps.empty_hint', capital)}
        </Typography>
        <Button
          fullWidth
          onClick={onPublish}
          sx={{ ...bigButtonSx, mb: 1 }}
          variant="contained"
        >
          {t('core:action.publish_app', capital)}
        </Button>
        <SecondaryButton fullWidth onClick={onOpenShared}>
          {t('core:private_apps.open_shared', capital)}
        </SecondaryButton>
      </Box>
    );
  } else {
    content = (
      <Box
        aria-busy={isLoading || undefined}
        component="ul"
        sx={{
          display: 'grid',
          gap: 1.25,
          gridTemplateColumns: 'minmax(0, 1fr)',
          listStyle: 'none',
          m: 0,
          p: 0,
          '@media (min-width: 700px)': {
            gridTemplateColumns: 'repeat(2, minmax(0, 1fr))',
          },
        }}
      >
        {apps.map(row)}
      </Box>
    );
  }

  return (
    <>
      <Box
        sx={{
          alignItems: 'center',
          display: 'flex',
          gap: 1.25,
          mb: 1.25,
          px: 0.5,
        }}
      >
        <Typography
          component="h3"
          ref={headingRef}
          sx={{ fontSize: '1rem', fontWeight: 700, outline: 'none' }}
          tabIndex={-1}
        >
          {t('core:private_apps.published_title', capital)}
        </Typography>
        {isLoading && apps.length > 0 ? <CircularProgress size={16} /> : null}
      </Box>
      {status === 'failed' ? (
        <Notice
          action={
            <SecondaryButton onClick={() => void retry()}>
              {t('core:retry', capital)}
            </SecondaryButton>
          }
          role="alert"
          tone="error"
        >
          {t('core:private_apps.load_error', capital)}
        </Notice>
      ) : null}
      {content}
      {status === 'ready' && hasNames ? (
        <Typography
          sx={{
            color: 'text.secondary',
            fontSize: '0.8rem',
            lineHeight: 1.45,
            mt: 1.5,
            px: 0.5,
          }}
        >
          {t('core:private_apps.listing_hint', capital)}
        </Typography>
      ) : null}
    </>
  );
};
