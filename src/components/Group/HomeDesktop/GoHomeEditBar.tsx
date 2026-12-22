import {
  Box,
  Button,
  IconButton,
  Menu,
  MenuItem,
  Typography,
  alpha,
  useTheme,
} from '@mui/material';
import AddRoundedIcon from '@mui/icons-material/AddRounded';
import CheckRoundedIcon from '@mui/icons-material/CheckRounded';
import DashboardCustomizeRoundedIcon from '@mui/icons-material/DashboardCustomizeRounded';
import RestartAltRoundedIcon from '@mui/icons-material/RestartAltRounded';
import UndoRoundedIcon from '@mui/icons-material/UndoRounded';
import VisibilityRoundedIcon from '@mui/icons-material/VisibilityRounded';
import type { TFunction } from 'i18next';
import { useSetAtom } from 'jotai';
import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useParkedAtomValue } from '../../../hooks/useParkedAtomValue';
import { BACK_PRIORITY, useAndroidBack } from '../../../utils/androidBack';
import { GO_TAB_BAR_SPACE } from '../../Mobile/mobileBarHeights';
import { WidgetPicker } from '../../Mobile/widgets/WidgetPicker';
import {
  GO_WIDGET_LIMIT,
  type GoWidgetListing,
  goWidgetKey,
  goWidgetsEnabledAtom,
  removeSavedWidget,
  savedGoWidgetsAtom,
} from '../../Mobile/widgets/goWidgets';
import { HOME_WINDOW_ATTR } from './HomeWindowStack';
import {
  type GoHomeArrangement,
  type GoHomeHideableId,
  addGoHomeWidgetWindow,
  goWidgetsElsewhere,
  homeWidgetWindowId,
  isDefaultGoHomeArrangement,
  isGoHomeHideable,
  readGoHomeArrangement,
  resetGoHomeArrangement,
  saveGoHomeArrangement,
  updateGoHomeArrangement,
  useGoHomeArrangement,
  useGoHomeWidgetsOnDevice,
  withGoHomeHidden,
} from './goHomeArrangement';
import { goHomeEditingAtom } from './goHomeEditing';
import { goHomeColumnsNow, goHomeNewWidgetWidth } from './goHomeGrid';
import { HOME_WINDOW_ORDER_DEFAULT, type HomeWindowId } from './homeLayout';

/**
 * Edit Home on a phone (GO): the button that starts it at the end of Home,
 * and the bar over the tab bar while it runs (add a widget, show a hidden
 * window, reset the layout, done). Back is Done; leaving Home ends it too.
 */

/** The room the bar takes at the end of Home, so the last window clears it. */
const EDIT_BAR_ROOM_PX = 112;

/** A window's name, for one that may not be on Home now (hidden). */
export const goHomeWindowLabel = (t: TFunction, id: HomeWindowId): string => {
  switch (id) {
    case 'workspace':
      return t('group:dashboard.home_window_hotkeys', {
        defaultValue: 'Hotkeys',
      });
    case 'qortino':
      return t('group:dashboard.qortino_module', { defaultValue: 'Qortino' });
    case 'account':
      return t('group:dashboard.account_overview', {
        defaultValue: 'Account Overview',
      });
    case 'tools':
      return t('group:dashboard.home_window_quick_tools', {
        defaultValue: 'Quick tools',
      });
    case 'featured':
      return t('group:dashboard.featured_q_apps', {
        defaultValue: 'Featured Q-Apps',
      });
    case 'status':
      return t('group:dashboard.home_window_status', {
        defaultValue: 'Status',
      });
    case 'wallet':
      return t('group:dashboard.wallet_activity', {
        defaultValue: 'Wallet Activity',
      });
    case 'groupActivity':
      return t('group:home.group_activity', {
        defaultValue: 'Group activity',
        postProcess: 'capitalizeFirstChar',
      });
    case 'feed':
      return t('group:dashboard.torq_feed', { defaultValue: 'Torq Feed' });
    default:
      return id;
  }
};

const scrollWindowIntoView = (id: string) =>
  window.requestAnimationFrame(() => {
    document
      .querySelector<HTMLElement>(`[${HOME_WINDOW_ATTR}="${id}"]`)
      ?.scrollIntoView?.({ behavior: 'smooth', block: 'center' });
  });

/** "Edit Home", at the end of Home while it isn't being edited. */
export const GoHomeEditButton = () => {
  const { t } = useTranslation(['group']);
  const editing = useParkedAtomValue(goHomeEditingAtom);
  const setEditing = useSetAtom(goHomeEditingAtom);
  if (editing) return null;
  return (
    <Box sx={{ display: 'flex', justifyContent: 'center', width: '100%' }}>
      <Button
        onClick={() => setEditing(true)}
        startIcon={<DashboardCustomizeRoundedIcon />}
        sx={{ borderRadius: 999, fontWeight: 700, px: 2 }}
      >
        {t('group:dashboard.edit_home', { defaultValue: 'Edit Home' })}
      </Button>
    </Box>
  );
};

type BarProps = {
  address: string | null | undefined;
  /** Home can take widget windows (GO): an Add button for them. */
  widgets?: boolean;
};

export const GoHomeEditBar = ({ address, widgets = false }: BarProps) => {
  const editing = useParkedAtomValue(goHomeEditingAtom);
  const setEditing = useSetAtom(goHomeEditingAtom);

  // Home hidden (another section) or gone: editing ends with it.
  useEffect(() => () => setEditing(false), [setEditing]);

  // Only while Home is edited: nothing of it re-renders with Home otherwise.
  return editing ? (
    <GoHomeEditBarOpen address={address} widgets={widgets} />
  ) : null;
};

const GoHomeEditBarOpen = ({ address, widgets = false }: BarProps) => {
  const theme = useTheme();
  const { t } = useTranslation(['group', 'core']);
  const setEditing = useSetAtom(goHomeEditingAtom);
  const arrangement = useGoHomeArrangement(address);
  const [showMenu, setShowMenu] = useState<HTMLElement | null>(null);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [undo, setUndo] = useState<GoHomeArrangement | null>(null);
  const resetResult = useRef<GoHomeArrangement | null>(null);
  const isDark = theme.palette.mode === 'dark';

  // One place per widget on the phone, and GO_WIDGET_LIMIT at most on it:
  // the widgets screen's (kept while it is switched off, they come back
  // with it) and the Home windows of every account.
  const screenOn = useParkedAtomValue(goWidgetsEnabledAtom);
  const screenWidgets = useParkedAtomValue(savedGoWidgetsAtom);
  const setScreenWidgets = useSetAtom(savedGoWidgetsAtom);
  const homeWidgets = useGoHomeWidgetsOnDevice();
  const { added, movable, count } = useMemo(() => {
    const homeKeys = new Set(homeWidgets.map(goWidgetKey));
    const screenOnly = screenWidgets.filter(
      (widget) => !homeKeys.has(goWidgetKey(widget))
    );
    return {
      added: [...homeWidgets, ...(screenOn ? screenOnly : [])],
      // On the switched-off screen nobody sees them: adding one moves it.
      movable: screenOn ? [] : screenOnly,
      count: homeWidgets.length + screenOnly.length,
    };
  }, [homeWidgets, screenOn, screenWidgets]);

  const done = () => {
    setShowMenu(null);
    setPickerOpen(false);
    setEditing(false);
  };

  // Android Back closes the "Show a window" menu first, then ends editing.
  useAndroidBack(
    () => {
      if (showMenu) {
        setShowMenu(null);
        return true;
      }
      done();
      return true;
    },
    { priority: BACK_PRIORITY.overlay }
  );

  // An undo is for the reset just made: any other change, or Done, ends it.
  useEffect(() => {
    if (undo && arrangement !== resetResult.current) setUndo(null);
  }, [arrangement, undo]);

  const hidden = HOME_WINDOW_ORDER_DEFAULT.filter(
    (id): id is Exclude<HomeWindowId, 'account'> =>
      isGoHomeHideable(id) && arrangement.hidden.includes(id)
  );

  const reset = () => {
    if (!address) return;
    const before = arrangement;
    updateGoHomeArrangement(address, resetGoHomeArrangement);
    const after = readGoHomeArrangement(address);
    if (after === before) return;
    resetResult.current = after;
    setUndo(before);
  };

  const undoReset = () => {
    if (undo) saveGoHomeArrangement(address, undo);
    setUndo(null);
  };

  const show = (id: GoHomeHideableId) => {
    setShowMenu(null);
    updateGoHomeArrangement(address, (current) =>
      withGoHomeHidden(current, id, false)
    );
    scrollWindowIntoView(id);
  };

  const canAddWidget = count < GO_WIDGET_LIMIT || movable.length > 0;

  const addWidget = (listing: GoWidgetListing) => {
    const widget = {
      name: listing.name,
      identifier: listing.identifier,
      title: listing.title,
    };
    const key = goWidgetKey(widget);
    const fromScreen = movable.some((saved) => goWidgetKey(saved) === key);
    const elsewhere = goWidgetsElsewhere(
      address,
      screenWidgets,
      fromScreen ? widget : undefined
    );
    let placed = false;
    // Full width on a phone, half on a wider Home.
    const w = goHomeNewWidgetWidth(goHomeColumnsNow());
    updateGoHomeArrangement(address, (current) => {
      const next = addGoHomeWidgetWindow(current, { ...widget, w }, elsewhere);
      placed = next.widgetWindows.some((entry) => goWidgetKey(entry) === key);
      return next;
    });
    // From the switched-off widgets screen: moved, still in one place.
    if (placed && fromScreen) {
      setScreenWidgets((list) => removeSavedWidget(list, key));
    }
    setPickerOpen(false);
    // At the end of Home: show it.
    scrollWindowIntoView(homeWidgetWindowId(widget));
  };

  const hint = t('group:dashboard.edit_home_touch_hint', {
    defaultValue:
      'Drag a window by its handle to move it, and by its corner to resize it.',
  });
  const showLabel = t('group:dashboard.show_window', {
    defaultValue: 'Show a window',
  });
  const resetLabel = undo
    ? t('group:dashboard.reset_layout_undo', { defaultValue: 'Undo reset' })
    : t('group:dashboard.reset_layout', { defaultValue: 'Reset layout' });

  const bar = (
    <Box
      data-home-edit-bar=""
      sx={{
        alignItems: 'center',
        bottom: `calc(12px + ${GO_TAB_BAR_SPACE})`,
        display: 'flex',
        flexDirection: 'column',
        gap: 0.75,
        left: 12,
        pointerEvents: 'none',
        position: 'fixed',
        right: 12,
        zIndex: theme.zIndex.appBar + 50,
      }}
    >
      <Typography
        sx={{
          backgroundColor: alpha(theme.palette.background.paper, 0.86),
          borderRadius: '10px',
          color: theme.palette.text.secondary,
          fontSize: '0.72rem',
          lineHeight: 1.35,
          maxWidth: 420,
          px: 1.25,
          py: 0.5,
          textAlign: 'center',
        }}
      >
        {hint}
      </Typography>
      <Box
        role="toolbar"
        aria-label={t('group:dashboard.edit_home', {
          defaultValue: 'Edit Home',
        })}
        sx={{
          alignItems: 'center',
          backdropFilter: 'blur(14px) saturate(140%)',
          backgroundColor: isDark
            ? alpha(theme.palette.background.paper, 0.78)
            : alpha(theme.palette.background.paper, 0.9),
          border: `1px solid ${alpha(theme.palette.text.primary, isDark ? 0.12 : 0.1)}`,
          borderRadius: 999,
          boxShadow: isDark
            ? '0 8px 24px rgba(0,0,0,0.5)'
            : '0 8px 24px rgba(15,20,30,0.18)',
          display: 'flex',
          gap: 0.5,
          maxWidth: '100%',
          p: 0.75,
          pointerEvents: 'auto',
        }}
      >
        {widgets ? (
          <Button
            aria-label={t('group:widgets.add', { defaultValue: 'Add widget' })}
            disabled={!canAddWidget}
            onClick={() => setPickerOpen(true)}
            startIcon={<AddRoundedIcon />}
            sx={{ borderRadius: 999, fontWeight: 700, minWidth: 0, px: 1.5 }}
          >
            {t('group:widgets.add_short', { defaultValue: 'Add' })}
          </Button>
        ) : null}
        <IconButton
          aria-haspopup="menu"
          aria-label={showLabel}
          disabled={hidden.length === 0}
          onClick={(event) => setShowMenu(event.currentTarget)}
          title={showLabel}
        >
          <VisibilityRoundedIcon />
        </IconButton>
        <IconButton
          aria-label={resetLabel}
          disabled={!undo && isDefaultGoHomeArrangement(arrangement)}
          onClick={undo ? undoReset : reset}
          title={resetLabel}
        >
          {undo ? <UndoRoundedIcon /> : <RestartAltRoundedIcon />}
        </IconButton>
        <Button
          onClick={done}
          startIcon={<CheckRoundedIcon />}
          sx={{ borderRadius: 999, fontWeight: 700, px: 2 }}
          variant="contained"
        >
          {t('group:widgets.done', { defaultValue: 'Done' })}
        </Button>
      </Box>
      <Menu
        anchorEl={showMenu}
        anchorOrigin={{ horizontal: 'center', vertical: 'top' }}
        onClose={() => setShowMenu(null)}
        open={Boolean(showMenu) && hidden.length > 0}
        transformOrigin={{ horizontal: 'center', vertical: 'bottom' }}
      >
        {hidden.map((id) => (
          <MenuItem key={id} onClick={() => show(id)}>
            {goHomeWindowLabel(t, id)}
          </MenuItem>
        ))}
      </Menu>
    </Box>
  );

  return (
    <>
      {/* Room at the end of Home: the last window scrolls clear of the bar. */}
      <Box aria-hidden sx={{ flexShrink: 0, height: EDIT_BAR_ROOM_PX }} />
      {createPortal(bar, document.body)}
      {widgets ? (
        <WidgetPicker
          added={added}
          count={count}
          movable={movable}
          onAdd={addWidget}
          onClose={() => setPickerOpen(false)}
          open={pickerOpen}
        />
      ) : null}
    </>
  );
};
