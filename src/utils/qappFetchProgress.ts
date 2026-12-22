/**
 * GO's end of the Q-App download reports (see qappFetchReporter.ts). GO
 * follows each download out of sight; a save the Q-App then asks for carries
 * on from it (qdnDownloadNotifications.ts).
 */
import { reportPublicNodeTrouble } from '../publicNode/publicNodeWatch';
import { getBaseApiReact } from './globalApi';
import {
  parseQappFetchMessage,
  type QappFetchMessage,
} from './qappFetchReporter';
import {
  beginQappFetch,
  cancelQappFetch,
  completeQappFetch,
  failQappFetch,
  reportQappFetchProgress,
} from './qdnDownloadNotifications';

const qappFetchTransferId = (message: QappFetchMessage): string =>
  `qapp-fetch:${message.id}`;

/** Q-App frames are served by GO's node; reports from anywhere else are not ours. */
function nodeOrigin(): string | null {
  try {
    return new URL(getBaseApiReact()).origin;
  } catch {
    return null;
  }
}

function handleQappFetchMessage(message: QappFetchMessage): void {
  const id = qappFetchTransferId(message);
  switch (message.phase) {
    case 'start':
      // No file-name lookup: nothing shows until a save names the file.
      beginQappFetch(id, message.name, message.total);
      break;
    case 'progress':
      reportQappFetchProgress(id, message.loaded, message.total);
      break;
    case 'done':
      completeQappFetch(id);
      break;
    case 'error':
      failQappFetch(id);
      break;
    case 'cancel':
      cancelQappFetch(id);
      break;
    case 'node-trouble':
      reportPublicNodeTrouble();
      break;
  }
}

export function startQappFetchProgressListener(): () => void {
  const onMessage = (event: MessageEvent) => {
    const message = parseQappFetchMessage(event.data);
    if (!message) return;
    const origin = nodeOrigin();
    if (!origin || event.origin !== origin) return;
    handleQappFetchMessage(message);
  };
  window.addEventListener('message', onMessage);
  return () => window.removeEventListener('message', onMessage);
}
