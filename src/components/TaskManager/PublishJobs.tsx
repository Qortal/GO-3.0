import { useId, useState } from 'react';
import {
  Box,
  Button,
  IconButton,
  LinearProgress,
  Typography,
  useTheme,
} from '@mui/material';
import { alpha, keyframes } from '@mui/material/styles';
import { visuallyHidden } from '@mui/utils';
import AudiotrackRoundedIcon from '@mui/icons-material/AudiotrackRounded';
import CheckCircleRoundedIcon from '@mui/icons-material/CheckCircleRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import DescriptionRoundedIcon from '@mui/icons-material/DescriptionRounded';
import ErrorRoundedIcon from '@mui/icons-material/ErrorRounded';
import ExpandMoreRoundedIcon from '@mui/icons-material/ExpandMoreRounded';
import ImageRoundedIcon from '@mui/icons-material/ImageRounded';
import InsertDriveFileRoundedIcon from '@mui/icons-material/InsertDriveFileRounded';
import KeyRoundedIcon from '@mui/icons-material/KeyRounded';
import LanguageRoundedIcon from '@mui/icons-material/LanguageRounded';
import MovieRoundedIcon from '@mui/icons-material/MovieRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import ReplayRoundedIcon from '@mui/icons-material/ReplayRounded';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import {
  dismissPublish,
  isRowFinal,
  publishJobProgress,
  publishJobSecondsLeft,
  tryPublishesAgain,
  type PublishJob,
  type PublishRow,
} from '../../qdn/publish/publishJobs';
import { executeEvent } from '../../utils/events';
import { QappIcon } from '../App/QappIcon';
import { TOUCH_SCREEN, TOUCH_TARGET_PX } from '../Explorer/goWindow';
import { immersiveMotionReduced } from '../Mobile/immersive/useImmersiveBars';
import { qappTabOnScreenAtom } from '../Mobile/mobileQappFrame';
import { latestOpenTabs } from '../Mobile/latestOpenTabs';
import { selectOpenTab } from '../Mobile/useOpenTabs';
import { sectionLabelSx, surfaceCardSx } from '../NodeManager/nodeManagerLook';
import {
  filesPublishedText,
  isProcessing,
  isRetrying,
  isWaitingForBlock,
  jobsToShow,
  needsNodeKey,
  percentText,
  publishTitle,
  rowPercent,
  rowsInFront,
  rowsToShow,
  rowStatusText,
  sizeProgressText,
  speedText,
  timeLeftText,
  windowTitle,
} from '../Transfers/publishWindowText';

const sheen = keyframes`
  from { transform: translateX(-100%); }
  to { transform: translateX(100%); }
`;

const SERVICE_ICONS: Record<string, typeof MovieRoundedIcon> = {
  VIDEO: MovieRoundedIcon,
  AUDIO: AudiotrackRoundedIcon,
  PODCAST: AudiotrackRoundedIcon,
  VOICE: AudiotrackRoundedIcon,
  IMAGE: ImageRoundedIcon,
  THUMBNAIL: ImageRoundedIcon,
  QCHAT_IMAGE: ImageRoundedIcon,
  DOCUMENT: DescriptionRoundedIcon,
  JSON: DescriptionRoundedIcon,
  BLOG_POST: DescriptionRoundedIcon,
  BLOG_COMMENT: DescriptionRoundedIcon,
  APP: LanguageRoundedIcon,
  WEBSITE: LanguageRoundedIcon,
};

const serviceIcon = (service: string) =>
  SERVICE_ICONS[service.replace(/_PRIVATE$/, '')] ?? InsertDriveFileRoundedIcon;

const buttonSx = {
  borderRadius: '12px',
  fontWeight: 700,
  minHeight: 40,
  textTransform: 'none',
} as const;

const iconButtonSx = {
  color: 'text.secondary',
  flexShrink: 0,
  [TOUCH_SCREEN]: { minHeight: TOUCH_TARGET_PX, minWidth: TOUCH_TARGET_PX },
} as const;

/**
 * GO: the publishes it took over from Q-Apps, at the top of the ongoing
 * transactions window: how far each is, its files, and Try again for what
 * failed. A publish leaves the list once it went through; its files are
 * transactions on their way from then on.
 */
export function PublishJobs({
  jobs,
  onClose,
}: {
  jobs: PublishJob[];
  /** Closes the window; the publishes go on. */
  onClose: () => void;
}) {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  if (!jobs.length) return null;
  const running = jobs.filter((job) => job.outcome === 'running');
  const latest = running[running.length - 1];
  return (
    <Box component="section" data-testid="publish-jobs" sx={{ pb: 0.5 }}>
      {latest ? (
        <Typography
          component="h3"
          sx={{ ...sectionLabelSx(theme), pb: 0.75, pt: 1.25, px: 2 }}
        >
          {t('core:qdn_publish.title_publishing')}
        </Typography>
      ) : null}
      <Box sx={{ display: 'grid', gap: 1, pt: latest ? 0 : 1.25, px: 1.25 }}>
        {jobsToShow(jobs).map((job) => (
          <PublishJobCard job={job} key={job.id} onClose={onClose} />
        ))}
        {latest ? (
          <Box sx={{ display: 'grid', gap: 0.75, pb: 0.5, pt: 0.25 }}>
            <Button onClick={onClose} sx={buttonSx} variant="contained">
              {t('core:qdn_publish.keep_using', { app: latest.appName })}
            </Button>
            <Typography
              sx={{
                color: 'text.secondary',
                fontSize: '0.75rem',
                lineHeight: 1.4,
                textAlign: 'center',
              }}
            >
              {t('core:qdn_publish.keep_using_hint', {
                window: t('core:message.generic.ongoing_transactions', {
                  postProcess: 'capitalizeFirstChar',
                }),
              })}
            </Typography>
          </Box>
        ) : null}
      </Box>
    </Box>
  );
}

/** Goes to the tab of the app, when it is not the one on screen. */
function useOpenAppOf(job: PublishJob, onClose: () => void) {
  const onScreen = useAtomValue(qappTabOnScreenAtom);
  const tab = latestOpenTabs().tabs.find((item) => item.tabId === job.tabId);
  if (!tab || onScreen === job.tabId) return null;
  return () => {
    selectOpenTab(tab);
    onClose();
  };
}

function PublishJobCard({
  job,
  onClose,
}: {
  job: PublishJob;
  onClose: () => void;
}) {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const id = useId();
  const [showsAll, setShowsAll] = useState(false);
  const openApp = useOpenAppOf(job, onClose);
  const one = [job];
  const running = job.outcome === 'running';
  const published = job.outcome === 'published';
  const failed = !running && !published;
  const processing = isProcessing(one);
  const retrying = isRetrying(one);
  const nodeKeyNeeded = needsNodeKey(one);
  const progress = publishJobProgress(job);
  const speed = running && !processing ? speedText(job.speed, t) : null;
  const accent = published
    ? theme.palette.success.main
    : failed
      ? theme.palette.error.main
      : retrying
        ? theme.palette.warning.main
        : theme.palette.primary.main;

  const front = rowsInFront(job);
  const canUnfold = front.length < job.rows.length;
  const rows = canUnfold && !showsAll ? front : rowsToShow(job);

  // What it is doing; while the files go up, how much of them did.
  const news = failed
    ? job.outcome === 'partial'
      ? filesPublishedText(one, t)
      : windowTitle(job.outcome, t)
    : published
      ? windowTitle(job.outcome, t)
      : retrying
        ? t('core:qdn_publish.retrying_hint')
        : isWaitingForBlock(one)
          ? t('core:qdn_publish.waiting_block_hint')
          : processing
            ? t('core:qdn_publish.processing_hint')
            : null;
  const status =
    news ??
    ([
      sizeProgressText(progress.sentBytes, progress.totalBytes, t),
      timeLeftText(publishJobSecondsLeft(job), t),
    ]
      .filter(Boolean)
      .join(' · ') ||
      t('core:qdn_publish.row_preparing'));

  return (
    <Box
      aria-labelledby={`${id}-name`}
      data-testid="publish-job"
      role="group"
      sx={{
        ...surfaceCardSx(theme),
        borderColor: alpha(accent, failed || published ? 0.4 : 0.24),
        px: 1.25,
        py: 1,
      }}
    >
      <Box sx={{ alignItems: 'center', display: 'flex', gap: 1.25 }}>
        <Box sx={{ flexShrink: 0, position: 'relative' }}>
          <QappIcon
            logoWidth={22}
            name={job.appName}
            sx={{
              bgcolor: alpha(theme.palette.primary.main, 0.12),
              borderRadius: '11px',
              height: 38,
              width: 38,
            }}
          />
          {running ? null : (
            <Box
              sx={{
                bgcolor: 'background.paper',
                borderRadius: '50%',
                bottom: -4,
                color: accent,
                display: 'flex',
                position: 'absolute',
                right: -4,
              }}
            >
              {published ? (
                <CheckCircleRoundedIcon sx={{ fontSize: 18 }} />
              ) : (
                <ErrorRoundedIcon sx={{ fontSize: 18 }} />
              )}
            </Box>
          )}
        </Box>
        <Box sx={{ flex: 1, minWidth: 0 }}>
          <Typography
            id={`${id}-name`}
            noWrap
            sx={{ fontSize: '0.9rem', fontWeight: 700, lineHeight: 1.35 }}
          >
            {publishTitle(job, t)}
          </Typography>
          <Typography
            sx={{
              color:
                failed || published || retrying ? accent : 'text.secondary',
              fontSize: '0.76rem',
              fontVariantNumeric: 'tabular-nums',
              lineHeight: 1.4,
            }}
          >
            {status}
          </Typography>
          {/* Read out as it changes, but not with every part that is up. */}
          <Box aria-live="polite" component="span" sx={visuallyHidden}>
            {news ?? t('core:qdn_publish.title_publishing')}
          </Box>
        </Box>
        {running ? (
          <Box sx={{ flexShrink: 0, textAlign: 'right' }}>
            <Typography
              sx={{
                color: accent,
                fontSize: '1.05rem',
                fontVariantNumeric: 'tabular-nums',
                fontWeight: 800,
                lineHeight: 1.2,
              }}
            >
              {percentText(progress.fraction, t)}
            </Typography>
            {speed ? (
              <Typography
                sx={{
                  color: 'text.secondary',
                  fontSize: '0.7rem',
                  fontVariantNumeric: 'tabular-nums',
                  lineHeight: 1.3,
                }}
              >
                {speed}
              </Typography>
            ) : null}
          </Box>
        ) : null}
        {openApp ? (
          <IconButton
            aria-label={t('core:qdn_publish.open_app', { app: job.appName })}
            onClick={openApp}
            size="small"
            sx={iconButtonSx}
          >
            <OpenInNewRoundedIcon sx={{ fontSize: 18 }} />
          </IconButton>
        ) : null}
        {failed && !job.canTryAgain ? (
          <IconButton
            aria-label={t('core:qdn_publish.close')}
            onClick={() => dismissPublish(job.id)}
            size="small"
            sx={iconButtonSx}
          >
            <CloseRoundedIcon sx={{ fontSize: 20 }} />
          </IconButton>
        ) : null}
      </Box>

      {running ? (
        <LinearProgress
          aria-label={publishTitle(job, t)}
          sx={{
            bgcolor: alpha(accent, 0.16),
            borderRadius: 4,
            height: 6,
            mt: 1,
            '& .MuiLinearProgress-bar': {
              bgcolor: accent,
              borderRadius: 4,
              overflow: 'hidden',
              transition: 'transform 0.6s cubic-bezier(0.25, 0.8, 0.25, 1)',
            },
            // A soft sheen runs along the filled part, so the bar looks alive
            // between the node's 5 MB steps. Inside .MuiLinearProgress-root,
            // GO's idle pause lets it run.
            '& .MuiLinearProgress-bar1Determinate::after':
              immersiveMotionReduced()
                ? {}
                : {
                    animation: `${sheen} 1.8s linear infinite`,
                    background: `linear-gradient(90deg, transparent 0%, ${alpha(
                      theme.palette.common.white,
                      theme.palette.mode === 'dark' ? 0.28 : 0.45
                    )} 50%, transparent 100%)`,
                    content: '""',
                    inset: 0,
                    position: 'absolute',
                  },
          }}
          value={Math.round(progress.fraction * 100)}
          variant={processing ? 'indeterminate' : 'determinate'}
        />
      ) : null}

      {published ? null : (
        <Box id={`${id}-files`} sx={{ mt: 0.75 }}>
          {rows.map((row, index) => (
            <PublishRowItem key={`${row.service}-${index}`} row={row} />
          ))}
        </Box>
      )}
      {canUnfold && !published ? (
        <Button
          aria-controls={`${id}-files`}
          aria-expanded={showsAll}
          endIcon={
            <ExpandMoreRoundedIcon
              sx={{
                transform: showsAll ? 'rotate(180deg)' : 'none',
                transition: 'transform 0.18s ease',
              }}
            />
          }
          fullWidth
          onClick={() => setShowsAll((shown) => !shown)}
          size="small"
          sx={{ color: 'text.secondary', textTransform: 'none' }}
        >
          {t('core:qdn_publish.all_files')}
        </Button>
      ) : null}

      {failed && (nodeKeyNeeded || job.canTryAgain) ? (
        <Box sx={{ display: 'grid', gap: 0.75, mb: 0.25, mt: 1 }}>
          {nodeKeyNeeded ? (
            <Button
              onClick={() => {
                executeEvent('openNodeSettings', null);
                // With the key in place it can be tried again.
                if (!job.canTryAgain) dismissPublish(job.id);
                onClose();
              }}
              startIcon={<KeyRoundedIcon />}
              sx={buttonSx}
              variant="contained"
            >
              {t('core:qdn_publish.open_node_settings')}
            </Button>
          ) : null}
          {job.canTryAgain ? (
            <>
              <Button
                onClick={() => tryPublishesAgain(job.id)}
                startIcon={<ReplayRoundedIcon />}
                sx={buttonSx}
                variant={nodeKeyNeeded ? 'outlined' : 'contained'}
              >
                {t('core:qdn_publish.try_again')}
              </Button>
              <Typography
                sx={{
                  color: 'text.secondary',
                  fontSize: '0.75rem',
                  lineHeight: 1.4,
                  textAlign: 'center',
                }}
              >
                {t('core:qdn_publish.try_again_hint', { app: job.appName })}
              </Typography>
              {/* The app gets its answer, and goes on without them. */}
              <Button
                onClick={() => dismissPublish(job.id)}
                sx={{ ...buttonSx, color: 'text.secondary' }}
              >
                {t('core:qdn_publish.back_to_app', { app: job.appName })}
              </Button>
            </>
          ) : null}
        </Box>
      ) : null}
    </Box>
  );
}

function PublishRowItem({ row }: { row: PublishRow }) {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const Icon = serviceIcon(row.service);
  const percent = rowPercent(row);
  const active = !isRowFinal(row) && row.state !== 'waiting';
  const color =
    row.state === 'published'
      ? theme.palette.success.main
      : row.state === 'failed' || row.state === 'cancelled'
        ? theme.palette.error.main
        : row.retrying
          ? theme.palette.warning.main
          : theme.palette.primary.main;
  return (
    <Box
      data-testid="qdn-publish-row"
      sx={{
        alignItems: 'center',
        borderTop: `1px solid ${alpha(theme.palette.text.primary, 0.06)}`,
        display: 'flex',
        gap: 1.25,
        py: 0.75,
        '&:first-of-type': { borderTop: 'none' },
      }}
    >
      <Box
        sx={{
          alignItems: 'center',
          bgcolor: alpha(color, 0.12),
          borderRadius: '10px',
          color,
          display: 'flex',
          flex: '0 0 auto',
          height: 30,
          justifyContent: 'center',
          transition: 'background-color 240ms ease, color 240ms ease',
          width: 30,
        }}
      >
        {row.state === 'published' ? (
          <CheckCircleRoundedIcon sx={{ fontSize: 18 }} />
        ) : row.state === 'failed' || row.state === 'cancelled' ? (
          <ErrorRoundedIcon sx={{ fontSize: 18 }} />
        ) : (
          <Icon sx={{ fontSize: 18 }} />
        )}
      </Box>
      <Box sx={{ flex: '1 1 auto', minWidth: 0 }}>
        <Box sx={{ alignItems: 'baseline', display: 'flex', gap: 1 }}>
          <Typography
            sx={{ flex: 1, fontSize: '0.84rem', fontWeight: 600 }}
            noWrap
          >
            {row.label}
          </Typography>
          <Typography
            sx={{
              color: row.state === 'waiting' ? 'text.secondary' : color,
              flex: '0 0 auto',
              fontSize: '0.75rem',
              fontVariantNumeric: 'tabular-nums',
              fontWeight: 600,
            }}
          >
            {rowStatusText(row, t)}
          </Typography>
        </Box>
        {row.error && row.state === 'failed' ? (
          <Typography
            sx={{
              color: 'error.main',
              display: '-webkit-box',
              fontSize: '0.75rem',
              lineHeight: 1.35,
              mt: 0.25,
              overflow: 'hidden',
              overflowWrap: 'anywhere',
              WebkitBoxOrient: 'vertical',
              WebkitLineClamp: 2,
            }}
          >
            {row.error}
          </Typography>
        ) : active ? (
          <LinearProgress
            variant={
              row.state === 'processing' || percent === null
                ? 'indeterminate'
                : 'determinate'
            }
            value={percent ?? 0}
            aria-label={row.label}
            sx={{
              bgcolor: alpha(color, 0.14),
              borderRadius: 2,
              height: 3,
              mt: 0.75,
              '& .MuiLinearProgress-bar': { bgcolor: color, borderRadius: 2 },
            }}
          />
        ) : null}
      </Box>
    </Box>
  );
}
