import i18n from 'i18next';
import { serializeQortalRequestError } from './qortal-request-errors';

/**
 * The error fields of a request's answer for a request whose Q-Apps read
 * `error` as the message: `error` stays the message, as before, and a coded
 * error (such as NODE_TX_REFUSED) also gets `code`. An error with no message
 * answers "Unknown error" in GO's language.
 *
 * GO's own; qortal-request-errors.ts stays as on the desktop Hub.
 */
export function qortalRequestErrorFields(error: unknown): {
  error: string;
  code?: string;
} {
  const { code } = serializeQortalRequestError(error);
  const message = (error as { message?: unknown } | null | undefined)?.message;
  const text =
    typeof message === 'string' && message
      ? message
      : typeof error === 'string' && error
        ? error
        : i18n.t('question:message.error.unknown_error', {
            postProcess: 'capitalizeFirstChar',
          });
  return { error: text, ...(code ? { code } : {}) };
}
