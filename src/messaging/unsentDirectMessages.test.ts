import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SignedDirectMessage } from '../hooks/useReticulumDirectChat';
import {
  forgetUnsentDirectMessages,
  keepUnansweredDirectMessage,
  takeUnansweredDirectMessage,
} from './unsentDirectMessages';

const NOW = 1_800_000_000_000;
const MINUTE = 60_000;
const signedAt = (timestamp: number) =>
  ({ event: { senderAddress: 'Qme', timestamp } }) as SignedDirectMessage;
const take = () => takeUnansweredDirectMessage('Qme', 'Qpeer', 'hello');

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(NOW);
});

afterEach(() => {
  forgetUnsentDirectMessages();
  vi.useRealTimers();
});

describe('a direct message without an answer', () => {
  it('is the same event again while the chat engine takes it', () => {
    const message = signedAt(NOW + 5 * MINUTE);
    keepUnansweredDirectMessage('Qpeer', 'hello', message);
    expect(take()).toBe(message);
    expect(take()).toBeNull();
  });

  it('is signed anew when the clock was set back too far since', () => {
    keepUnansweredDirectMessage(
      'Qpeer',
      'hello',
      signedAt(NOW + 5 * MINUTE + 1)
    );
    expect(take()).toBeNull();
  });
});
