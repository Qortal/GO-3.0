import { Activity, useState } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { useKeptElement } from './useKeptElement';

const last = <T,>(items: readonly T[]): T | undefined =>
  items[items.length - 1];

// The owner sits outside the <Activity>, as Group does around the phone's
// Chat section, and records the element it renders with.
const setup = () => {
  const seen: (HTMLElement | null)[] = [];
  const controls = {
    setVisible: (_visible: boolean) => undefined as void,
    setChild: (_child: 'a' | 'b' | 'none') => undefined as void,
    setRemoved: (_removed: boolean) => undefined as void,
  };
  const Owner = () => {
    const [element, ref] = useKeptElement<HTMLElement>();
    const [visible, setVisible] = useState(true);
    const [child, setChild] = useState<'a' | 'b' | 'none'>('a');
    const [removed, setRemoved] = useState(false);
    controls.setVisible = setVisible;
    controls.setChild = setChild;
    controls.setRemoved = setRemoved;
    seen.push(element);
    if (removed) return null;
    return (
      <Activity mode={visible ? 'visible' : 'hidden'}>
        {child === 'a' && <div data-testid="a" ref={ref} />}
        {child === 'b' && <span data-testid="b" ref={ref} />}
      </Activity>
    );
  };
  const view = render(<Owner />);
  return { view, seen, controls };
};

const flushMicrotasks = () =>
  act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });

describe('useKeptElement', () => {
  afterEach(cleanup);

  it('keeps the node across a hide and show without rendering the owner', async () => {
    const { view, seen, controls } = setup();
    await flushMicrotasks();
    const node = view.getByTestId('a');
    expect(last(seen)).toBe(node);
    const renders = seen.length;

    act(() => controls.setVisible(false));
    await flushMicrotasks();
    // The hide itself renders the owner (its own state changed) and nothing
    // more: the null the hidden ref got is not passed on.
    expect(seen.length).toBe(renders + 1);
    expect(last(seen)).toBe(node);

    act(() => controls.setVisible(true));
    await flushMicrotasks();
    expect(seen.length).toBe(renders + 2);
    expect(seen.slice(renders)).toEqual([node, node]);
  });

  it('clears the node after the commit that unmounts it', async () => {
    const { view, seen, controls } = setup();
    await flushMicrotasks();
    expect(last(seen)).toBe(view.getByTestId('a'));

    act(() => controls.setChild('none'));
    await flushMicrotasks();
    expect(last(seen)).toBeNull();
  });

  it('hands over a node replaced in one commit without a null between', async () => {
    const { view, seen, controls } = setup();
    await flushMicrotasks();
    const before = seen.length;

    act(() => controls.setChild('b'));
    await flushMicrotasks();
    const b = view.getByTestId('b');
    expect(last(seen)).toBe(b);
    expect(seen.slice(before)).not.toContain(null);
  });

  it('drops a node whose hidden section was deleted without a ref call', async () => {
    const { view, seen, controls } = setup();
    await flushMicrotasks();
    const node = view.getByTestId('a');

    act(() => controls.setVisible(false));
    await flushMicrotasks();
    expect(last(seen)).toBe(node);

    // React deletes the hidden subtree and calls no ref; the owner rendered.
    act(() => controls.setRemoved(true));
    await flushMicrotasks();
    expect(node.isConnected).toBe(false);
    expect(last(seen)).toBeNull();
  });
});
