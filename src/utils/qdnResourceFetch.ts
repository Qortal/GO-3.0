import { createEndpoint, getApiKeyFromStorage } from '../background/background.ts';
import { isCapacitor } from './platform';
import { qdnResourcePath } from './qdnPath';

/**
 * A QDN download happens in two stages, and only the second one looks like a
 * download: first the node collects the file's chunks from peers, then the
 * file is handed over to the app. The first stage is the slow one for anything
 * large, and it is the one that makes a download look frozen — hence this,
 * which watches it so the wait can be shown.
 */

export type QdnGatherProgress = {
  /** SEARCHING, DOWNLOADING, BUILDING, READY … as reported by the node. */
  status: string;
  /** 0-100, or -1 while the node has not said anything useful yet. */
  percent: number;
  localChunkCount: number;
  totalChunkCount: number;
};

export type QdnResourceLocation = {
  service: string;
  name: string;
  identifier?: string;
};

type QdnWaitEnd =
  /** The node has the whole file. */
  | 'ready'
  /** The node did not answer several times in a row. */
  | 'unreachable'
  /** Nothing more came in for {@link MAX_WAIT_MS}. */
  | 'stalled'
  | 'cancelled';

export type QdnWaitResult = {
  end: QdnWaitEnd;
  /** The file is this big or bigger; -1 while the node has not said. */
  atLeastBytes: number;
};

const POLL_INTERVAL_MS = 1500;
/**
 * This long without another chunk the wait is reported as over and the caller
 * downloads anyway: what the node says then is the last word.
 */
const MAX_WAIT_MS = 15 * 60 * 1000;
const MAX_CONSECUTIVE_ERRORS = 5;
/** A request into a dead connection would otherwise hang for minutes. */
const STATUS_TIMEOUT_MS = 30_000;
/** With `build` the node answers once it has assembled the file. */
const BUILD_TIMEOUT_MS = 5 * 60_000;

const resourcePath = (location: QdnResourceLocation) =>
  qdnResourcePath(location);

const nativeApiKey = async (): Promise<string | undefined> => {
  try {
    const stored = await getApiKeyFromStorage();
    const key =
      stored && typeof stored === 'object'
        ? String((stored as { apikey?: string }).apikey || '').trim()
        : '';
    return key || undefined;
  } catch {
    return undefined;
  }
};

/** Kick the node to start gathering even when WebView CORS blocks fetch. */
const kickResourceFetch = async (endpoint: string): Promise<void> => {
  const fetchKick = fetch(endpoint).catch(() => null);
  if (isCapacitor()) {
    try {
      const { probeNativeUrl } = await import('../plugins/FileWriter');
      await probeNativeUrl(endpoint, await nativeApiKey());
    } catch {
      /* fetch below is the fallback */
    }
  }
  await fetchKick;
};

/** Runs `onEnd` after `ms` or when `signal` aborts; returns how to call it off. */
const endAfter = (
  ms: number,
  signal: AbortSignal | undefined,
  onEnd: () => void
): (() => void) => {
  const callOff = () => {
    clearTimeout(timer);
    signal?.removeEventListener('abort', end);
  };
  const end = () => {
    callOff();
    onEnd();
  };
  const timer = setTimeout(end, signal?.aborted ? 0 : ms);
  signal?.addEventListener('abort', end);
  return callOff;
};

const sleep = (ms: number, signal?: AbortSignal) =>
  new Promise<void>((resolve) => {
    endAfter(ms, signal, resolve);
  });

const readStatus = async (
  location: QdnResourceLocation,
  signal: AbortSignal | undefined,
  build = false
): Promise<Record<string, any> | null> => {
  const endpoint = await createEndpoint(
    `/arbitrary/resource/status/${resourcePath(location)}${build ? '?build=true' : ''}`
  );
  const request = new AbortController();
  const callOff = endAfter(
    build ? BUILD_TIMEOUT_MS : STATUS_TIMEOUT_MS,
    signal,
    () => request.abort()
  );
  try {
    const response = await fetch(endpoint, { signal: request.signal });
    if (!response.ok) return null;
    return await response.json();
  } finally {
    callOff();
  }
};

/**
 * Core cuts a resource into chunks of 512 KiB, of which the last can be short;
 * one more holds its metadata. They are packed, which adds a little to a file
 * that does not get smaller by it.
 */
const leastBytesOf = (totalChunkCount: number): number =>
  Math.floor(Math.max(0, totalChunkCount - 2) * 512 * 1024 * 0.99);

const toProgress = (status: Record<string, any> | null): QdnGatherProgress => ({
  status: String(status?.status || 'SEARCHING'),
  percent:
    typeof status?.percentLoaded === 'number'
      ? Math.max(0, Math.min(100, status.percentLoaded))
      : -1,
  localChunkCount: Number(status?.localChunkCount) || 0,
  totalChunkCount: Number(status?.totalChunkCount) || 0,
});

/**
 * Waits for the node to have the whole resource, reporting how far along it is.
 *
 * Returns once the resource is ready, or gives up quietly — unless it was
 * cancelled, a caller should always go on to download, since giving up here
 * only means the progress is unknown, not that the file is unavailable.
 */
export async function waitForQdnResource(
  location: QdnResourceLocation,
  onProgress?: (progress: QdnGatherProgress) => void,
  signal?: AbortSignal
): Promise<QdnWaitResult> {
  let atLeastBytes = -1;
  const noteSize = (status: Record<string, any> | null) => {
    const { totalChunkCount } = toProgress(status);
    if (totalChunkCount > 0) atLeastBytes = leastBytesOf(totalChunkCount);
  };
  const ended = (end: QdnWaitEnd): QdnWaitResult => ({ end, atLeastBytes });
  let deadline = Date.now() + MAX_WAIT_MS;
  let mostChunks = 0;
  let errors = 0;
  let askedToBuild = false;
  let requestedFetch = false;

  while (Date.now() < deadline) {
    if (signal?.aborted) return ended('cancelled');

    let status: Record<string, any> | null = null;
    try {
      status = await readStatus(location, signal);
      errors = 0;
    } catch {
      if (signal?.aborted) return ended('cancelled');
      if (++errors >= MAX_CONSECUTIVE_ERRORS) return ended('unreachable');
    }

    noteSize(status);
    const state = String(status?.status || '');
    if (state === 'READY') return ended('ready');

    if (status) {
      const progress = toProgress(status);
      onProgress?.(progress);
      // A big file may take the node hours; it is lost only once nothing
      // more comes in.
      if (progress.localChunkCount > mostChunks) {
        mostChunks = progress.localChunkCount;
        deadline = Date.now() + MAX_WAIT_MS;
      }
    }

    // Asking for the resource is what makes the node go and find it; without
    // this the status would sit at SEARCHING forever. `async` returns straight
    // away instead of blocking until every chunk has arrived.
    if (!requestedFetch) {
      requestedFetch = true;
      void createEndpoint(`/arbitrary/${resourcePath(location)}?async=true`)
        .then((endpoint) => kickResourceFetch(endpoint))
        .catch(() => {
          /* the poll below is what decides whether this worked */
        });
    }

    // All chunks are here but the node has not assembled them yet.
    if (state === 'DOWNLOADED' && !askedToBuild) {
      askedToBuild = true;
      try {
        const built = await readStatus(location, signal, true);
        noteSize(built);
        if (String(built?.status || '') === 'READY') return ended('ready');
        if (built) onProgress?.(toProgress(built));
      } catch {
        /* fall through to the next poll */
      }
    }

    await sleep(POLL_INTERVAL_MS, signal);
  }

  return ended(signal?.aborted ? 'cancelled' : 'stalled');
}
