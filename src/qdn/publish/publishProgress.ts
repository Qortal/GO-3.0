// Leaf module: the publish window's store reads these without loading the
// publish code (and its key handling) itself.
import { TIME_HOURS_1_IN_MILLISECONDS } from '../../constants/constants';

/**
 * A file goes to the node in parts of this size (the last one smaller). Many
 * nodes, the public one too, sit behind a web server that refuses a request
 * over 1 MiB, the form around the part included. A multiple of 48: whole AES
 * blocks (16 bytes), so an encrypted file's counter goes on from one part to
 * the next, and whole groups of base64 (3 bytes), so base64 text can be cut
 * there.
 */
export const QDN_PUBLISH_CHUNK_BYTES = 960 * 1024;

/**
 * What the parts are called on the way. Core never reads it, so a file's own
 * name (which may be private, or long) stays out of the request.
 */
export const CHUNK_PART_NAME = 'chunk';

/**
 * How long GO's own screens wait for a publish of this size: an hour, or more
 * when it would take longer at 32 KB a second. A wait that runs out does not
 * stop the upload, so it must not say it failed while the parts still go up.
 */
export const publishTimeLimitMs = (bytes: number): number =>
  Math.max(
    TIME_HOURS_1_IN_MILLISECONDS,
    Math.ceil((bytes / (32 * 1024)) * 1000)
  );

/**
 * How far one resource has got, for GO's publish window. A Q-App's own window
 * still hears of it through `receiveChunks` (PUBLISH_STATUS), as before.
 * - uploading: `sentChunks` of `totalChunks` parts are on the node (data sent
 *   in one piece counts as one part);
 * - processing: all of it is there; the node builds the file and GO signs;
 * - retrying: a part or a node call failed and is tried again shortly;
 * - published: the transaction is on its way to QDN.
 */
export type PublishProgress =
  | { stage: 'uploading'; sentChunks: number; totalChunks: number }
  | { stage: 'processing' }
  /** The node has no room for it until a block takes some of the others. */
  | { stage: 'waiting-for-block' }
  | { stage: 'retrying' }
  | { stage: 'published' };
