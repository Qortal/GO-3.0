import { Box, Button, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import type { FilteredPage } from './usePageFilter';

type PageFilterEmptyProps = {
  /** How many apps on the other page match. */
  elsewhere?: number;
  other?: FilteredPage;
  onShowElsewhere?: () => void;
};

/** No app here: says so, and leads to the other page when that has some. */
export function PageFilterEmpty({
  elsewhere = 0,
  other,
  onShowElsewhere,
}: PageFilterEmptyProps) {
  const { t } = useTranslation(['core']);
  return (
    <Box
      sx={{
        alignItems: 'center',
        alignSelf: 'stretch',
        display: 'flex',
        flexDirection: 'column',
        gap: 2,
        padding: '40px 16px',
      }}
    >
      <Typography role="status" sx={{ color: 'text.secondary' }}>
        {t('core:message.generic.no_results', {
          postProcess: 'capitalizeFirstChar',
        })}
      </Typography>
      {elsewhere > 0 && onShowElsewhere ? (
        <Button
          onClick={onShowElsewhere}
          sx={{ borderRadius: 999, px: 2.5, textTransform: 'none' }}
          variant="outlined"
        >
          {t(
            other === 'official'
              ? 'core:search.in_official'
              : 'core:search.in_community',
            { amount: elsewhere, postProcess: 'capitalizeFirstChar' }
          )}
        </Button>
      ) : null}
    </Box>
  );
}
