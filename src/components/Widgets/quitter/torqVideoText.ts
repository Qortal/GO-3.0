/**
 * The words the Torq video card, editor and notification share, in GO's
 * language: preset names, time left, the dated default title.
 */
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { VideoCompressLabels } from '../../../plugins/VideoCompress';
import type { TorqVideoPreset } from './torqVideoPlan';

export function useTorqVideoText() {
  const { t, i18n } = useTranslation(['group', 'core']);
  const language = i18n.language;
  return useMemo(() => {
    const tc = (key: string, options: Record<string, unknown> = {}) =>
      t(`group:home_composer.${key}`, {
        postProcess: 'capitalizeFirstChar',
        ...options,
      });
    const tv = (key: string, options: Record<string, unknown> = {}) =>
      t(`core:video_publisher.${key}`, options);

    const presetName = (preset: TorqVideoPreset) =>
      preset === 'keep' ? tv('quality.keep') : tc(`video.preset.${preset}`);

    /** "3 min left", "under a minute left" (Hub's wording). */
    const timeLeft = (seconds: number) => {
      const s = Math.max(0, Math.round(seconds));
      if (s >= 3600) {
        return tv('eta.hours', {
          hours: Math.floor(s / 3600),
          minutes: Math.floor((s % 3600) / 60),
        });
      }
      if (s >= 60) return tv('eta.minutes', { minutes: Math.ceil(s / 60) });
      if (s >= 10) return tv('eta.seconds', { seconds: s });
      return tv('eta.under_minute');
    };

    /** "Video 21 Dec 2026", for a camera's file name. */
    const datedTitle = (date: Date) => {
      let formatted = '';
      try {
        formatted = new Intl.DateTimeFormat(language, {
          day: 'numeric',
          month: 'short',
          year: 'numeric',
        }).format(date);
      } catch {
        formatted = date.toLocaleDateString();
      }
      return tc('video.dated_title', { date: formatted });
    };

    /**
     * The compression notification's texts; native fills in {percent},
     * {time} and {size}.
     */
    const notificationLabels = (): VideoCompressLabels => ({
      starting: tc('video.notification.starting'),
      progress: tc('video.notification.progress', { percent: '{percent}' }),
      timeLeft: tc('video.notification.time_left', { time: '{time}' }),
      retrying: tc('video.notification.retrying'),
      ready: tc('video.notification.ready'),
      readyText: tc('video.notification.ready_text', { size: '{size}' }),
      failed: tc('video.notification.failed'),
      canceled: tc('video.notification.canceled'),
      cancel: tc('video.notification.cancel'),
    });

    return { tc, tv, presetName, timeLeft, datedTitle, notificationLabels };
  }, [t, language]);
}
