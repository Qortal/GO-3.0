import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  notePermissionRequest,
  permissionTurnCheck,
  permissionTurnCheckFor,
  resetPermissionTurnChecksForTests,
  TURN_CHECK_TIME_MS,
} from './permissionTurnChecks';

// GO: what a Q-App request that waited behind another one checks when its
// turn comes in the approval dialog. Nothing is on screen meanwhile and every
// request behind it waits, so the check has a time limit.

beforeEach(() => {
  vi.useFakeTimers();
  resetPermissionTurnChecksForTests();
});

afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
});

describe('a turn check', () => {
  it('shows the request as it is when its check takes too long, and stops the check', async () => {
    let checkSignal: AbortSignal | undefined;
    notePermissionRequest('r1', {
      // A node that takes the connection and never answers.
      isAlreadyAllowed: (signal) => {
        checkSignal = signal;
        return new Promise<boolean>(() => {});
      },
      payload: { text1: 'Publish?' },
    });
    let answer: unknown = null;
    void permissionTurnCheck('r1').then((result) => {
      answer = result;
    });

    await vi.advanceTimersByTimeAsync(TURN_CHECK_TIME_MS - 1);
    expect(answer).toBeNull();
    expect(checkSignal?.aborted).toBe(false);

    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toEqual({ allowed: false, payload: { text1: 'Publish?' } });
    expect(checkSignal?.aborted).toBe(true);
  });

  it('decides when its check answers in time', async () => {
    notePermissionRequest('r1', {
      isAlreadyAllowed: async () => true,
      payload: { text1: 'Publish?' },
    });
    notePermissionRequest('r2', {
      isAlreadyAllowed: async () => false,
      payload: { text1: 'Vote?' },
    });
    const first = permissionTurnCheck('r1');
    const second = permissionTurnCheck('r2');
    // r2 waits for r1, which is not answered yet, for a moment at most.
    await vi.advanceTimersByTimeAsync(2000);
    await expect(first).resolves.toEqual({ allowed: true, payload: null });
    await expect(second).resolves.toEqual({
      allowed: false,
      payload: { text1: 'Vote?' },
    });
  });
});

describe('the dialog gets a turn check', () => {
  it('only for a request that registered one, until it is answered', () => {
    const answered = notePermissionRequest('r1', {
      isAlreadyAllowed: () => true,
      payload: {},
    });
    notePermissionRequest('r2');
    expect(permissionTurnCheckFor('r1')).toBeTypeOf('function');
    // Without a check the dialog swaps the request in at once.
    expect(permissionTurnCheckFor('r2')).toBeUndefined();
    expect(permissionTurnCheckFor('unknown')).toBeUndefined();
    expect(permissionTurnCheckFor(undefined)).toBeUndefined();
    answered();
    expect(permissionTurnCheckFor('r1')).toBeUndefined();
  });
});
