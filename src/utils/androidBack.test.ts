import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const app = vi.hoisted(() => ({ minimizeApp: vi.fn(async () => undefined) }));
vi.mock('@capacitor/app', () => ({ App: app }));

import { ANDROID_BACK_EVENT } from '../bridge/capacitorBridge';
import {
  BACK_PRIORITY,
  continueAndroidBack,
  registerAndroidBackHandler,
  registerBeforeAndroidBack,
} from './androidBack';

const press = () => {
  const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  window.dispatchEvent(event);
  return event;
};

describe('androidBack before-dispatch hooks', () => {
  const undo: Array<() => void> = [];
  afterEach(() => {
    while (undo.length) undo.pop()?.();
  });

  it('runs them first; handlers they add or remove count for that press', () => {
    const log: string[] = [];
    const removeRoot = registerAndroidBackHandler(() => {
      log.push('root');
      return true;
    }, BACK_PRIORITY.root);
    undo.push(removeRoot);
    let added = false;
    undo.push(
      registerBeforeAndroidBack(() => {
        log.push('before');
        if (added) return;
        added = true;
        // What the work still on its way changes: a detail view now open,
        // and the root handler gone.
        undo.push(
          registerAndroidBackHandler(() => {
            log.push('detail');
            return true;
          }, BACK_PRIORITY.detail)
        );
        removeRoot();
      })
    );

    expect(press().defaultPrevented).toBe(true);
    expect(log).toEqual(['before', 'detail']);
  });

  it('goes on with the press when one throws, and stops once unregistered', () => {
    const log: string[] = [];
    undo.push(
      registerAndroidBackHandler(() => {
        log.push('root');
        return true;
      })
    );
    const unregister = registerBeforeAndroidBack(() => {
      log.push('before');
      throw new Error('broken');
    });

    expect(press().defaultPrevented).toBe(true);
    expect(log).toEqual(['before', 'root']);

    unregister();
    log.length = 0;
    press();
    expect(log).toEqual(['root']);
  });

  it('leaves the press to Android when nobody consumes it', () => {
    undo.push(registerBeforeAndroidBack(() => undefined));
    undo.push(registerAndroidBackHandler(() => false));
    expect(press().defaultPrevented).toBe(false);
  });
});

describe('android back registry', () => {
  let unregister: Array<() => void>;
  beforeEach(() => {
    unregister = [];
    app.minimizeApp.mockClear();
  });
  afterEach(() => {
    unregister.forEach((off) => off());
  });

  const add = (handler: () => boolean, priority: number) => {
    unregister.push(registerAndroidBackHandler(handler, priority));
  };

  it('runs the highest priority first and stops at the first taker', () => {
    const calls: string[] = [];
    add(() => (calls.push('root'), true), BACK_PRIORITY.root);
    add(() => (calls.push('overlay'), false), BACK_PRIORITY.overlay);
    add(() => (calls.push('detail'), true), BACK_PRIORITY.detail);
    expect(press().defaultPrevented).toBe(true);
    expect(calls).toEqual(['overlay', 'detail']);
  });

  it('continueAndroidBack only asks the handlers below the given priority', async () => {
    const calls: string[] = [];
    add(() => (calls.push('high'), true), BACK_PRIORITY.detail + 5);
    add(() => (calls.push('detail'), false), BACK_PRIORITY.detail);
    add(() => (calls.push('root'), true), BACK_PRIORITY.root);
    continueAndroidBack(BACK_PRIORITY.detail + 5);
    expect(calls).toEqual(['detail', 'root']);
    await Promise.resolve();
    expect(app.minimizeApp).not.toHaveBeenCalled();
  });

  it('continueAndroidBack sends GO to the background when nobody below takes it', async () => {
    add(() => false, BACK_PRIORITY.root);
    continueAndroidBack(BACK_PRIORITY.detail);
    await vi.waitFor(() => expect(app.minimizeApp).toHaveBeenCalledTimes(1));
  });
});
