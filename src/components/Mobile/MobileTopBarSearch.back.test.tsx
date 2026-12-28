import { act, cleanup, render } from '@testing-library/react';
import { Dialog } from '@mui/material';
import { Provider, createStore } from 'jotai';
import { afterEach, expect, it, vi } from 'vitest';
import '../../i18n/i18n';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import { MobileTopBarSearch } from './MobileTopBarSearch';

vi.mock('../../utils/globalApi', () => ({
  getBaseApiReact: () => 'http://node.test',
}));

/** Presses Back. Returns whether GO took it, so that it stays on screen. */
const pressBack = (): boolean => {
  const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

const renderBar = (expanded: boolean, onCloseWindow?: () => void) => {
  const onExpandedChange = vi.fn();
  render(
    <Provider store={createStore()}>
      <MobileTopBarSearch
        activeTabUrl=""
        expanded={expanded}
        onExpandedChange={onExpandedChange}
      />
      {onCloseWindow && (
        <Dialog open onClose={onCloseWindow}>
          a window
        </Dialog>
      )}
    </Provider>
  );
  return onExpandedChange;
};

afterEach(() => {
  cleanup();
});

it('Back closes the open search', () => {
  const onExpandedChange = renderBar(true);
  expect(pressBack()).toBe(true);
  expect(onExpandedChange).toHaveBeenCalledExactlyOnceWith(false);
});

it('Back is left alone while the search is closed', () => {
  const onExpandedChange = renderBar(false);
  expect(pressBack()).toBe(false);
  expect(onExpandedChange).not.toHaveBeenCalled();
});

it('a window over the open search closes first', () => {
  const onCloseWindow = vi.fn();
  const onExpandedChange = renderBar(true, onCloseWindow);
  expect(pressBack()).toBe(true);
  expect(onCloseWindow).toHaveBeenCalledTimes(1);
  expect(onExpandedChange).not.toHaveBeenCalled();
});
