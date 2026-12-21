import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// A key publish GO refused keeps its NODE_TX_REFUSED code (REENCRYPT_GROUP_KEYS
// passes it on to the Q-App), and Q-Mail is encrypted only to the key that
// derives its recipient's address.

const NODE = 'http://127.0.0.1:12391';

// src/test/setup.ts stubs asmcrypto out; address checks need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
vi.mock('../background/background.ts', () => ({
  getBaseApi: vi.fn(async () => 'http://127.0.0.1:12391'),
}));
vi.mock('../background/background', () => ({
  getBaseApi: vi.fn(async () => 'http://127.0.0.1:12391'),
}));
vi.mock('../qdn/publish/publish.ts', () => ({
  publishData: vi.fn(async () => ({ signature: 'PUBLISHED' })),
}));
vi.mock('../qdn/encryption/group-encryption.ts', () => ({
  createSymmetricKeyAndNonce: vi.fn(() => ({
    messageKey: btoa(String.fromCharCode(...new Array(32).fill(7))),
    nonce: 'N',
  })),
  decryptGroupData: vi.fn(),
  encryptDataGroup: vi.fn(() => 'ENCRYPTED'),
  objectToBase64: vi.fn(async () => 'BASE64'),
}));
vi.mock('../utils/chromeStorage.ts', () => ({
  getData: vi.fn(async (key: string) => {
    if (key === 'keyPair') return { privateKey: 'PRIV', publicKey: 'PUB' };
    if (key === 'walletInfo') return { address0: 'QselfAddress' };
    throw new Error(`No ${key}`);
  }),
}));

import Base58Untyped from './Base58';
import publicKeyToAddressUntyped from '../utils/generateWallet/publicKeyToAddress';
import {
  encryptAndPublishSymmetricKeyGroupChat,
  sendPrivateQmail,
} from './encryption';
import { encryptDataGroup } from '../qdn/encryption/group-encryption.ts';
import { publishData } from '../qdn/publish/publish.ts';
import { NodeTxRefusedError } from '../transactions/nodeTxCheck';

/* eslint-disable @typescript-eslint/no-explicit-any */
const Base58 = Base58Untyped as any;
const publicKeyToAddress = publicKeyToAddressUntyped as any;
/* eslint-enable @typescript-eslint/no-explicit-any */

function account(fill: number) {
  const bytes = new Uint8Array(32).fill(fill);
  return {
    publicKey: Base58.encode(bytes) as string,
    address: String(publicKeyToAddress(bytes)),
  };
}

const memberA = account(11);
const memberB = account(12);
const accountC = account(13);

/**
 * A node with group 7 = [Member-A, Member-B] whose admin is the signed-in
 * account, the given account records and the given extra answers by path.
 */
function stubNode(
  accounts: Record<string, { publicKey?: string }>,
  extra: Record<string, unknown> = {}
) {
  const fetchMock = vi.fn(async (url: string) => {
    const path = url.slice(NODE.length);
    let body: unknown;
    if (path in extra) {
      body = extra[path];
    } else if (
      path.startsWith('/groups/members/7') &&
      path.includes('onlyAdmins')
    ) {
      body = { members: [{ member: 'QselfAddress' }] };
    } else if (path.startsWith('/groups/members/7')) {
      body = {
        members: [{ member: memberA.address }, { member: memberB.address }],
      };
    } else if (path.startsWith('/addresses/balance/')) {
      body = 100;
    } else if (path.startsWith('/transactions/unitfee')) {
      body = 1000000;
    } else if (path.startsWith('/names/primary/')) {
      body = { name: 'Publisher' };
    } else if (path.startsWith('/addresses/')) {
      const address = path.slice('/addresses/'.length);
      body = { address, ...(accounts[address] || {}) };
    } else {
      throw new Error(`unexpected request ${url}`);
    }
    const text = typeof body === 'string' ? body : JSON.stringify(body);
    return { ok: true, json: async () => body, text: async () => text };
  });
  vi.stubGlobal('fetch', fetchMock);
  return fetchMock;
}

beforeEach(() => {
  vi.mocked(encryptDataGroup).mockClear();
  vi.mocked(publishData).mockClear();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('a key publish GO refused', () => {
  it('keeps the NODE_TX_REFUSED code and the reason', async () => {
    stubNode({
      [memberA.address]: { publicKey: memberA.publicKey },
      [memberB.address]: { publicKey: memberB.publicKey },
    });
    vi.mocked(publishData).mockRejectedValueOnce(
      new NodeTxRefusedError('identifier', 'The node changed the transaction')
    );
    await expect(
      encryptAndPublishSymmetricKeyGroupChat({ groupId: 7, previousData: null })
    ).rejects.toMatchObject({
      code: 'NODE_TX_REFUSED',
      message: 'The node changed the transaction',
    });
  });
});

describe('sendPrivateQmail recipient key', () => {
  it('encrypts to the recipient key when it derives the owner address', async () => {
    stubNode(
      {},
      {
        '/names/memberA': { name: 'memberA', owner: memberA.address },
        [`/addresses/publickey/${memberA.address}`]: memberA.publicKey,
      }
    );
    await sendPrivateQmail({
      recipientName: 'memberA',
      subject: 's',
      htmlBody: '<p>b</p>',
    });
    expect(vi.mocked(encryptDataGroup).mock.calls[0][0].publicKeys).toEqual([
      memberA.publicKey,
    ]);
    expect(publishData).toHaveBeenCalledTimes(1);
  });

  it('sends nothing when the node returns another key', async () => {
    stubNode(
      {},
      {
        '/names/memberA': { name: 'memberA', owner: memberA.address },
        [`/addresses/publickey/${memberA.address}`]: accountC.publicKey,
      }
    );
    await expect(
      sendPrivateQmail({
        recipientName: 'memberA',
        subject: 's',
        htmlBody: '<p>b</p>',
      })
    ).rejects.toThrow();
    expect(encryptDataGroup).not.toHaveBeenCalled();
    expect(publishData).not.toHaveBeenCalled();
  });
});
