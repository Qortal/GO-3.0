import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
import { ReticulumChatManager } from '../../electron/src/reticulum-chat';
import { dmNotifyCursor } from './dmNotifyCursor';

vi.mock('better-sqlite3', () => ({ default: class {} }));

const engineCursor = (event: { eventId: string; timestamp: number }): string =>
  (
    ReticulumChatManager.prototype as unknown as {
      dmNotifyLatestCursor: (event: {
        eventId: string;
        timestamp: number;
      }) => string;
    }
  ).dmNotifyLatestCursor(event);

describe('dmNotifyCursor', () => {
  it('names an event as the chat engine does', () => {
    // Enough of them to meet every Base64 character that has to change.
    for (let i = 0; i < 200; i += 1) {
      const event = {
        eventId: createHash('sha256').update(String(i)).digest('hex'),
        timestamp: 1_766_000_000_000 + i * 997,
      };
      expect(dmNotifyCursor(event)).toBe(engineCursor(event));
    }
    expect(dmNotifyCursor({ eventId: 'a', timestamp: 12.9 })).toBe(
      engineCursor({ eventId: 'a', timestamp: 12.9 })
    );
  });

  it('is empty without an event', () => {
    expect(dmNotifyCursor({})).toBe('');
  });
});
