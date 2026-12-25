import { createHash } from 'node:crypto';
import path from 'node:path';
import nacl from 'tweetnacl';
import { expect, it, vi } from 'vitest';

vi.mock('better-sqlite3', () => ({ default: class {} }));

import {
  base58Encode,
  canonicalizeForSigning,
  deriveAddressFromPublicKey,
} from './presence';
import {
  buildReticulumDmNotifySignedFields,
  verifyReticulumDmNotify,
} from './reticulum-chat';

/**
 * GO's Android code reads friends' announcements itself while the page is
 * frozen (DmAnnouncement.java, verify_signature in qortal_presence_host.py).
 * It is tested with the announcements in this file, made and signed here the
 * way the chat engine does it. Refresh with `npx vitest run -u <this file>`.
 */
const FIXTURE = path.resolve(
  __dirname,
  '../../android/app/src/test/resources/dm-announcements.tsv'
);

const keyPair = (name: string) =>
  nacl.sign.keyPair.fromSeed(
    new Uint8Array(createHash('sha256').update(name).digest())
  );
const SENDER = keyPair('dm announcement test sender');
const SENDER_KEY = base58Encode(Buffer.from(SENDER.publicKey));
const SENDER_ADDRESS = deriveAddressFromPublicKey(SENDER_KEY);
const RECIPIENT = deriveAddressFromPublicKey(
  base58Encode(Buffer.from(keyPair('dm announcement test recipient').publicKey))
);
const PEER_HASH = '00a1b2c3d4e5f60718293a4b5c6d7e8f';
const PEER_HASH_SHORT = Buffer.from(PEER_HASH, 'hex').toString('base64url');
const SIGNED_AT = 1_766_000_000_000;

function announcement(options: {
  cursor?: string;
  answers?: string;
  maxHops?: number;
  shortPeerHash?: boolean;
  onTheWay?: { h?: number; fw?: number };
}): string {
  const requestId = '0f1e2d3c4b5a69788796a5b4c3d2e1f0';
  const maxHops = options.maxHops ?? 5;
  const signed = canonicalizeForSigning(
    buildReticulumDmNotifySignedFields({
      peerAddress: RECIPIENT,
      sourcePeerHash: PEER_HASH,
      requestId,
      latestCursor: options.cursor,
      probeRequestId: options.answers,
      maxHops,
      authorAddress: SENDER_ADDRESS,
      authorPublicKey: SENDER_KEY,
      timestamp: SIGNED_AT,
    })
  );
  const d = {
    b: RECIPIENT,
    sp: options.shortPeerHash ? PEER_HASH_SHORT : PEER_HASH,
    q: requestId,
    ...(options.cursor ? { lc: options.cursor } : {}),
    ...(options.answers ? { r: options.answers } : {}),
    m: maxHops,
    ...options.onTheWay,
    p: SENDER_KEY,
    n: SIGNED_AT,
    z: base58Encode(
      Buffer.from(nacl.sign.detached(new Uint8Array(signed), SENDER.secretKey))
    ),
  };
  expect(verifyReticulumDmNotify(d, SIGNED_AT)).toBe(true);
  return [
    JSON.stringify(d),
    SENDER_ADDRESS,
    Buffer.from(signed).toString(),
  ].join('\t');
}

it('keeps the announcements for the Android tests as the engine makes them', async () => {
  const lines = [
    '# dm_notify "d" object <TAB> address of the signer <TAB> signed text.',
    '# Written by electron/src/reticulum-dm-announcements.test.ts.',
    announcement({ cursor: 'AbC-_12345' }),
    announcement({ cursor: 'AbC-_12345', shortPeerHash: true }),
    announcement({ maxHops: 0 }),
    announcement({ cursor: 'zZ09aa__bb', onTheWay: { h: 2, fw: 3 } }),
    announcement({ cursor: 'AbC-_12345', answers: '00112233445566aa' }),
  ];
  await expect(`${lines.join('\n')}\n`).toMatchFileSnapshot(FIXTURE);
});
