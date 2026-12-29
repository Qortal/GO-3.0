import { useCallback, useEffect, useState } from 'react';
import {
  RETICULUM_IMAGE_AVAILABILITY_RECHECK_MS,
  RETICULUM_IMAGE_UNAVAILABLE_TIMEOUT_MS,
  reticulumImageRequestGate,
} from '../reticulumImageRequestGate';
import { type ChatFileScope } from './albumFile';

export type WantedChatFile = {
  /** What the message says about it. */
  manifest: Record<string, any>;
  scope: ChatFileScope | null;
  eventId: string;
};

type Shown = {
  /** `idle`: not on this device, and nobody asked for it yet. */
  status: 'idle' | 'loading' | 'ready' | 'failed';
  /** From 0 to 1, once some of it has come. */
  progress: number | null;
  url: string | null;
};

const NOTHING: Shown = { progress: null, status: 'idle', url: null };

const requestKeyOf = (
  hash: string,
  scope: ChatFileScope | null,
  eventId: string
): string => {
  if (!hash || !scope) return '';
  return scope.type === 'group'
    ? `${scope.groupId}:${hash}:${eventId}`
    : `dm:${scope.myAddress}:${scope.peerAddress}:${hash}:${eventId}`;
};

const request = ({ eventId, manifest, scope }: WantedChatFile) =>
  scope?.type === 'direct'
    ? window.reticulumChat?.requestDirectResource?.(
        scope.myAddress,
        scope.peerAddress,
        manifest as any,
        eventId || undefined
      )
    : scope
      ? window.reticulumChat?.requestResource?.(
          scope.groupId,
          manifest as any,
          eventId || undefined
        )
      : undefined;

/**
 * A file of a chat on its way to this device. It is asked for as soon as it is
 * shown (`loadsByItself`), or once `load` is called. `url` is only made when
 * wanted: on a phone that reads the whole file into memory.
 */
export function useChatFile(
  file: WantedChatFile | null,
  { loadsByItself, wantsUrl }: { loadsByItself: boolean; wantsUrl: boolean }
): Shown & { load: () => void } {
  const hash = String(file?.manifest.fileHash ?? '');
  const key = requestKeyOf(hash, file?.scope ?? null, file?.eventId ?? '');
  const [shown, setShown] = useState<Shown & { hash: string }>({
    ...NOTHING,
    hash,
  });
  const [asked, setAsked] = useState({ hash: '', times: 0 });
  const askedTimes = asked.hash === hash ? asked.times : 0;
  const isWanted = loadsByItself || askedTimes > 0;

  useEffect(() => {
    if (!file || !hash) return undefined;
    let isOver = false;
    let timer: number | undefined;
    const show = (next: Partial<Shown>) => {
      if (isOver) return;
      setShown((last) => ({
        ...(last.hash === hash ? last : NOTHING),
        ...next,
        hash,
      }));
    };
    /** Shows it when all of it is here; else says whether it is coming. */
    const look = async (): Promise<'here' | 'coming' | 'away'> => {
      const status = await window.reticulumResources
        ?.getStatus?.(hash)
        .catch(() => null);
      if (isOver) return 'here';
      if (status?.success && status.complete) {
        if (key) reticulumImageRequestGate.clear(key);
        const result = wantsUrl
          ? await window.reticulumResources?.getUrl?.(hash).catch(() => null)
          : null;
        const url = result?.success ? (result.url ?? null) : null;
        show(
          wantsUrl && !url
            ? { status: 'failed' }
            : { progress: 1, status: 'ready', url }
        );
        return 'here';
      }
      const runtime = status?.runtime;
      return (runtime?.activeTransfers ?? 0) > 0 ||
        (runtime?.pendingTransfers ?? 0) > 0 ||
        (runtime?.inFlightRangeCount ?? 0) > 0
        ? 'coming'
        : 'away';
    };
    const lookAgainIn = (delayMs: number) => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        void look().then((found) => {
          if (isOver || found === 'here') return;
          if (found === 'coming') {
            lookAgainIn(RETICULUM_IMAGE_AVAILABILITY_RECHECK_MS);
          } else {
            show({ status: 'failed' });
          }
        });
      }, delayMs);
    };
    const fail = () => {
      window.clearTimeout(timer);
      if (key) reticulumImageRequestGate.clear(key);
      show({ status: 'failed' });
    };

    void (async () => {
      const found = await look();
      if (isOver || found === 'here') return;
      if (found === 'coming') {
        show({ status: 'loading' });
        lookAgainIn(RETICULUM_IMAGE_AVAILABILITY_RECHECK_MS);
        return;
      }
      if (!isWanted) return;
      show({ status: 'loading' });
      lookAgainIn(RETICULUM_IMAGE_UNAVAILABLE_TIMEOUT_MS);
      // Somebody else on this page has just asked for it: wait with them.
      if (key && !reticulumImageRequestGate.claim(key, Date.now())) return;
      const response = await Promise.resolve(request(file)).catch(() => null);
      if (!response?.success) fail();
    })();

    const stopListening = window.reticulumChat?.onResource?.((payload) => {
      if (isOver || payload?.fileHash !== hash) return;
      if (payload.complete) {
        window.clearTimeout(timer);
        void look();
      } else if (payload.failed) {
        fail();
      } else if (payload.canceled) {
        window.clearTimeout(timer);
        show(NOTHING);
      } else if (typeof payload.progress === 'number') {
        show({
          progress: Math.min(1, Math.max(0, payload.progress)),
          status: 'loading',
        });
      }
    });
    return () => {
      isOver = true;
      window.clearTimeout(timer);
      stopListening?.();
    };
    // The key says all that matters about the file: its content, its chat and
    // its message.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [askedTimes, hash, isWanted, key, wantsUrl]);

  const load = useCallback(() => {
    if (key) reticulumImageRequestGate.clear(key);
    setAsked((last) => ({
      hash,
      times: last.hash === hash ? last.times + 1 : 1,
    }));
  }, [hash, key]);

  const { progress, status, url } = shown.hash === hash ? shown : NOTHING;
  return { load, progress, status, url };
}
