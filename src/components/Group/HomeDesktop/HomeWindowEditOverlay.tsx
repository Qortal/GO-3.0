import {
  Box,
  IconButton,
  ListItemIcon,
  ListItemText,
  Menu,
  MenuItem,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import CloseRoundedIcon from '@mui/icons-material/CloseRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import DragIndicatorRoundedIcon from '@mui/icons-material/DragIndicatorRounded';
import OpenInFullRoundedIcon from '@mui/icons-material/OpenInFullRounded';
import OpenInNewRoundedIcon from '@mui/icons-material/OpenInNewRounded';
import RefreshRoundedIcon from '@mui/icons-material/RefreshRounded';
import VisibilityOffRoundedIcon from '@mui/icons-material/VisibilityOffRounded';
import WidgetsRoundedIcon from '@mui/icons-material/WidgetsRounded';
import { useSetAtom } from 'jotai';
import {
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  type PointerEvent as ReactPointerEvent,
  type TouchEvent as ReactTouchEvent,
  useEffect,
  useRef,
  useState,
} from 'react';
import { useTranslation } from 'react-i18next';
import { claimHorizontalGesture } from '../../../hooks/horizontalGestureClaim';
import { useParkedAtomValue } from '../../../hooks/useParkedAtomValue';
import { BACK_PRIORITY, useAndroidBack } from '../../../utils/androidBack';
import { executeEvent } from '../../../utils/events';
import {
  addSavedWidget,
  goWidgetKey,
  goWidgetsEnabledAtom,
  savedGoWidgetsAtom,
} from '../../Mobile/widgets/goWidgets';
import { reloadGoHomeWidgetWindow } from './GoHomeWidgetWindow';
import {
  type GoHomeWindowId,
  homeWidgetWindowId,
  isGoHomeHideable,
  isGoHomeWidgetWindowId,
  readGoHomeArrangement,
  removeGoHomeWidgetWindow,
  updateGoHomeArrangement,
  withGoHomeHidden,
  withGoHomeWindowSize,
} from './goHomeArrangement';
import { goHomeEditingAtom } from './goHomeEditing';
import {
  type GoHomeWindowLayout,
  goHomeCanResize,
  goHomeResize,
  goHomeRowsNearest,
} from './goHomeGrid';
import { homeWindowNarrowerThan } from './homeWindows';

/**
 * A Home window while Home is edited (GO): its content takes no touches;
 * its handle moves it (HomeWindowStack lifts it at once), the eye hides it
 * (a widget's window is removed instead) and its corner resizes it. A tap
 * on a widget's window opens its menu (open its app, reload it, move it to
 * the widgets screen, remove it). The
 * resize follows the finger with an outline and shows the size it snaps
 * to; nothing is saved, or re-rendered, until the finger lets go.
 */
export const HOME_WINDOW_DRAG_HANDLE_ATTR = 'data-home-drag-handle';

type Props = {
  id: GoHomeWindowId;
  label: string;
  address: string | null | undefined;
  layout: GoHomeWindowLayout;
  columns: number;
  gridWidthPx: number;
  /** The height a frame window's set height measures, at its default. */
  defaultHeightPx?: number;
};

type Resize = {
  pointerId: number;
  startX: number;
  startY: number;
  startWidthPx: number;
  startHeightPx: number;
  baseHeightPx: number;
  rtl: boolean;
  size: { w?: number; h?: number };
  snappedKey: string;
  frame: number | null;
  x: number;
  y: number;
};

const px = (value: number) => `${Math.round(value)}px`;

/** Smaller buttons in a narrow window (a quarter of a phone's Home). */
const compactChip = (size: number) => ({
  [homeWindowNarrowerThan(120)]: {
    height: 32,
    minHeight: 32,
    minWidth: 32,
    width: size === 0 ? undefined : 32,
  },
  [homeWindowNarrowerThan(72)]: {
    height: 28,
    minHeight: 28,
    minWidth: 28,
    width: size === 0 ? undefined : 28,
  },
});

export const HomeWindowEditOverlay = ({
  id,
  label,
  address,
  layout,
  columns,
  gridWidthPx,
  defaultHeightPx,
}: Props) => {
  const theme = useTheme();
  const { t } = useTranslation(['group']);
  const overlayRef = useRef<HTMLDivElement | null>(null);
  const fingerRef = useRef<HTMLDivElement | null>(null);
  const snappedRef = useRef<HTMLDivElement | null>(null);
  const resizeRef = useRef<Resize | null>(null);
  const widget = isGoHomeWidgetWindowId(id);
  // The account card has no eye: it holds the settings (goHomeArrangement).
  const canHide = isGoHomeHideable(id);
  const canResize = goHomeCanResize(layout);
  const windowName = { window: label };

  // Latest layout for the gesture, which outlives a render.
  const layoutRef = useRef({ layout, columns, gridWidthPx });
  layoutRef.current = { layout, columns, gridWidthPx };

  const windowElement = () =>
    overlayRef.current?.parentElement as HTMLElement | null | undefined;

  const showOutlines = (show: boolean) => {
    for (const element of [fingerRef.current, snappedRef.current]) {
      if (element) element.style.display = show ? 'block' : 'none';
    }
    const element = windowElement();
    // Above the windows after it while its outline grows over them.
    if (element) element.style.zIndex = show ? '30' : '';
  };

  const resizeFor = (current: Resize) => {
    const latest = layoutRef.current;
    const dx = (current.x - current.startX) * (current.rtl ? -1 : 1);
    return goHomeResize({
      layout: latest.layout,
      columns: latest.columns,
      gridWidthPx: latest.gridWidthPx,
      startWidthPx: current.startWidthPx,
      startHeightPx: current.startHeightPx,
      baseHeightPx: current.baseHeightPx,
      dx,
      dy: current.y - current.startY,
    });
  };

  const writeFrame = () => {
    const current = resizeRef.current;
    if (!current) return;
    current.frame = null;
    const { outline, snapped, size } = resizeFor(current);
    current.size = size;
    if (fingerRef.current) {
      fingerRef.current.style.width = px(outline.width);
      fingerRef.current.style.height = px(outline.height);
    }
    if (snappedRef.current) {
      snappedRef.current.style.width = px(snapped.width);
      snappedRef.current.style.height = px(snapped.height);
    }
    const key = `${size.w ?? ''}x${size.h ?? ''}`;
    if (key !== current.snappedKey) {
      current.snappedKey = key;
      navigator.vibrate?.(4);
    }
  };

  const endResize = (commit: boolean) => {
    const current = resizeRef.current;
    if (!current) return;
    resizeRef.current = null;
    if (current.frame !== null) cancelAnimationFrame(current.frame);
    showOutlines(false);
    if (!commit) return;
    const { size } = resizeFor(current);
    if (size.w === undefined && size.h === undefined) return;
    updateGoHomeArrangement(address, (arrangement) =>
      withGoHomeWindowSize(arrangement, id, size)
    );
  };

  useEffect(
    () => () => {
      const current = resizeRef.current;
      if (current?.frame != null) cancelAnimationFrame(current.frame);
      resizeRef.current = null;
      const element = windowElement();
      if (element) element.style.zIndex = '';
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    []
  );

  const onResizeStart = (event: ReactPointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0 || resizeRef.current) return;
    const element = windowElement();
    if (!element) return;
    event.preventDefault();
    event.currentTarget.setPointerCapture?.(event.pointerId);
    const rect = element.getBoundingClientRect();
    const current = layoutRef.current.layout;
    resizeRef.current = {
      pointerId: event.pointerId,
      startX: event.clientX,
      startY: event.clientY,
      startWidthPx: rect.width,
      startHeightPx: rect.height,
      baseHeightPx:
        current.heightPx ??
        (current.mode === 'frame' ? defaultHeightPx : undefined) ??
        rect.height,
      rtl: window.getComputedStyle(element).direction === 'rtl',
      size: {},
      snappedKey: '',
      frame: null,
      x: event.clientX,
      y: event.clientY,
    };
    showOutlines(true);
    writeFrame();
  };

  const onResizeMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = resizeRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    current.x = event.clientX;
    current.y = event.clientY;
    if (current.frame === null) {
      current.frame = requestAnimationFrame(writeFrame);
    }
  };

  const onResizeEnd = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const current = resizeRef.current;
    if (!current || current.pointerId !== event.pointerId) return;
    current.x = event.clientX;
    current.y = event.clientY;
    endResize(event.type === 'pointerup');
  };

  // The swipe between sections does not take it.
  const claimTouch = (event: ReactTouchEvent) =>
    claimHorizontalGesture(event.nativeEvent.timeStamp);

  /** Arrows step the size: sideways its width, up and down its height. */
  const onResizeKey = (event: ReactKeyboardEvent<HTMLButtonElement>) => {
    const rtl = theme.direction === 'rtl';
    const widths = layout.widths;
    const at = widths.indexOf(layout.w);
    let size: { w?: number; h?: number } | null = null;
    const wider = rtl ? 'ArrowLeft' : 'ArrowRight';
    const narrower = rtl ? 'ArrowRight' : 'ArrowLeft';
    if (event.key === wider && at < widths.length - 1) {
      size = { w: widths[at + 1] };
    } else if (event.key === narrower && at > 0) {
      size = { w: widths[at - 1] };
    } else if (
      layout.mode !== 'content' &&
      (event.key === 'ArrowDown' || event.key === 'ArrowUp')
    ) {
      // From the rows it has now, set or measured.
      const rows =
        layout.h ??
        goHomeRowsNearest(
          (layout.mode === 'frame' ? defaultHeightPx : undefined) ??
            windowElement()?.getBoundingClientRect().height ??
            0
        );
      const next = rows + (event.key === 'ArrowDown' ? 1 : -1);
      size = { h: Math.max(layout.minH, Math.min(layout.maxH, next)) };
    }
    if (!size) return;
    event.preventDefault();
    updateGoHomeArrangement(address, (arrangement) =>
      withGoHomeWindowSize(arrangement, id, size)
    );
  };

  const hideOrRemove = () =>
    updateGoHomeArrangement(address, (arrangement) =>
      widget
        ? removeGoHomeWidgetWindow(arrangement, id)
        : canHide
          ? withGoHomeHidden(arrangement, id, true)
          : arrangement
    );

  // A widget window's menu.
  const [menuAnchor, setMenuAnchor] = useState<HTMLElement | null>(null);
  // Android Back closes the menu; the next Back ends the editing.
  useAndroidBack(
    () => {
      setMenuAnchor(null);
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: Boolean(menuAnchor) }
  );
  const setEditing = useSetAtom(goHomeEditingAtom);
  const setScreenWidgets = useSetAtom(savedGoWidgetsAtom);
  const widgetsScreenOn = useParkedAtomValue(goWidgetsEnabledAtom);
  const widgetEntry = () =>
    readGoHomeArrangement(address).widgetWindows.find(
      (entry) => homeWidgetWindowId(entry) === id
    );
  const openMenu = (event: ReactMouseEvent<HTMLElement>) => {
    if (!widget) return;
    // Not from its open menu (a portal), nor its buttons and handle.
    const target = event.target as Element;
    if (!event.currentTarget.contains(target)) return;
    if (target.closest(`button, [${HOME_WINDOW_DRAG_HANDLE_ATTR}]`)) return;
    setMenuAnchor(event.currentTarget);
  };
  const openApp = () => {
    setMenuAnchor(null);
    const entry = widgetEntry();
    if (!entry) return;
    setEditing(false);
    // The name's own app (the widget itself when it is that app).
    executeEvent('addTab', { data: { service: 'APP', name: entry.name } });
  };
  const reload = () => {
    setMenuAnchor(null);
    reloadGoHomeWidgetWindow(id);
  };
  const moveToWidgetsScreen = () => {
    setMenuAnchor(null);
    const entry = widgetEntry();
    if (!entry) return;
    const key = goWidgetKey(entry);
    let moved = false;
    setScreenWidgets((list) => {
      const next = addSavedWidget(list, {
        name: entry.name,
        identifier: entry.identifier,
        ...(entry.title ? { title: entry.title } : {}),
      });
      moved = next.some((saved) => goWidgetKey(saved) === key);
      return next;
    });
    // Only once it is there: a full screen keeps it on Home.
    if (moved) {
      updateGoHomeArrangement(address, (arrangement) =>
        removeGoHomeWidgetWindow(arrangement, id)
      );
    }
  };
  const remove = () => {
    setMenuAnchor(null);
    hideOrRemove();
  };

  const primary = theme.palette.primary.main;
  const chip = {
    backgroundColor: theme.palette.background.paper,
    border: `1px solid ${alpha(primary, 0.35)}`,
    boxShadow: `0 4px 12px ${alpha(theme.palette.common.black, theme.palette.mode === 'dark' ? 0.4 : 0.14)}`,
    color: theme.palette.text.primary,
  };

  return (
    <Box
      ref={overlayRef}
      data-home-edit-overlay=""
      onClick={widget ? openMenu : undefined}
      sx={{
        backgroundColor: alpha(theme.palette.background.default, 0.38),
        borderRadius: '16px',
        inset: 0,
        outline: `2px dashed ${alpha(primary, 0.6)}`,
        outlineOffset: '-2px',
        position: 'absolute',
        userSelect: 'none',
        WebkitUserSelect: 'none',
        zIndex: 20,
      }}
    >
      <Box
        {...{ [HOME_WINDOW_DRAG_HANDLE_ATTR]: '' }}
        aria-label={t('group:dashboard.move_window', {
          defaultValue: 'Move {{window}}',
          ...windowName,
        })}
        role="img"
        sx={{
          ...chip,
          alignItems: 'center',
          borderRadius: '999px',
          cursor: 'grab',
          display: 'flex',
          gap: '4px',
          insetInlineStart: 6,
          maxWidth: 'calc(100% - 60px)',
          minHeight: 40,
          minWidth: 40,
          ...compactChip(0),
          paddingInline: '8px 12px',
          position: 'absolute',
          top: 6,
          touchAction: 'none',
          [homeWindowNarrowerThan(150)]: {
            justifyContent: 'center',
            paddingInline: 0,
          },
        }}
      >
        <DragIndicatorRoundedIcon sx={{ color: primary, fontSize: 22 }} />
        <Box
          component="span"
          sx={{
            fontSize: '0.8rem',
            fontWeight: 700,
            minWidth: 0,
            overflow: 'hidden',
            textOverflow: 'ellipsis',
            whiteSpace: 'nowrap',
            [homeWindowNarrowerThan(150)]: { display: 'none' },
          }}
        >
          {label}
        </Box>
      </Box>
      {widget || canHide ? (
        <IconButton
          aria-label={
            widget
              ? t('group:dashboard.remove_window', {
                  defaultValue: 'Remove {{window}}',
                  ...windowName,
                })
              : t('group:dashboard.hide_window', {
                  defaultValue: 'Hide {{window}}',
                  ...windowName,
                })
          }
          onClick={hideOrRemove}
          sx={{
            ...chip,
            height: 40,
            insetInlineEnd: 6,
            position: 'absolute',
            top: 6,
            width: 40,
            '&:hover': { backgroundColor: theme.palette.background.paper },
            ...compactChip(1),
            [homeWindowNarrowerThan(72)]: {
              ...compactChip(1)[homeWindowNarrowerThan(72)],
              insetInlineEnd: 3,
              top: 3,
            },
          }}
        >
          {widget ? (
            <CloseRoundedIcon sx={{ fontSize: 20 }} />
          ) : (
            <VisibilityOffRoundedIcon sx={{ fontSize: 20 }} />
          )}
        </IconButton>
      ) : null}
      {canResize ? (
        <>
          <Box
            ref={snappedRef}
            aria-hidden
            sx={{
              backgroundColor: alpha(primary, 0.12),
              border: `2px solid ${alpha(primary, 0.7)}`,
              borderRadius: '16px',
              boxSizing: 'border-box',
              display: 'none',
              insetInlineStart: 0,
              pointerEvents: 'none',
              position: 'absolute',
              top: 0,
              transition: 'width 120ms ease, height 120ms ease',
            }}
          />
          <Box
            ref={fingerRef}
            aria-hidden
            sx={{
              border: `2px dashed ${alpha(primary, 0.9)}`,
              borderRadius: '16px',
              boxSizing: 'border-box',
              display: 'none',
              insetInlineStart: 0,
              pointerEvents: 'none',
              position: 'absolute',
              top: 0,
            }}
          />
          <IconButton
            aria-label={
              layout.mode === 'content'
                ? t('group:dashboard.resize_window_width', {
                    defaultValue:
                      'Change the width of {{window}}. Its height follows its content.',
                    ...windowName,
                  })
                : t('group:dashboard.resize_window', {
                    defaultValue: 'Resize {{window}}',
                    ...windowName,
                  })
            }
            disableRipple
            onKeyDown={onResizeKey}
            onLostPointerCapture={onResizeEnd}
            onPointerCancel={onResizeEnd}
            onPointerDown={onResizeStart}
            onPointerMove={onResizeMove}
            onPointerUp={onResizeEnd}
            onTouchStart={claimTouch}
            sx={{
              ...chip,
              bottom: 4,
              cursor: theme.direction === 'rtl' ? 'nesw-resize' : 'nwse-resize',
              height: 44,
              insetInlineEnd: 4,
              position: 'absolute',
              touchAction: 'none',
              width: 44,
              '&:hover': { backgroundColor: theme.palette.background.paper },
              ...compactChip(1),
            }}
          >
            <OpenInFullRoundedIcon
              sx={{
                color: primary,
                fontSize: 20,
                transform:
                  theme.direction === 'rtl'
                    ? 'scaleX(-1) rotate(90deg)'
                    : 'rotate(90deg)',
              }}
            />
          </IconButton>
        </>
      ) : null}
      {widget ? (
        <Menu
          anchorEl={menuAnchor}
          anchorOrigin={{ horizontal: 'center', vertical: 'center' }}
          onClose={() => setMenuAnchor(null)}
          open={Boolean(menuAnchor)}
          transformOrigin={{ horizontal: 'center', vertical: 'top' }}
        >
          <MenuItem onClick={openApp}>
            <ListItemIcon>
              <OpenInNewRoundedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>
              {t('group:widgets.open_app', {
                defaultValue: 'Open {{name}}',
                name: widgetEntry()?.name ?? label,
              })}
            </ListItemText>
          </MenuItem>
          <MenuItem onClick={reload}>
            <ListItemIcon>
              <RefreshRoundedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>
              {t('group:widgets.reload', { defaultValue: 'Reload' })}
            </ListItemText>
          </MenuItem>
          {widgetsScreenOn ? (
            <MenuItem onClick={moveToWidgetsScreen}>
              <ListItemIcon>
                <WidgetsRoundedIcon fontSize="small" />
              </ListItemIcon>
              <ListItemText>
                {t('group:widgets.move_to_widgets_screen', {
                  defaultValue: 'Move to the widgets screen',
                })}
              </ListItemText>
            </MenuItem>
          ) : null}
          <MenuItem onClick={remove}>
            <ListItemIcon>
              <DeleteOutlineRoundedIcon fontSize="small" />
            </ListItemIcon>
            <ListItemText>
              {t('group:widgets.remove', { defaultValue: 'Remove' })}
            </ListItemText>
          </MenuItem>
        </Menu>
      ) : null}
    </Box>
  );
};
