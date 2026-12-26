import { describe, expect, it } from 'vitest';
import {
  isAlertableReticulumDm,
  shouldNotifyForReticulumDm,
} from './reticulumDmNotifications';

const MY_ADDRESS = 'Qmy-address';
const FRIEND_ADDRESS = 'Qfriend-address';
const NOW = 100_000;

const event = {
  eventId: 'event-1',
  eventType: 'message',
  senderAddress: FRIEND_ADDRESS,
  recipientAddress: MY_ADDRESS,
  timestamp: NOW,
};

const friends = {
  [FRIEND_ADDRESS]: {
    publicKey: 'friend-public-key',
    name: 'Alice',
    addedAt: 1,
  },
};

const shouldNotify = (overrides: Record<string, unknown> = {}) =>
  shouldNotifyForReticulumDm({
    event,
    friendsByAddress: friends,
    listeningSince: NOW,
    now: NOW,
    myAddress: MY_ADDRESS,
    hubIsBeingViewed: false,
    ...overrides,
  });

describe('Reticulum DM OS notifications', () => {
  it('notifies for a new incoming message from a friend while the Hub is not viewed', () => {
    expect(shouldNotify()).toBe(true);
  });

  it('does not notify while the Hub is being viewed', () => {
    expect(shouldNotify({ hubIsBeingViewed: true })).toBe(false);
  });

  it('does not notify for a sender outside the friends list', () => {
    expect(shouldNotify({ friendsByAddress: {} })).toBe(false);
  });

  it('does not notify for local messages or non-message events', () => {
    expect(
      shouldNotify({
        event: {
          ...event,
          senderAddress: MY_ADDRESS,
          recipientAddress: FRIEND_ADDRESS,
        },
      })
    ).toBe(false);
    expect(
      shouldNotify({ event: { ...event, eventType: 'reaction_add' } })
    ).toBe(false);
  });

  it('does not notify for history imported before this listener session', () => {
    expect(
      shouldNotify({ event: { ...event, timestamp: NOW - 60_001 } })
    ).toBe(false);
  });

  it('notifies for a message sent after GO last ran that arrives by catch-up', () => {
    const lastRunMark = NOW - 30_000;
    expect(
      shouldNotify({
        event: { ...event, timestamp: lastRunMark + 1 },
        lastRunMark,
        listeningSince: NOW + 3_600_000,
        now: NOW + 3_600_000,
      })
    ).toBe(true);
  });

  it('does not notify for catch-up history from before GO last ran', () => {
    const lastRunMark = NOW;
    expect(
      shouldNotify({
        event: { ...event, timestamp: lastRunMark - 60_001 },
        lastRunMark,
        listeningSince: NOW + 3_600_000,
        now: NOW + 3_600_000,
      })
    ).toBe(false);
  });

  it('does not notify for catch-up older than 7 days', () => {
    const now = NOW + 8 * 24 * 60 * 60 * 1000;
    expect(
      shouldNotify({
        event: { ...event, timestamp: NOW + 1 },
        lastRunMark: NOW,
        listeningSince: now,
        now,
      })
    ).toBe(false);
  });

  it('does not notify for an event already read on another device', () => {
    expect(
      shouldNotify({ event: { ...event, readByOwner: true } })
    ).toBe(false);
  });
});

describe('isAlertableReticulumDm', () => {
  const isAlertable = (overrides: Record<string, unknown> = {}) =>
    isAlertableReticulumDm({
      event: { ...event, senderAddress: 'Qnot-a-friend' },
      listeningSince: NOW,
      now: NOW,
      myAddress: MY_ADDRESS,
      hubIsBeingViewed: false,
      ...overrides,
    });

  it('accepts a new message whoever sent it', () => {
    expect(isAlertable()).toBe(true);
  });

  it('keeps every other condition of a friend alert', () => {
    const stranger = { ...event, senderAddress: 'Qnot-a-friend' };
    expect(isAlertable({ hubIsBeingViewed: true })).toBe(false);
    for (const changed of [
      { eventId: '' },
      { eventType: 'delete' },
      { senderAddress: MY_ADDRESS },
      { recipientAddress: 'Qsomebody-else' },
      { readByOwner: true },
      { timestamp: NOW - 60_001 },
    ]) {
      expect(
        isAlertable({ event: { ...stranger, ...changed } }),
        JSON.stringify(changed)
      ).toBe(false);
    }
  });
});
