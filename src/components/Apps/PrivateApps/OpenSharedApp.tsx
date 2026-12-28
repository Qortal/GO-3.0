import { useState } from 'react';
import { Button, TextField } from '@mui/material';
import { useTranslation } from 'react-i18next';
import { PRIVATE_APP_SERVICE } from '../privateAppPublish';
import type { OpenPrivateApp } from './MyPrivateApps';
import { MISSING_ATTR, PickField } from './PrivateAppFields';
import {
  BusyLine,
  FormCard,
  Notice,
  PageIntro,
  PrivateAppsPage,
  bigButtonSx,
  exactTextProps,
  fieldSx,
} from './PrivateAppsParts';

const capital = { postProcess: 'capitalizeFirstChar' };

export type PrivateGroup = { groupId: number | string; groupName: string };

type OpenSharedAppProps = {
  /** The private groups the account is in. */
  groups: PrivateGroup[];
  hasLoadedGroups: boolean;
  hidden: boolean;
  id: string;
  isBusy: boolean;
  labelledBy: string;
  onOpened: () => void;
  /** Tells what went wrong when the window was closed meanwhile. */
  onProblem: (message: string) => void;
  openApp: OpenPrivateApp;
  /** Brings a form's first missing part on screen. */
  showMissing: () => void;
};

/** Opens a private app somebody shared with one of the account's groups. */
export const OpenSharedApp = ({
  groups,
  hasLoadedGroups,
  hidden,
  id,
  isBusy,
  labelledBy,
  onOpened,
  onProblem,
  openApp,
  showMissing,
}: OpenSharedAppProps) => {
  const { t } = useTranslation(['core', 'group']);
  const [pickedGroup, setPickedGroup] = useState('');
  const [typedName, setTypedName] = useState('');
  const [typedIdentifier, setTypedIdentifier] = useState('');
  const [wasTried, setWasTried] = useState(false);
  const [problem, setProblem] = useState('');
  const [progress, setProgress] = useState<string | null>(null);

  const groupIds = groups.map((group) => String(group.groupId));
  const group = groupIds.includes(pickedGroup)
    ? pickedGroup
    : groupIds.length === 1
      ? groupIds[0]
      : '';
  const name = typedName.trim();
  const identifier = typedIdentifier.trim();
  const isOpening = progress !== null;

  const open = async () => {
    if (isBusy || isOpening) return;
    setWasTried(true);
    setProblem('');
    if (!group || !name || !identifier) {
      showMissing();
      return;
    }
    setProgress('');
    try {
      const opened = await openApp(
        {
          name,
          service: PRIVATE_APP_SERVICE,
          identifier,
          groupId: Number(group),
        },
        true,
        undefined,
        {
          onError: (message) => {
            setProblem(message);
            onProblem(message);
          },
          onProgress: setProgress,
        }
      );
      if (!opened) return;
      setTypedName('');
      setTypedIdentifier('');
      setWasTried(false);
      onOpened();
    } finally {
      setProgress(null);
    }
  };

  const nameError =
    wasTried && !name ? t('core:private_apps.missing_name', capital) : '';
  const identifierError =
    wasTried && !identifier
      ? t('core:private_apps.missing_identifier', capital)
      : '';

  if (hasLoadedGroups && groups.length === 0) {
    return (
      <PrivateAppsPage hidden={hidden} id={id} labelledBy={labelledBy}>
        <Notice tone="info">{t('core:private_apps.no_groups', capital)}</Notice>
      </PrivateAppsPage>
    );
  }

  return (
    <PrivateAppsPage
      footer={
        <>
          {problem ? (
            <Notice role="alert" tone="error">
              {problem}
            </Notice>
          ) : null}
          {progress ? <BusyLine>{progress}</BusyLine> : null}
          <Button
            disabled={isBusy || isOpening}
            fullWidth
            sx={bigButtonSx}
            type="submit"
            variant="contained"
          >
            {t('core:action.open', capital)}
          </Button>
        </>
      }
      hidden={hidden}
      id={id}
      labelledBy={labelledBy}
      onSubmit={() => void open()}
    >
      <PageIntro>{t('core:private_publish.intro_access', capital)}</PageIntro>
      <FormCard title={t('core:private_publish.section_find', capital)}>
        <PickField
          disabled={isOpening}
          error={
            wasTried && !group ? t('group:action.select_group', capital) : ''
          }
          label={t('group:group.group', capital)}
          onChange={setPickedGroup}
          options={groups.map((item) => ({
            value: String(item.groupId),
            label: item.groupName,
          }))}
          value={group}
        />
        <TextField
          disabled={isOpening}
          error={!!nameError}
          fullWidth
          helperText={nameError}
          label={t('core:private_apps.publisher_name', capital)}
          onChange={(event) => setTypedName(event.target.value)}
          slotProps={{
            htmlInput: { ...exactTextProps, enterKeyHint: 'next' },
          }}
          sx={fieldSx}
          value={typedName}
          {...{ [MISSING_ATTR]: nameError ? '' : undefined }}
        />
        <TextField
          disabled={isOpening}
          error={!!identifierError}
          fullWidth
          helperText={
            identifierError ||
            t('core:private_apps.shared_identifier_hint', capital)
          }
          label={t('core:identifier', capital)}
          onChange={(event) => setTypedIdentifier(event.target.value)}
          slotProps={{ htmlInput: { ...exactTextProps, enterKeyHint: 'go' } }}
          sx={fieldSx}
          value={typedIdentifier}
          {...{ [MISSING_ATTR]: identifierError ? '' : undefined }}
        />
      </FormCard>
    </PrivateAppsPage>
  );
};
