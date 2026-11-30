import { afterEach, describe, expect, it } from 'vitest';
import { ANDROID_BACK_EVENT } from '../bridge/capacitorBridge';
import {
  BACK_PRIORITY,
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
