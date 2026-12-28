import { Box, Button, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { BusyLine, Notice, bigButtonSx } from './PrivateAppsParts';
import type { PublishProgress } from './usePrivateAppPublisher';

/** What went wrong or is being done, the fee, and the button. */
export const PublishFooter = ({
  disabled,
  fee,
  label,
  onPublish,
  problem,
  progress,
}: {
  disabled: boolean;
  fee: string;
  label: string;
  onPublish: () => void;
  problem: string;
  progress: PublishProgress | null;
}) => {
  const { t } = useTranslation(['core']);
  return (
    <>
      {problem ? (
        <Notice role="alert" tone="error">
          {problem}
        </Notice>
      ) : null}
      {progress?.text ? <BusyLine>{progress.text}</BusyLine> : null}
      <Box sx={{ alignItems: 'center', display: 'flex', gap: 2 }}>
        {/* Its place is kept until the node answers. */}
        <Box sx={{ flexShrink: 0, minWidth: 80 }}>
          <Typography sx={{ color: 'text.secondary', fontSize: '0.75rem' }}>
            {t('core:private_publish.fee', {
              postProcess: 'capitalizeFirstChar',
            })}
          </Typography>
          <Typography
            sx={{ fontSize: '0.92rem', fontWeight: 700, lineHeight: 1.3 }}
          >
            {fee || '…'}
          </Typography>
        </Box>
        <Button
          disabled={disabled || !!progress}
          fullWidth
          onClick={onPublish}
          sx={bigButtonSx}
          variant="contained"
        >
          {label}
        </Button>
      </Box>
    </>
  );
};
