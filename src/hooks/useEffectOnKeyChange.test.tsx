import { act, cleanup, render } from '@testing-library/react';
import { Activity, useEffect } from 'react';
import { afterEach, describe, expect, it } from 'vitest';
import {
  useEffectOnKeyChange,
  useEffectUntilDone,
} from './useEffectOnKeyChange';

const runs: string[] = [];
const plainRuns: string[] = [];

const Probe = ({ group }: { group: string }) => {
  useEffectOnKeyChange(group, () => {
    runs.push(group);
  });
  // What a plain [group] effect does, for comparison.
  useEffect(() => {
    plainRuns.push(group);
  }, [group]);
  return null;
};

const renderInActivity = (group: string, visible: boolean) => (
  <Activity mode={visible ? 'visible' : 'hidden'}>
    <Probe group={group} />
  </Activity>
);

describe('useEffectOnKeyChange', () => {
  afterEach(() => {
    cleanup();
    runs.length = 0;
    plainRuns.length = 0;
  });

  it('runs on mount and when the key changes', () => {
    const view = render(renderInActivity('a', true));
    expect(runs).toEqual(['a']);
    act(() => view.rerender(renderInActivity('b', true)));
    expect(runs).toEqual(['a', 'b']);
  });

  it('does not run again when a hidden Activity is shown again', () => {
    const view = render(renderInActivity('a', true));
    act(() => view.rerender(renderInActivity('a', false)));
    act(() => view.rerender(renderInActivity('a', true)));
    // A plain [group] effect runs again on show; the key-change one does not.
    expect(plainRuns).toEqual(['a', 'a']);
    expect(runs).toEqual(['a']);
  });

  it('runs for a key that changed while hidden', () => {
    const view = render(renderInActivity('a', true));
    act(() => view.rerender(renderInActivity('a', false)));
    act(() => view.rerender(renderInActivity('b', false)));
    act(() => view.rerender(renderInActivity('b', true)));
    expect(runs).toEqual(['a', 'b']);
  });
});

type UntilDoneControl = {
  runs: string[];
  cleanups: string[];
  finish: Array<() => void>;
};

const untilDone: UntilDoneControl = { runs: [], cleanups: [], finish: [] };

const UntilDoneProbe = ({ group }: { group: string }) => {
  useEffectUntilDone(
    (done) => {
      untilDone.runs.push(group);
      untilDone.finish.push(done);
      return () => {
        untilDone.cleanups.push(group);
      };
    },
    [group]
  );
  return null;
};

const renderUntilDone = (group: string, visible: boolean) => (
  <Activity mode={visible ? 'visible' : 'hidden'}>
    <UntilDoneProbe group={group} />
  </Activity>
);

describe('useEffectUntilDone', () => {
  afterEach(() => {
    cleanup();
    untilDone.runs.length = 0;
    untilDone.cleanups.length = 0;
    untilDone.finish.length = 0;
  });

  it('runs on mount', () => {
    render(renderUntilDone('a', true));
    expect(untilDone.runs).toEqual(['a']);
  });

  it('does not run again on a show once done', () => {
    const view = render(renderUntilDone('a', true));
    act(() => untilDone.finish[0]());
    act(() => view.rerender(renderUntilDone('a', false)));
    act(() => view.rerender(renderUntilDone('a', true)));
    expect(untilDone.runs).toEqual(['a']);
    // The cleanup of the finished run still ran on hiding.
    expect(untilDone.cleanups).toEqual(['a']);
  });

  it('runs again on a show when the hiding came before done', () => {
    const view = render(renderUntilDone('a', true));
    act(() => view.rerender(renderUntilDone('a', false)));
    // The run the hiding cut short finishes late: it does not count.
    act(() => untilDone.finish[0]());
    act(() => view.rerender(renderUntilDone('a', true)));
    expect(untilDone.runs).toEqual(['a', 'a']);
  });

  it('runs again when the deps change', () => {
    const view = render(renderUntilDone('a', true));
    act(() => untilDone.finish[0]());
    act(() => view.rerender(renderUntilDone('b', true)));
    expect(untilDone.runs).toEqual(['a', 'b']);
  });

  it('ignores a done from a run that was replaced', () => {
    const view = render(renderUntilDone('a', true));
    act(() => view.rerender(renderUntilDone('b', true)));
    // The first run reports late, for the deps it no longer has.
    act(() => untilDone.finish[0]());
    act(() => view.rerender(renderUntilDone('b', false)));
    act(() => view.rerender(renderUntilDone('b', true)));
    expect(untilDone.runs).toEqual(['a', 'b', 'b']);
    // The latest run's own done does count.
    act(() => untilDone.finish[2]());
    act(() => view.rerender(renderUntilDone('b', false)));
    act(() => view.rerender(renderUntilDone('b', true)));
    expect(untilDone.runs).toEqual(['a', 'b', 'b']);
  });
});
