import { useRef, useState } from 'react';
import { alpha, Box, Button, Typography, useTheme } from '@mui/material';
import FolderZipRoundedIcon from '@mui/icons-material/FolderZipRounded';
import PlayArrowRoundedIcon from '@mui/icons-material/PlayArrowRounded';
import { useTranslation } from 'react-i18next';
import { formatBytes } from '../../utils/numberFunctions';
import { DEV_ZIP_ACCEPT } from '../Mobile/devMode/devModeApp';
import {
  PublishSource,
  publishFileProblem,
  PublishSourceProblem,
  sourceFromFile,
} from './publishSource';
import { accentButtonSx } from './publishStyles';

const ERROR_KEYS: Record<PublishSourceProblem, string> = {
  too_large: 'core:message.error.file_too_large',
  not_zip: 'core:publish_source.not_zip',
  unreadable: 'core:publish_source.read_error',
};

interface PublishSourcePickerProps {
  source: PublishSource | null;
  onChange: (source: PublishSource) => void;
  /** Bytes. */
  maxSize: number;
  onError: (message: string) => void;
  /** Opens the chosen zip on this phone, where that can be done. */
  onTryOut?: (file: File) => void;
  disabled?: boolean;
  /** Marked, after a publish was tried without a zip. */
  missing?: boolean;
}

/**
 * Picks the zip to publish from the phone's files, and shows which one it is
 * and how big. A file that is no zip, or too large, is refused in words, and
 * the one chosen before stays.
 */
export const PublishSourcePicker = ({
  source,
  onChange,
  maxSize,
  onError,
  onTryOut,
  disabled = false,
  missing = false,
}: PublishSourcePickerProps) => {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const inputRef = useRef<HTMLInputElement>(null);
  const pickRef = useRef(0);
  const [checking, setChecking] = useState(false);

  const accept = async (file: File | undefined) => {
    if (!file) return;
    // Another file picked while this one is looked at wins.
    const pick = ++pickRef.current;
    setChecking(true);
    const problem = await publishFileProblem(file, maxSize);
    if (pick !== pickRef.current) return;
    setChecking(false);
    if (!problem) {
      onChange(sourceFromFile(file));
      return;
    }
    onError(
      t(ERROR_KEYS[problem], {
        filename: file.name,
        name: file.name,
        size: Math.round(maxSize / (1024 * 1024)),
        postProcess: 'capitalizeFirstChar',
      })
    );
  };

  const buttonSx = {
    borderRadius: '12px',
    fontWeight: 600,
    minHeight: 44,
    px: 2,
    textTransform: 'none',
  };

  return (
    <Box
      sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, minWidth: 0 }}
    >
      {source && (
        <Box
          sx={{
            alignItems: 'center',
            backgroundColor: alpha(theme.palette.success.main, 0.08),
            border: `1px solid ${alpha(theme.palette.success.main, 0.3)}`,
            borderRadius: '12px',
            display: 'flex',
            gap: 1.25,
            px: 1.5,
            py: 1,
          }}
        >
          <FolderZipRoundedIcon sx={{ color: theme.palette.success.main }} />
          <Box sx={{ minWidth: 0 }}>
            <Typography
              sx={{
                fontSize: '14px',
                fontWeight: 600,
                overflowWrap: 'anywhere',
              }}
            >
              {source.name}
            </Typography>
            <Typography sx={{ color: 'text.secondary', fontSize: '13px' }}>
              {formatBytes(source.file.size, 1)}
            </Typography>
          </Box>
        </Box>
      )}
      <Box sx={{ display: 'flex', flexWrap: 'wrap', gap: 1 }}>
        <Button
          color={missing && !source ? 'error' : 'primary'}
          disabled={disabled || checking}
          onClick={() => inputRef.current?.click()}
          startIcon={<FolderZipRoundedIcon />}
          sx={
            missing && !source ? buttonSx : { ...buttonSx, ...accentButtonSx }
          }
          variant="outlined"
        >
          {source
            ? t('core:action.change_file', {
                postProcess: 'capitalizeFirstChar',
              })
            : t('core:action.choose_file', {
                postProcess: 'capitalizeFirstChar',
              })}
        </Button>
        {source && onTryOut && (
          <Button
            onClick={() => onTryOut(source.file)}
            startIcon={<PlayArrowRoundedIcon />}
            sx={{ ...buttonSx, ...accentButtonSx }}
            variant="text"
          >
            {t('core:publish_source.try_out', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Button>
        )}
      </Box>
      {source && onTryOut && (
        <Typography sx={{ color: 'text.secondary', fontSize: '12.5px' }}>
          {t('core:publish_source.try_out_hint', {
            postProcess: 'capitalizeFirstChar',
          })}
        </Typography>
      )}
      <input
        accept={DEV_ZIP_ACCEPT}
        hidden
        onChange={(event) => {
          void accept(event.target.files?.[0]);
          event.target.value = '';
        }}
        ref={inputRef}
        type="file"
      />
    </Box>
  );
};
