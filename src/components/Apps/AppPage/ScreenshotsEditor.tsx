import { useRef, useState } from 'react';
import {
  alpha,
  Box,
  Button,
  CircularProgress,
  IconButton,
  TextField,
  Typography,
  useTheme,
} from '@mui/material';
import AddPhotoAlternateRoundedIcon from '@mui/icons-material/AddPhotoAlternateRounded';
import ChevronLeftRoundedIcon from '@mui/icons-material/ChevronLeftRounded';
import ChevronRightRoundedIcon from '@mui/icons-material/ChevronRightRounded';
import CropRoundedIcon from '@mui/icons-material/CropRounded';
import DeleteOutlineRoundedIcon from '@mui/icons-material/DeleteOutlineRounded';
import { useTranslation } from 'react-i18next';
import { SHOT_LIMITS } from './appPageData';
import {
  CropArea,
  encodeScreenshot,
  MAX_IMAGE_FILE_BYTES,
} from './screenshotImage';
import { ScreenshotCropDialog } from './ScreenshotCropDialog';
import { accentButtonSx } from '../publishStyles';

/** A screenshot being edited: one already on QDN, or a new picture. */
export interface ShotDraft {
  id: string;
  /** Shown in the editor: the QDN image or an object URL. */
  url: string;
  caption: string;
  width?: number;
  height?: number;
  /**
   * The picture itself, encoded as WebP: a new one, or one just published
   * from here. Without it, the picture is read back from QDN.
   */
  blob?: Blob;
  /** Read back from QDN: the signature of the screenshots it comes from. */
  readFrom?: string;
  /** A new picture as it was picked, and the part of it that is used. */
  original?: Blob;
  crop?: CropArea | null;
}

const newShotId = () =>
  `file-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

/**
 * Picks, crops, orders and captions an app page's screenshots. A phone's own
 * are tall: they show whole here, and on the page.
 */
export const ScreenshotsEditor = ({
  shots,
  onChange,
  onError,
}: {
  shots: ShotDraft[];
  onChange: (shots: ShotDraft[]) => void;
  onError: (message: string) => void;
}) => {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const inputRef = useRef<HTMLInputElement>(null);
  // What the list holds when pictures are ready, not when they were picked.
  const shotsRef = useRef(shots);
  shotsRef.current = shots;
  const [adding, setAdding] = useState(false);
  const [cropping, setCropping] = useState<ShotDraft | null>(null);
  const slots = SHOT_LIMITS.count - shots.length;

  const addFiles = async (files: File[]) => {
    if (!files.length || adding) return;
    // A new pick starts without the last pick's error.
    onError('');
    setAdding(true);
    const added: ShotDraft[] = [];
    // One after the other: a phone's memory holds few full-size pictures.
    for (const file of files.slice(0, slots)) {
      const refuse = (key: string) =>
        onError(
          t(key, { name: file.name, postProcess: 'capitalizeFirstChar' })
        );
      if (!/^image\/(png|jpeg|webp)$/.test(file.type)) {
        refuse('core:app_page.screenshots.not_an_image');
        continue;
      }
      if (file.size > MAX_IMAGE_FILE_BYTES) {
        refuse('core:app_page.screenshots.too_big');
        continue;
      }
      try {
        const encoded = await encodeScreenshot(file);
        added.push({
          id: newShotId(),
          url: URL.createObjectURL(encoded.blob),
          blob: encoded.blob,
          caption: '',
          width: encoded.width,
          height: encoded.height,
          original: file,
        });
      } catch {
        refuse('core:app_page.screenshots.not_an_image');
      }
    }
    setAdding(false);
    if (added.length)
      onChange([...shotsRef.current, ...added].slice(0, SHOT_LIMITS.count));
  };

  const move = (index: number, delta: number) => {
    const target = index + delta;
    if (target < 0 || target >= shots.length) return;
    const next = [...shots];
    [next[index], next[target]] = [next[target], next[index]];
    onChange(next);
  };

  /** A cropped picture is a new one, in the same place. */
  const applyCrop = async (shot: ShotDraft, crop: CropArea | null) => {
    const encoded = await encodeScreenshot(shot.original || shot.blob, {
      crop,
    });
    onChange(
      shotsRef.current.map((item) =>
        item.id === shot.id
          ? {
              id: newShotId(),
              url: URL.createObjectURL(encoded.blob),
              blob: encoded.blob,
              caption: item.caption,
              width: encoded.width,
              height: encoded.height,
              original: shot.original || shot.blob,
              crop,
            }
          : item
      )
    );
    setCropping(null);
  };

  return (
    <Box>
      <Box
        sx={{
          display: 'grid',
          gap: 1.25,
          gridTemplateColumns: 'repeat(auto-fill, minmax(148px, 1fr))',
        }}
      >
        {shots.map((shot, index) => (
          <Box
            key={shot.id}
            sx={{
              border: `1px solid ${alpha(theme.palette.text.primary, 0.12)}`,
              borderRadius: '12px',
              minWidth: 0,
              overflow: 'hidden',
            }}
          >
            <Box
              sx={{
                backgroundColor: alpha(theme.palette.text.primary, 0.05),
                height: 168,
                position: 'relative',
              }}
            >
              <img
                alt={
                  shot.caption ||
                  t('core:app_page.screenshots.alt_editor', {
                    index: index + 1,
                    postProcess: 'capitalizeFirstChar',
                  })
                }
                src={shot.url}
                style={{
                  display: 'block',
                  height: '100%',
                  objectFit: 'contain',
                  width: '100%',
                }}
              />
              <Typography
                sx={{
                  backgroundColor: alpha(
                    theme.palette.background.default,
                    0.82
                  ),
                  borderRadius: '8px',
                  fontSize: '11px',
                  fontWeight: 700,
                  insetInlineStart: 6,
                  position: 'absolute',
                  px: 0.75,
                  top: 6,
                }}
              >
                {index + 1}
              </Typography>
            </Box>
            <TextField
              fullWidth
              inputProps={{
                'aria-label': t('core:app_page.screenshots.caption', {
                  postProcess: 'capitalizeFirstChar',
                }),
                maxLength: SHOT_LIMITS.caption,
              }}
              onChange={(event) =>
                onChange(
                  shots.map((item) =>
                    item.id === shot.id
                      ? {
                          ...item,
                          caption: event.target.value.slice(
                            0,
                            SHOT_LIMITS.caption
                          ),
                        }
                      : item
                  )
                )
              }
              placeholder={t('core:app_page.screenshots.caption_placeholder', {
                postProcess: 'capitalizeFirstChar',
              })}
              size="small"
              sx={{
                // No frame at rest, the usual focused outline when typing.
                '& .MuiOutlinedInput-root:not(.Mui-focused) .MuiOutlinedInput-notchedOutline':
                  { borderColor: 'transparent' },
                '& input': { fontSize: '13px' },
              }}
              value={shot.caption}
            />
            <Box
              sx={{
                borderTop: `1px solid ${alpha(theme.palette.text.primary, 0.08)}`,
                display: 'flex',
                justifyContent: 'space-around',
              }}
            >
              {[
                {
                  label: t('core:app_page.screenshots.move_earlier', {
                    postProcess: 'capitalizeFirstChar',
                  }),
                  icon: <ChevronLeftRoundedIcon fontSize="small" />,
                  onClick: () => move(index, -1),
                  disabled: index === 0,
                },
                {
                  label: t('core:app_page.screenshots.move_later', {
                    postProcess: 'capitalizeFirstChar',
                  }),
                  icon: <ChevronRightRoundedIcon fontSize="small" />,
                  onClick: () => move(index, 1),
                  disabled: index === shots.length - 1,
                },
                {
                  label: t('core:app_page.screenshots.crop', {
                    postProcess: 'capitalizeFirstChar',
                  }),
                  icon: <CropRoundedIcon fontSize="small" />,
                  onClick: () => {
                    onError('');
                    setCropping(shot);
                  },
                  // One read back from QDN stays the picture it is there.
                  disabled: !shot.blob,
                },
                {
                  label: t('core:action.remove', {
                    postProcess: 'capitalizeFirstChar',
                  }),
                  icon: <DeleteOutlineRoundedIcon fontSize="small" />,
                  onClick: () => {
                    onError('');
                    onChange(shots.filter((item) => item.id !== shot.id));
                  },
                  disabled: false,
                },
              ].map((action) => (
                <IconButton
                  aria-label={action.label}
                  disabled={action.disabled}
                  key={action.label}
                  onClick={action.onClick}
                  sx={{ height: 40, width: 36 }}
                >
                  {action.icon}
                </IconButton>
              ))}
            </Box>
          </Box>
        ))}
      </Box>

      <Box
        sx={{
          alignItems: 'center',
          display: 'flex',
          flexWrap: 'wrap',
          gap: 1,
          mt: shots.length ? 1.5 : 0,
        }}
      >
        <Button
          disabled={slots <= 0 || adding}
          onClick={() => inputRef.current?.click()}
          startIcon={
            adding ? (
              <CircularProgress color="inherit" size={16} />
            ) : (
              <AddPhotoAlternateRoundedIcon />
            )
          }
          sx={{
            ...accentButtonSx,
            borderRadius: '12px',
            fontWeight: 600,
            minHeight: 44,
            textTransform: 'none',
          }}
          variant="outlined"
        >
          {t('core:app_page.screenshots.choose', {
            postProcess: 'capitalizeFirstChar',
          })}
        </Button>
        <input
          accept="image/png,image/jpeg,image/webp"
          hidden
          multiple
          onChange={(event) => {
            void addFiles(Array.from(event.target.files || []));
            event.target.value = '';
          }}
          ref={inputRef}
          type="file"
        />
        <Typography sx={{ color: 'text.secondary', fontSize: '12.5px' }}>
          {t('core:app_page.screenshots.limit_hint', {
            done: shots.length,
            limit: SHOT_LIMITS.count,
          })}
        </Typography>
      </Box>

      <ScreenshotCropDialog
        crop={cropping?.crop ?? null}
        onApply={(crop) => applyCrop(cropping, crop)}
        onClose={() => setCropping(null)}
        picture={cropping ? cropping.original || cropping.blob : null}
      />
    </Box>
  );
};
