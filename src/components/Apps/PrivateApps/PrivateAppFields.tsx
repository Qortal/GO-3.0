import { type ReactNode, useEffect, useId, useRef, useState } from 'react';
import {
  Box,
  ButtonBase,
  CircularProgress,
  MenuItem,
  TextField,
  Typography,
  useTheme,
} from '@mui/material';
import { alpha } from '@mui/material/styles';
import FolderZipOutlinedIcon from '@mui/icons-material/FolderZipOutlined';
import { useTranslation } from 'react-i18next';
import ImageUploader from '../../../common/ImageUploader';
import { formatSize } from '../../../lib/explorer/format';
import { BACK_PRIORITY, useAndroidBack } from '../../../utils/androidBack';
import { fileToBase64 } from '../../../utils/fileReading';
import {
  DEV_ZIP_ACCEPT,
  looksLikeZipBase64,
} from '../../Mobile/devMode/devModeApp';
import {
  PRIVATE_APP_MAX_ZIP_BYTES,
  PRIVATE_APP_MAX_ZIP_MB,
} from '../privateAppPublish';
import {
  FieldError,
  PrivateAppLogo,
  fieldSx,
  SecondaryButton,
  accentText,
} from './PrivateAppsParts';

const capital = { postProcess: 'capitalizeFirstChar' };

/** ImageUploader takes no larger GIF: it does not make them smaller. */
const LOGO_MAX_GIF_KB = 500;

/** Where a form's first missing part is, to bring it on screen. */
export const MISSING_ATTR = 'data-missing';

type PickFieldProps = {
  disabled?: boolean;
  error?: string;
  helperText?: ReactNode;
  label: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  value: string;
};

/** One of a few: a name, or a group. Android Back closes its list first. */
export const PickField = ({
  disabled,
  error,
  helperText,
  label,
  onChange,
  options,
  value,
}: PickFieldProps) => {
  const id = useId();
  const [open, setOpen] = useState(false);
  useAndroidBack(
    () => {
      setOpen(false);
      return true;
    },
    { enabled: open, priority: BACK_PRIORITY.dialog }
  );
  return (
    <TextField
      disabled={disabled}
      error={!!error}
      fullWidth
      helperText={error || helperText}
      id={id}
      label={label}
      onChange={(event) => onChange(event.target.value)}
      select
      slotProps={{
        select: {
          MenuProps: { slotProps: { paper: { sx: { maxHeight: '60vh' } } } },
          onClose: () => setOpen(false),
          onOpen: () => setOpen(true),
          open,
        },
      }}
      sx={fieldSx}
      value={value}
      {...{ [MISSING_ATTR]: error ? '' : undefined }}
    >
      {options.map((option) => (
        <MenuItem
          key={option.value}
          sx={{
            minHeight: 48,
            overflowWrap: 'anywhere',
            whiteSpace: 'normal',
          }}
          value={option.value}
        >
          {option.label}
        </MenuItem>
      ))}
    </TextField>
  );
};

/**
 * The app's zip, picked on the phone. A file that is too large, or no zip at
 * all, is told here, before the fee.
 */
export const ZipField = ({
  disabled,
  file,
  missing,
  onChange,
}: {
  disabled: boolean;
  file: File | null;
  /** What to say when Publish was tapped without one. */
  missing?: string;
  onChange: (file: File) => void;
}) => {
  const theme = useTheme();
  const { t, i18n } = useTranslation(['core', 'explorer']);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const [problem, setProblem] = useState('');
  const pickRef = useRef(0);

  const pick = async (picked: File) => {
    pickRef.current += 1;
    const thisPick = pickRef.current;
    if (picked.size > PRIVATE_APP_MAX_ZIP_BYTES) {
      setProblem(
        t('core:message.error.file_too_large', {
          filename: picked.name,
          size: PRIVATE_APP_MAX_ZIP_MB,
          ...capital,
        })
      );
      return;
    }
    let isZip = false;
    try {
      isZip = looksLikeZipBase64(
        String(await fileToBase64(picked.slice(0, 6)))
      );
    } catch {
      if (thisPick !== pickRef.current) return;
      setProblem(t('core:go_dev_mode.error_unreadable', capital));
      return;
    }
    if (thisPick !== pickRef.current) return;
    if (!isZip) {
      setProblem(t('core:go_dev_mode.error_not_zip', capital));
      return;
    }
    setProblem('');
    onChange(picked);
  };

  const error = problem || (file ? '' : missing);
  return (
    <Box {...{ [MISSING_ATTR]: error ? '' : undefined }}>
      {file ? (
        <Box
          sx={{
            backgroundColor: alpha(theme.palette.primary.main, 0.08),
            border: `1px solid ${alpha(theme.palette.primary.main, 0.35)}`,
            borderRadius: '14px',
            p: 1.5,
          }}
        >
          <Box sx={{ alignItems: 'center', display: 'flex', gap: 1.25 }}>
            <FolderZipOutlinedIcon sx={{ color: accentText }} />
            <Box sx={{ minWidth: 0 }}>
              <Typography
                sx={{
                  fontSize: '0.92rem',
                  fontWeight: 600,
                  lineHeight: 1.35,
                  overflowWrap: 'anywhere',
                }}
              >
                {file.name}
              </Typography>
              <Typography sx={{ color: 'text.secondary', fontSize: '0.8rem' }}>
                {formatSize(file.size, i18n.language, t)}
              </Typography>
            </Box>
          </Box>
          <SecondaryButton
            disabled={disabled}
            fullWidth
            onClick={() => inputRef.current?.click()}
            sx={{ mt: 1.25 }}
          >
            {t('core:action.change_file', capital)}
          </SecondaryButton>
        </Box>
      ) : (
        <ButtonBase
          disabled={disabled}
          onClick={() => inputRef.current?.click()}
          sx={{
            backgroundColor: alpha(theme.palette.primary.main, 0.06),
            border: `1.5px dashed ${
              error
                ? theme.palette.error.main
                : alpha(theme.palette.primary.main, 0.6)
            }`,
            borderRadius: '14px',
            flexDirection: 'column',
            gap: 0.75,
            px: 2,
            py: 2.25,
            textAlign: 'center',
            width: '100%',
          }}
        >
          <FolderZipOutlinedIcon sx={{ color: accentText, fontSize: 32 }} />
          <Typography component="span" sx={{ fontWeight: 700 }}>
            {t('core:private_publish.choose_zip', capital)}
          </Typography>
          <Typography
            component="span"
            sx={{
              color: 'text.secondary',
              fontSize: '0.82rem',
              lineHeight: 1.45,
            }}
          >
            {t('core:private_publish.zip_hint', {
              size: PRIVATE_APP_MAX_ZIP_MB,
              ...capital,
            })}
          </Typography>
        </ButtonBase>
      )}
      <input
        accept={DEV_ZIP_ACCEPT}
        aria-label={t('core:private_publish.choose_zip', capital)}
        data-testid="private-app-zip-input"
        hidden
        onChange={(event) => {
          const picked = event.target.files?.[0];
          // The same zip can be picked again, after it was built anew.
          event.currentTarget.value = '';
          if (picked) void pick(picked);
        }}
        ref={inputRef}
        type="file"
      />
      {error ? <FieldError>{error}</FieldError> : null}
    </Box>
  );
};

/** The logo, with what it looks like now. */
export const LogoField = ({
  current,
  disabled,
  file,
  isBusy,
  missing,
  note,
  onBusy,
  onChange,
}: {
  /** The published version's logo: base64, as it stands in the app. */
  current?: string | null;
  disabled: boolean;
  file: File | null;
  /** A picked picture is still made smaller: it is not in `file` yet. */
  isBusy: boolean;
  missing?: string;
  /** Where the logo shown comes from, when it was not picked here. */
  note?: string;
  onBusy: (isBusy: boolean) => void;
  onChange: (file: File) => void;
}) => {
  const { t } = useTranslation(['core']);
  const [preview, setPreview] = useState<string | null>(null);
  const [isTooLarge, setIsTooLarge] = useState(false);
  useEffect(() => {
    if (!file || typeof URL.createObjectURL !== 'function') return undefined;
    const url = URL.createObjectURL(file);
    setPreview(url);
    return () => {
      setPreview(null);
      URL.revokeObjectURL(url);
    };
  }, [file]);

  const src = file
    ? preview
    : current
      ? `data:image/png;base64,${current}`
      : null;
  const error = isTooLarge
    ? t('core:private_publish.logo_too_large', {
        size: LOGO_MAX_GIF_KB,
        ...capital,
      })
    : file || current
      ? ''
      : missing;
  return (
    <Box {...{ [MISSING_ATTR]: error ? '' : undefined }}>
      <Box sx={{ alignItems: 'center', display: 'flex', gap: 1.75 }}>
        <Box
          aria-busy={isBusy}
          sx={{ display: 'flex', flexShrink: 0, position: 'relative' }}
        >
          <Box sx={{ display: 'flex', opacity: isBusy ? 0.35 : 1 }}>
            <PrivateAppLogo size={72} src={src} />
          </Box>
          {isBusy ? (
            <CircularProgress
              aria-hidden
              size={28}
              sx={{ inset: 0, m: 'auto', position: 'absolute' }}
            />
          ) : null}
        </Box>
        <Box
          sx={{
            flex: 1,
            minWidth: 0,
            // A tap goes through a disabled button to the uploader around it.
            pointerEvents: disabled || isBusy ? 'none' : undefined,
          }}
        >
          <ImageUploader
            onBusy={onBusy}
            onGifTooLarge={() => setIsTooLarge(true)}
            onPick={(picked) => {
              setIsTooLarge(false);
              onChange(picked);
            }}
          >
            <SecondaryButton disabled={disabled || isBusy} fullWidth>
              {t('core:action.choose_logo', capital)}
            </SecondaryButton>
          </ImageUploader>
          <Typography
            sx={{
              color: 'text.secondary',
              fontSize: '0.8rem',
              lineHeight: 1.4,
              mt: 0.75,
              px: 0.5,
            }}
          >
            {(!file && note) || t('core:private_publish.logo_hint', capital)}
          </Typography>
        </Box>
      </Box>
      {error ? <FieldError>{error}</FieldError> : null}
    </Box>
  );
};
