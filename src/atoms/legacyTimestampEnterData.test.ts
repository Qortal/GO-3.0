import { createStore } from 'jotai';
import { describe, expect, it, vi } from 'vitest';
import {
  legacyTimestampEnterDataAtom,
  reticulumChatEnabledAtom,
  timestampEnterDataAtom,
} from './global';

describe('legacyTimestampEnterDataAtom', () => {
  it('stays one constant while Reticulum chat is on', () => {
    const store = createStore();
    store.set(reticulumChatEnabledAtom, true);
    const before = store.get(legacyTimestampEnterDataAtom);
    const spy = vi.fn();
    const unsubscribe = store.sub(legacyTimestampEnterDataAtom, spy);

    store.set(timestampEnterDataAtom, { a: 1 });
    store.set(timestampEnterDataAtom, { a: 2, b: 3 });

    expect(spy).not.toHaveBeenCalled();
    expect(store.get(legacyTimestampEnterDataAtom)).toBe(before);
    expect(before).toEqual({});
    unsubscribe();
  });

  it('follows the real timestamps with Reticulum chat off', () => {
    const store = createStore();
    store.set(reticulumChatEnabledAtom, true);
    store.set(timestampEnterDataAtom, { a: 1 });
    const spy = vi.fn();
    const unsubscribe = store.sub(legacyTimestampEnterDataAtom, spy);

    store.set(reticulumChatEnabledAtom, false);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(store.get(legacyTimestampEnterDataAtom)).toEqual({ a: 1 });
    store.set(timestampEnterDataAtom, { a: 5 });
    expect(spy).toHaveBeenCalledTimes(2);
    expect(store.get(legacyTimestampEnterDataAtom)).toBe(
      store.get(timestampEnterDataAtom)
    );
    unsubscribe();
  });
});
