import { afterEach, describe, expect, it, onTestFinished, vi } from 'vitest';

// SESSION_PERMISSIONS: a permission that only covers desktop Hub actions GO
// doesn't offer (PRIVATE_DATA_CHANNEL) is left out, and the rest of the
// request still goes through.

// ── Module mocks (hoisted before any import) ────────────────────────────────
// Same factories as ./approvalAttribution.test.ts.

vi.mock('../qortal-requests', async () => ({
  ...(await import('./common')).qortalRequestsFactory(),
  VALID_SESSION_PERMISSIONS: ['GET_USER_ACCOUNT', 'JOIN_GROUP'],
}));
vi.mock('../../background/background', async () => ({
  ...(await import('./common')).backgroundFactory(),
  ensureAltcoinKeyPair: vi.fn(),
  waitForAltcoinKeys: vi.fn(),
  resolveRecipient: vi.fn(),
}));
vi.mock('../../encryption/encryption', async () =>
  (await import('./common')).encryptionFactory()
);
vi.mock('../../components/Chat/AdminSpaceInner', async () =>
  (await import('./common')).adminSpaceFactory()
);
vi.mock('../../components/Chat/MessageDisplay', async () =>
  (await import('./common')).messageDisplayFactory()
);
vi.mock('../../components/Group/groupApi', async () =>
  (await import('./common')).groupApiFactory()
);
vi.mock('../../components/Group/groupDataPublishes', async () =>
  (await import('./common')).groupDataPublishesFactory()
);
vi.mock('../../components/Group/groupValidation', async () =>
  (await import('./common')).groupValidationFactory()
);
vi.mock('../../qdn/encryption/group-encryption', async () =>
  (await import('./common')).groupEncryptionFactory()
);
vi.mock('../../qdn/publish/publish', async () =>
  (await import('./common')).publishFactory()
);
vi.mock('../../transactions/TradeBotCreateRequest', async () =>
  (await import('./common')).tradeBotCreateFactory()
);
vi.mock('../../transactions/TradeBotDeleteRequest', async () =>
  (await import('./common')).tradeBotDeleteFactory()
);
vi.mock('../../transactions/signTradeBotTransaction', async () =>
  (await import('./common')).signTradeBotFactory()
);
vi.mock('../../transactions/transactions', async () =>
  (await import('./common')).transactionsFactory()
);
vi.mock('../../utils/events', async () =>
  (await import('./common')).eventsFactory()
);
vi.mock('../../utils/fileReading/index', async () =>
  (await import('./common')).fileReadingFactory()
);
vi.mock('../../utils/memeTypes', async () =>
  (await import('./common')).mimeTypesFactory()
);
vi.mock('../../utils/queue/queue', async () =>
  (await import('./common')).queueFactory()
);
vi.mock('../../utils/utils', async () =>
  (await import('./common')).utilsFactory()
);
vi.mock('short-unique-id', async () =>
  (await import('./common')).shortUidFactory()
);
vi.mock('../../utils/decode', async () =>
  (await import('./common')).decodeFactory()
);
vi.mock('i18next', () => ({
  default: {
    t: (key: string, options?: Record<string, unknown>) => {
      const params = { ...(options || {}) };
      delete params.postProcess;
      return Object.keys(params).length
        ? `${key} ${JSON.stringify(params)}`
        : key;
    },
  },
}));
vi.mock('aes-js', async () => (await import('./common')).aesFactory());
vi.mock('../../hooks/useQortalMessageListener', async () =>
  (await import('./common')).messageListenerFactory()
);

// ── Imports (after mocks) ────────────────────────────────────────────────────

import { sessionPermissions } from '../get';
import { setSessionPermissions } from '../qortal-requests';

const APP_INFO = { name: 'Some-App', service: 'APP', tabId: 'tab-1' };

/** Answers every permission prompt and records what it listed. */
function answerPrompts(accepted: boolean) {
  const listed: unknown[] = [];
  const listener = (event: MessageEvent) => {
    if (event.data?.action !== 'QORTAL_REQUEST_PERMISSION') return;
    listed.push(event.data?.payload?.details?.permissions);
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          action: 'QORTAL_REQUEST_PERMISSION_RESPONSE',
          requestId: event.data.requestId,
          result: { accepted },
        },
        origin: window.location.origin,
        source: window,
      })
    );
  };
  window.addEventListener('message', listener);
  onTestFinished(() => window.removeEventListener('message', listener));
  return listed;
}

afterEach(() => {
  vi.clearAllMocks();
});

describe('SESSION_PERMISSIONS with a permission GO does not offer', () => {
  it('asks for and grants the others only', async () => {
    const listed = answerPrompts(true);
    await expect(
      sessionPermissions(
        { permissions: ['GET_USER_ACCOUNT', 'PRIVATE_DATA_CHANNEL'] },
        true,
        APP_INFO
      )
    ).resolves.toBe(true);
    expect(listed).toEqual([['GET_USER_ACCOUNT']]);
    expect(setSessionPermissions).toHaveBeenCalledWith('tab-1', 'Some-App', [
      'GET_USER_ACCOUNT',
    ]);
  });

  it('answers at once, without a dialog, when it is the only one', async () => {
    const listed = answerPrompts(true);
    await expect(
      sessionPermissions(
        { permissions: ['PRIVATE_DATA_CHANNEL'] },
        true,
        APP_INFO
      )
    ).resolves.toBe(true);
    expect(listed).toEqual([]);
    expect(setSessionPermissions).not.toHaveBeenCalled();
  });

  it('still refuses an unknown permission', async () => {
    const listed = answerPrompts(true);
    await expect(
      sessionPermissions(
        { permissions: ['GET_USER_ACCOUNT', 'SOMETHING_NEW'] },
        true,
        APP_INFO
      )
    ).rejects.toThrow('Invalid permissions: SOMETHING_NEW');
    expect(listed).toEqual([]);
  });

  it('still refuses an empty list', async () => {
    await expect(
      sessionPermissions({ permissions: [] }, true, APP_INFO)
    ).rejects.toThrow('permissions array is required');
  });
});
