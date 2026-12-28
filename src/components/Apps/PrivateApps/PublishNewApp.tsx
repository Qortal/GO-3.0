import { useState } from 'react';
import { Button, TextField } from '@mui/material';
import { useTranslation } from 'react-i18next';
import {
  PRIVATE_APP_SERVICE,
  type PrivateAppPublish,
} from '../privateAppPublish';
import type { PrivateGroup } from './OpenSharedApp';
import {
  LogoField,
  MISSING_ATTR,
  PickField,
  ZipField,
} from './PrivateAppFields';
import {
  FormCard,
  Notice,
  PageIntro,
  PrivateAppsPage,
  exactTextProps,
  fieldSx,
  SecondaryButton,
  bigButtonSx,
} from './PrivateAppsParts';
import { PublishFooter } from './PublishFooter';
import type { LoadStatus, MyPrivateApp } from './useMyPrivateApps';
import type { PublishProgress, PublishResult } from './usePrivateAppPublisher';

const capital = { postProcess: 'capitalizeFirstChar' };

type PublishNewAppProps = {
  /** The account's private apps: an identifier may be one of theirs. */
  apps: MyPrivateApp[];
  fee: string;
  /** The private groups the account is an admin of. */
  groups: PrivateGroup[];
  hasLoadedGroups: boolean;
  hidden: boolean;
  id: string;
  isBusy: boolean;
  labelledBy: string;
  myName: string;
  names: string[];
  namesStatus: LoadStatus;
  onPublish: (
    app: PrivateAppPublish,
    groupName: string
  ) => Promise<PublishResult>;
  onRegisterName: () => void;
  onRetryNames: () => void;
  progress: PublishProgress | null;
  /** Brings the form's first missing part on screen. */
  showMissing: () => void;
};

/** Publishes a new private app for one of the account's groups. */
export const PublishNewApp = ({
  apps,
  fee,
  groups,
  hasLoadedGroups,
  hidden,
  id,
  isBusy,
  labelledBy,
  myName,
  names,
  namesStatus,
  onPublish,
  onRegisterName,
  onRetryNames,
  progress,
  showMissing,
}: PublishNewAppProps) => {
  const { t } = useTranslation(['core', 'group']);
  const [pickedName, setPickedName] = useState('');
  const [pickedGroup, setPickedGroup] = useState('');
  const [zip, setZip] = useState<File | null>(null);
  const [logo, setLogo] = useState<File | null>(null);
  const [isLogoBusy, setIsLogoBusy] = useState(false);
  const [typedAppName, setTypedAppName] = useState('');
  const [typedIdentifier, setTypedIdentifier] = useState('');
  const [wasTried, setWasTried] = useState(false);
  const [problem, setProblem] = useState('');

  const defaultName = names.includes(myName)
    ? myName
    : names.length === 1
      ? names[0]
      : '';
  const name = names.includes(pickedName) ? pickedName : defaultName;
  const groupIds = groups.map((group) => String(group.groupId));
  const groupId = groupIds.includes(pickedGroup)
    ? pickedGroup
    : groupIds.length === 1
      ? groupIds[0]
      : '';
  const appName = typedAppName.trim();
  const identifier = typedIdentifier.trim();
  const isLocked = !!progress;
  const isTaken =
    !!identifier &&
    apps.some((app) => app.name === name && app.identifier === identifier);

  const publish = async () => {
    if (isBusy || isLogoBusy) return;
    setWasTried(true);
    setProblem('');
    if (!name || !groupId || !zip || !logo || !appName || !identifier) {
      showMissing();
      return;
    }
    const groupName =
      groups.find((group) => String(group.groupId) === groupId)?.groupName ??
      '';
    const result = await onPublish(
      {
        appName,
        groupId: Number(groupId),
        identifier,
        logo,
        name,
        service: PRIVATE_APP_SERVICE,
        zip,
      },
      groupName
    );
    if (result.status === 'failed') setProblem(result.message);
  };

  // Nothing can be published without a name and a group: only that is told.
  const cannotPublish =
    namesStatus === 'failed' && names.length === 0 ? (
      <Notice
        action={
          <SecondaryButton onClick={onRetryNames}>
            {t('core:retry', capital)}
          </SecondaryButton>
        }
        role="alert"
        tone="error"
      >
        {t('core:private_apps.names_error', capital)}
      </Notice>
    ) : namesStatus === 'ready' && names.length === 0 ? (
      <Notice
        action={
          <Button onClick={onRegisterName} sx={bigButtonSx} variant="contained">
            {t('core:action.register_name', capital)}
          </Button>
        }
        tone="info"
      >
        {t('core:message.generic.name_publish', capital)}
      </Notice>
    ) : hasLoadedGroups && groups.length === 0 ? (
      <Notice tone="info">
        {t('core:private_publish.no_groups', capital)}
      </Notice>
    ) : null;

  const intro = (
    <PageIntro>{t('core:private_publish.intro_publish', capital)}</PageIntro>
  );
  if (cannotPublish) {
    return (
      <PrivateAppsPage hidden={hidden} id={id} labelledBy={labelledBy}>
        {intro}
        {cannotPublish}
      </PrivateAppsPage>
    );
  }

  const appNameError =
    wasTried && !appName ? t('core:message.error.app_need_name', capital) : '';
  const identifierError =
    wasTried && !identifier
      ? t('core:private_apps.missing_identifier', capital)
      : '';

  return (
    <PrivateAppsPage
      footer={
        <PublishFooter
          // The names are still on their way.
          disabled={isBusy || isLogoBusy || names.length === 0}
          fee={fee}
          label={t('core:action.publish', capital)}
          onPublish={() => void publish()}
          problem={problem}
          progress={progress}
        />
      }
      hidden={hidden}
      id={id}
      labelledBy={labelledBy}
    >
      {intro}
      <FormCard
        number={1}
        title={t('core:private_publish.section_name_group', capital)}
      >
        <PickField
          disabled={isLocked}
          error={
            wasTried && !name ? t('core:private_apps.select_name', capital) : ''
          }
          label={t('core:name', capital)}
          onChange={setPickedName}
          options={names.map((item) => ({ value: item, label: item }))}
          value={name}
        />
        <PickField
          disabled={isLocked}
          error={
            wasTried && !groupId ? t('group:action.select_group', capital) : ''
          }
          helperText={t('core:private_publish.group_hint', capital)}
          label={t('group:group.group', capital)}
          onChange={setPickedGroup}
          options={groups.map((item) => ({
            value: String(item.groupId),
            label: item.groupName,
          }))}
          value={groupId}
        />
      </FormCard>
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
            htmlInput: { autoComplete: 'off', enterKeyHint: 'next' },
          }}
          sx={fieldSx}
          value={typedAppName}
          {...{ [MISSING_ATTR]: appNameError ? '' : undefined }}
        />
        <TextField
          disabled={isLocked}
          error={!!identifierError}
          fullWidth
          helperText={
            identifierError ||
            t('core:private_publish.identifier_hint', capital)
          }
          label={t('core:identifier', capital)}
          onChange={(event) => setTypedIdentifier(event.target.value)}
          slotProps={{
            htmlInput: { ...exactTextProps, enterKeyHint: 'done' },
          }}
          sx={fieldSx}
          value={typedIdentifier}
          {...{ [MISSING_ATTR]: identifierError ? '' : undefined }}
        />
        {isTaken && !isLocked ? (
          <Notice tone="warning">
            {t('core:private_publish.identifier_taken', capital)}
          </Notice>
        ) : null}
        <LogoField
          disabled={isLocked}
          file={logo}
          isBusy={isLogoBusy}
          missing={
            wasTried ? t('core:message.generic.select_image', capital) : ''
          }
          onBusy={setIsLogoBusy}
          onChange={setLogo}
        />
      </FormCard>
    </PrivateAppsPage>
  );
};
