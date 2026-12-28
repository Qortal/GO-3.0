import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  claimNonFriendAlert,
  isNonFriendAlertWaiting,
  listWaitingNonFriends,
  releaseNonFriendAlert,
} from './nonFriendAlerts';

const ME = 'Qme';
const STORAGE_KEY = `go-dm-nonfriend-alerts:${ME}`;
const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

describe('alerts for people who are not friends', () => {
  beforeEach(() => window.localStorage.clear());
  afterEach(() => {
    vi.restoreAllMocks();
    window.localStorage.clear();
  });

  it('gives a person one alert until the chat is read', () => {
    expect(claimNonFriendAlert(ME, 'Qbob', NOW, NOW)).toBe(true);
    expect(isNonFriendAlertWaiting(ME, 'Qbob')).toBe(true);
    // No amount of time makes an unread chat alert again.
    expect(claimNonFriendAlert(ME, 'Qbob', NOW, NOW + 30 * 24 * HOUR)).toBe(
      false
    );

    releaseNonFriendAlert(ME, 'Qbob');
    expect(isNonFriendAlertWaiting(ME, 'Qbob')).toBe(false);
    expect(claimNonFriendAlert(ME, 'Qbob', NOW, NOW + 30 * 24 * HOUR)).toBe(
      true
    );
  });

  it('frees a person once the message of the alert was read', () => {
    expect(claimNonFriendAlert(ME, 'Qbob', NOW, NOW + 5_000)).toBe(true);
    // Not read, read before the alert's message, or no read mark known.
    for (const readThrough of [0, NOW - 1, NaN]) {
      expect(releaseNonFriendAlert(ME, 'Qbob', readThrough)).toBe(false);
    }
    expect(isNonFriendAlertWaiting(ME, 'Qbob')).toBe(true);
    expect(releaseNonFriendAlert(ME, 'Qbob', NOW)).toBe(true);
    expect(isNonFriendAlertWaiting(ME, 'Qbob')).toBe(false);
    expect(releaseNonFriendAlert(ME, 'Qbob', NOW)).toBe(false);
  });

  it('does not alert for a message without a time', () => {
    expect(claimNonFriendAlert(ME, 'Qbob', NaN, NOW)).toBe(false);
    expect(listWaitingNonFriends(ME)).toEqual([]);
  });

  it('allows one alert a minute, whoever it is about', () => {
    expect(claimNonFriendAlert(ME, 'Qbob', NOW, NOW)).toBe(true);
    expect(claimNonFriendAlert(ME, 'Qcarol', NOW, NOW + MINUTE - 1)).toBe(
      false
    );
    // The refusal is not held against Carol.
    expect(isNonFriendAlertWaiting(ME, 'Qcarol')).toBe(false);
    expect(claimNonFriendAlert(ME, 'Qcarol', NOW, NOW + MINUTE)).toBe(true);
  });

  it('allows three alerts an hour, also when the chats are read', () => {
    for (const [index, peer] of ['Qa', 'Qb', 'Qc'].entries()) {
      expect(claimNonFriendAlert(ME, peer, NOW, NOW + index * 2 * MINUTE)).toBe(
        true
      );
      releaseNonFriendAlert(ME, peer);
    }
    expect(claimNonFriendAlert(ME, 'Qd', NOW, NOW + 10 * MINUTE)).toBe(false);
    expect(claimNonFriendAlert(ME, 'Qd', NOW, NOW + HOUR - 1)).toBe(false);
    expect(claimNonFriendAlert(ME, 'Qd', NOW, NOW + HOUR)).toBe(true);
  });

  it('keeps accounts apart', () => {
    expect(claimNonFriendAlert(ME, 'Qbob', NOW, NOW)).toBe(true);
    expect(isNonFriendAlertWaiting('Qother', 'Qbob')).toBe(false);
    expect(claimNonFriendAlert('Qother', 'Qbob', NOW, NOW)).toBe(true);
  });

  it('remembers the newest 200 people', () => {
    window.localStorage.setItem(
      STORAGE_KEY,
      JSON.stringify({
        waiting: Object.fromEntries(
          Array.from({ length: 200 }, (_, index) => [`Q${index}`, NOW + index])
        ),
        posted: [],
      })
    );
    expect(claimNonFriendAlert(ME, 'Qnew', NOW, NOW + HOUR)).toBe(true);
    const waiting = listWaitingNonFriends(ME);
    expect(waiting).toHaveLength(200);
    expect(waiting).toContain('Qnew');
    expect(waiting).not.toContain('Q0');
    expect(waiting).toContain('Q1');
  });

  it('starts over when what is stored cannot be read', () => {
    for (const broken of ['{', 'null', '[]', '{"waiting":7,"posted":"x"}']) {
      window.localStorage.setItem(STORAGE_KEY, broken);
      expect(listWaitingNonFriends(ME), broken).toEqual([]);
      expect(claimNonFriendAlert(ME, 'Qbob', NOW, NOW), broken).toBe(true);
    }
  });

  it('is not blocked for hours after the clock was set back', () => {
    expect(claimNonFriendAlert(ME, 'Qbob', NOW, NOW + 24 * HOUR)).toBe(true);
    expect(claimNonFriendAlert(ME, 'Qcarol', NOW, NOW)).toBe(true);
    // Bob's chat is still unread.
    expect(isNonFriendAlertWaiting(ME, 'Qbob')).toBe(true);
  });

  it('does not alert when it cannot remember that it did', () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new Error('quota');
    });
    expect(claimNonFriendAlert(ME, 'Qbob', NOW, NOW)).toBe(false);
  });
});
