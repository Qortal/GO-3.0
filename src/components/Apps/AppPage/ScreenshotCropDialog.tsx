import { useEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent, PointerEvent } from 'react';
import {
  Box,
  Button,
  Dialog,
  DialogActions,
  DialogTitle,
  Typography,
  useMediaQuery,
  useTheme,
} from '@mui/material';
import { useTranslation } from 'react-i18next';
import { BACK_PRIORITY, useAndroidBack } from '../../../utils/androidBack';
import { useCloseWithGoWindows } from '../../../utils/closeGoWindows';
import { SAFE_AREA_BOTTOM, SAFE_AREA_TOP } from '../../../utils/mobileSafeArea';
import type { CropArea } from './screenshotImage';
import { accentButtonSx } from '../publishStyles';

const WHOLE: CropArea = { x: 0, y: 0, width: 1, height: 1 };

/** The smallest part, as a share of the picture's width or height. */
const MIN_SHARE = 0.15;

/** Room around the picture for its corners' touch areas. */
const EDGE = 24;

const CORNERS = ['nw', 'ne', 'sw', 'se'] as const;
type Corner = (typeof CORNERS)[number];
type Grip = Corner | 'move';

const clamp = (value: number, min: number, max: number) =>
  Math.min(max, Math.max(min, value));

/** The part after a corner, or all of it, moved by a share of the picture. */
export const moveCrop = (
  from: CropArea,
  grip: Grip,
  dx: number,
  dy: number
): CropArea => {
  if (grip === 'move') {
    return {
      ...from,
      x: clamp(from.x + dx, 0, 1 - from.width),
      y: clamp(from.y + dy, 0, 1 - from.height),
    };
  }
  let left = from.x;
  let top = from.y;
  let right = from.x + from.width;
  let bottom = from.y + from.height;
  if (grip === 'nw' || grip === 'sw') {
    left = clamp(left + dx, 0, right - MIN_SHARE);
  } else {
    right = clamp(right + dx, left + MIN_SHARE, 1);
  }
  if (grip === 'nw' || grip === 'ne') {
    top = clamp(top + dy, 0, bottom - MIN_SHARE);
  } else {
    bottom = clamp(bottom + dy, top + MIN_SHARE, 1);
  }
  return { x: left, y: top, width: right - left, height: bottom - top };
};

const isWhole = (crop: CropArea) =>
  crop.x <= 0.001 &&
  crop.y <= 0.001 &&
  crop.width >= 0.998 &&
  crop.height >= 0.998;

/**
 * Cuts a picked picture down to the part to show: drag the corners, or the
 * part itself. It is cut from the picture as it was picked, so a second try
 * loses nothing. `onApply` gets null for the whole picture.
 */
export const ScreenshotCropDialog = ({
  picture,
  crop,
  onApply,
  onClose,
}: {
  /** The picture as it was picked; null while the dialog is closed. */
  picture: Blob | null;
  crop: CropArea | null;
  onApply: (crop: CropArea | null) => Promise<void>;
  onClose: () => void;
}) => {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const fullScreen = useMediaQuery(theme.breakpoints.down('md'));
  const open = !!picture;
  const url = useMemo(
    () => (picture ? URL.createObjectURL(picture) : ''),
    [picture]
  );
  useEffect(() => () => (url ? URL.revokeObjectURL(url) : undefined), [url]);
  const [area, setArea] = useState<CropArea>(WHOLE);
  const [working, setWorking] = useState(false);
  const [failed, setFailed] = useState(false);
  // The room for the picture, and the picture's own size: it shows whole.
  const [stage, setStage] = useState<HTMLElement | null>(null);
  const [room, setRoom] = useState({ width: 0, height: 0 });
  const [natural, setNatural] = useState({ width: 0, height: 0 });
  useEffect(() => {
    if (!stage) return;
    const measure = () =>
      setRoom({ width: stage.clientWidth, height: stage.clientHeight });
    measure();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(measure);
    observer.observe(stage);
    return () => observer.disconnect();
  }, [stage]);
  const scale =
    natural.width && natural.height
      ? Math.min(
          Math.max(0, room.width - 2 * EDGE) / natural.width,
          Math.max(0, room.height - 2 * EDGE) / natural.height
        )
      : 0;
  const shown = {
    width: natural.width * scale,
    height: natural.height * scale,
  };
  const dragRef = useRef<{
    grip: Grip;
    pointerId: number;
    x: number;
    y: number;
    from: CropArea;
  } | null>(null);

  // Only when it opens: the picture stays the same while it is.
  useEffect(() => {
    if (!picture) return;
    setArea(crop ?? WHOLE);
    setNatural({ width: 0, height: 0 });
    setWorking(false);
    setFailed(false);
  }, [picture]);

  const close = () => {
    if (!working) onClose();
  };
  useAndroidBack(
    () => {
      close();
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: open }
  );
  useCloseWithGoWindows(open, onClose);

  const apply = async () => {
    setWorking(true);
    setFailed(false);
    try {
      await onApply(isWhole(area) ? null : area);
    } catch {
      setFailed(true);
      setWorking(false);
    }
  };

  const grab = (grip: Grip) => ({
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      event.stopPropagation();
      event.currentTarget.setPointerCapture?.(event.pointerId);
      dragRef.current = {
        grip,
        pointerId: event.pointerId,
        x: event.clientX,
        y: event.clientY,
        from: area,
      };
    },
    onPointerMove: (event: PointerEvent<HTMLElement>) => {
      const drag = dragRef.current;
      if (!drag || drag.pointerId !== event.pointerId) return;
      if (!shown.width || !shown.height) return;
      setArea(
        moveCrop(
          drag.from,
          drag.grip,
          (event.clientX - drag.x) / shown.width,
          (event.clientY - drag.y) / shown.height
        )
      );
    },
    onPointerUp: () => {
      dragRef.current = null;
    },
    onPointerCancel: () => {
      dragRef.current = null;
    },
  });

  const nudge = (grip: Grip) => (event: KeyboardEvent) => {
    const step = {
      ArrowLeft: [-0.02, 0],
      ArrowRight: [0.02, 0],
      ArrowUp: [0, -0.02],
      ArrowDown: [0, 0.02],
    }[event.key];
    if (!step) return;
    event.preventDefault();
    setArea((value) => moveCrop(value, grip, step[0], step[1]));
  };

  const percent = (share: number) => `${share * 100}%`;
  const partStyle = {
    height: percent(area.height),
    left: percent(area.x),
    top: percent(area.y),
    width: percent(area.width),
  };

  return (
    <Dialog
      PaperProps={{
        sx: {
          backgroundImage: 'none',
          ...(fullScreen
            ? { pb: SAFE_AREA_BOTTOM, pt: SAFE_AREA_TOP }
            : { borderRadius: '18px', height: '86vh' }),
        },
      }}
      fullScreen={fullScreen}
      fullWidth
      maxWidth="sm"
      onClose={close}
      open={open}
    >
      <DialogTitle sx={{ pb: 0.5 }}>
        {t('core:app_page.screenshots.crop', {
          postProcess: 'capitalizeFirstChar',
        })}
      </DialogTitle>
      <Typography sx={{ color: 'text.secondary', fontSize: '13px', px: 3 }}>
        {t('core:app_page.screenshots.crop_hint', {
          postProcess: 'capitalizeFirstChar',
        })}
      </Typography>
      <Box
        ref={setStage}
        sx={{
          alignItems: 'center',
          display: 'flex',
          flex: 1,
          justifyContent: 'center',
          minHeight: 0,
          overflow: 'hidden',
        }}
      >
        <Box
          sx={{
            flexShrink: 0,
            position: 'relative',
            touchAction: 'none',
            userSelect: 'none',
          }}
          style={shown}
        >
          <Box sx={{ inset: 0, overflow: 'hidden', position: 'absolute' }}>
            <img
              alt=""
              draggable={false}
              onLoad={(event) =>
                setNatural({
                  width: event.currentTarget.naturalWidth,
                  height: event.currentTarget.naturalHeight,
                })
              }
              src={url || undefined}
              style={{ display: 'block', height: '100%', width: '100%' }}
            />
            <Box
              // The rest of the picture is darkened, in either theme.
              sx={{
                boxShadow: '0 0 0 4000px rgba(0, 0, 0, 0.55)',
                position: 'absolute',
              }}
              style={partStyle}
            />
          </Box>
          <Box
            {...grab('move')}
            sx={{
              cursor: 'move',
              outline: `2px solid ${theme.palette.primary.main}`,
              position: 'absolute',
              touchAction: 'none',
            }}
            style={partStyle}
          >
            {CORNERS.map((corner) => (
              <Box
                {...grab(corner)}
                aria-label={t(`core:app_page.screenshots.corner_${corner}`, {
                  postProcess: 'capitalizeFirstChar',
                })}
                component="button"
                key={corner}
                onKeyDown={nudge(corner)}
                sx={{
                  background: 'none',
                  border: 0,
                  cursor:
                    corner === 'nw' || corner === 'se'
                      ? 'nwse-resize'
                      : 'nesw-resize',
                  height: 44,
                  p: 0,
                  position: 'absolute',
                  touchAction: 'none',
                  width: 44,
                  '&::after': {
                    backgroundColor: theme.palette.primary.main,
                    border: `2px solid ${theme.palette.common.white}`,
                    borderRadius: '50%',
                    boxSizing: 'border-box',
                    content: '""',
                    height: 20,
                    left: 12,
                    position: 'absolute',
                    top: 12,
                    width: 20,
                  },
                  '&:focus-visible': {
                    borderRadius: '50%',
                    outline: `2px solid ${theme.palette.primary.main}`,
                  },
                }}
                style={{
                  [corner.includes('n') ? 'top' : 'bottom']: -22,
                  [corner.includes('w') ? 'left' : 'right']: -22,
                }}
                type="button"
              />
            ))}
          </Box>
        </Box>
      </Box>
      {failed && (
        <Typography
          role="alert"
          sx={{ color: 'error.main', fontSize: '13px', px: 3 }}
        >
          {t('core:app_page.screenshots.crop_failed', {
            postProcess: 'capitalizeFirstChar',
          })}
        </Typography>
      )}
      <DialogActions
        sx={{ flexWrap: 'wrap', gap: 1, px: 2, py: 1.5, rowGap: 1 }}
      >
        <Button
          disabled={working || isWhole(area)}
          onClick={() => setArea(WHOLE)}
          sx={{
            ...accentButtonSx,
            marginInlineEnd: 'auto',
            minHeight: 44,
            textTransform: 'none',
          }}
        >
          {t('core:app_page.screenshots.crop_whole', {
            postProcess: 'capitalizeFirstChar',
          })}
        </Button>
        <Button
          disabled={working}
          onClick={close}
          sx={{ ...accentButtonSx, minHeight: 44, textTransform: 'none' }}
        >
          {t('core:action.cancel', { postProcess: 'capitalizeFirstChar' })}
        </Button>
        <Button
          disableElevation
          disabled={working}
          onClick={() => void apply()}
          sx={{ borderRadius: '12px', minHeight: 44, textTransform: 'none' }}
          variant="contained"
        >
          {t('core:app_page.screenshots.crop_apply', {
            postProcess: 'capitalizeFirstChar',
          })}
        </Button>
      </DialogActions>
    </Dialog>
  );
};
