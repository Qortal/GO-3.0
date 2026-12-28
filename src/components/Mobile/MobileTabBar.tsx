import {
  Box,
  ButtonBase,
  SvgIcon,
  Typography,
  useTheme,
  alpha,
  type SxProps,
  type Theme,
} from '@mui/material';
import HomeRoundedIcon from '@mui/icons-material/HomeRounded';
import AppsRoundedIcon from '@mui/icons-material/AppsRounded';
import ChatRoundedIcon from '@mui/icons-material/ChatRounded';
import { useAtomValue, useSetAtom } from 'jotai';
import { useCallback, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { mobileTabBarElementAtom } from './mobileTabBarElement';
import { deferTabSwitch, flushPendingTabSwitch } from './tabTapSwitch';
import { mobileTabOrderAtom } from './mobileTabOrder';
import {
  directChatHasUnreadAtom,
  groupChatHasUnreadExcludingMutedAtom,
} from '../../atoms/global';
import {
  useMobileTabNavigation,
  type MobileTabKey,
} from './useMobileTabNavigation';
import { SAFE_AREA_BOTTOM } from '../../utils/mobileSafeArea';
import { MOBILE_TAB_BAR_HEIGHT_PX } from './mobileBarHeights';
import { useGoLayout } from '../../layout/goLayout';
import { tabBarCoverMotion } from './mobileTabBarCover';
import { useOpenAppTabCount } from './openAppTabCount';

// Defined in mobileBarHeights.ts so mobileLayout.ts needn't import this
// component; re-exported for existing importers.
export { MOBILE_TAB_BAR_HEIGHT_PX };

type TabKey = MobileTabKey;

type TabItem = {
  key: TabKey;
  label: [key: string, fallback: string];
  Icon: typeof HomeRoundedIcon;
};

const TAB_ITEMS: Record<TabKey, TabItem> = {
  home: {
    key: 'home',
    label: ['bottom_buttons_home', 'Home'],
    Icon: HomeRoundedIcon,
  },
  apps: {
    key: 'apps',
    label: ['bottom_buttons_apps', 'Apps'],
    Icon: AppsRoundedIcon,
  },
  chat: {
    key: 'chat',
    label: ['bottom_buttons_chat', 'Chat'],
    Icon: ChatRoundedIcon,
  },
};

/** Width of the centred Home/Apps/Chat cluster on wide GO screens. */
const GO_TAB_CLUSTER_WIDTH_PX = 440;

type MobileTabBarProps = {
  desktopViewMode: string;
  setDesktopViewMode: (mode: string) => void;
  /**
   * 'bottom' (default): the fixed bottom navigation bar.
   * 'inline': a compact icon-only row meant to be embedded in the top bar
   * (used in landscape where the bottom bar is hidden to save vertical space).
   */
  variant?: 'bottom' | 'inline';
  /**
   * Immersive mode: slide the bar off the bottom edge (it stays mounted so
   * it can glide back). Timings come from useImmersiveBars.
   */
  immersive?: {
    hidden: boolean;
    showMs: number;
    hideMs: number;
    easing: string;
    barRef?: (node: HTMLElement | null) => void;
  };
  /**
   * See-through bar: Home, Apps and Chat as floating round glass buttons,
   * with the screen's content showing between and behind them.
   */
  floating?: boolean;
  /**
   * Nothing scrolls on behind the floating bar (a Q-App, or immersive mode
   * off): the whole strip takes touches, for the sideways swipe between
   * Home, Apps and Chat, not only the round buttons.
   */
  stripTakesTouches?: boolean;
  /**
   * A panel is open over the bottom of the screen (useCoverMobileTabBar):
   * the bar slides off the bottom edge like immersive mode's, and comes back
   * when it closes.
   */
  covered?: boolean;
};

const chatUnreadDot = (dotColor: string, ringColor: string) => ({
  width: 9,
  height: 9,
  borderRadius: '50%',
  backgroundColor: dotColor,
  border: `2px solid ${ringColor}`,
  flexShrink: 0,
});

/**
 * Only direct messages pulse. Group traffic is constant enough that an
 * animated dot for it just reads as noise.
 */
const chatUnreadDotPulse = (dotColor: string, ringColor: string) => ({
  ...chatUnreadDot(dotColor, ringColor),
  animation: 'mobile-chat-unread-pulse 1.5s ease-in-out infinite',
  '@keyframes mobile-chat-unread-pulse': {
    '0%, 100%': {
      boxShadow: `0 0 0 0 ${dotColor}99`,
      transform: 'scale(1)',
    },
    '50%': {
      boxShadow: `0 0 0 5px ${dotColor}33`,
      transform: 'scale(1.12)',
    },
  },
});

/** The Apps icon's 3 × 3 dots, as in MUI's AppsRounded. */
const APPS_DOTS_AT = [6, 12, 18];
/**
 * With apps open: the number takes the middle row, and the top and bottom
 * rows, a little smaller and nearer the edges, frame it.
 */
const APPS_FRAME_DOTS_X = [5, 12, 19];
const APPS_FRAME_DOTS_Y = [4, 20];

/** The number's size in the icon's 24 units, by its length. */
const appsCountFontSize = (text: string) =>
  text.length === 1 ? 12 : text.length === 2 ? 11.5 : 9;

/**
 * GO: the Apps icon, with the number of open app tabs (they are in the Apps
 * window) in its middle, between two rows of its dots, in the button's own
 * colour.
 */
const AppsTabIcon = ({ count, sx }: { count: number; sx?: SxProps<Theme> }) => {
  if (count <= 0) {
    return (
      <SvgIcon sx={sx}>
        {APPS_DOTS_AT.flatMap((cy) =>
          APPS_DOTS_AT.map((cx) => (
            <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={2} />
          ))
        )}
      </SvgIcon>
    );
  }
  const text = count > 99 ? '99+' : String(count);
  const fontSize = appsCountFontSize(text);
  return (
    <SvgIcon sx={sx}>
      {APPS_FRAME_DOTS_Y.flatMap((cy) =>
        APPS_FRAME_DOTS_X.map((cx) => (
          <circle key={`${cx}-${cy}`} cx={cx} cy={cy} r={1.8} />
        ))
      )}
      <text
        aria-hidden
        data-testid="apps-open-tab-count"
        fontSize={fontSize}
        fontWeight={500}
        letterSpacing={text.length > 1 ? '-0.03em' : undefined}
        style={{ fontVariantNumeric: 'tabular-nums' }}
        textAnchor="middle"
        x={12}
        // Figures centred on the middle: their baseline under it by half
        // their height (about 0.72 of the size).
        y={12 + fontSize * 0.36}
      >
        {text}
      </text>
    </SvgIcon>
  );
};

/**
 * Bottom navigation for the mobilized Hub (Home / Apps / Chat).
 * Wallet remains available from the account menu in the top bar.
 */
export const MobileTabBar = ({
  desktopViewMode,
  setDesktopViewMode,
  variant = 'bottom',
  immersive,
  floating = false,
  stripTakesTouches = false,
  covered = false,
}: MobileTabBarProps) => {
  const theme = useTheme();
  const { t } = useTranslation(['group']);
  // GO landscape and tablets: three buttons spread over a wide screen are a
  // reach apart, so they sit in a centred cluster instead.
  const centredCluster = useGoLayout((l) => l.go && l.widthClass !== 'compact');
  // The swipe between sections listens on the bar too (useSectionSwipe).
  const setTabBarElement = useSetAtom(mobileTabBarElementAtom);
  const immersiveBarRef = immersive?.barRef;
  const barRef = useCallback(
    (node: HTMLElement | null) => {
      immersiveBarRef?.(node);
      setTabBarElement(node);
    },
    [immersiveBarRef, setTabBarElement]
  );
  const hasPmUnread = useAtomValue(directChatHasUnreadAtom);
  const hasGroupUnread = useAtomValue(groupChatHasUnreadExcludingMutedAtom);
  // Renders the bar only when the number changes, not for each broadcast.
  const openTabCount = useOpenAppTabCount();
  const { active, go } = useMobileTabNavigation(
    desktopViewMode,
    setDesktopViewMode
  );
  // The button tapped lights up on the very next frame. `active` follows
  // desktopViewMode, which changes only once the switch has rendered
  // (170-450 ms on an S8+), so the switch now runs after that frame
  // (deferTabSwitch). Only the bar renders for this.
  const [tapped, setTapped] = useState<TabKey | null>(null);
  // What the screen shows (committed), for a switch run later: never a
  // render still on its way (a swipe's switch renders in a transition).
  const shownRef = useRef({ active, go });
  useLayoutEffect(() => {
    shownRef.current = { active, go };
  });
  const shownActive = tapped ?? active;
  // While lit up ahead of the switch, the colours change without their
  // transitions: those run on the main thread, whose next frames wait for
  // the switch's render, so they would show only once it is done.
  const snap = tapped !== null;
  const tap = (key: TabKey) => {
    // A switch still waiting from the last tap goes first, so this tap acts
    // on where that one went.
    flushPendingTabSwitch();
    if (key === shownRef.current.active) {
      // A re-tap (Chat: chat <-> list, Apps: library <-> last app): as
      // before, at once.
      shownRef.current.go(key);
      return;
    }
    setTapped(key);
    deferTabSwitch(() => {
      try {
        // Already there (a swipe or a notification got there first): going
        // again would be a second press (Chat's flips an open chat to its
        // list).
        if (shownRef.current.active !== key) shownRef.current.go(key);
      } finally {
        // Same render as the switch, so no frame shows the old button again.
        setTapped(null);
      }
    });
  };

  // As the user arranged them (Settings → System → Bottom buttons).
  const order = useAtomValue(mobileTabOrderAtom);
  const items = useMemo(() => order.map((key) => TAB_ITEMS[key]), [order]);
  const nameOf = ([key, defaultValue]: TabItem['label']) =>
    t(`group:dashboard.${key}`, { defaultValue });
  // Chat's spoken name says what its dots mean; the dots are only drawn.
  const spokenNameOf = (key: TabKey, name: string) => {
    let spoken = name;
    if (key === 'chat' && hasPmUnread) {
      spoken = t('group:dashboard.bottom_buttons_unread_direct', {
        defaultValue: '{{name}}, unread direct messages',
        name: spoken,
      });
    }
    if (key === 'chat' && hasGroupUnread) {
      spoken = t('group:dashboard.bottom_buttons_unread_groups', {
        defaultValue: '{{name}}, unread mentions or replies in groups',
        name: spoken,
      });
    }
    return spoken;
  };

  const dotRingColor =
    theme.palette.mode === 'dark'
      ? 'rgb(28, 30, 36)'
      : theme.palette.background.paper;

  if (variant === 'inline') {
    return (
      <Box
        sx={{
          alignItems: 'center',
          display: 'flex',
          flexShrink: 0,
          gap: 0.25,
        }}
      >
        {items.map(({ key, label, Icon }) => {
          const isActive = shownActive === key;
          const color = isActive
            ? theme.palette.primary.main
            : theme.palette.text.secondary;
          const showGroupDot = key === 'chat' && hasGroupUnread;
          const showPmDot = key === 'chat' && hasPmUnread;
          return (
            <ButtonBase
              key={key}
              focusRipple
              onClick={() => tap(key)}
              aria-label={spokenNameOf(key, nameOf(label))}
              aria-current={isActive ? 'page' : undefined}
              sx={{
                borderRadius: 999,
                p: 0.25,
                transition: 'transform 120ms ease',
                '&:active': { transform: 'scale(0.92)' },
              }}
            >
              <Box
                sx={{
                  position: 'relative',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  width: 36,
                  height: 30,
                  borderRadius: 999,
                  transition: snap ? 'none' : 'background-color 160ms ease',
                  backgroundColor: isActive
                    ? alpha(theme.palette.primary.main, 0.16)
                    : 'transparent',
                }}
              >
                {key === 'apps' ? (
                  <AppsTabIcon
                    count={openTabCount}
                    sx={{
                      fontSize: 21,
                      color,
                      ...(snap ? { transition: 'none' } : {}),
                    }}
                  />
                ) : (
                  <Icon
                    sx={{
                      fontSize: 21,
                      color,
                      ...(snap ? { transition: 'none' } : {}),
                    }}
                  />
                )}
                {showGroupDot && (
                  <Box
                    aria-hidden
                    sx={{
                      position: 'absolute',
                      top: 1,
                      left: 5,
                      ...chatUnreadDot(
                        theme.palette.primary.main,
                        dotRingColor
                      ),
                    }}
                  />
                )}
                {showPmDot && (
                  <Box
                    aria-hidden
                    sx={{
                      position: 'absolute',
                      top: 1,
                      right: 5,
                      ...chatUnreadDotPulse(
                        theme.palette.success.main,
                        dotRingColor
                      ),
                    }}
                  />
                )}
              </Box>
            </ButtonBase>
          );
        })}
      </Box>
    );
  }

  // Off the bottom edge in immersive mode's full screen, or while a panel is
  // open over the bottom of the screen; mounted all along, so it glides back.
  const slide = immersive ?? tabBarCoverMotion();
  const immersiveSx =
    immersive?.hidden || covered
      ? {
          // Past the edge by the shadow's reach too, so no glow is left.
          transform: 'translateY(calc(100% + 28px))',
          visibility: 'hidden' as const,
          pointerEvents: 'none' as const,
          transition: `transform ${slide.hideMs}ms ${slide.easing}, visibility 0s linear ${slide.hideMs}ms`,
        }
      : {
          transform: 'none',
          visibility: 'visible' as const,
          transition: `transform ${slide.showMs}ms ${slide.easing}`,
        };

  const isDark = theme.palette.mode === 'dark';
  const glass = isDark
    ? alpha(theme.palette.background.paper, 0.72)
    : alpha(theme.palette.background.paper, 0.86);

  return (
    <Box
      ref={barRef}
      sx={{
        ...immersiveSx,
        position: 'fixed',
        left: 0,
        right: 0,
        bottom: 0,
        zIndex: 1200,
        display: 'flex',
        alignItems: floating ? 'center' : 'stretch',
        justifyContent: floating ? 'space-around' : undefined,
        height: `calc(${MOBILE_TAB_BAR_HEIGHT_PX}px + ${SAFE_AREA_BOTTOM})`,
        paddingBottom: SAFE_AREA_BOTTOM,
        ...(centredCluster
          ? {
              paddingInline: `max(0px, calc((100% - ${GO_TAB_CLUSTER_WIDTH_PX}px) / 2))`,
            }
          : {}),
        ...(floating
          ? // Taps between the buttons reach the content behind them; with
            // nothing behind, the strip itself takes swipes.
            {
              pointerEvents: stripTakesTouches
                ? ('auto' as const)
                : ('none' as const),
            }
          : {
              backgroundColor: isDark
                ? 'rgb(28, 30, 36)'
                : theme.palette.background.paper,
              borderTop: `1px solid ${theme.palette.border?.subtle ?? alpha(theme.palette.text.primary, 0.12)}`,
              boxShadow: isDark
                ? '0 -6px 18px rgba(0,0,0,0.35)'
                : '0 -4px 14px rgba(15,20,30,0.12)',
            }),
      }}
    >
      {items.map(({ key, label, Icon }) => {
        const isActive = shownActive === key;
        const color = isActive
          ? theme.palette.primary.main
          : theme.palette.text.secondary;
        const showGroupDot = key === 'chat' && hasGroupUnread;
        const showPmDot = key === 'chat' && hasPmUnread;
        const name = nameOf(label);
        return (
          <ButtonBase
            key={key}
            focusRipple
            onClick={() => tap(key)}
            aria-label={spokenNameOf(key, name)}
            aria-current={isActive ? 'page' : undefined}
            sx={{
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'center',
              justifyContent: 'center',
              color,
              transition: snap
                ? 'transform 120ms ease'
                : 'color 160ms ease, transform 120ms ease, background-color 200ms ease, border-color 200ms ease',
              '&:active': { transform: 'scale(0.92)' },
              ...(floating
                ? {
                    // A round glass button per section; the bar itself is
                    // see-through.
                    flex: '0 0 auto',
                    pointerEvents: 'auto',
                    width: 54,
                    height: 54,
                    gap: '2px',
                    borderRadius: '50%',
                    backdropFilter: 'blur(14px) saturate(140%)',
                    WebkitBackdropFilter: 'blur(14px) saturate(140%)',
                    backgroundColor: isActive
                      ? alpha(theme.palette.primary.main, isDark ? 0.24 : 0.16)
                      : glass,
                    border: `1px solid ${
                      isActive
                        ? alpha(theme.palette.primary.main, 0.55)
                        : alpha(theme.palette.text.primary, isDark ? 0.12 : 0.1)
                    }`,
                    boxShadow: isDark
                      ? '0 6px 16px rgba(0,0,0,0.45)'
                      : '0 6px 16px rgba(15,20,30,0.16)',
                  }
                : {
                    flex: 1,
                    gap: '3px',
                    pt: '6px',
                    '&::before': {
                      content: '""',
                      position: 'absolute',
                      top: 0,
                      left: '50%',
                      transform: 'translateX(-50%)',
                      width: isActive ? 26 : 0,
                      height: 3,
                      borderRadius: '0 0 3px 3px',
                      backgroundColor: theme.palette.primary.main,
                      transition: snap ? 'none' : 'width 180ms ease',
                    },
                  }),
            }}
          >
            <Box
              sx={{
                position: 'relative',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                width: floating ? 32 : 40,
                height: floating ? 28 : 26,
                borderRadius: 999,
                transition: snap ? 'none' : 'background-color 160ms ease',
                backgroundColor:
                  isActive && !floating
                    ? alpha(theme.palette.primary.main, 0.14)
                    : 'transparent',
              }}
            >
              {key === 'apps' ? (
                <AppsTabIcon
                  count={openTabCount}
                  sx={{
                    fontSize: floating ? 26 : 23,
                    color,
                    ...(snap ? { transition: 'none' } : {}),
                  }}
                />
              ) : (
                <Icon
                  sx={{
                    fontSize: floating ? 26 : 23,
                    color,
                    ...(snap ? { transition: 'none' } : {}),
                  }}
                />
              )}
              {showGroupDot && (
                <Box
                  aria-hidden
                  sx={{
                    position: 'absolute',
                    top: floating ? -2 : 0,
                    left: floating ? -3 : 4,
                    ...chatUnreadDot(theme.palette.primary.main, dotRingColor),
                  }}
                />
              )}
              {showPmDot && (
                <Box
                  aria-hidden
                  sx={{
                    position: 'absolute',
                    top: floating ? -2 : 0,
                    right: floating ? -3 : 4,
                    ...chatUnreadDotPulse(
                      theme.palette.success.main,
                      dotRingColor
                    ),
                  }}
                />
              )}
            </Box>
            {/* The round buttons show the icon alone; the name stays as the
                button's accessible label. */}
            {floating ? null : (
              <Typography
                sx={{
                  fontSize: '10.5px',
                  fontWeight: isActive ? 700 : 500,
                  lineHeight: 1,
                  color,
                }}
              >
                {name}
              </Typography>
            )}
          </ButtonBase>
        );
      })}
    </Box>
  );
};
