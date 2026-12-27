/**
 * What the node's answer to a publish call means for trying again:
 * - no answer: the request failed (offline, node or SSH tunnel down,
 *   timeout), or the node or the proxy in front of it is busy or restarting
 *   (5xx, 408, 429). Worth another try, and the window says so.
 * - refused for want of the API key (401/403, or Core's "Missing 'X-API-KEY'
 *   header" / "API key invalid"): only the person can fix that, in node
 *   settings, so the publish stops at once.
 * - any other refusal (another 4xx) is Core's final word on that request too.
 */
import i18n from 'i18next';

const KEY_REFUSAL_TEXT = /Missing 'X-API-KEY' header|API key invalid/i;

const NODE_API_KEY_REQUIRED = 'NODE_API_KEY_REQUIRED';

/** The node turned the call down because it needs its API key. */
export function isNodeKeyRefusal(status: number, body = ''): boolean {
  return status === 401 || status === 403 || KEY_REFUSAL_TEXT.test(body);
}

/** A status that means the node is busy or did not finish, not "no". */
function isNodeBusyStatus(status: number): boolean {
  return status >= 500 || status === 408 || status === 429;
}

/** The node did not answer the call; it may be tried again. */
export class NodeNoAnswerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'NodeNoAnswerError';
  }
}

/** No answer, for a request (or its body) that failed on the way. */
export function noAnswerError(cause: unknown): NodeNoAnswerError {
  return new NodeNoAnswerError(
    (cause as { message?: string } | null)?.message ||
      i18n.t('core:message.error.network_generic', {
        postProcess: 'capitalizeFirstChar',
      })
  );
}

/** The node needs its API key for the call; trying again cannot help. */
export class NodeApiKeyRequiredError extends Error {
  readonly code = NODE_API_KEY_REQUIRED;

  constructor() {
    super(i18n.t('core:qdn_publish.node_api_key_needed'));
    this.name = 'NodeApiKeyRequiredError';
  }
}

export function isNodeApiKeyRequiredError(error: unknown): boolean {
  return (
    error instanceof NodeApiKeyRequiredError ||
    (error as { code?: unknown } | null)?.code === NODE_API_KEY_REQUIRED
  );
}

/**
 * The node's final "no" to a call: its message is the answer's body, as
 * before, with Core's own error number (`{ error }`) when it gave one.
 */
export class NodeRefusalError extends Error {
  readonly status: number;
  readonly coreCode: number | null;

  constructor(body: string, status: number) {
    super(body);
    this.name = 'NodeRefusalError';
    this.status = status;
    this.coreCode = coreErrorCode(body);
  }
}

/** Core's error number in its JSON answer (`{ error }`), or null. */
function coreErrorCode(text: string): number | null {
  try {
    const code = Number(JSON.parse(text)?.error);
    return Number.isInteger(code) ? code : null;
  } catch {
    return null;
  }
}

/**
 * Core already holds the transaction: it answers TRANSACTION_INVALID (312)
 * with the reason's name in brackets, in every language. An earlier try
 * reached it even though its answer was lost.
 */
export function isAlreadyOnNode(error: unknown): boolean {
  return (
    error instanceof NodeRefusalError &&
    error.coreCode === 312 &&
    error.message.includes('(TRANSACTION_ALREADY_EXISTS)')
  );
}

/**
 * The account has as many transactions waiting for a block as the node takes
 * from one account (25 in Core as it comes). Not a "no" to this one: there is
 * room for it again once a block took some.
 */
export function isNoRoomForMore(error: unknown): boolean {
  return (
    error instanceof NodeRefusalError &&
    error.coreCode === 312 &&
    error.message.includes('(TOO_MANY_UNCONFIRMED)')
  );
}

/**
 * Core tried what it was sent and failed: REPOSITORY_ISSUE (5), which it
 * answers with a 500. For an upload that covers a file it does not take (too
 * big for its service, say), so sending the whole file again by itself would
 * be for nothing. A proxy's own 5xx has no such number.
 */
export function isCoreFailure(body: string): boolean {
  return coreErrorCode(body) === 5;
}

/** Core has no parts left to put together: the upload starts over. */
export function hasNothingToFinalize(error: unknown): boolean {
  return (
    error instanceof NodeRefusalError &&
    error.coreCode === 125 &&
    error.message.includes('No chunks found')
  );
}

/**
 * What to show of an error from the node: Core's own sentence, without the
 * JSON around it.
 */
export function readableNodeError(text: string): string {
  const json = text.match(/\{[\s\S]*\}/)?.[0];
  if (!json) return text;
  try {
    const { message } = JSON.parse(json) as { message?: unknown };
    return typeof message === 'string' && message.trim() ? message : text;
  } catch {
    return text;
  }
}

/** The error for an answer that is not ok, from its status and body. */
export function nodeAnswerError(status: number, body: string): Error {
  if (isNodeKeyRefusal(status, body)) return new NodeApiKeyRequiredError();
  if (isNodeBusyStatus(status)) return new NodeNoAnswerError(body);
  return new NodeRefusalError(body, status);
}

/** fetch, with a request that got no answer at all marked as such. */
export async function fetchFromNode(
  url: string,
  init?: RequestInit
): Promise<Response> {
  try {
    return await fetch(url, init);
  } catch (error) {
    throw noAnswerError(error);
  }
}

/** The body of an answer that is not ok; '' when it cannot be read. */
export async function refusalBody(response: Response): Promise<string> {
  try {
    return await response.text();
  } catch {
    return '';
  }
}
