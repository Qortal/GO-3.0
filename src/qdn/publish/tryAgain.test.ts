import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { bindPublishAbort, clearPublishAbort } from '../../utils/publishAbort';
import { NodeNoAnswerError } from './nodeAnswer';
import {
  publishOrGoOn,
  publishRounds,
  TRY_AGAIN_DELAYS_MS,
  withSendAgain,
} from './tryAgain';

const noAnswer = () => new NodeNoAnswerError('no answer');

/** Publishes `count` resources; `fails` says how the next tries of each end. */
function run(
  count: number,
  fails: Record<number, unknown[]>,
  options: {
    answers?: boolean[];
    window?: boolean;
    sameAccount?: () => Promise<boolean>;
    answerBy?: number;
    askedAgain?: () => void;
  } = {}
) {
  const failed = new Map<number, unknown>();
  const sent: number[] = [];
  const answers = [...(options.answers ?? [])];
  const window =
    options.window === false
      ? null
      : {
          answerBy: options.answerBy ?? Date.now() + 3_600_000,
          tryingAgain: vi.fn(),
          askToTryAgain: vi.fn(async () => answers.shift() ?? false),
        };
  const done = (async () => {
    for await (const row of publishRounds({
      count,
      failed,
      stopped: () => false,
      sameAccount: options.sameAccount ?? (async () => true),
      askedAgain: options.askedAgain,
      window,
    })) {
      failed.delete(row);
      sent.push(row);
      const left = fails[row];
      if (left?.length) failed.set(row, left.shift());
    }
  })();
  return { done, failed, sent, window };
}

describe('trying a publish again', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    clearPublishAbort();
    vi.useRealTimers();
  });

  it('sends each resource once when all goes well', async () => {
    const { done, sent, window } = run(3, {});
    await done;
    expect(sent).toEqual([0, 1, 2]);
    expect(window?.askToTryAgain).not.toHaveBeenCalled();
  });

  it('tries what the node did not answer again by itself, after a wait', async () => {
    const { done, sent, failed, window } = run(3, {
      1: [noAnswer(), noAnswer()],
    });
    await vi.advanceTimersByTimeAsync(TRY_AGAIN_DELAYS_MS[0] - 1);
    expect(sent).toEqual([0, 1, 2]);
    await vi.advanceTimersByTimeAsync(1);
    expect(sent).toEqual([0, 1, 2, 1]);
    await vi.advanceTimersByTimeAsync(TRY_AGAIN_DELAYS_MS[1]);
    await done;
    expect(sent).toEqual([0, 1, 2, 1, 1]);
    expect(failed.size).toBe(0);
    expect(window?.askToTryAgain).not.toHaveBeenCalled();
  });

  it('asks for what the node refused, and sends only that again', async () => {
    const { done, sent, failed, window } = run(
      3,
      { 0: [new Error('refused')], 2: [new Error('refused')] },
      { answers: [true] }
    );
    await done;
    expect(window?.askToTryAgain).toHaveBeenCalledTimes(1);
    expect(window?.tryingAgain).toHaveBeenCalledWith([0, 2]);
    expect(sent).toEqual([0, 1, 2, 0, 2]);
    expect(failed.size).toBe(0);
  });

  it('leaves it at that when the person does', async () => {
    const { done, sent, failed } = run(
      1,
      { 0: [new Error('refused')] },
      { answers: [false] }
    );
    await done;
    expect(sent).toEqual([0]);
    expect(failed.size).toBe(1);
  });

  it('asks again after the tries by itself ran out', async () => {
    const { done, sent, window } = run(
      1,
      { 0: [noAnswer(), noAnswer(), noAnswer()] },
      { answers: [true] }
    );
    await vi.advanceTimersByTimeAsync(
      TRY_AGAIN_DELAYS_MS[0] + TRY_AGAIN_DELAYS_MS[1]
    );
    await done;
    expect(window?.askToTryAgain).toHaveBeenCalledTimes(1);
    expect(sent).toEqual([0, 0, 0, 0]);
  });

  it('never tries again what trying cannot change', async () => {
    const { done, sent, window } = run(1, { 0: [undefined] });
    await done;
    expect(sent).toEqual([0]);
    expect(window?.askToTryAgain).not.toHaveBeenCalled();
  });

  it('tries nothing again without a publish window', async () => {
    const { done, sent } = run(
      2,
      { 0: [new Error('refused')], 1: [noAnswer()] },
      { window: false }
    );
    await done;
    expect(sent).toEqual([0, 1]);
  });

  it('starts no try by itself that the app would not wait for', async () => {
    const { done, sent, window } = run(
      1,
      { 0: [noAnswer()] },
      { answerBy: Date.now() + TRY_AGAIN_DELAYS_MS[0] }
    );
    await done;
    expect(sent).toEqual([0]);
    expect(window?.askToTryAgain).toHaveBeenCalledTimes(1);
  });

  it('tells apart what the person asked for from its own tries', async () => {
    const askedAgain = vi.fn();
    const { done } = run(
      1,
      { 0: [noAnswer(), new Error('refused')] },
      { answers: [true], askedAgain }
    );
    await vi.advanceTimersByTimeAsync(TRY_AGAIN_DELAYS_MS[0] - 1);
    expect(askedAgain).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(askedAgain).toHaveBeenCalledTimes(1);
  });

  it('stops when another account is in use by then', async () => {
    const { done, sent, window } = run(
      1,
      { 0: [new Error('refused')] },
      { answers: [true], sameAccount: async () => false }
    );
    await done;
    expect(sent).toEqual([0]);
    expect(window?.tryingAgain).not.toHaveBeenCalled();
  });

  it('stops waiting when the publish is cancelled', async () => {
    const abort = new AbortController();
    bindPublishAbort(abort.signal);
    const { done, sent } = run(1, { 0: [noAnswer()] });
    await vi.advanceTimersByTimeAsync(2_000);
    abort.abort();
    await vi.advanceTimersByTimeAsync(1_000);
    await done;
    expect(sent).toEqual([0]);
  });

  it('waits no longer when the time is corrected meanwhile', async () => {
    const { done, sent } = run(1, { 0: [noAnswer()] });
    await vi.advanceTimersByTimeAsync(5_000);
    vi.setSystemTime(Date.now() - 3_600_000);
    await vi.advanceTimersByTimeAsync(TRY_AGAIN_DELAYS_MS[0] - 5_000 - 1);
    expect(sent).toEqual([0]);
    await vi.advanceTimersByTimeAsync(1);
    await done;
    expect(sent).toEqual([0, 0]);
  });

  it('goes on with what was signed instead of publishing it a second time', async () => {
    const publish = vi.fn(async () => 'published');
    const signed = withSendAgain(noAnswer(), async () => 'taken');
    await expect(publishOrGoOn(signed, publish)).resolves.toBe('taken');
    expect(publish).not.toHaveBeenCalled();

    // The node changed: it is published from the start.
    const elsewhere = withSendAgain(noAnswer(), async () => null);
    await expect(publishOrGoOn(elsewhere, publish)).resolves.toBe('published');
    await expect(publishOrGoOn(undefined, publish)).resolves.toBe('published');
  });
});
