import { ComponentProps, memo, useEffect, useRef, useState } from 'react';
import { Box } from '@mui/material';
import { useAtomValue, useSetAtom } from 'jotai';
import { useTranslation } from 'react-i18next';
import { publishEditTargetAtom } from '../../atoms/appsAtoms';
import { BACK_PRIORITY, useAndroidBack } from '../../utils/androidBack';
import { useCloseWithGoWindows } from '../../utils/closeGoWindows';
import {
  executeEvent,
  subscribeToEvent,
  unsubscribeFromEvent,
} from '../../utils/events';
import { canOpenDevZips } from '../Mobile/devMode/devModeApp';
import { useDevZipOpener } from '../Mobile/devMode/useDevZipOpener';
import { GO_TAB_BAR_SPACE } from '../Mobile/mobileBarHeights';
import { SECTION_SURFACE_TOUCH_ACTION } from '../Mobile/sectionSwipe/sectionSwipe';
import { AppPublish, PublishFormStatus } from './AppPublish';
import { LeavePublishDialog } from './LeavePublishDialog';
import {
  isPublishMode,
  publishFormTarget,
  PublishFormTarget,
  unfinishedPublishAtom,
} from './publishFormState';

const capital = { postProcess: 'capitalizeFirstChar' };

interface PublishFormHostProps {
  mode: string;
  setMode: (mode: string) => void;
  /** The Apps pages are laid out, with no app open over them. */
  isLive: boolean;
  /** The Apps section is the one on screen. */
  isOnScreen: boolean;
  isMobile: boolean;
  contentHeight: string;
  categories: any;
  myAddress: any;
  myName: any;
}

/** The form, whose chosen zip can be opened in Dev Mode before it goes out. */
const FormWithTryOut = ({
  onTryOut,
  ...props
}: Omit<ComponentProps<typeof AppPublish>, 'onTryOut'> & {
  onTryOut: (openZip: () => Promise<unknown>) => void;
}) => {
  const { openZip } = useDevZipOpener();
  return (
    <AppPublish
      {...props}
      onTryOut={
        canOpenDevZips()
          ? (file: File) => onTryOut(() => openZip(file))
          : undefined
      }
    />
  );
};

/**
 * The publish form's screen. What was filled in is never lost by accident:
 * leaving asks first, and a form left for another screen (an app opened, the
 * Apps button) stays as it is until the user comes back to it from My apps.
 * A form with nothing in it goes as soon as it is left.
 */
const PublishFormHostInner = ({
  mode,
  setMode,
  isLive,
  isOnScreen,
  isMobile,
  contentHeight,
  categories,
  myAddress,
  myName,
}: PublishFormHostProps) => {
  const { t } = useTranslation(['core']);
  const editTarget = useAtomValue(publishEditTargetAtom);
  const setEditTarget = useSetAtom(publishEditTargetAtom);
  const setUnfinished = useSetAtom(unfinishedPublishAtom);
  // The form that is open, on screen or kept behind another one.
  const [form, setForm] = useState<PublishFormTarget | null>(null);
  const [status, setStatus] = useState<PublishFormStatus | null>(null);
  // Leaving the form, or opening another one over it, throws its input away.
  const [asking, setAsking] = useState<'leave' | 'replace' | null>(null);
  const triedOutRef = useRef(false);
  // The app's page Update was pressed on: Return goes back to it.
  const cameFromRef = useRef<string | null>(null);

  const wanted =
    isLive && isPublishMode(mode) ? publishFormTarget(mode, editTarget) : null;
  const isShown = !!wanted && !!form && wanted.key === form.key;
  const isShownRef = useRef(isShown);
  isShownRef.current = isShown;
  const isKept = !!form && !!status && (status.unsaved || status.publishing);

  const open = (target: PublishFormTarget | null) => {
    setForm(target);
    setStatus(null);
    setAsking(null);
  };
  const show = (target: PublishFormTarget) => {
    setEditTarget(target.edit);
    setMode(target.mode);
    setAsking(null);
  };

  useEffect(() => {
    if (!wanted) {
      if (form && !isKept) open(null);
      return;
    }
    if (form?.key === wanted.key) return;
    if (!isKept) {
      open(wanted);
      return;
    }
    if (!status.publishing) {
      setAsking('replace');
      return;
    }
    // One publish at a time: back to the one that is running.
    show(form);
    executeEvent('openGlobalSnackBar', {
      type: 'info',
      message: t('core:publish_form.still_publishing', {
        name: status.name,
        ...capital,
      }),
    });
  }, [wanted?.key, form?.key, isKept, status?.publishing]);

  // Update's app is for that one form, not for the next publish.
  useEffect(() => {
    if (isPublishMode(mode)) return;
    setEditTarget(null);
    cameFromRef.current = null;
  }, [mode, setEditTarget]);

  // Update on an app's own page.
  useEffect(() => {
    const onUpdate = (event: CustomEvent) => {
      const { name, service } = event.detail?.data ?? {};
      if (!name) return;
      cameFromRef.current = mode;
      setEditTarget({
        name,
        service: service === 'WEBSITE' ? 'WEBSITE' : 'APP',
      });
      setMode('publish');
    };
    subscribeToEvent('updatePublishedApp', onUpdate);
    return () => unsubscribeFromEvent('updatePublishedApp', onUpdate);
  }, [mode, setEditTarget, setMode]);

  const goBack = () => {
    if (cameFromRef.current) setMode(cameFromRef.current);
    else executeEvent('navigateBack', {});
  };

  // My apps leads back to a kept form.
  useEffect(() => {
    setUnfinished(
      isKept && !isShown
        ? { ...status, mode: form.mode, edit: form.edit }
        : null
    );
  }, [form, isKept, isShown, setUnfinished, status]);
  useEffect(
    () => () => {
      setUnfinished(null);
    },
    [setUnfinished]
  );

  // Back from trying the zip out: the form, not the library.
  useEffect(() => {
    if (!triedOutRef.current || !isLive || !isOnScreen || isShown) return;
    if (isPublishMode(mode)) return;
    triedOutRef.current = false;
    if (isKept) show(form);
  }, [isLive, isOnScreen, isShown, mode]);

  const tryOut = async (openZip: () => Promise<unknown>) => {
    triedOutRef.current = true;
    await openZip();
    // The zip didn't open: the form is still what's on screen.
    window.setTimeout(() => {
      if (isShownRef.current) triedOutRef.current = false;
    }, 0);
  };

  const leave = () => {
    // A publish goes on behind the library.
    if (status?.unsaved && !status.publishing) {
      setAsking('leave');
      return;
    }
    goBack();
  };
  useAndroidBack(
    () => {
      leave();
      return true;
    },
    { priority: BACK_PRIORITY.section, enabled: isShown && isOnScreen }
  );

  const keep = () => {
    if (asking === 'replace' && form) show(form);
    else setAsking(null);
  };
  const discard = () => {
    if (asking === 'replace') {
      open(wanted);
      return;
    }
    open(null);
    goBack();
  };
  useAndroidBack(
    () => {
      keep();
      return true;
    },
    { priority: BACK_PRIORITY.dialog, enabled: !!asking }
  );
  useCloseWithGoWindows(!!asking, keep);

  if (!form) return null;
  const name = status?.name || '';

  return (
    <>
      <Box
        sx={{
          display: isShown ? undefined : 'none',
          height: contentHeight,
          overflow: 'auto',
          // Room to scroll the end clear of the floating tab buttons.
          pb: isMobile ? GO_TAB_BAR_SPACE : undefined,
          touchAction: isMobile ? SECTION_SURFACE_TOUCH_ACTION : undefined,
          width: '100%',
        }}
      >
        <FormWithTryOut
          categories={categories}
          initialAppType={
            form.edit?.service ??
            (form.mode === 'publish-website' ? 'WEBSITE' : 'APP')
          }
          initialName={form.edit?.name}
          isAppTypeLocked={!!form.edit}
          isShown={isShown && isOnScreen}
          isUpdate={!!form.edit}
          key={form.key}
          myAddress={myAddress}
          myName={myName}
          onDone={() => {
            open(null);
            if (isPublishMode(mode)) setMode('library');
          }}
          onLeave={leave}
          onStatusChange={setStatus}
          onTryOut={tryOut}
        />
      </Box>
      <LeavePublishDialog
        onDiscard={discard}
        onKeep={keep}
        open={!!asking}
        text={
          asking === 'replace'
            ? name
              ? t('core:publish_form.replace_text_name', { name, ...capital })
              : t('core:publish_form.replace_text', capital)
            : t('core:publish_form.leave_text', capital)
        }
      />
    </>
  );
};

export const PublishFormHost = memo(PublishFormHostInner);
