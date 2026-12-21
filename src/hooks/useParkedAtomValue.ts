import { type Atom, useStore } from 'jotai';
import { use, useEffect, useReducer } from 'react';

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> =>
  typeof (value as PromiseLike<unknown> | null)?.then === 'function';

/**
 * jotai's useAtomValue, for plain (not async) atoms read inside a parked
 * <Activity> (the phone's Home and Chat sections). jotai re-renders its
 * component each time its effect subscribes, and an <Activity> subscribes
 * again on every show, so every reader ran once more on each return with
 * nothing changed. This one re-renders then only when the value did change.
 * Updates still arrive the way jotai's do (same reducer, same priority).
 *
 * For plain atoms only. Some sync atoms are typed as maybe-async
 * (atomWithStorage), hence the Awaited type; a real promise suspends, without
 * jotai's own handling of a promise replaced while pending.
 */
export function useParkedAtomValue<Value>(atom: Atom<Value>): Awaited<Value> {
  const store = useStore();
  const [[valueFromReducer, storeFromReducer, atomFromReducer], rerender] =
    useReducer(
      (
        previous: readonly [Value, typeof store, Atom<Value>]
      ): readonly [Value, typeof store, Atom<Value>] => {
        const nextValue = store.get(atom);
        if (
          Object.is(previous[0], nextValue) &&
          previous[1] === store &&
          previous[2] === atom
        ) {
          return previous;
        }
        return [nextValue, store, atom];
      },
      undefined,
      () => [store.get(atom), store, atom] as const
    );
  let value = valueFromReducer;
  if (storeFromReducer !== store || atomFromReducer !== atom) {
    rerender();
    value = store.get(atom);
  }
  useEffect(() => {
    const unsubscribe = store.sub(atom, rerender);
    // Changed between the render and now (or while the <Activity> was
    // hidden): catch up. On a show React runs this with the latest render's
    // value.
    if (!Object.is(store.get(atom), value)) rerender();
    return unsubscribe;
  }, [store, atom]);
  if (isPromiseLike(value)) {
    return use(value as unknown as Promise<Awaited<Value>>);
  }
  return value as Awaited<Value>;
}
