import { Box, keyframes, SvgIcon } from '@mui/material';
import LayersRoundedIcon from '@mui/icons-material/LayersRounded';
import { useOpenAppTabIds } from '../openAppTabCount';
import type { DotPlace } from './appsDotsLayout';
import { DOT_LEAVE_MS, useAppsDots } from './useAppsDots';

const at = ({ x, y, r }: DotPlace) => `translate(${x}px, ${y}px) scale(${r})`;
const IN_THE_MIDDLE = at({ x: 12, y: 12, r: 0 });

/** Out of the middle; where to is the dot's own place. */
const comeOut = keyframes({
  from: { transform: IN_THE_MIDDLE },
});

const COME_OUT_MS = 460;
const GLIDE_MS = 360;
/** Between dots that come together, when the last session's tabs are back. */
const TURN_MS = 28;
const LAYERS_MS = 240;
/** Goes a little past its place and settles. */
const SETTLE = 'cubic-bezier(0.34, 1.45, 0.64, 1)';

const still = { animation: 'none', transition: 'none' };

/**
 * GO: the icon of the Apps button. A dot for each open app tab, centred as a
 * group: a new one comes out of the middle and the others make room, and that
 * of a closed one goes back into it. With none open, the icon of the page
 * the button leads to, Tabs & pinned.
 */
export const AppsButtonIcon = ({
  color,
  size,
  snap,
}: {
  color: string;
  size: number;
  /** The colour changes at once. */
  snap: boolean;
}) => {
  const tabIds = useOpenAppTabIds();
  const dots = useAppsDots(tabIds);
  const isEmpty = tabIds.length === 0;
  const fill = snap ? 'fill 0s' : 'fill 200ms ease';
  return (
    <Box
      aria-hidden
      sx={{
        color,
        display: 'flex',
        fontSize: size,
        height: size,
        position: 'relative',
        width: size,
        '& > svg': { fontSize: 'inherit', inset: 0, position: 'absolute' },
        '@media (prefers-reduced-motion: reduce)': { '& *': still },
        'html[data-hub-ui-animations="off"] &': { '& *': still },
      }}
    >
      <LayersRoundedIcon
        data-testid="apps-tabs-and-pinned"
        sx={{
          opacity: isEmpty ? 1 : 0,
          transform: isEmpty ? 'none' : 'scale(0.2)',
          transition: `${fill}, opacity ${LAYERS_MS}ms ease, transform ${LAYERS_MS}ms ${isEmpty ? SETTLE : 'ease-in'}`,
          // After the last dot has gone into the middle.
          transitionDelay: isEmpty ? `0s, ${DOT_LEAVE_MS / 2}ms` : '0s',
        }}
      />
      <SvgIcon
        data-testid="apps-dots"
        sx={{ overflow: 'visible', transition: fill }}
      >
        {dots.map(({ id, place, turn }) => (
          <Box
            component="circle"
            data-leaving={place ? undefined : ''}
            key={id}
            r={1}
            style={{
              animationDelay: turn ? `${turn * TURN_MS}ms` : undefined,
              transform: place ? at(place) : IN_THE_MIDDLE,
            }}
            sx={{
              animation:
                turn === null
                  ? undefined
                  : `${comeOut} ${COME_OUT_MS}ms ${SETTLE} backwards`,
              transition: place
                ? `transform ${GLIDE_MS}ms ${SETTLE}`
                : `transform ${DOT_LEAVE_MS}ms ease-in`,
            }}
          />
        ))}
      </SvgIcon>
    </Box>
  );
};
