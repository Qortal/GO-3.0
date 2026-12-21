import { Box, CircularProgress, useTheme } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { ReturnIcon } from '../../../assets/Icons/ReturnIcon';
import { Spacer } from '../../../common/Spacer';
import { executeEvent } from '../../../utils/events';
import { openQortalLink } from '../../../utils/qortalLink/openQortalLink';
import {
  ComposeP,
  ShowMessageReturnButton,
} from '../../Group/Forum/Mail-styles';
import { AppInfo } from '../AppInfo';
import {
  AppButton,
  AppButtonText,
  AppInfoAppName,
  AppsBackContainer,
  AppsInfoDescription,
  AppsLibraryContainer,
  AppsWidthLimiter,
} from '../Apps-styles';
import { buildAppOpenLink } from './appPageLink';
import { useAppListing } from './useAppPage';

type LinkedApp = { name: string; service: string };

/**
 * The page of an app or website opened from a link (qortal://use-app-page/…)
 * that the library doesn't list (yet): only its name is known. Its listing is
 * asked of the node, with a spinner meanwhile, and GO's app info shows it once
 * found. When the node has no such app, or doesn't answer, Open still tries
 * the app itself (qortal://<SERVICE>/<name>).
 */
export const AppInfoFromLink = ({
  app: linked,
  myName,
}: {
  app: LinkedApp;
  myName?: string;
}) => {
  const theme = useTheme();
  const { t } = useTranslation(['core']);
  const { listing, status, reload } = useAppListing(linked);

  if (status === 'found') return <AppInfo app={listing} myName={myName} />;

  const openApp = () => {
    void openQortalLink(buildAppOpenLink(linked.service, linked.name));
  };

  return (
    <AppsLibraryContainer
      sx={{
        height: '100%',
        justifyContent: 'flex-start',
        overflow: 'auto',
      }}
    >
      <AppsBackContainer>
        <Spacer height="30px" />
        <AppsWidthLimiter
          sx={{
            alignItems: 'center',
            flexDirection: 'row',
            justifyContent: 'space-between',
          }}
        >
          <ShowMessageReturnButton
            onClick={() => executeEvent('navigateBack', {})}
            sx={{ padding: '2px' }}
          >
            <ReturnIcon />
            <ComposeP sx={{ fontSize: '18px' }}>
              {t('core:action.return', {
                postProcess: 'capitalizeFirstChar',
              })}
            </ComposeP>
          </ShowMessageReturnButton>
        </AppsWidthLimiter>
        <Spacer height="20px" />
      </AppsBackContainer>

      <Box
        sx={{
          display: 'flex',
          flexDirection: 'column',
          gap: '16px',
          maxWidth: '600px',
          pb: 4,
          width: '90%',
        }}
      >
        <AppInfoAppName sx={{ fontSize: '24px' }}>{linked.name}</AppInfoAppName>

        {status === 'loading' ? (
          <Box sx={{ display: 'flex', justifyContent: 'center', py: 4 }}>
            <CircularProgress
              aria-label={t('core:loading.generic', {
                postProcess: 'capitalizeFirstChar',
              })}
            />
          </Box>
        ) : (
          <>
            <AppsInfoDescription sx={{ fontSize: '14px', lineHeight: 1.6 }}>
              {t(
                status === 'missing'
                  ? 'core:app_detail.not_listed'
                  : 'core:app_detail.listing_failed',
                { postProcess: 'capitalizeFirstChar' }
              )}
            </AppsInfoDescription>

            <Box sx={{ display: 'flex', gap: '16px', width: '100%' }}>
              {status === 'failed' && (
                <AppButton
                  onClick={reload}
                  sx={{
                    backgroundColor: theme.palette.background.paper,
                    flex: 1,
                    height: '40px',
                  }}
                >
                  <AppButtonText>
                    {t('core:retry', { postProcess: 'capitalizeFirstChar' })}
                  </AppButtonText>
                </AppButton>
              )}
              <AppButton
                onClick={openApp}
                sx={{
                  backgroundColor: theme.palette.primary.main,
                  flex: 1,
                  height: '40px',
                }}
              >
                <AppButtonText>
                  {t('core:action.open', {
                    postProcess: 'capitalizeFirstChar',
                  })}
                </AppButtonText>
              </AppButton>
            </Box>
          </>
        )}
      </Box>
    </AppsLibraryContainer>
  );
};
