import { useState } from 'react';
import { Box, ButtonBase } from '@mui/material';
import LockRoundedIcon from '@mui/icons-material/LockRounded';
import { useTranslation } from 'react-i18next';
import { AppCircle, AppCircleContainer, AppCircleLabel } from '../Apps-styles';
import { AppsPrivate } from '../AppsPrivate';

interface PrivateTabProps {
  myName: string;
  myAddress: string;
}

export const PrivateTab = ({ myName, myAddress }: PrivateTabProps) => {
  const { t } = useTranslation(['core']);
  const [open, setOpen] = useState(false);
  return (
    <Box
      sx={{ display: 'flex', justifyContent: 'flex-start', padding: '24px 0' }}
    >
      <ButtonBase onClick={() => setOpen(true)} sx={{ width: '80px' }}>
        <AppCircleContainer sx={{ gap: '10px' }}>
          <AppCircle>
            <LockRoundedIcon />
          </AppCircle>
          <AppCircleLabel>
            {t('core:private_apps.title', {
              postProcess: 'capitalizeFirstChar',
            })}
          </AppCircleLabel>
        </AppCircleContainer>
      </ButtonBase>
      <AppsPrivate
        myAddress={myAddress}
        myName={myName}
        onClose={() => setOpen(false)}
        open={open}
      />
    </Box>
  );
};
