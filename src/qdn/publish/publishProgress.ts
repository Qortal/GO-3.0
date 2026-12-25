// Leaf module: the publish window's store reads these without loading the
// publish code (and its key handling) itself.

/**
 * A file goes to the node in parts of this size (the last one smaller). Many
 * nodes, the public one too, sit behind a web server that refuses a request
 * over 1 MiB, the form around the part included. Whole AES blocks (16 bytes),
 * so an encrypted file's counter goes on from one part to the next.
 */
export const QDN_PUBLISH_CHUNK_BYTES = 960 * 1024;

/**
 * What the parts are called on the way. Core never reads it, so a file's own
 * name (which may be private, or long) stays out of the request.
 */
export const CHUNK_PART_NAME = 'chunk';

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
  | { stage: 'retrying' }
  | { stage: 'published' };
