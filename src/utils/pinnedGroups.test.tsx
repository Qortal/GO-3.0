import { Activity, useState } from 'react';
import { act, cleanup, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

vi.mock('./chromeStorage', () => ({
  getData: vi.fn(async () => ['5', '7']),
  storeData: vi.fn(async () => undefined),
}));

import { setPinnedGroupIds, usePinnedGroupIds } from './pinnedGroups';

const last = <T,>(items: readonly T[]): T | undefined =>
  items[items.length - 1];

const flush = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });

// The reader sits in a parked section, as the group list does in the
// phone's Chat; only the <Activity> renders on a hide or show.
const renderParked = () => {
  const seen: string[][] = [];
  const Reader = () => {
    seen.push(usePinnedGroupIds());
    return null;
  };
  const reader = <Reader />;
  let setVisible: (visible: boolean) => void = () => undefined;
  const Section = () => {
    const [visible, setVisibleState] = useState(true);
    setVisible = setVisibleState;
    return <Activity mode={visible ? 'visible' : 'hidden'}>{reader}</Activity>;
  };
  render(<Section />);
  return {
    seen,
    hide: () => act(() => setVisible(false)),
    show: () => act(() => setVisible(true)),
  };
};

describe('usePinnedGroupIds', () => {
  afterEach(cleanup);

  it('keeps the same array when a show loads the same pins again', async () => {
    const { seen, hide, show } = renderParked();
    await flush();
    expect(last(seen)).toEqual(['5', '7']);
    const renders = seen.length;
    const ids = last(seen);

    hide();
    await flush();
    show();
    await flush();

    expect(seen.length).toBe(renders);
    expect(last(seen)).toBe(ids);
  });

  it('still follows a change of the pins', async () => {
    const { seen } = renderParked();
    await flush();

    await act(async () => {
      await setPinnedGroupIds(['7']);
    });

    expect(last(seen)).toEqual(['7']);
  });
});
