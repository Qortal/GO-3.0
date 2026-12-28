import { type ReactNode, useState } from 'react';
import { Box, TextField, Typography } from '@mui/material';
import { useTranslation } from 'react-i18next';
import type { PrivateAppTarget } from '../privateAppMetadata';
import type { PrivateAppPublish } from '../privateAppPublish';
import { LogoField, MISSING_ATTR, ZipField } from './PrivateAppFields';
import {
  FormCard,
  Notice,
  type NoticeTone,
  PageIntro,
  PrivateAppsPage,
  fieldSx,
  SecondaryButton,
} from './PrivateAppsParts';
import { PublishFooter } from './PublishFooter';
import type { PublishProgress, PublishResult } from './usePrivateAppPublisher';
import type { LoadStatus } from './useMyPrivateApps';
import { usePrivateAppUpdate } from './usePrivateAppUpdate';

const capital = { postProcess: 'capitalizeFirstChar' };

const ADMIN_NOTICE = {
  admin: { key: 'core:private_publish.is_admin', tone: 'success' },
  checking: { key: 'core:private_publish.checking_admin', tone: 'busy' },
  not_admin: { key: 'core:private_publish.not_admin', tone: 'error' },
  unknown: { key: 'core:private_publish.admin_unknown', tone: 'warning' },
} as const satisfies Record<string, { key: string; tone: NoticeTone }>;

const LockedRow = ({ label, value }: { label: string; value: ReactNode }) => (
  <Box sx={{ minWidth: 0 }}>
    <Typography
      component="dt"
      sx={{ color: 'text.secondary', fontSize: '0.78rem' }}
    >
      {label}
    </Typography>
    <Typography
      component="dd"
      sx={{ fontWeight: 600, m: 0, overflowWrap: 'anywhere' }}
    >
      {value}
    </Typography>
  </Box>
);

type UpdatePrivateAppProps = {
  app: PrivateAppTarget;
  fee: string;
  groupName: string;
  id: string;
  isBusy: boolean;
  labelledBy: string;
  /**
   * The list of what is published, which names the app's group and version of
   * now: nothing is published before it was read.
   */
  listStatus: LoadStatus;
  myAddress: string;
  onPublish: (
    app: PrivateAppPublish,
    groupName: string
  ) => Promise<PublishResult>;
  onRetryList: () => void;
  progress: PublishProgress | null;
  publishedAt: number | null;
  /** Brings the form's first missing part on screen. */
  showMissing: () => void;
};

/**
 * Publishes a new version of a private app: same name, group and identifier,
 * and the app name and logo it has unless they are changed here.
 */
export const UpdatePrivateApp = ({
  app,
  fee,
  groupName,
  id,
  isBusy,
  labelledBy,
  listStatus,
  myAddress,
  onPublish,
  onRetryList,
  progress,
  publishedAt,
  showMissing,
}: UpdatePrivateAppProps) => {
  const { t } = useTranslation(['core', 'group']);
  const isGroupKnown = listStatus === 'ready';
  const { adminStatus, checkAdmin, current, loadCurrent } = usePrivateAppUpdate(
    app,
    myAddress,
    publishedAt,
    isGroupKnown
  );
  const [zip, setZip] = useState<File | null>(null);
  const [logo, setLogo] = useState<File | null>(null);
  const [isLogoBusy, setIsLogoBusy] = useState(false);
  // Null until it is changed: what is loaded meanwhile fills the field.
  const [typedAppName, setTypedAppName] = useState<string | null>(null);
  const [wasTried, setWasTried] = useState(false);
  const [problem, setProblem] = useState('');

  const appNameText = typedAppName ?? current.appName;
  const appName = appNameText.trim();
  const isLocked = !!progress;
  // With both entered anew there is nothing to wait for.
  const isWaiting =
    current.status === 'loading' && !(logo && typedAppName?.trim());

  const cannotPublish =
    isBusy || isWaiting || isLogoBusy || adminStatus !== 'admin';

  const publish = async () => {
    const chosenLogo = logo ?? current.logo;
    if (cannotPublish) return;
    setWasTried(true);
    setProblem('');
    if (!zip || !chosenLogo || !appName) {
      showMissing();
      return;
    }
    const result = await onPublish(
      {
        appName,
        groupId: app.groupId,
        identifier: app.identifier,
        logo: chosenLogo,
        name: app.name,
        service: app.service,
        zip,
      },
      groupName
    );
    if (result.status === 'failed') setProblem(result.message);
  };

  const admin = ADMIN_NOTICE[adminStatus];
  // Without the group's admin rights there is nothing to fill in.
  const canUpdate = adminStatus !== 'not_admin';
  const appNameError =
    wasTried && !appName ? t('core:message.error.app_need_name', capital) : '';

  return (
    <PrivateAppsPage
      footer={
        canUpdate ? (
          <PublishFooter
            disabled={cannotPublish}
            fee={fee}
            label={t('core:developer.update', capital)}
            onPublish={() => void publish()}
            problem={problem}
            progress={progress}
          />
        ) : null
      }
      hidden={false}
      id={id}
      isTab={false}
      labelledBy={labelledBy}
    >
      <PageIntro>{t('core:private_publish.intro_update', capital)}</PageIntro>
      {listStatus === 'failed' ? (
        <Notice
          action={
            <SecondaryButton onClick={onRetryList}>
              {t('core:retry', capital)}
            </SecondaryButton>
          }
          role="alert"
          tone="error"
        >
          {t('core:private_apps.load_error', capital)}
        </Notice>
      ) : (
        <Notice
          action={
            adminStatus === 'unknown' ? (
              <SecondaryButton onClick={() => void checkAdmin()}>
                {t('core:retry', capital)}
              </SecondaryButton>
            ) : null
          }
          tone={admin.tone}
        >
          {isGroupKnown
            ? t(admin.key, { group: groupName, ...capital })
            : t('core:private_publish.loading_current', capital)}
        </Notice>
      )}
      <FormCard
        hint={
          canUpdate
            ? t('core:private_publish.identifier_locked', capital)
            : undefined
        }
        number={canUpdate ? 1 : undefined}
        title={t('core:private_publish.section_app', capital)}
      >
        <Box
          component="dl"
          sx={{ display: 'flex', flexDirection: 'column', gap: 1.25, m: 0 }}
        >
          <LockedRow label={t('core:name', capital)} value={app.name} />
          <LockedRow
            label={t('group:group.group', capital)}
            value={isGroupKnown ? groupName : '…'}
          />
          <LockedRow
            label={t('core:identifier', capital)}
            value={app.identifier}
          />
        </Box>
      </FormCard>
      {canUpdate ? (
        <>
          <FormCard
            number={2}
            title={t('core:private_publish.section_files', capital)}
          >
            <ZipField
              disabled={isLocked}
              file={zip}
              missing={
                wasTried ? t('core:private_publish.choose_zip', capital) : ''
              }
              onChange={setZip}
            />
          </FormCard>
          <FormCard
            number={3}
            title={t('core:private_publish.section_details', capital)}
          >
            {isWaiting && isGroupKnown ? (
              <Notice tone="busy">
                {t('core:private_publish.loading_current', capital)}
              </Notice>
            ) : null}
            {current.status === 'failed' ? (
              <Notice
                action={
                  <SecondaryButton
                    disabled={isLocked}
                    onClick={() => void loadCurrent()}
                  >
                    {t('core:retry', capital)}
                  </SecondaryButton>
                }
                tone="warning"
              >
                {t('core:private_publish.current_unavailable', capital)}
              </Notice>
            ) : null}
            <TextField
              disabled={isLocked}
              error={!!appNameError}
              fullWidth
              helperText={
                appNameError || t('core:private_publish.app_name_hint', capital)
              }
              label={t('core:app_name', capital)}
              onChange={(event) => setTypedAppName(event.target.value)}
              slotProps={{
                htmlInput: { autoComplete: 'off', enterKeyHint: 'done' },
              }}
              sx={fieldSx}
              value={appNameText}
              {...{ [MISSING_ATTR]: appNameError ? '' : undefined }}
            />
            <LogoField
              current={current.logo}
              disabled={isLocked}
              file={logo}
              isBusy={isLogoBusy}
              missing={
                wasTried ? t('core:message.generic.select_image', capital) : ''
              }
              note={
                current.logo && current.status === 'ready'
                  ? t('core:private_publish.logo_kept', capital)
                  : undefined
              }
              onBusy={setIsLogoBusy}
              onChange={setLogo}
            />
          </FormCard>
        </>
      ) : null}
    </PrivateAppsPage>
  );
};
