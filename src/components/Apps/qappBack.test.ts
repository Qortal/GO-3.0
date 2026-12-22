import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  askQappToTakeBack,
  forgetQappBack,
  isQappBackPending,
  qappListensForBack,
  QAPP_BACK_TIMEOUT_MS,
  resetQappBackForTests,
  setQappListensForBack,
  settleQappBack,
} from './qappBack';

const APP_ORIGIN = 'http://node.test';

const fakeFrame = (src = `${APP_ORIGIN}/render/APP/Q-Tube`) => {
  const postMessage = vi.fn();
  const iframe = {
    src,
    contentWindow: { postMessage },
  } as unknown as HTMLIFrameElement;
  return { iframe, postMessage };
};

describe('Q-App back handshake', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    resetQappBackForTests();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('remembers which tabs listen', () => {
    expect(qappListensForBack('t1')).toBe(false);
    setQappListensForBack('t1', true);
    expect(qappListensForBack('t1')).toBe(true);
    expect(qappListensForBack('t2')).toBe(false);
    setQappListensForBack('t1', false);
    expect(qappListensForBack('t1')).toBe(false);
  });

  it('posts ANDROID_BACK to the app origin and takes its answer', async () => {
    const { iframe, postMessage } = fakeFrame();
    const answer = askQappToTakeBack('t1', iframe);
    expect(postMessage).toHaveBeenCalledTimes(1);
    const [message, origin] = postMessage.mock.calls[0];
    expect(origin).toBe(APP_ORIGIN);
    expect(message).toMatchObject({
      action: 'ANDROID_BACK',
      requestedHandler: 'UI',
    });
    expect(isQappBackPending('t1')).toBe(true);
    settleQappBack('t1', message.requestId, true);
    await expect(answer).resolves.toBe(true);
    expect(isQappBackPending('t1')).toBe(false);
  });

  it('counts consumed: false, or anything but true, as not taken', async () => {
    const { iframe, postMessage } = fakeFrame();
    const first = askQappToTakeBack('t1', iframe);
    settleQappBack('t1', postMessage.mock.calls[0][0].requestId, false);
    await expect(first).resolves.toBe(false);
    const second = askQappToTakeBack('t1', iframe);
    settleQappBack('t1', postMessage.mock.calls[1][0].requestId, 'yes');
    await expect(second).resolves.toBe(false);
  });

  it('goes on without the app when it does not answer in time', async () => {
    const { iframe } = fakeFrame();
    const answer = askQappToTakeBack('t1', iframe);
    vi.advanceTimersByTime(QAPP_BACK_TIMEOUT_MS - 1);
    expect(isQappBackPending('t1')).toBe(true);
    vi.advanceTimersByTime(1);
    await expect(answer).resolves.toBe(false);
    expect(isQappBackPending('t1')).toBe(false);
  });

  it('ignores answers from another tab or with another id', async () => {
    const { iframe, postMessage } = fakeFrame();
    const answer = askQappToTakeBack('t1', iframe);
    const { requestId } = postMessage.mock.calls[0][0];
    settleQappBack('t2', requestId, true);
    settleQappBack('t1', 'go-back-guess', true);
    settleQappBack('t1', undefined, true);
    expect(isQappBackPending('t1')).toBe(true);
    vi.advanceTimersByTime(QAPP_BACK_TIMEOUT_MS);
    await expect(answer).resolves.toBe(false);
    // A late answer changes nothing.
    settleQappBack('t1', requestId, true);
    expect(isQappBackPending('t1')).toBe(false);
  });

  it('drops a waiting press when its tab closes', async () => {
    const { iframe } = fakeFrame();
    setQappListensForBack('t1', true);
    const answer = askQappToTakeBack('t1', iframe);
    forgetQappBack('t1');
    await expect(answer).resolves.toBe(false);
    expect(qappListensForBack('t1')).toBe(false);
  });

  it.each([
    ['no frame', null],
    ['an empty src', fakeFrame('').iframe],
    ['about:blank', fakeFrame('about:blank').iframe],
    [
      'no window',
      { src: `${APP_ORIGIN}/x`, contentWindow: null } as HTMLIFrameElement,
    ],
  ])('answers false at once with %s', async (_label, iframe) => {
    await expect(askQappToTakeBack('t1', iframe)).resolves.toBe(false);
    expect(isQappBackPending('t1')).toBe(false);
  });
});
