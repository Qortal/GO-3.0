import { Box, Typography, useTheme } from '@mui/material';
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { usePageVisible } from '../../../hooks/usePageVisible';
import { useParkedAtomValue } from '../../../hooks/useParkedAtomValue';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../../utils/events';
import { AppThumbnailAvatar } from '../../Apps/AppThumbnailAvatar';
import { GoWidgetFrame } from '../../Mobile/widgets/GoWidgetFrame';
import {
  WIDGET_WARM_UP_IDLE_MS,
  WIDGET_WARM_UP_MS,
  type SavedGoWidget,
} from '../../Mobile/widgets/goWidgets';
import { dashboardPanelSx } from '../dashboardPanelEffects';
import {
  type GoHomeWidgetWindow as GoHomeWidgetWindowEntry,
  type GoHomeWindowId,
  applyGoHomeWidgetAskedSize,
  homeWidgetWindowId,
  updateGoHomeArrangement,
  useGoHomeArrangementPart,
} from './goHomeArrangement';
import { goHomeEditingAtom } from './goHomeEditing';

/**
 * A widget in a window of Home's own (GO), among Home's other windows: the
 * widget's Q-App in its frame (GoWidgetFrame), as on the widgets screen.
 *
 * It loads once its window first comes into view, no sooner than a few
 * seconds after GO starts (then in idle time), and stays loaded while Home
 * is kept. The widget is told it can be seen (GO_WIDGET_VISIBILITY) only
 * while Home is showing, GO is in the foreground, its window is on screen
 * and Home isn't being edited; it may ask for things on screen only then
 * too. It sizes its window (GO_WIDGET_SET_SIZE) until the user does.
 */
const RELOAD_EVENT = 'goHomeWidgetWindowReload';
const RADIUS_PX = 16;

/** Loads a widget window's widget again (its menu in Edit Home). */
export const reloadGoHomeWidgetWindow = (id: GoHomeWindowId) =>
  executeEvent(RELOAD_EVENT, { id });

type Props = {
  address: string | null | undefined;
  widget: GoHomeWidgetWindowEntry;
};

export const GoHomeWidgetWindow = memo(({ address, widget }: Props) => {
  const theme = useTheme();
  const id = homeWidgetWindowId(widget);
  const rootRef = useRef<HTMLDivElement | null>(null);
  const pageVisible = usePageVisible();
  const editing = useParkedAtomValue(goHomeEditingAtom);
  const [inView, setInView] = useState(false);
  const [ready, setReady] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [sizePx, setSizePx] = useState({ width: 0, height: 0 });

  // Read when a request comes in (widgetRequests): Home showing (its
  // effects run only then), GO in front, the window on screen, no editing.
  const shownRef = useRef(false);
  const inViewRef = useRef(false);
  inViewRef.current = inView;
  const editingRef = useRef(editing);
  editingRef.current = editing;
  useEffect(() => {
    shownRef.current = true;
    return () => {
      shownRef.current = false;
    };
  }, []);
  const isOnScreen = useCallback(
    () =>
      shownRef.current &&
      !document.hidden &&
      inViewRef.current &&
      !editingRef.current,
    []
  );

  // On screen or not. Hidden with Home it measures nothing: left as it was
  // (the observer stops with Home's effects, and starts again on return).
  useEffect(() => {
    const element = rootRef.current;
    if (!element) return;
    if (typeof IntersectionObserver === 'undefined') {
      setInView(true);
      return;
    }
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry || entry.boundingClientRect.width === 0) return;
      setInView(entry.isIntersecting);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Its size, for GO_WIDGET_INFO; it changes only when the window does.
  useEffect(() => {
    const element = rootRef.current;
    if (!element || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(() => {
      const width = element.clientWidth;
      const height = element.clientHeight;
      if (width <= 0 || height <= 0) return;
      setSizePx((current) =>
        Math.abs(current.width - width) < 1 &&
        Math.abs(current.height - height) < 1
          ? current
          : { width, height }
      );
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Loaded when first in view, not while GO is still starting.
  useEffect(() => {
    if (ready || !inView || !pageVisible) return;
    let idle: number | null = null;
    const timer = window.setTimeout(
      () => {
        const mount = () => setReady(true);
        if (typeof window.requestIdleCallback === 'function') {
          idle = window.requestIdleCallback(mount, {
            timeout: WIDGET_WARM_UP_IDLE_MS,
          });
        } else {
          mount();
        }
      },
      Math.max(0, WIDGET_WARM_UP_MS - performance.now())
    );
    return () => {
      window.clearTimeout(timer);
      if (idle !== null) window.cancelIdleCallback?.(idle);
    };
  }, [ready, inView, pageVisible]);

  const reload = useCallback(() => {
    setLoaded(false);
    setReloadKey((key) => key + 1);
  }, []);
  useEffect(() => {
    const onReload = (event: CustomEvent<{ id: string }>) => {
      if (event.detail?.id === id) reload();
    };
    subscribeToEvent(RELOAD_EVENT, onReload);
    return () => unsubscribeFromEvent(RELOAD_EVENT, onReload);
  }, [id, reload]);

  const onLoaded = useCallback(() => setLoaded(true), []);
  const onAskSize = useCallback(
    (_key: string, asked: { w: number | null; h: number }) =>
      updateGoHomeArrangement(address, (arrangement) =>
        applyGoHomeWidgetAskedSize(arrangement, id, asked)
      ),
    [address, id]
  );

  const frameWidget = useMemo<SavedGoWidget>(
    () => ({
      name: widget.name,
      identifier: widget.identifier,
      ...(widget.title ? { title: widget.title } : {}),
      x: 0,
      y: 0,
      w: widget.w,
      h: widget.h,
      sizedBy: widget.sizedBy,
    }),
    [
      widget.name,
      widget.identifier,
      widget.title,
      widget.w,
      widget.h,
      widget.sizedBy,
    ]
  );

  return (
    <Box
      ref={rootRef}
      aria-label={widget.title ?? widget.name}
      role="group"
      sx={{
        ...dashboardPanelSx(theme, 'base'),
        borderRadius: `${RADIUS_PX}px`,
        height: '100%',
        minHeight: 0,
        overflow: 'hidden',
        padding: 0,
      }}
    >
      {/* The panel style makes its direct children position: relative;
          the frame and its placeholder sit in this one full-size box. */}
      <Box sx={{ height: '100%', position: 'relative', width: '100%' }}>
        <Box
          sx={{
            borderRadius: `${RADIUS_PX}px`,
            inset: 0,
            overflow: 'hidden',
            position: 'absolute',
          }}
        >
          {ready ? (
            <GoWidgetFrame
              widget={frameWidget}
              visible={inView && pageVisible && !editing}
              isOnScreen={isOnScreen}
              sizePx={sizePx}
              onAskSize={onAskSize}
              interactive={!editing}
              reloadKey={reloadKey}
              onLoaded={onLoaded}
              onReload={reload}
            />
          ) : null}
          <Box
            aria-hidden
            sx={{
              alignItems: 'center',
              display: 'flex',
              flexDirection: 'column',
              gap: 0.75,
              inset: 0,
              justifyContent: 'center',
              opacity: ready && loaded ? 0 : 1,
              pointerEvents: 'none',
              position: 'absolute',
              transition: 'opacity 220ms ease',
            }}
          >
            <AppThumbnailAvatar
              appName={widget.name}
              fallbackSize={18}
              sx={{ height: 30, width: 30 }}
            />
            {widget.h > 2 ? (
              <Typography
                noWrap
                sx={{
                  color: 'text.secondary',
                  fontSize: '0.72rem',
                  fontWeight: 600,
                  maxWidth: '90%',
                }}
              >
                {widget.title ?? widget.name}
              </Typography>
            ) : null}
          </Box>
        </Box>
      </Box>
    </Box>
  );
});
GoHomeWidgetWindow.displayName = 'GoHomeWidgetWindow';

const widgetEntryKey = (entry: GoHomeWidgetWindowEntry | null) =>
  JSON.stringify(entry);

/**
 * The widget window `id` of the account, as its arrangement has it now
 * (nothing once it is gone): only this re-renders when its size changes.
 */
export const GoHomeWidgetWindowSlot = ({
  address,
  id,
}: {
  address: string | null | undefined;
  id: GoHomeWindowId;
}) => {
  const widget = useGoHomeArrangementPart(
    address,
    (arrangement) =>
      arrangement.widgetWindows.find(
        (entry) => homeWidgetWindowId(entry) === id
      ) ?? null,
    widgetEntryKey
  );
  return widget ? (
    <GoHomeWidgetWindow address={address} widget={widget} />
  ) : null;
};
