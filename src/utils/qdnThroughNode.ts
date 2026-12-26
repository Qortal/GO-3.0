/**
 * Fetches a QDN file with native code, and keeps at it while the connection
 * comes and goes.
 *
 * First the node gathers the file from its peers, which the page watches; then
 * native code downloads it (DocumentDownloads.java) and waits for a network by
 * itself, with the screen off too. A node out of reach while it gathers is
 * therefore left to the native side as well: it is asked for the file, and when
 * it answers that it still lacks some of it, the page watches on.
 */
import {
  holdNativeForDownload,
  type NativeDownloadErrorCode,
} from '../plugins/FileWriter';
import {
  waitForQdnResource,
  type QdnGatherProgress,
  type QdnResourceLocation,
} from './qdnResourceFetch';

/** The page is held awake this long at a time, renewed twice as often. */
const HOLD_MS = 60_000;
/**
 * A node that native code reaches and the page does not (blocked by CORS) is
 * asked this many times before its error counts.
 */
const MAX_ROUNDS_WITHOUT_STATUS = 5;

/** What the native download is told of the file. */
export type KnownOfFile = { nodeHasFile: boolean; atLeastBytes?: number };

export async function fetchQdnThroughNode<T>(
  location: QdnResourceLocation,
  {
    onGather,
    download,
    signal,
  }: {
    onGather: (progress: QdnGatherProgress) => void;
    /** Rejects with a {@link NativeDownloadErrorCode} as `code`. */
    download: (known: KnownOfFile) => Promise<T>;
    signal: AbortSignal;
  }
): Promise<T> {
  let roundsWithoutStatus = 0;
  for (;;) {
    roundsWithoutStatus++;
    const { end, atLeastBytes } = await heldAwake(() =>
      waitForQdnResource(
        location,
        (gather) => {
          roundsWithoutStatus = 0;
          onGather(gather);
        },
        signal
      )
    );
    if (signal.aborted) throw new Error('Cancelled');
    try {
      return await download({
        nodeHasFile: end === 'ready',
        ...(atLeastBytes >= 0 ? { atLeastBytes } : {}),
      });
    } catch (error) {
      const stillGathering =
        end === 'unreachable' &&
        nativeDownloadErrorCode(error) === 'HTTP' &&
        roundsWithoutStatus < MAX_ROUNDS_WITHOUT_STATUS;
      if (!stillGathering) throw error;
    }
  }
}

/**
 * Off screen Android puts the phone to sleep and freezes the page after a
 * while, and nobody would ask the node any more.
 */
async function heldAwake<T>(work: () => Promise<T>): Promise<T> {
  const hold = () => void holdNativeForDownload(HOLD_MS);
  hold();
  const timer = setInterval(hold, HOLD_MS / 2);
  try {
    return await work();
  } finally {
    clearInterval(timer);
  }
}

export const nativeDownloadErrorCode = (
  error: unknown
): NativeDownloadErrorCode | undefined =>
  (error as { code?: NativeDownloadErrorCode } | null)?.code;
