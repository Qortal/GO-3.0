import { useEffect, useRef, useState } from 'react';
import { Box, useTheme } from '@mui/material';
import { keyframes } from '@mui/material/styles';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import { txIndicatorAtom } from './taskWindowState';
import { ringProgressOf, timeLeftOf, timeLeftText } from './txTimer';
import { publishIndicatorText } from './usePublishesInWindow';
import type { BarState } from './txWindowData';

/** With no time to go by, a quarter of the ring turns, slowly. */
const turn = keyframes`
  to { transform: rotate(360deg); }
`;

/** How long the ring takes to close once the last one is done. */
export const RING_FILL_MS = 450;
/** How long the colour takes from one state to the next. */
export const COLOUR_CHANGE_MS = 600;
/** How long the ring takes to fade away once there is nothing to show. */
export const RING_FADE_MS = 600;
/** How much of the ring turns when no time is known. */
const TURNING_SHARE = 0.25;

/** The ring's box (24 units like TxStateIcon would be too coarse at 2 px). */
const BOX = 44;
const RADIUS = 21;
const STROKE = 2;

/** The time now, ticking each second while `ticking`. */
function useNow(ticking: boolean) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!ticking) return;
    setNow(Date.now());
    const timer = window.setInterval(() => setNow(Date.now()), 1_000);
    return () => window.clearInterval(timer);
  }, [ticking]);
  return now;
}

/**
 * GO: the ongoing transactions button's state as a thin ring around the
 * account avatar. Orange while one is on its way, filling like a timer
 * towards the block that should hold the last one (a turning quarter when
 * no time is known); green once the last is done, the ring closing, for a
 * few seconds; red for a send the node dropped, until the window shows it;
 * then it fades away. A publish GO shows comes first: blue, as far round as
 * the upload is, and red while one that failed waits in the window. It reads the state TaskManager writes, and only it
 * ticks each second, not the top bar.
 *
 * It sits over the avatar's button, under its badges, and takes no taps.
 * `labelId` names a hidden text with the state in words, for the button's
 * aria-describedby.
 */
export function AvatarTxRing({ labelId }: { labelId?: string }) {
  const theme = useTheme();
  const { t, i18n } = useTranslation(['core']);
  const { state: txState, run: txRun, publish } = useAtomValue(txIndicatorAtom);
  const publishing = Boolean(publish) && !publish.failed;
  const state: BarState = publish?.failed
    ? 'failed'
    : publishing && txState !== 'failed'
      ? 'pending'
      : txState;
  const uploading = publishing && state === 'pending';
  const run = uploading ? null : txRun;
  const pending = state === 'pending';
  const ticked = useNow(pending && run != null);
  // The tick may be older than the run when a new one has just started.
  const now = run ? Math.max(ticked, run.startAt) : ticked;
  const progress = uploading
    ? publish.fraction
    : pending && run
      ? ringProgressOf(run, now)
      : null;

  const colourOf: Record<BarState, string | undefined> = {
    idle: undefined,
    pending: uploading
      ? theme.palette.primary.main
      : theme.palette.warning.main,
    confirmed: theme.palette.success.main,
    failed: theme.palette.error.main,
  };
  const filledNow = pending
    ? Math.min(1, Math.max(0, progress ?? TURNING_SHARE))
    : 1;
  // Fading away, the ring keeps the colour and the length it last had.
  const last = useRef({ colour: theme.palette.success.main, filled: 1 });
  if (state !== 'idle') {
    last.current = { colour: colourOf[state], filled: filledNow };
  }
  const idle = state === 'idle';
  const colour = idle ? last.current.colour : colourOf[state];
  const filled = idle ? last.current.filled : filledNow;
  const turning = pending && progress == null;

  const cap = { postProcess: 'capitalizeFirstChar' } as const;
  const timeLeft = pending && run ? timeLeftOf(run.endAt - now) : null;
  const label = idle
    ? ''
    : uploading || publish?.failed
      ? publishIndicatorText(publish, t)
      : pending && run
        ? timeLeft
          ? t('core:tx_window.bar.pending_time_left', {
              time: timeLeftText(timeLeft, i18n.language),
              ...cap,
            })
          : t('core:tx_window.bar.pending_due', cap)
        : t(
            state === 'failed'
              ? 'core:tx_window.section.dropped'
              : `core:tx_window.bar.${state}`,
            cap
          );

  const still = {
    transition: 'none !important',
    animation: 'none !important',
  };
  const centre = BOX / 2;

  return (
    <>
      <Box
        aria-hidden
        component="svg"
        data-progress={progress != null ? progress.toFixed(3) : ''}
        data-state={state}
        data-testid="AvatarTxRing"
        viewBox={`0 0 ${BOX} ${BOX}`}
        sx={{
          color: colour,
          inset: -2,
          opacity: idle ? 0 : 1,
          overflow: 'visible',
          pointerEvents: 'none',
          position: 'absolute',
          transition: `opacity ${RING_FADE_MS}ms ease, color ${COLOUR_CHANGE_MS}ms ease`,
          zIndex: 0,
          '& .tx-ring-arc': {
            // A tick a second moves on smoothly; the last bit, quicker.
            transition: pending
              ? 'stroke-dashoffset 1s linear'
              : `stroke-dashoffset ${RING_FILL_MS}ms ease-out`,
          },
          '& .tx-ring-turn': {
            animation: turning ? `${turn} 1.4s linear infinite` : 'none',
            transformBox: 'view-box',
            transformOrigin: 'center',
          },
          '& .tx-ring-track': { transition: 'opacity 200ms ease' },
          // No motion when the system or GO's "Reduce UI Animations" asks.
          '@media (prefers-reduced-motion: reduce)': {
            ...still,
            '& *': still,
          },
          'html[data-hub-ui-animations="off"] &': {
            ...still,
            '& *': still,
          },
        }}
      >
        <circle
          className="tx-ring-track"
          cx={centre}
          cy={centre}
          fill="none"
          opacity={pending ? 0.28 : 0}
          r={RADIUS}
          stroke="currentColor"
          strokeWidth={STROKE}
        />
        <g className="tx-ring-turn">
          <circle
            className="tx-ring-arc"
            cx={centre}
            cy={centre}
            fill="none"
            pathLength={100}
            r={RADIUS}
            stroke="currentColor"
            strokeDasharray="100 100"
            strokeDashoffset={100 - filled * 100}
            strokeLinecap={filled > 0.02 && filled < 1 ? 'round' : 'butt'}
            strokeWidth={STROKE}
            transform={`rotate(-90 ${centre} ${centre})`}
          />
        </g>
      </Box>
      {labelId && label ? (
        <span hidden id={labelId}>
          {label}
        </span>
      ) : null}
    </>
  );
}
