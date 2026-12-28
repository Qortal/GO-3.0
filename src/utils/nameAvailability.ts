import {
  ACCOUNT_NAME_MAX_BYTES,
  CHAIN_NAME_MIN_BYTES,
  cleanChainName,
} from './chainNames';
import { getBaseApiReact } from './globalApi';
import { utf8ByteLength } from './qdnMetadataLimits';

/** Core's error number for a name nobody has. */
const NAME_UNKNOWN = 401;

export type NameCheckResult =
  | 'available'
  | 'not-available'
  | 'bad-length'
  | 'check-failed';

/**
 * Whether `name` can still be registered. It is free only when the node says
 * that nobody has it, by the error number: Core writes the message in the
 * phone's language. Any other answer, or none, is a check that failed.
 */
export async function checkNameAvailability(
  name: string
): Promise<NameCheckResult> {
  const cleanName = cleanChainName(name);
  const bytes = utf8ByteLength(cleanName);
  if (bytes < CHAIN_NAME_MIN_BYTES || bytes > ACCOUNT_NAME_MAX_BYTES) {
    return 'bad-length';
  }
  try {
    const response = await fetch(
      `${getBaseApiReact()}/names/${encodeURIComponent(cleanName)}`
    );
    const data = await response.json();
    if (response.status === 404 && data?.error === NAME_UNKNOWN) {
      return 'available';
    }
    if (typeof data?.name === 'string') return 'not-available';
  } catch {
    // No connection, or an answer that isn't JSON.
  }
  return 'check-failed';
}
