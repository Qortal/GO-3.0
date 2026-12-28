import { useRef } from 'react';
import { useTheme } from '@mui/material';
import CodeRoundedIcon from '@mui/icons-material/CodeRounded';
import { useTranslation } from 'react-i18next';
import { TopBarIconButton } from '../appsTopBar/TopBarIconButton';
import { DEV_ZIP_ACCEPT } from './devModeApp';
import { useDevZipOpener } from './useDevZipOpener';

/**
 * Dev Mode's button in the Apps window's top bar: picks a Q-App .zip from
 * the phone and opens it in a tab.
 */
export function DevModeButton() {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const { openZip } = useDevZipOpener();

  return (
    <>
      <TopBarIconButton
        icon={CodeRoundedIcon}
        label={t('core:go_dev_mode.title', {
          postProcess: 'capitalizeFirstChar',
        })}
        onClick={() => inputRef.current?.click()}
        tone={theme.palette.success.main}
      />
      <input
        ref={inputRef}
        accept={DEV_ZIP_ACCEPT}
        data-testid="dev-mode-zip-input"
        hidden
        type="file"
        onChange={(event) => {
          const file = event.target.files?.[0];
          // The same zip can be picked again (after it changed on the phone).
          event.currentTarget.value = '';
          if (file) void openZip(file);
        }}
      />
    </>
  );
}
