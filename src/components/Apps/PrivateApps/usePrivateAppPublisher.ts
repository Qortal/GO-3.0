import { useCallback, useContext, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { QORTAL_APP_CONTEXT } from '../../../App';
import { getFee } from '../../../background/background.ts';
import {
  type PrivateAppPublish,
  type PrivateAppPublishStep,
  publishPrivateApp,
} from '../privateAppPublish';
import type { OpenPrivateApp } from './MyPrivateApps';

export type PublishProgress = {
  step: 'confirming' | PrivateAppPublishStep | 'opening';
  /** What it is doing, in words; empty while the fee is asked. */
  text: string;
};

export type PublishResult =
  | { status: 'opened' }
  /** Published, but it did not open; `message` says why, when known. */
  | { status: 'published'; message: string }
  | { status: 'canceled' }
  | { status: 'failed'; message: string };

const capital = { postProcess: 'capitalizeFirstChar' };

/** What publishing costs, as shown before it is asked: "0.01 QORT". */
export const usePublishFee = (isShown: boolean): string => {
  const [fee, setFee] = useState('');
  useEffect(() => {
    if (!isShown) return undefined;
    let isCurrent = true;
    Promise.resolve(getFee('ARBITRARY'))
      .then((answer) => {
        const value = Number(answer?.fee);
        if (isCurrent && Number.isFinite(value)) setFee(`${value} QORT`);
      })
      // The fee is asked again, and shown, before anything is published.
      .catch(() => undefined);
    return () => {
      isCurrent = false;
    };
  }, [isShown]);
  return fee;
};

/**
 * Publishes one private app at a time and opens it: asks with the fee first,
 * then says what it is doing until the app is in a tab.
 */
export const usePrivateAppPublisher = (openApp: OpenPrivateApp) => {
  const { t } = useTranslation(['core']);
  const { show } = useContext(QORTAL_APP_CONTEXT);
  const [progress, setProgress] = useState<PublishProgress | null>(null);
  // A second tap comes before the first one's render.
  const isBusyRef = useRef(false);

  const publish = useCallback(
    async (
      app: PrivateAppPublish,
      groupName: string
    ): Promise<PublishResult> => {
      if (isBusyRef.current) return { status: 'canceled' };
      isBusyRef.current = true;
      let isPublished = false;
      let reason = '';
      try {
        setProgress({ step: 'confirming', text: '' });
        const fee = await getFee('ARBITRARY');
        await show({
          message: t('core:message.question.publish_app', capital),
          publishFee: `${fee.fee} QORT`,
        });
        await publishPrivateApp(app, (step) =>
          setProgress({
            step,
            text: t(`core:private_publish.step_${step}`, {
              group: groupName,
              ...capital,
            }),
          })
        );
        isPublished = true;
        const showOpening = (text: string) =>
          setProgress({ step: 'opening', text });
        showOpening(
          t('core:message.generic.downloading_decrypting_app', capital)
        );
        const opened = await openApp(
          {
            identifier: app.identifier,
            service: app.service,
            name: app.name,
            groupId: app.groupId,
          },
          true,
          undefined,
          {
            onError: (message) => {
              reason = message;
            },
            onProgress: showOpening,
          }
        );
        return opened
          ? { status: 'opened' }
          : { status: 'published', message: reason };
      } catch (error) {
        if (error?.isCanceled) return { status: 'canceled' };
        const message =
          error?.message || t('core:message.error.publish_app', capital);
        return isPublished
          ? { status: 'published', message }
          : { status: 'failed', message };
      } finally {
        isBusyRef.current = false;
        setProgress(null);
      }
    },
    [openApp, show, t]
  );

  return { progress, publish };
};
