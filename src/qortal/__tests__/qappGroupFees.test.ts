import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest';

// The Q-App group and name requests sign the fee their dialog showed: each
// one passes that fee to the background function as `approvedFee`, which then
// refuses a higher node fee before signing.

// ── Module mocks (hoisted before any import) ────────────────────────────────
// As in ./paymentRequests.test.ts.

vi.mock('../qortal-requests', async () =>
  (await import('./common')).qortalRequestsFactory()
);
vi.mock('../../background/background', async () => ({
  ...(await import('./common')).backgroundFactory(),
  ensureAltcoinKeyPair: vi.fn(),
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

import {
  addGroupAdminRequest,
  banFromGroupRequest,
  buyNameRequest,
  cancelGroupBanRequest,
  cancelGroupInviteRequest,
  cancelSellNameRequest,
  createGroupRequest,
  inviteToGroupRequest,
  joinGroup as joinGroupRequest,
  kickFromGroupRequest,
  leaveGroupRequest,
  registerNameRequest,
  removeGroupAdminRequest,
  sellNameRequest,
  updateGroupRequest,
  updateNameRequest,
} from '../get';
import { hasSessionPermission, isRunningGateway } from '../qortal-requests';
import {
  banFromGroup,
  buyName,
  cancelBan,
  cancelInvitationToGroup,
  cancelSellName,
  createEndpoint,
  createGroup,
  getFee,
  getSaveWallet,
  inviteToGroup,
  joinGroup,
  kickFromGroup,
  leaveGroup,
  makeAdmin,
  registerName,
  removeAdmin,
  sellName,
  updateGroup,
  updateName,
} from '../../background/background';

// ── Fixtures and helpers ─────────────────────────────────────────────────────

const BOB = 'QBobAddress00000000000000000000002';
/** Not the default 0.01, so a fee from anywhere else would not match. */
const SHOWN_FEE = '0.01230000';
const APP_INFO = { name: 'Q-Test', service: 'APP', tabId: 'tab-1' };

const GROUP = { groupId: 7, groupName: 'Group seven', isOpen: true };
const NAME_FOR_SALE = {
  name: 'goodname',
  isForSale: true,
  owner: BOB,
  salePrice: '5',
};
const NAME_NOT_FOR_SALE = { name: 'myname', isForSale: false };

/** Accepts every permission prompt and records its payload. */
function acceptPrompts() {
  const payloads: Record<string, any>[] = [];
  const listener = (event: MessageEvent) => {
    if (event.data?.action !== 'QORTAL_REQUEST_PERMISSION') return;
    payloads.push(event.data.payload);
    window.dispatchEvent(
      new MessageEvent('message', {
        data: {
          action: 'QORTAL_REQUEST_PERMISSION_RESPONSE',
          requestId: event.data.requestId,
          result: { accepted: true },
        },
        origin: window.location.origin,
        source: window,
      })
    );
  };
  window.addEventListener('message', listener);
  onTestFinished(() => window.removeEventListener('message', listener));
  return payloads;
}

/** Every node read answers `answer` (the group, or the name). */
function stubNode(answer: unknown) {
  vi.stubGlobal(
    'fetch',
    vi.fn(async () => ({
      ok: true,
      json: async () => answer,
      text: async () => JSON.stringify(answer),
    }))
  );
}

beforeEach(() => {
  vi.mocked(isRunningGateway).mockResolvedValue(false);
  vi.mocked(hasSessionPermission).mockReturnValue(false);
  vi.mocked(createEndpoint).mockImplementation(
    async (path: string) => `http://127.0.0.1:12391${path}`
  );
  vi.mocked(getSaveWallet).mockResolvedValue({ address0: 'QmyAddress' });
  vi.mocked(getFee).mockResolvedValue({ timestamp: 1, fee: SHOWN_FEE });
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

// ── The requests ─────────────────────────────────────────────────────────────

type Case = {
  request: (data: any, isFromExtension: boolean, appInfo?: any) => unknown;
  data: Record<string, unknown>;
  node: unknown;
  txType: string;
  signs: (...args: any[]) => unknown;
};

const GROUP_MEMBER = { groupId: 7, qortalAddress: BOB };

const CASES: Record<string, Case> = {
  JOIN_GROUP: {
    request: joinGroupRequest,
    data: { groupId: 7 },
    node: GROUP,
    txType: 'JOIN_GROUP',
    signs: joinGroup,
  },
  LEAVE_GROUP: {
    request: leaveGroupRequest,
    data: { groupId: 7 },
    node: GROUP,
    txType: 'LEAVE_GROUP',
    signs: leaveGroup,
  },
  INVITE_TO_GROUP: {
    request: inviteToGroupRequest,
    data: { groupId: 7, inviteTime: 3600, inviteeAddress: BOB },
    node: GROUP,
    txType: 'GROUP_INVITE',
    signs: inviteToGroup,
  },
  CANCEL_GROUP_INVITE: {
    request: cancelGroupInviteRequest,
    data: GROUP_MEMBER,
    node: GROUP,
    txType: 'CANCEL_GROUP_INVITE',
    signs: cancelInvitationToGroup,
  },
  KICK_FROM_GROUP: {
    request: kickFromGroupRequest,
    data: GROUP_MEMBER,
    node: GROUP,
    txType: 'GROUP_KICK',
    signs: kickFromGroup,
  },
  BAN_FROM_GROUP: {
    request: banFromGroupRequest,
    data: GROUP_MEMBER,
    node: GROUP,
    txType: 'GROUP_BAN',
    signs: banFromGroup,
  },
  CANCEL_GROUP_BAN: {
    request: cancelGroupBanRequest,
    data: GROUP_MEMBER,
    node: GROUP,
    txType: 'CANCEL_GROUP_BAN',
    signs: cancelBan,
  },
  ADD_GROUP_ADMIN: {
    request: addGroupAdminRequest,
    data: GROUP_MEMBER,
    node: GROUP,
    txType: 'ADD_GROUP_ADMIN',
    signs: makeAdmin,
  },
  REMOVE_GROUP_ADMIN: {
    request: removeGroupAdminRequest,
    data: GROUP_MEMBER,
    node: GROUP,
    txType: 'REMOVE_GROUP_ADMIN',
    signs: removeAdmin,
  },
  CREATE_GROUP: {
    request: createGroupRequest,
    data: {
      groupName: 'newgroup',
      type: 0,
      approvalThreshold: 0,
      minBlock: 5,
      maxBlock: 60,
    },
    node: GROUP,
    txType: 'CREATE_GROUP',
    signs: createGroup,
  },
  UPDATE_GROUP: {
    request: updateGroupRequest,
    data: {
      groupId: 7,
      newOwner: BOB,
      type: 0,
      approvalThreshold: 0,
      minBlock: 5,
      maxBlock: 60,
    },
    node: GROUP,
    txType: 'UPDATE_GROUP',
    signs: updateGroup,
  },
  REGISTER_NAME: {
    request: registerNameRequest,
    data: { name: 'myname' },
    node: NAME_NOT_FOR_SALE,
    txType: 'REGISTER_NAME',
    signs: registerName,
  },
  UPDATE_NAME: {
    request: updateNameRequest,
    data: { oldName: 'myname', newName: 'mynewname' },
    node: NAME_NOT_FOR_SALE,
    txType: 'UPDATE_NAME',
    signs: updateName,
  },
  SELL_NAME: {
    request: sellNameRequest,
    data: { nameForSale: 'myname', salePrice: '1' },
    node: NAME_NOT_FOR_SALE,
    txType: 'SELL_NAME',
    signs: sellName,
  },
  CANCEL_SELL_NAME: {
    request: cancelSellNameRequest,
    data: { nameForSale: 'goodname' },
    node: NAME_FOR_SALE,
    txType: 'CANCEL_SELL_NAME',
    signs: cancelSellName,
  },
  BUY_NAME: {
    request: buyNameRequest,
    data: { nameForSale: 'goodname' },
    node: NAME_FOR_SALE,
    txType: 'BUY_NAME',
    signs: buyName,
  },
};

describe('Q-App group and name requests sign the fee the dialog showed', () => {
  it.each(Object.entries(CASES))(
    '%s',
    async (_action, { request, data, node, txType, signs }) => {
      stubNode(node);
      const payloads = acceptPrompts();
      vi.mocked(signs).mockResolvedValue({ signature: 'SIG' });

      await expect(request(data, false, APP_INFO)).resolves.toEqual({
        signature: 'SIG',
      });

      expect(getFee).toHaveBeenCalledTimes(1);
      expect(getFee).toHaveBeenCalledWith(txType);
      expect(payloads).toHaveLength(1);
      expect(payloads[0].fee).toBe(SHOWN_FEE);
      expect(signs).toHaveBeenCalledTimes(1);
      expect(signs).toHaveBeenCalledWith(
        expect.objectContaining({ approvedFee: SHOWN_FEE })
      );
    }
  );
});

describe('SELL_NAME price', () => {
  it.each([
    ['2.3', '2.3', 2.3],
    [0.29, '0.29', 0.29],
    ['0.00000001', '0.00000001', 0.00000001],
    // The chain has room for 8 decimals.
    [1.123456789, '1.12345679', 1.12345679],
  ])('%s: the dialog shows what is signed', async (salePrice, shown, value) => {
    stubNode(NAME_NOT_FOR_SALE);
    const payloads = acceptPrompts();
    vi.mocked(sellName).mockResolvedValue({ signature: 'SIG' });

    await sellNameRequest({ nameForSale: 'myname', salePrice }, false);

    expect(payloads[0].highlightedText).toContain(`"price":"${shown}"`);
    expect(sellName).toHaveBeenCalledWith(
      expect.objectContaining({ sellPrice: value })
    );
  });

  it.each(['abc', -1, '-1', 0, '1.123456789', '2,3', NaN])(
    'refuses %s before asking the user',
    async (salePrice) => {
      stubNode(NAME_NOT_FOR_SALE);
      const payloads = acceptPrompts();

      await expect(
        sellNameRequest({ nameForSale: 'myname', salePrice }, false)
      ).rejects.toThrow('core:message.error.invalid_amount');

      expect(payloads).toEqual([]);
      expect(sellName).not.toHaveBeenCalled();
    }
  );
});
