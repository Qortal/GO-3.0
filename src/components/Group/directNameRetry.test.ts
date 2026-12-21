import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDirectNameRetryTimer,
  DIRECT_NAME_RETRY_AFTER_SHOWN_MS,
  DIRECT_NAME_RETRY_MARGIN_MS,
  dueDirectNameRetries,
  nextDirectNameRetryDelay,
} from './directNameRetry';

describe('nextDirectNameRetryDelay', () => {
  it('is null when no lookup is waiting', () => {
    expect(nextDirectNameRetryDelay(new Map(), 1_000)).toBeNull();
  });

  it('waits for the earliest lookup still to come', () => {
    const retryAfter = new Map([
      ['Qa', 9_000],
      ['Qb', 4_000],
      ['Qc', 7_000],
    ]);
    expect(nextDirectNameRetryDelay(retryAfter, 1_000)).toBe(
      3_000 + DIRECT_NAME_RETRY_MARGIN_MS
    );
  });

  it('ignores times already past, so a stale entry never spins a timer', () => {
    const retryAfter = new Map([
      ['Qold', 500],
      ['Qnow', 1_000],
    ]);
    expect(nextDirectNameRetryDelay(retryAfter, 1_000)).toBeNull();
    retryAfter.set('Qlater', 6_000);
    expect(nextDirectNameRetryDelay(retryAfter, 1_000)).toBe(
      5_000 + DIRECT_NAME_RETRY_MARGIN_MS
    );
  });
});

describe('dueDirectNameRetries', () => {
  it('lists the DM partners whose failed lookup is due, once each', () => {
    const retryAfter = new Map([
      ['Qdue', 900],
      ['Qlater', 5_000],
      ['Qgone', 100],
    ]);
    expect(
      dueDirectNameRetries(
        ['Qdue', 'Qlater', 'Qnever', 'Qdue', ''],
        retryAfter,
        () => false,
        1_000
      )
    ).toEqual(['Qdue']);
  });

  it('skips an address whose name is known or whose lookup is running', () => {
    const retryAfter = new Map([
      ['Qnamed', 900],
      ['Qbusy', 900],
      ['Qdue', 900],
    ]);
    expect(
      dueDirectNameRetries(
        ['Qnamed', 'Qbusy', 'Qdue'],
        retryAfter,
        (address) => address === 'Qnamed' || address === 'Qbusy',
        1_000
      )
    ).toEqual(['Qdue']);
  });
});

describe('createDirectNameRetryTimer', () => {
  let hidden: boolean;

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    hidden = false;
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it('retries a failed lookup after its delay with nothing else changing', () => {
    const retryAfter = new Map([['Qa', 300_000]]);
    const onDue = vi.fn();
    const retry = createDirectNameRetryTimer(retryAfter, onDue, () => hidden);
    retry.schedule();
    retry.schedule(); // one timer only

    vi.advanceTimersByTime(300_000);
    expect(onDue).not.toHaveBeenCalled();
    vi.advanceTimersByTime(DIRECT_NAME_RETRY_MARGIN_MS);
    expect(onDue).toHaveBeenCalledTimes(1);

    // Nothing left to wait for: no further timer.
    retry.schedule();
    vi.advanceTimersByTime(600_000);
    expect(onDue).toHaveBeenCalledTimes(1);
  });

  it('holds a retry while GO is hidden and runs it soon after it is shown', () => {
    const retryAfter = new Map([['Qa', 1_000]]);
    const onDue = vi.fn();
    const retry = createDirectNameRetryTimer(retryAfter, onDue, () => hidden);
    retry.schedule();
    hidden = true;
    vi.advanceTimersByTime(60_000);
    expect(onDue).not.toHaveBeenCalled();

    hidden = false;
    retry.shown();
    retry.shown(); // one timer only
    vi.advanceTimersByTime(DIRECT_NAME_RETRY_AFTER_SHOWN_MS - 1);
    expect(onDue).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(onDue).toHaveBeenCalledTimes(1);

    // Shown again with nothing held: nothing runs.
    retry.shown();
    vi.advanceTimersByTime(60_000);
    expect(onDue).toHaveBeenCalledTimes(1);
  });

  it('runs nothing after stop, and re-arms on start', () => {
    const retryAfter = new Map([['Qa', 1_000]]);
    const onDue = vi.fn();
    const retry = createDirectNameRetryTimer(retryAfter, onDue, () => hidden);
    retry.schedule();
    retry.stop();
    retry.schedule();
    vi.advanceTimersByTime(10_000);
    expect(onDue).not.toHaveBeenCalled();

    retryAfter.set('Qa', 20_000);
    retry.start();
    vi.advanceTimersByTime(10_000 + DIRECT_NAME_RETRY_MARGIN_MS);
    expect(onDue).toHaveBeenCalledTimes(1);
  });

  it('cancel drops the armed timer', () => {
    const retryAfter = new Map([['Qa', 1_000]]);
    const onDue = vi.fn();
    const retry = createDirectNameRetryTimer(retryAfter, onDue, () => hidden);
    retry.schedule();
    retry.cancel();
    vi.advanceTimersByTime(10_000);
    expect(onDue).not.toHaveBeenCalled();
  });
});
