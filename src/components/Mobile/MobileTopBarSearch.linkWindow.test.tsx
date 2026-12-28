import { fireEvent, render, screen } from '@testing-library/react';
import { Provider, createStore } from 'jotai';
import { describe, expect, it, vi } from 'vitest';

// The window's own buttons are tested with it.
vi.mock('./linkWindow/LinkWindow', () => ({
  LinkWindow: ({
    onClose,
    onReload,
    tab,
    url,
  }: {
    onClose: () => void;
    onReload?: () => void;
    tab: { name: string } | null;
    url: string;
  }) => (
    <div data-testid="link-window">
      {tab?.name} {url}
      <button onClick={onClose}>close it</button>
      <button disabled={!onReload} onClick={onReload}>
        reload it
      </button>
    </div>
  ),
}));
// The catalog fetch only runs while the search is open.
vi.mock('../../utils/globalApi', () => ({
  getBaseApiReact: () => 'http://node.test',
}));

import '../../i18n/i18n';
import { subscribeToEvent, unsubscribeFromEvent } from '../../utils/events';
import { MobileTopBarSearch } from './MobileTopBarSearch';

const URL = 'qortal://APP/Q-Blog/post/1';

const renderBar = (
  props: Partial<Parameters<typeof MobileTopBarSearch>[0]> = {}
) => {
  const onExpandedChange = vi.fn();
  render(
    <Provider store={createStore()}>
      <MobileTopBarSearch
        activeTab={{ tabId: 't1', name: 'Q-Blog', service: 'APP' }}
        activeTabId="t1"
        activeTabUrl={URL}
        expanded={false}
        onExpandedChange={onExpandedChange}
        showActiveTabUrl
        {...props}
      />
    </Provider>
  );
  return { onExpandedChange };
};
const OPEN = { expanded: true, showActiveTabUrl: false };

describe('MobileTopBarSearch with an address', () => {
  it('has nothing but the address in it, which opens on a tap', () => {
    const { onExpandedChange } = renderBar();
    expect(screen.queryAllByRole('button')).toEqual([]);
    expect(screen.queryByTestId('link-window')).toBeNull();
    fireEvent.click(screen.getByRole('textbox'));
    expect(onExpandedChange).toHaveBeenCalledWith(true);
  });

  it('shows the link window for the page on screen once it is open', () => {
    const { onExpandedChange } = renderBar(OPEN);
    expect(screen.getByTestId('link-window')).toHaveTextContent(
      `Q-Blog ${URL}`
    );
    fireEvent.click(screen.getByText('close it'));
    expect(onExpandedChange).toHaveBeenCalledWith(false);
  });

  it('leaves the place to the results once the address is changed', () => {
    renderBar(OPEN);
    fireEvent.change(screen.getByRole('textbox'), { target: { value: 'q-t' } });
    expect(screen.queryByTestId('link-window')).toBeNull();
  });

  it('is a plain search without an address', () => {
    renderBar({ ...OPEN, activeTab: null, activeTabId: '', activeTabUrl: '' });
    expect(screen.queryByTestId('link-window')).toBeNull();
  });

  it('reloads the tab on screen', () => {
    const reloads: unknown[] = [];
    const onReload = (event: CustomEvent) => reloads.push(event.detail);
    subscribeToEvent('refreshApp', onReload);
    renderBar(OPEN);
    fireEvent.click(screen.getByText('reload it'));
    unsubscribeFromEvent('refreshApp', onReload);
    expect(reloads).toEqual([{ tabId: 't1' }]);
  });
});
