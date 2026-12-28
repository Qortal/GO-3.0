import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// src/test/setup.ts stubs asmcrypto out; address checks need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
vi.mock('../../background/background.ts', () => ({ getPublicKey: vi.fn() }));

import { getPublicKey } from '../../background/background.ts';
import Base58Untyped from '../../encryption/Base58';
import publicKeyToAddressUntyped from '../../utils/generateWallet/publicKeyToAddress';
import { findPeerPublicKey, withPeerPublicKey } from './peerPublicKey';

const Base58 = Base58Untyped as any;
const publicKeyToAddress = publicKeyToAddressUntyped as any;
const account = (seed: number) => {
  const bytes = new Uint8Array(32).map((_, i) => (seed * 31 + i * 7) & 0xff);
  return {
    key: Base58.encode(bytes) as string,
    address: String(publicKeyToAddress(bytes)),
  };
};
const me = account(1);
const peer = account(2);
const other = account(3);

const askNode = vi.mocked(getPublicKey);
const getStatus = vi.fn();
const getDirectE2eState = vi.fn();
const online = (...keys: unknown[]) => ({
  online: true,
  lastSeen: 1,
  sessions: keys.map((publicKey) => ({ publicKey })),
});
const messages = (peerPublicKey: string | null) => ({
  success: true,
  conversationId: 'c',
  encrypted: false,
  streams: [],
  peerPublicKey,
});
const find = (options?: Parameters<typeof findPeerPublicKey>[2]) =>
  findPeerPublicKey(me.address, peer.address, options);

beforeEach(() => {
  askNode
    .mockReset()
    .mockRejectedValue(new Error("Cannot fetch recipient's public key"));
  getStatus.mockReset().mockResolvedValue(online());
  getDirectE2eState.mockReset().mockResolvedValue(messages(null));
  (window as any).presence = { getStatus };
  (window as any).reticulumChat = { getDirectE2eState };
});

afterEach(() => {
  vi.useRealTimers();
  delete (window as any).presence;
  delete (window as any).reticulumChat;
});

describe('findPeerPublicKey', () => {
  it('uses a key already known without asking anywhere', async () => {
    expect(await find({ known: ['', undefined, other.key, peer.key] })).toBe(
      peer.key
    );
    expect(getStatus).not.toHaveBeenCalled();
    expect(getDirectE2eState).not.toHaveBeenCalled();
    expect(askNode).not.toHaveBeenCalled();
  });

  it('takes the peer’s own key from their online status', async () => {
    getStatus.mockResolvedValue(online(other.key, undefined, peer.key));
    expect(await find()).toBe(peer.key);
    expect(getStatus).toHaveBeenCalledWith(peer.address);
    expect(askNode).not.toHaveBeenCalled();
  });

  it('takes it from their stored messages', async () => {
    getStatus.mockResolvedValue(online(other.key));
    getDirectE2eState.mockResolvedValue(messages(peer.key));
    expect(await find()).toBe(peer.key);
    expect(getDirectE2eState).toHaveBeenCalledWith(me.address, peer.address);
    expect(askNode).not.toHaveBeenCalled();
  });

  it('asks the node last, and trims its answer', async () => {
    getStatus.mockRejectedValue(new Error('no presence'));
    getDirectE2eState.mockResolvedValue(messages(other.key));
    askNode.mockResolvedValue(` ${peer.key}\n`);
    expect(await find()).toBe(peer.key);
    expect(askNode).toHaveBeenCalledWith(peer.address);
  });

  it('is empty when nobody has the key or only somebody else’s', async () => {
    expect(await find()).toBe('');
    askNode.mockResolvedValue(other.key);
    expect(await find({ known: [other.key] })).toBe('');
    delete (window as any).presence;
    delete (window as any).reticulumChat;
    expect(await find()).toBe('');
  });

  it('gives up once, whatever does not answer', async () => {
    vi.useFakeTimers();
    getStatus.mockResolvedValue(online());
    getDirectE2eState.mockReturnValue(new Promise(() => undefined));
    let found: string | undefined;
    void find({ timeoutMs: 1_000 }).then((key) => (found = key));
    await vi.advanceTimersByTimeAsync(999);
    expect(found).toBeUndefined();
    await vi.advanceTimersByTimeAsync(1);
    expect(found).toBe('');
    expect(askNode).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('looks nothing up for text that is no address', async () => {
    const mistyped = `${peer.address.slice(0, 10)}${
      peer.address[10] === 'A' ? 'B' : 'A'
    }${peer.address.slice(11)}`;
    expect(await findPeerPublicKey(me.address, mistyped)).toBe('');
    expect(await findPeerPublicKey(me.address, '')).toBe('');
    expect(getStatus).not.toHaveBeenCalled();
    expect(askNode).not.toHaveBeenCalled();
  });
});

describe('withPeerPublicKey', () => {
  const saved = { name: 'peer', addedAt: 5, eventId: 'add' };
  const friends = (publicKey: string) => ({
    [peer.address]: { ...saved, publicKey },
    [other.address]: { publicKey: other.key, addedAt: 1 },
  });

  it('fills a missing key and replaces a wrong one', () => {
    for (const before of [friends(''), friends(other.key)]) {
      const after = withPeerPublicKey(before, peer.address, peer.key);
      expect(after).toEqual(friends(peer.key));
      expect(after[other.address]).toBe(before[other.address]);
    }
  });

  it('leaves everything else as it is', () => {
    const right = friends(peer.key);
    expect(withPeerPublicKey(right, peer.address, peer.key)).toBe(right);
    const missing = friends('');
    expect(withPeerPublicKey(missing, peer.address, other.key)).toBe(missing);
    expect(withPeerPublicKey(missing, peer.address, undefined)).toBe(missing);
    expect(withPeerPublicKey(missing, me.address, me.key)).toBe(missing);
  });
});
