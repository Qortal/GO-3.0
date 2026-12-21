import { act, cleanup, render } from '@testing-library/react';
import { atom, createStore, Provider, useAtomValue } from 'jotai';
import { atomFamily } from 'jotai/utils';
import { Activity, type ReactNode } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import { useParkedAtomValue } from './useParkedAtomValue';

const countAtom = atom(1);
const mapAtom = atom<Record<string, number>>({ a: 1, b: 2 });
const entryFamily = atomFamily((key: string) =>
  atom((get) => get(mapAtom)[key] ?? null)
);

const renders = { parked: 0, jotai: 0 };
const seen: Array<number | null> = [];

const ParkedReader = () => {
  renders.parked += 1;
  seen.push(useParkedAtomValue(countAtom));
  return null;
};

const JotaiReader = () => {
  renders.jotai += 1;
  useAtomValue(countAtom);
  return null;
};

const FamilyReader = ({ entry }: { entry: string }) => {
  seen.push(useParkedAtomValue(entryFamily(entry)));
  return null;
};

const shell = (
  store: ReturnType<typeof createStore>,
  visible: boolean,
  children: ReactNode
) => (
  <Provider store={store}>
    <Activity mode={visible ? 'visible' : 'hidden'}>{children}</Activity>
  </Provider>
);

describe('useParkedAtomValue', () => {
  afterEach(() => {
    cleanup();
    renders.parked = 0;
    renders.jotai = 0;
    seen.length = 0;
  });

  it('does not render again when an <Activity> shows it with nothing changed', () => {
    const store = createStore();
    const readers = (
      <>
        <ParkedReader />
        <JotaiReader />
      </>
    );
    const view = render(shell(store, true, readers));

    act(() => view.rerender(shell(store, false, readers)));
    const parkedWhileHidden = renders.parked;
    const jotaiWhileHidden = renders.jotai;
    act(() => view.rerender(shell(store, true, readers)));

    // jotai's own reader runs once more on every show; this one does not.
    expect(renders.jotai).toBeGreaterThan(jotaiWhileHidden);
    expect(renders.parked).toBe(parkedWhileHidden);
  });

  it('follows updates while shown', () => {
    const store = createStore();
    render(shell(store, true, <ParkedReader />));
    act(() => store.set(countAtom, 2));
    expect(seen[seen.length - 1]).toBe(2);
  });

  it('shows a value set while hidden once shown again', () => {
    const store = createStore();
    const view = render(shell(store, true, <ParkedReader />));
    act(() => view.rerender(shell(store, false, <ParkedReader />)));
    act(() => store.set(countAtom, 5));
    act(() => view.rerender(shell(store, true, <ParkedReader />)));
    expect(seen[seen.length - 1]).toBe(5);
    act(() => store.set(countAtom, 6));
    expect(seen[seen.length - 1]).toBe(6);
  });

  it('works with an atomFamily selector, and when the atom changes', () => {
    const store = createStore();
    const view = render(shell(store, true, <FamilyReader entry="a" />));
    expect(seen[seen.length - 1]).toBe(1);
    act(() => store.set(mapAtom, { a: 3, b: 2 }));
    expect(seen[seen.length - 1]).toBe(3);
    act(() => view.rerender(shell(store, true, <FamilyReader entry="b" />)));
    expect(seen[seen.length - 1]).toBe(2);
    act(() => store.set(mapAtom, { a: 3, b: 4 }));
    expect(seen[seen.length - 1]).toBe(4);
  });
});
