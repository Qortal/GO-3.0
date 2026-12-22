/**
 * The Explorer window, in User search's place: App mounts it with the
 * same props, and every way into User search still opens it, through the
 * `openUserLookupDrawer` event ({ addressOrName }). Sent while the window
 * is open, the event opens that account in it as one more step of the
 * trail; it never opens a second window.
 *
 * The window keeps what it read (its own cache) until it closes or Hub's
 * signed-in account changes; then it starts again from its start page.
 *
 * Its history is a list of steps: the start page, an account, one
 * transaction (a signature typed, sent by the event, or opened from a
 * row), a name's whole history (opened from a name on the Names tab or
 * in a sentence), or Transactions on Qortal (the whole chain's, from the
 * start page or a transaction's block). Each step keeps what it showed (the
 * tab, a filter: useStepState), so Back and Forward show it as it was left.
 *
 * For a viewer the level 5+ rule lets in, three more: Compare (2 to 4
 * accounts side by side), the accounts a sponsor sponsored and the
 * accounts whose first QORT payment came from one (compare/SetStepView);
 * for anyone else such a step shows the account it was about.
 *
 * GO: on a phone it is a full-screen window inside the safe areas, with
 * GO's header (Back and Forward only when there is a step to go to, the
 * search on a row of its own, no full-screen toggle), and the windows it
 * opens fill the screen too (goWindow). Android Back closes what is open
 * over it first, then steps back through its pages, then closes it. Opened
 * on an account from elsewhere in GO, that account is its first page: Back
 * never shows the start page it didn't open on.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  Box,
  Dialog,
  Divider,
  FormControlLabel,
  IconButton,
  ListItemText,
  Menu,
  MenuItem,
  Switch,
  Tooltip,
  Typography,
} from '@mui/material';
import { alpha, ThemeProvider, type Theme } from '@mui/material/styles';
import ArrowBackRoundedIcon from '@mui/icons-material/ArrowBackRounded';
import ArrowForwardRoundedIcon from '@mui/icons-material/ArrowForwardRounded';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import CloseFullscreenRoundedIcon from '@mui/icons-material/CloseFullscreenRounded';
import OpenInFullRoundedIcon from '@mui/icons-material/OpenInFullRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import SettingsRoundedIcon from '@mui/icons-material/SettingsRounded';
import TravelExploreRoundedIcon from '@mui/icons-material/TravelExploreRounded';
import { useAtomValue } from 'jotai';
import { useTranslation } from 'react-i18next';
import { userInfoAtom } from '../../atoms/global';
import { useSheetFullScreen } from '../../layout/goLayout';
import { BACK_PRIORITY, useAndroidBack } from '../../utils/androidBack';
import { subscribeToEvent, unsubscribeFromEvent } from '../../utils/events';
import {
  readActivitySettings,
  writeActivitySettings,
  type ActivitySettings,
} from '../../lib/explorer/activitySettings';
import { createExplorerCache } from '../../lib/explorer/cache';
import {
  addRecent,
  clearRecent,
  readRecent,
  readRemember,
  writeRemember,
} from '../../lib/explorer/recent';
import {
  isAtAddress,
  isQortAddress,
  isSignature,
} from '../../lib/explorer/addresses';
import { nextTrail } from '../../lib/explorer/rules';
import { CHAIN_SCOPE, type ChainPreset } from '../../lib/explorer/chainTx';
import { cleanPicks } from '../../lib/explorer/comparePicks';
import type { NameMatch } from './AccountHeader';
import { chainStepState } from './chain/chainStep';
import { ChainView } from './chain/ChainView';
import {
  CompareStepsContext,
  useComparePicks,
  type CompareSteps,
} from './compare/compareSteps';
import { SetStepView, type SetStep } from './compare/SetStepView';
import { ExplorerAccount } from './ExplorerAccount';
import {
  ExplorerContext,
  ExplorerStepContext,
  type ExplorerContextValue,
  type OpenAccountOptions,
  type StepState,
} from './ExplorerContext';
import { ExplorerSearchField } from './ExplorerSearchField';
import { ExplorerStart } from './ExplorerStart';
import { closeOverlayOver, explorerGoTheme } from './goWindow';
import { NameLifeView } from './names/NameLifeView';
import { ActivitySettingsDialog } from './overview/activity/ActivitySettingsDialog';
import { cap, EXPLORER_WINDOW_WIDTH, mutedText } from './parts';
import { TxView } from './transactions/TxView';
import { useAccessRule } from './useExplorerAccess';

type View =
  | { kind: 'start'; id: number; state: StepState }
  | {
      kind: 'account';
      id: number;
      who: string;
      fromExplorer: boolean;
      openedBy: NameMatch | null;
      /** The trail on screen when it was opened. */
      trailBefore: string[];
      /** Its own trail, once the account is known: Back shows it as it was. */
      trail: string[] | null;
      state: StepState;
    }
  | {
      kind: 'tx';
      id: number;
      signature: string;
      /** The trail it was opened from: an account opened from it goes on from there. */
      trail: string[];
      state: StepState;
    }
  | {
      kind: 'name';
      id: number;
      /** The name as it was linked (the node matches it ignoring case and look-alike letters). */
      name: string;
      /** The trail it was opened from: an account opened from it goes on from there. */
      trail: string[];
      state: StepState;
    }
  /** Transactions on Qortal: an account opened from it starts a trail of its own. */
  | { kind: 'chain'; id: number; state: StepState }
  | SetView;

/** Compare, Sponsees, Funded: only for a viewer the level 5+ rule lets in. */
type SetView = SetStep & {
  id: number;
  /** The trail it was opened from: an account opened from it goes on from there. */
  trail: string[];
  state: StepState;
};

const isSetView = (view: View | undefined): view is SetView =>
  view?.kind === 'compare' ||
  view?.kind === 'sponsees' ||
  view?.kind === 'funded';

/** Compare and the sets: Refresh reads again what is about each of their accounts. */
const setScopes = (view: View): string[] =>
  view.kind === 'compare'
    ? [...view.accounts]
    : view.kind === 'sponsees' || view.kind === 'funded'
      ? [view.address]
      : [];

interface History {
  views: View[];
  index: number;
}

const START: History = {
  views: [{ kind: 'start', id: 0, state: {} }],
  index: 0,
};

/** The trail a step shows (or that an account opened from it goes on from). */
const trailOf = (view: View | undefined): string[] =>
  view?.kind === 'account'
    ? (view.trail ?? [])
    : view?.kind === 'tx' || view?.kind === 'name' || isSetView(view)
      ? view.trail
      : [];

/**
 * Hub's body2 is larger than its body text, and its buttons are in capitals:
 * in the Explorer, secondary lines are smaller and buttons read as written.
 */
const SMALL_TEXT = {
  '& .MuiTypography-body2': { fontSize: '0.875rem', lineHeight: 1.45 },
  '& .MuiButton-root': { textTransform: 'none' },
} as const;
/** The most steps Back can go. */
const HISTORY_MAX = 50;

export interface ExplorerWindowProps {
  isOpenDrawerLookup: boolean;
  setIsOpenDrawerLookup: (open: boolean) => void;
}

export function ExplorerWindow({
  isOpenDrawerLookup,
  setIsOpenDrawerLookup,
}: ExplorerWindowProps) {
  const { t } = useTranslation(['core', 'explorer']);
  const userInfo = useAtomValue(userInfoAtom);
  const viewer =
    typeof userInfo?.address === 'string' && isQortAddress(userInfo.address)
      ? userInfo.address
      : null;

  const [cache, setCache] = useState(() => createExplorerCache());
  const [version, setVersion] = useState(0);
  const [history, setHistory] = useState<History>(START);
  const [recent, setRecent] = useState<string[]>(() => readRecent(viewer));
  const [remember, setRemember] = useState(() => readRemember(viewer));
  const [activity, setActivity] = useState<ActivitySettings>(() =>
    readActivitySettings(viewer)
  );
  const [activityOpen, setActivityOpen] = useState(false);
  const [full, setFull] = useState(false);
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  // GO: a phone has the window full screen, and GO's header.
  const phone = useSheetFullScreen();
  const goTheme = useCallback(
    (outer: Theme) => explorerGoTheme(outer, phone),
    [phone]
  );
  /** The window's own modal root: what is opened over it comes after it. */
  const windowRef = useRef<HTMLDivElement | null>(null);

  const view = history.views[history.index] ?? START.views[0];
  /** Each step gets its own id: what it keeps is found by it. */
  const lastId = useRef(0);

  /** Start again: nothing read, nothing on the trail, the start page. */
  const reset = useCallback(() => {
    setCache(createExplorerCache());
    setHistory(START);
    setMenuAnchor(null);
    setActivityOpen(false);
  }, []);

  // Another Hub account: its own recent list, and nothing left from the last one.
  const viewerRef = useRef(viewer);
  useEffect(() => {
    if (viewerRef.current === viewer) return;
    viewerRef.current = viewer;
    reset();
    setRecent(readRecent(viewer));
    setRemember(readRemember(viewer));
    setActivity(readActivitySettings(viewer));
  }, [viewer, reset]);

  // The level 5+ rule: read when the window opens, kept a minute for this Hub account.
  const access = useAccessRule(cache, viewer, isOpenDrawerLookup);

  const close = useCallback(() => {
    setIsOpenDrawerLookup(false);
  }, [setIsOpenDrawerLookup]);

  /**
   * Show `who`: a step more, or, as the window opens on it from elsewhere
   * in GO (`first`), its first page, so Back has only the pages opened in
   * the window to go back to before it closes.
   */
  const show = useCallback(
    (who: string, options: OpenAccountOptions, first: boolean) => {
      const trimmed = who.trim();
      if (!trimmed) return;
      setMenuAnchor(null);
      lastId.current += 1;
      const id = lastId.current;
      setHistory((shown) => {
        const current: History = first ? { views: [], index: -1 } : shown;
        const here = current.views[current.index];
        let next: View;
        if (isSignature(trimmed)) {
          // Already on screen: not a step more.
          if (here?.kind === 'tx' && here.signature === trimmed) return current;
          next = {
            kind: 'tx',
            id,
            signature: trimmed,
            trail: options.fromExplorer ? trailOf(here) : [],
            state: {},
          };
        } else {
          if (here?.kind === 'account' && here.who === trimmed) return current;
          next = {
            kind: 'account',
            id,
            who: trimmed,
            fromExplorer: Boolean(options.fromExplorer),
            openedBy: null,
            trailBefore: trailOf(here),
            trail: null,
            state: {},
          };
        }
        const views = [
          ...current.views.slice(0, current.index + 1),
          next,
        ].slice(-HISTORY_MAX);
        return { views, index: views.length - 1 };
      });
    },
    []
  );
  const openAccount = useCallback(
    (who: string, options: OpenAccountOptions = {}) =>
      show(who, options, false),
    [show]
  );

  const openTransaction = useCallback(
    (signature: string) => {
      // Only a signature: anything else would be looked up as a name.
      if (isSignature(signature))
        openAccount(signature, { fromExplorer: true });
    },
    [openAccount]
  );

  // A name's whole history: a step from what is on screen, the name as it was linked.
  const openName = useCallback((name: string) => {
    if (typeof name !== 'string' || !name) return;
    setMenuAnchor(null);
    lastId.current += 1;
    const id = lastId.current;
    setHistory((current) => {
      const here = current.views[current.index];
      // Already on screen: not a step more.
      if (here?.kind === 'name' && here.name === name) return current;
      const next: View = {
        kind: 'name',
        id,
        name,
        trail: trailOf(here),
        state: {},
      };
      const views = [...current.views.slice(0, current.index + 1), next].slice(
        -HISTORY_MAX
      );
      return { views, index: views.length - 1 };
    });
  }, []);

  // Transactions on Qortal: a step from what is on screen, starting from `preset`.
  const openChain = useCallback((preset: ChainPreset = {}) => {
    setMenuAnchor(null);
    lastId.current += 1;
    const id = lastId.current;
    setHistory((current) => {
      const next: View = { kind: 'chain', id, state: chainStepState(preset) };
      const views = [...current.views.slice(0, current.index + 1), next].slice(
        -HISTORY_MAX
      );
      return { views, index: views.length - 1 };
    });
  }, []);
  // Compare and the sets: a step from what is on screen (one already on screen: not a step more).
  const openSetStep = useCallback(
    (step: SetStep, same: (here: View | undefined) => boolean) => {
      setMenuAnchor(null);
      lastId.current += 1;
      const id = lastId.current;
      setHistory((current) => {
        const here = current.views[current.index];
        if (same(here)) return current;
        const next: View = { ...step, id, trail: trailOf(here), state: {} };
        const views = [
          ...current.views.slice(0, current.index + 1),
          next,
        ].slice(-HISTORY_MAX);
        return { views, index: views.length - 1 };
      });
    },
    []
  );
  const openCompare = useCallback(
    (accounts: readonly string[], about?: string) => {
      const list = cleanPicks(accounts);
      if (!list.length) return;
      // One account isn't a comparison: its own page.
      if (list.length === 1) {
        openAccount(list[0], { fromExplorer: true });
        return;
      }
      openSetStep(
        {
          kind: 'compare',
          accounts: list,
          about: about && isQortAddress(about) ? about : list[0],
        },
        (here) =>
          here?.kind === 'compare' && here.accounts.join(' ') === list.join(' ')
      );
    },
    [openAccount, openSetStep]
  );
  const openSponsees = useCallback(
    (address: string) => {
      if (!isQortAddress(address)) return;
      openSetStep(
        { kind: 'sponsees', address },
        (here) => here?.kind === 'sponsees' && here.address === address
      );
    },
    [openSetStep]
  );
  const openFunded = useCallback(
    (address: string) => {
      if (!isQortAddress(address)) return;
      openSetStep(
        { kind: 'funded', address },
        (here) => here?.kind === 'funded' && here.address === address
      );
    },
    [openSetStep]
  );
  const picks = useComparePicks(viewer);
  const compareSteps = useMemo<CompareSteps>(
    () => ({ ...picks, openCompare, openSponsees, openFunded }),
    [picks, openCompare, openSponsees, openFunded]
  );

  // A step's own state (its tab, a filter), changed in place: never a step more.
  const setStepState = useCallback(
    (stepId: number, key: string, value: unknown) =>
      setHistory((current) => {
        const at = current.views.findIndex((step) => step.id === stepId);
        const step = current.views[at];
        if (!step || step.state[key] === value) return current;
        const views = [...current.views];
        views[at] = { ...step, state: { ...step.state, [key]: value } };
        return { ...current, views };
      }),
    []
  );

  // A name, now known: show its owner's address in its place (not a new step).
  const onNameResolved = useCallback((owner: string, match: NameMatch) => {
    setHistory((current) => {
      const here = current.views[current.index];
      if (here?.kind !== 'account' || here.who !== match.typed) return current;
      const views = [...current.views];
      views[current.index] = { ...here, who: owner, openedBy: match };
      return { ...current, views };
    });
  }, []);

  // An account on screen: its step gets its trail (once), and Recent explorations take it.
  const onShown = useCallback(
    (address: string) => {
      setHistory((current) => {
        const here = current.views[current.index];
        if (here?.kind !== 'account' || here.who !== address || here.trail)
          return current;
        const views = [...current.views];
        views[current.index] = {
          ...here,
          trail: nextTrail(here.trailBefore, address, here.fromExplorer),
        };
        return { ...current, views };
      });
      if (viewer) setRecent(addRecent(viewer, address));
    },
    [viewer]
  );
  /** The account a Compare or set step shows instead: its step keeps its own trail. */
  const noTrailChange = useCallback(() => undefined, []);

  const refresh = useCallback(
    (scope: string) => {
      cache.forget(
        (key) =>
          key.endsWith(`:${scope}`) ||
          key === 'online' ||
          key === 'nodetiming' ||
          // Names change hands and spelling: what a page shows of its names (their
          // records, a name's whole history, under any spelling) is read again too.
          key.startsWith('name:') ||
          key.startsWith('namelife:')
      );
      setVersion((n) => n + 1);
    },
    [cache]
  );

  // Every way into User search: open the window, or a step more in it.
  const openRef = useRef(isOpenDrawerLookup);
  openRef.current = isOpenDrawerLookup;
  useEffect(() => {
    const onOpen = (event: Event) => {
      const detail = (event as CustomEvent).detail;
      const who =
        typeof detail?.addressOrName === 'string'
          ? detail.addressOrName.trim()
          : '';
      const alreadyOpen = openRef.current;
      if (!alreadyOpen) {
        // A second event before the window has opened is a step more in it.
        openRef.current = true;
        setIsOpenDrawerLookup(true);
      }
      if (who) show(who, { fromExplorer: alreadyOpen }, !alreadyOpen);
    };
    subscribeToEvent('openUserLookupDrawer', onOpen);
    return () => unsubscribeFromEvent('openUserLookupDrawer', onOpen);
  }, [show, setIsOpenDrawerLookup]);

  // The Activity settings: only for a viewer who sees the detailed parts.
  const openActivitySettings = useCallback(() => {
    setMenuAnchor(null);
    setActivityOpen(true);
  }, []);
  const changeActivity = (next: ActivitySettings) => {
    setActivity(next);
    if (viewer) writeActivitySettings(viewer, next);
  };

  const context = useMemo<ExplorerContextValue>(
    () => ({
      cache,
      version,
      viewer,
      access,
      openAccount,
      openTransaction,
      openName,
      openChain,
      refresh,
      close,
      activity,
      openActivitySettings,
    }),
    [
      cache,
      version,
      viewer,
      access,
      openAccount,
      openTransaction,
      openName,
      openChain,
      refresh,
      close,
      activity,
      openActivitySettings,
    ]
  );
  const step = useMemo(
    () => ({ stepId: view.id, state: view.state, setState: setStepState }),
    [view.id, view.state, setStepState]
  );

  const canBack = history.index > 0;
  const canForward = history.index < history.views.length - 1;
  const goTo = (index: number) =>
    setHistory((current) => ({ ...current, index }));

  // GO: Android Back closes a menu, a list or a window open over the
  // Explorer first, then steps back through its pages, then closes it.
  useAndroidBack(
    () => {
      if (closeOverlayOver(windowRef.current)) return true;
      if (canBack) goTo(history.index - 1);
      else close();
      return true;
    },
    { enabled: isOpenDrawerLookup, priority: BACK_PRIORITY.dialog }
  );

  const toggleRemember = (on: boolean) => {
    if (!viewer) return;
    writeRemember(viewer, on);
    setRemember(readRemember(viewer));
    setRecent(readRecent(viewer));
  };
  const forgetRecent = () => {
    if (!viewer) return;
    clearRecent(viewer);
    setRecent([]);
    setMenuAnchor(null);
  };

  /** What Refresh reads again: the account or AT on screen, the transaction, the name, or the chain's newest blocks. */
  const refreshScope =
    view.kind === 'account' &&
    (isQortAddress(view.who) || isAtAddress(view.who))
      ? view.who
      : view.kind === 'tx'
        ? view.signature
        : view.kind === 'name'
          ? view.name
          : view.kind === 'chain'
            ? CHAIN_SCOPE
            : null;
  /** Or, for Compare and the sets, every account they are about. */
  const refreshScopes = refreshScope ? [refreshScope] : setScopes(view);

  const backButton = (
    <IconButton
      size={phone ? 'medium' : 'small'}
      aria-label={t('core:action.back', cap)}
      disabled={!canBack}
      onClick={() => goTo(history.index - 1)}
    >
      <ArrowBackRoundedIcon fontSize={phone ? 'medium' : 'small'} />
    </IconButton>
  );
  const forwardButton = (
    <IconButton
      size={phone ? 'medium' : 'small'}
      aria-label={t('explorer:window.forward', cap)}
      disabled={!canForward}
      onClick={() => goTo(history.index + 1)}
    >
      <ArrowForwardRoundedIcon fontSize={phone ? 'medium' : 'small'} />
    </IconButton>
  );
  const titleIcon = (
    <TravelExploreRoundedIcon
      aria-hidden
      sx={(theme) => ({
        color: theme.palette.primary.main,
        fontSize: phone ? 24 : '1.2rem',
      })}
    />
  );
  const title = (
    <Box sx={{ minWidth: 0 }}>
      <Typography
        id="explorer-window-title"
        component="h1"
        noWrap={phone}
        sx={{
          fontSize: phone ? 16 : '1rem',
          fontWeight: 700,
          lineHeight: 1.2,
        }}
      >
        {t('core:account_lookup.dialog_title', cap)}
      </Typography>
      {view.kind === 'start' ? (
        // Left to wrap, as the header is too narrow on a phone for it on one line.
        <Typography
          variant="body2"
          sx={(theme) => ({
            color: mutedText(theme),
            lineHeight: 1.3,
          })}
        >
          {t('explorer:window.subtitle', cap)}
        </Typography>
      ) : null}
    </Box>
  );
  const searchField =
    view.kind !== 'start' ? (
      <ExplorerSearchField compact onLookUp={(who) => openAccount(who)} />
    ) : null;
  const refreshButton = refreshScopes.length ? (
    <Tooltip title={t('core:action.refresh', cap)}>
      <IconButton
        size={phone ? 'medium' : 'small'}
        aria-label={t('core:action.refresh', cap)}
        onClick={() => refreshScopes.forEach(refresh)}
      >
        <RefreshRoundedIcon fontSize={phone ? 'medium' : 'small'} />
      </IconButton>
    </Tooltip>
  ) : null;
  const settingsButton = viewer ? (
    <Tooltip title={t('explorer:settings.title', cap)}>
      <IconButton
        size={phone ? 'medium' : 'small'}
        aria-label={t('explorer:settings.title', cap)}
        aria-haspopup="true"
        aria-expanded={menuAnchor ? 'true' : undefined}
        onClick={(event) => setMenuAnchor(event.currentTarget)}
      >
        <SettingsRoundedIcon fontSize={phone ? 'medium' : 'small'} />
      </IconButton>
    </Tooltip>
  ) : null;
  const closeButton = (
    <Tooltip title={t('core:action.close', cap)}>
      <IconButton
        size={phone ? 'medium' : 'small'}
        aria-label={t('core:action.close', cap)}
        onClick={close}
      >
        <CloseRoundedIcon fontSize={phone ? 'medium' : 'small'} />
      </IconButton>
    </Tooltip>
  );

  return (
    <ThemeProvider theme={goTheme}>
      <Dialog
        ref={windowRef}
        open={isOpenDrawerLookup}
        onClose={close}
        fullScreen={full || phone}
        fullWidth
        maxWidth={false}
        aria-labelledby="explorer-window-title"
        slotProps={{
          // Closed from anywhere (here, or Hub's own toggle): start again next
          // time, once it has faded out, so the closing window never turns into
          // the start page (or reads for it) on its way out.
          transition: { onExited: reset },
          backdrop: {
            sx: (theme) => ({
              backdropFilter: 'blur(12px)',
              backgroundColor: alpha(theme.palette.common.black, 0.6),
            }),
          },
          paper: {
            sx: (theme) => ({
              backgroundColor: theme.palette.background.default,
              backgroundImage: 'none',
              ...(full || phone
                ? {}
                : {
                    border: `1px solid ${theme.palette.divider}`,
                    borderRadius: '16px',
                    height: {
                      xs: 'calc(100vh - 32px)',
                      md: 'min(84vh, 900px)',
                    },
                    margin: { xs: 2, md: 3 },
                    maxHeight: 'calc(100vh - 24px)',
                    width: `min(${EXPLORER_WINDOW_WIDTH}px, calc(100vw - 48px))`,
                  }),
              overflow: 'hidden',
            }),
          },
        }}
      >
        <ExplorerContext.Provider value={context}>
          <Box
            sx={{
              display: 'flex',
              flexDirection: 'column',
              height: '100%',
              minHeight: 0,
              ...SMALL_TEXT,
            }}
          >
            {phone ? (
              // GO's header: one row of 44 px controls, the search under it.
              <Box
                component="header"
                sx={(theme) => ({
                  borderBottom: `1px solid ${theme.palette.divider}`,
                  flexShrink: 0,
                })}
              >
                <Box
                  sx={{
                    alignItems: 'center',
                    display: 'flex',
                    gap: 0.25,
                    minHeight: 56,
                    pl: canBack ? 0.5 : 1.5,
                    pr: 0.5,
                    // Room above and below the subtitle when it wraps.
                    py: 0.5,
                  }}
                >
                  {canBack ? backButton : null}
                  {canForward ? forwardButton : null}
                  {canBack ? null : (
                    <Box sx={{ display: 'inline-flex', mr: 1 }}>
                      {titleIcon}
                    </Box>
                  )}
                  <Box sx={{ flex: 1, minWidth: 0 }}>{title}</Box>
                  {refreshButton}
                  {settingsButton}
                  {closeButton}
                </Box>
                {searchField ? (
                  <Box sx={{ minWidth: 0, pb: 1, px: 1.5 }}>{searchField}</Box>
                ) : null}
              </Box>
            ) : (
              <Box
                sx={(theme) => ({
                  alignItems: 'center',
                  borderBottom: `1px solid ${theme.palette.divider}`,
                  display: 'flex',
                  flexWrap: 'wrap',
                  gap: 1,
                  px: { xs: 1.5, md: 2.5 },
                  py: 1,
                })}
              >
                <Box sx={{ alignItems: 'center', display: 'flex', gap: 0.25 }}>
                  {backButton}
                  {forwardButton}
                </Box>
                <Box
                  sx={{
                    alignItems: 'center',
                    display: 'flex',
                    gap: 1,
                    minWidth: 0,
                  }}
                >
                  {titleIcon}
                  {title}
                </Box>
                {/* Never narrower than its content: the bar wraps rather than overlap the title. */}
                <Box
                  sx={{
                    alignItems: 'center',
                    display: 'flex',
                    flex: 1,
                    gap: 0.5,
                    justifyContent: 'flex-end',
                  }}
                >
                  {searchField ? (
                    <Box sx={{ flex: 1, maxWidth: 320, minWidth: 140 }}>
                      {searchField}
                    </Box>
                  ) : null}
                  {refreshButton}
                  {settingsButton}
                  <Tooltip
                    title={
                      full
                        ? t('explorer:window.leave_full', cap)
                        : t('explorer:window.full', cap)
                    }
                  >
                    <IconButton
                      size="small"
                      aria-label={
                        full
                          ? t('explorer:window.leave_full', cap)
                          : t('explorer:window.full', cap)
                      }
                      aria-pressed={full}
                      onClick={() => setFull((on) => !on)}
                    >
                      {full ? (
                        <CloseFullscreenRoundedIcon fontSize="small" />
                      ) : (
                        <OpenInFullRoundedIcon fontSize="small" />
                      )}
                    </IconButton>
                  </Tooltip>
                  {closeButton}
                </Box>
              </Box>
            )}

            <Box
              // What the Connections circle measures: how much of the window it has.
              data-explorer-scroll=""
              sx={{
                flex: 1,
                minHeight: 0,
                overflowY: 'auto',
                px: { xs: 1.5, sm: 2.5, md: 3.5 },
                py: { xs: 2, md: 3 },
                // The scrollbar's room kept whether it shows or not: the circle
                // is laid out from this width, and a scrollbar coming and going
                // with the page's height (the circle's own among it) would flip
                // it between two drawings.
                scrollbarGutter: 'stable',
              }}
            >
              <Box sx={{ margin: '0 auto', maxWidth: 1080, minWidth: 0 }}>
                <ExplorerStepContext.Provider value={step}>
                  <CompareStepsContext.Provider value={compareSteps}>
                    {view.kind === 'start' ? (
                      <ExplorerStart
                        recent={recent}
                        onClearRecent={forgetRecent}
                        // Only as the window opens on it: back on it, the keyboard stays down.
                        focusSearch={history.views.length === 1}
                      />
                    ) : view.kind === 'tx' ? (
                      <TxView key={view.id} signature={view.signature} />
                    ) : view.kind === 'name' ? (
                      <NameLifeView key={view.id} name={view.name} />
                    ) : view.kind === 'chain' ? (
                      <ChainView key={view.id} />
                    ) : isSetView(view) ? (
                      <SetStepView
                        key={view.id}
                        step={view}
                        trail={view.trail}
                        fallback={(address) => (
                          <ExplorerAccount
                            who={address}
                            openedBy={null}
                            trail={view.trail}
                            onNameResolved={onNameResolved}
                            onShown={noTrailChange}
                          />
                        )}
                      />
                    ) : (
                      <ExplorerAccount
                        key={`${view.id}:${view.who}`}
                        who={view.who}
                        openedBy={view.openedBy}
                        trail={view.trail ?? []}
                        onNameResolved={onNameResolved}
                        onShown={onShown}
                      />
                    )}
                  </CompareStepsContext.Provider>
                </ExplorerStepContext.Provider>
              </Box>
            </Box>
          </Box>

          <Menu
            anchorEl={menuAnchor}
            open={Boolean(menuAnchor)}
            onClose={() => setMenuAnchor(null)}
            slotProps={{ paper: { sx: SMALL_TEXT } }}
          >
            <Box sx={{ maxWidth: 340, px: 2, py: 1 }}>
              <FormControlLabel
                control={
                  <Switch
                    checked={remember}
                    onChange={(event) => toggleRemember(event.target.checked)}
                  />
                }
                label={t('explorer:settings.remember', cap)}
              />
              <Typography
                variant="body2"
                sx={(theme) => ({ color: mutedText(theme), mt: 0.5 })}
              >
                {t('explorer:settings.remember_hint', cap)}
              </Typography>
            </Box>
            <Divider />
            <MenuItem disabled={!recent.length} onClick={forgetRecent}>
              <ListItemText>
                {t('explorer:start.clear_recent', cap)}
              </ListItemText>
            </MenuItem>
            {access === 'full'
              ? [
                  <Divider key="activity-divider" />,
                  <MenuItem key="activity" onClick={openActivitySettings}>
                    <ListItemText
                      primary={t('explorer:settings.activity', cap)}
                      secondary={t('explorer:settings.activity_hint', cap)}
                    />
                  </MenuItem>,
                ]
              : null}
          </Menu>
          <ActivitySettingsDialog
            open={activityOpen && access === 'full'}
            settings={activity}
            onChange={changeActivity}
            onClose={() => setActivityOpen(false)}
          />
        </ExplorerContext.Provider>
      </Dialog>
    </ThemeProvider>
  );
}
