import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Module mocks (hoisted before any import) ────────────────────────────────
// Factories live in ./common.ts; async dynamic import is used because vi.mock()
// is hoisted before regular imports.

vi.mock('../qortal-requests', async () =>
  (await import('./common')).qortalRequestsFactory()
);
vi.mock('../../background/background', async () =>
  (await import('./common')).backgroundFactory()
);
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
vi.mock('i18next', async () => (await import('./common')).i18nFactory());
vi.mock('../../i18n/i18n', async () =>
  (await import('./common')).i18nFactory()
);
vi.mock('aes-js', async () => (await import('./common')).aesFactory());
vi.mock('../../encryption/Base58', async () =>
  (await import('./common')).base58Factory()
);
vi.mock('../../encryption/ed2curve', async () =>
  (await import('./common')).ed2curveFactory()
);
vi.mock('../../encryption/nacl-fast', async () =>
  (await import('./common')).naclFactory()
);
vi.mock('asmcrypto.js', async () =>
  (await import('./common')).asmcryptoFactory()
);
vi.mock('../../hooks/useQortalMessageListener', async () =>
  (await import('./common')).messageListenerFactory()
);
vi.mock('../qapp-save-file', async () =>
  (await import('./common')).messageListenerFactory()
);
vi.mock('../../components/Group/groupKeyUnionLoader', () => ({
  loadGroupKeyUnion: vi.fn(),
}));

// ── Imports (after mocks) ────────────────────────────────────────────────────

import {
  decryptQortalGroupData,
  encryptQortalGroupData,
  reEncryptQortalKeys,
} from '../get';
import {
  createEndpoint,
  getSaveWallet,
  sendChatGroup,
  sendChatNotification,
} from '../../background/background';
import {
  assertSignedInGroupAdmin,
  encryptAndPublishSymmetricKeyGroupChat,
} from '../../encryption/encryption';
import { loadGroupKeyUnion } from '../../components/Group/groupKeyUnionLoader';
import { getPublishesFromAdminsAdminSpace } from '../../components/Chat/AdminSpaceInner';
import {
  getGroupAdmins,
  getPublishesFromAdmins,
} from '../../components/Group/groupApi';
import { noAdminNames } from '../../components/Group/adminKeyFiles';
import { NodeTxRefusedError } from '../../transactions/nodeTxCheck';
import { simulatePermission } from './common';

// ── Helpers ──────────────────────────────────────────────────────────────────

// The searches answer as groupApi's do: no names, no search.
const searchAnswer = async (names: string[]) =>
  names.length
    ? { name: names[0], identifier: 'key-file', created: 1 }
    : noAdminNames();

const adminsWithoutNames = {
  names: [],
  addresses: ['Q-admin-without-name'],
  both: [],
};
const noAdminsListed = { names: [], addresses: [], both: [] };

let nextGroupId = 900;

beforeEach(() => {
  vi.mocked(createEndpoint).mockImplementation(
    async (path: string) => `http://localhost${path}`
  );
  vi.mocked(getPublishesFromAdmins).mockImplementation(searchAnswer as any);
  vi.mocked(getPublishesFromAdminsAdminSpace).mockImplementation(
    searchAnswer as any
  );
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// ── Tests ────────────────────────────────────────────────────────────────────

describe('Q-App group data requests for a group whose admins have no registered name', () => {
  const requests = [
    ['ENCRYPT_QORTAL_GROUP_DATA', encryptQortalGroupData],
    ['DECRYPT_QORTAL_GROUP_DATA', decryptQortalGroupData],
  ] as const;
  const keys = [
    ['group key', false, getPublishesFromAdmins],
    ['admin key', true, getPublishesFromAdminsAdminSpace],
  ] as const;

  describe.each(requests)('%s', (_name, request) => {
    it.each(keys)(
      'answers that no admin has a registered name, and fetches no %s file',
      async (_key, isAdmins, search) => {
        const groupId = nextGroupId++;
        vi.mocked(getGroupAdmins).mockResolvedValue(adminsWithoutNames);
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        await expect(
          request({ groupId, isAdmins, data64: 'aGVsbG8=' }, undefined)
        ).rejects.toThrow('group:message.error.no_admin_names');
        expect(search).toHaveBeenCalledWith([], groupId);
        expect(createEndpoint).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
      }
    );

    it.each(keys)(
      'keeps answering "no group key" for a group Core lists no admins of (%s)',
      async (_key, isAdmins) => {
        const groupId = nextGroupId++;
        vi.mocked(getGroupAdmins).mockResolvedValue(noAdminsListed);
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        await expect(
          request({ groupId, isAdmins, data64: 'aGVsbG8=' }, undefined)
        ).rejects.toThrow('question:message.error.no_group_key');
        expect(createEndpoint).not.toHaveBeenCalled();
        expect(fetch).not.toHaveBeenCalled();
      }
    );
  });
});

describe('REENCRYPT_GROUP_KEYS for a group whose admins have no registered name', () => {
  it('answers that no admin has a registered name and publishes no key', async () => {
    const groupId = nextGroupId++;
    vi.mocked(getSaveWallet).mockResolvedValue({ address0: 'Q-owner' });
    vi.mocked(assertSignedInGroupAdmin).mockResolvedValue({
      address: 'Q-owner',
      admins: ['Q-owner'],
    });
    // The merged key list answers as the loader does when no admin has a
    // name: no search was made.
    vi.mocked(loadGroupKeyUnion).mockResolvedValue({
      status: 'no_admin_names',
      groupId,
      scope: 'g',
      entries: [],
      collisions: [],
    } as any);
    const fetch = vi.fn(async (url: string) => {
      if (url === `http://localhost/groups/${groupId}`) {
        return {
          ok: true,
          json: async () => ({ owner: 'Q-owner', groupName: 'Test group' }),
        };
      }
      throw new Error(`unexpected request ${url}`);
    });
    vi.stubGlobal('fetch', fetch);
    simulatePermission(true);

    await expect(reEncryptQortalKeys({ groupId }, false, {})).rejects.toThrow(
      'group:message.error.no_admin_names'
    );
    expect(loadGroupKeyUnion).toHaveBeenCalledWith(
      groupId,
      'g',
      expect.objectContaining({ account: 'Q-owner' })
    );
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(encryptAndPublishSymmetricKeyGroupChat).not.toHaveBeenCalled();
    expect(sendChatGroup).not.toHaveBeenCalled();
    expect(sendChatNotification).not.toHaveBeenCalled();
  });
});

describe("REENCRYPT_GROUP_KEYS when GO refuses the node's key publish", () => {
  it('answers the Q-App with the NODE_TX_REFUSED code and the reason', async () => {
    const groupId = nextGroupId++;
    vi.mocked(getSaveWallet).mockResolvedValue({ address0: 'Q-owner' });
    vi.mocked(assertSignedInGroupAdmin).mockResolvedValue({
      address: 'Q-owner',
      admins: ['Q-owner'],
    });
    // No key file yet: the first key is published.
    vi.mocked(loadGroupKeyUnion).mockResolvedValue({
      status: 'no_file',
      groupId,
      scope: 'g',
      entries: [],
      collisions: [],
    } as any);
    vi.mocked(encryptAndPublishSymmetricKeyGroupChat).mockRejectedValueOnce(
      new NodeTxRefusedError('identifier', 'The node changed the transaction')
    );
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({
        ok: true,
        json: async () => ({ owner: 'Q-owner', groupName: 'Test group' }),
      }))
    );
    simulatePermission(true);
    const consoleError = vi
      .spyOn(console, 'error')
      .mockImplementation(() => undefined);

    await expect(
      reEncryptQortalKeys({ groupId }, false, {})
    ).rejects.toMatchObject({
      code: 'NODE_TX_REFUSED',
      message: 'The node changed the transaction',
    });
    expect(encryptAndPublishSymmetricKeyGroupChat).toHaveBeenCalledWith({
      groupId,
      previousData: null,
      account: 'Q-owner',
    });
    consoleError.mockRestore();
  });
});
