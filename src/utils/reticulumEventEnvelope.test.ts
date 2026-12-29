import { describe, expect, it } from 'vitest';
import { mergeReticulumPayloadWithVerifiedEnvelope } from './reticulumEventEnvelope';

describe('Reticulum renderer event envelope', () => {
  it('keeps verified metadata authoritative over payload fields', () => {
    const payload = {
      messageText: 'hello',
      sender: 'spoofed-address',
      senderName: 'Spoofed name',
      signature: 'spoofed-event',
      timestamp: 1,
      channelId: 'spoofed-channel',
      chatReference: 'spoofed-target',
      eventType: 'delete',
      privilegedMentionAuthorized: true,
      expiresAt: 1,
    };
    const envelope = {
      sender: 'verified-address',
      senderName: 'Verified name',
      signature: 'verified-event',
      timestamp: 42,
      channelId: 'general',
      chatReference: 'verified-target',
      eventType: 'edit',
      privilegedMentionAuthorized: false,
      expiresAt: 100,
    };

    const merged = mergeReticulumPayloadWithVerifiedEnvelope(payload, envelope);
    expect(merged).toMatchObject(envelope);
    expect(merged.decryptedData).toBe(payload);
  });

  it('does not expose reserved fields omitted by the envelope', () => {
    const payload = {
      messageText: 'hello',
      reticulumDirect: true,
      recipientAddress: 'spoofed-recipient',
      groupId: 999,
      // Only the engine and the chat say that a message was edited.
      isEdit: true,
      editTimestamp: 1,
      editTimestamps: [1],
    };

    const merged = mergeReticulumPayloadWithVerifiedEnvelope(payload, {
      reticulumChat: true,
    });
    expect(merged).toMatchObject({
      messageText: 'hello',
      reticulumChat: true,
    });
    expect(merged).not.toHaveProperty('reticulumDirect');
    expect(merged).not.toHaveProperty('isEdit');
    expect(merged).not.toHaveProperty('editTimestamp');
    expect(merged).not.toHaveProperty('editTimestamps');
    expect(merged).not.toHaveProperty('recipientAddress');
    expect(merged).not.toHaveProperty('groupId');
    expect(merged.decryptedData).toBe(payload);
  });

  it('does not let a payload fake a post delivery tick', () => {
    const payload = {
      messageText: 'hello',
      localPostDeliverySince: 1,
      localPostOwnDeviceAt: 2,
      localPostMemberAt: 3,
      reticulumPostDeliverySince: 1,
      reticulumPostOwnDeviceAt: 2,
      reticulumPostMemberAt: 3,
    };

    const untracked = mergeReticulumPayloadWithVerifiedEnvelope(payload, {
      reticulumChat: true,
    });
    for (const field of [
      'localPostDeliverySince',
      'localPostOwnDeviceAt',
      'localPostMemberAt',
      'reticulumPostDeliverySince',
      'reticulumPostOwnDeviceAt',
      'reticulumPostMemberAt',
    ]) {
      expect(untracked).not.toHaveProperty(field);
    }

    // The engine's own values (copied into the envelope) are kept.
    const tracked = mergeReticulumPayloadWithVerifiedEnvelope(payload, {
      reticulumChat: true,
      reticulumPostDeliverySince: 100,
    });
    expect(tracked.reticulumPostDeliverySince).toBe(100);
    expect(tracked).not.toHaveProperty('reticulumPostOwnDeviceAt');
    expect(tracked).not.toHaveProperty('reticulumPostMemberAt');
    expect(tracked.decryptedData).toBe(payload);
  });

  it('does not let a payload set the encryption fields of a chat item', () => {
    // An opened payload is spread onto the chat item: it can't pose as an
    // envelope, as the engine's payload state, or as the item's own marks.
    const payload = {
      messageText: 'hello',
      e2e: 1,
      s: 'a',
      kn: 3,
      kf: '0123456789abcdef',
      n: 'nonce',
      c: 'ciphertext',
      expiresInMs: 1,
      openedPayload: '{"messageText":"other"}',
      payloadState: 'opened',
      reticulumPayloadPending: 'waiting_key',
      reticulumPayloadState: 'opened',
      reticulumNotEncrypted: false,
      // Nor can it make a message look admins only.
      e2eScope: 'a',
    };

    const merged = mergeReticulumPayloadWithVerifiedEnvelope(payload, {
      reticulumChat: true,
    });
    expect(Object.keys(merged).sort()).toEqual([
      'decryptedData',
      'messageText',
      'reticulumChat',
    ]);
    expect(merged.decryptedData).toBe(payload);
  });
});
