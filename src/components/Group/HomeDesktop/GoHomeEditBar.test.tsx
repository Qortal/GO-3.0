import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider, createTheme } from '@mui/material';
import { Provider as JotaiProvider, createStore } from 'jotai';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import { GoHomeEditBar, GoHomeEditButton } from './GoHomeEditBar';
import {
  readGoHomeArrangement,
  updateGoHomeArrangement,
  withGoHomeHidden,
  withGoHomeWindowSize,
} from './goHomeArrangement';
import { goHomeEditingAtom } from './goHomeEditing';

// The English texts, with their values in.
vi.mock('react-i18next', async (importOriginal) => {
  const t = (key: string, options?: Record<string, unknown>) =>
    (typeof options?.defaultValue === 'string'
      ? options.defaultValue
      : key
    ).replace(/\{\{(\w+)\}\}/g, (_match, name: string) =>
      String(options?.[name] ?? '')
    );
  return {
    ...(await importOriginal<typeof import('react-i18next')>()),
    useTranslation: () => ({ t, i18n: { language: 'en' } }),
  };
});

const ADDRESS = 'QEditBarTester';

describe('Edit Home bar', () => {
  let store: ReturnType<typeof createStore>;

  beforeEach(() => {
    store = createStore();
  });

  afterEach(() => {
    localStorage.clear();
  });

  const renderBar = (onAddWidget?: () => void) =>
    render(
      <JotaiProvider store={store}>
        <ThemeProvider theme={createTheme()}>
          <GoHomeEditButton />
          <GoHomeEditBar address={ADDRESS} onAddWidget={onAddWidget} />
        </ThemeProvider>
      </JotaiProvider>
    );

  const toolbar = () =>
    document.body.querySelector<HTMLElement>('[data-home-edit-bar]');

  it('starts from the button at the end of Home and ends with Done', () => {
    const { getByText, queryByText } = renderBar();
    expect(toolbar()).toBeNull();
    fireEvent.click(getByText('Edit Home'));
    expect(store.get(goHomeEditingAtom)).toBe(true);
    expect(toolbar()).not.toBeNull();
    // The button steps aside while Home is edited.
    expect(queryByText('Edit Home')).toBeNull();
    fireEvent.click(getByText('Done'));
    expect(store.get(goHomeEditingAtom)).toBe(false);
    expect(toolbar()).toBeNull();
  });

  it('ends on Back, and when Home goes', () => {
    store.set(goHomeEditingAtom, true);
    const { unmount } = renderBar();
    const back = new Event(ANDROID_BACK_EVENT, { cancelable: true });
    act(() => {
      window.dispatchEvent(back);
    });
    expect(store.get(goHomeEditingAtom)).toBe(false);
    expect(back.defaultPrevented).toBe(true);

    act(() => {
      store.set(goHomeEditingAtom, true);
    });
    unmount();
    expect(store.get(goHomeEditingAtom)).toBe(false);
  });

  it('shows a hidden window again', () => {
    updateGoHomeArrangement(ADDRESS, (arrangement) =>
      withGoHomeHidden(
        withGoHomeHidden(arrangement, 'status', true),
        'wallet',
        true
      )
    );
    store.set(goHomeEditingAtom, true);
    const { getByLabelText, getByRole } = renderBar();
    fireEvent.click(getByLabelText('Show a window'));
    const items = Array.from(
      document.body.querySelectorAll('[role="menuitem"]')
    ).map((item) => item.textContent);
    expect(items).toEqual(['Status', 'Wallet Activity']);
    fireEvent.click(getByRole('menuitem', { name: 'Status' }));
    expect(readGoHomeArrangement(ADDRESS).hidden).toEqual(['wallet']);
  });

  it('has nothing to show while every window is on Home', () => {
    store.set(goHomeEditingAtom, true);
    const { getByLabelText } = renderBar();
    expect(
      (getByLabelText('Show a window') as HTMLButtonElement).disabled
    ).toBe(true);
    expect((getByLabelText('Reset layout') as HTMLButtonElement).disabled).toBe(
      true
    );
  });

  it('resets the layout, and undoes the reset', () => {
    updateGoHomeArrangement(ADDRESS, (arrangement) =>
      withGoHomeWindowSize(
        withGoHomeHidden(arrangement, 'status', true),
        'tools',
        { w: 2 }
      )
    );
    const before = readGoHomeArrangement(ADDRESS);
    store.set(goHomeEditingAtom, true);
    const { getByLabelText } = renderBar();
    fireEvent.click(getByLabelText('Reset layout'));
    const reset = readGoHomeArrangement(ADDRESS);
    expect(reset.hidden).toEqual([]);
    expect(reset.sizes).toEqual({});
    fireEvent.click(getByLabelText('Undo reset'));
    const undone = readGoHomeArrangement(ADDRESS);
    expect(undone.hidden).toEqual(before.hidden);
    expect(undone.sizes).toEqual(before.sizes);
    expect(getByLabelText('Reset layout')).toBeTruthy();
  });

  it('offers Add widget only where Home can take widgets', () => {
    store.set(goHomeEditingAtom, true);
    const onAddWidget = vi.fn();
    const first = renderBar();
    expect(first.queryByLabelText('Add widget')).toBeNull();
    first.unmount();
    store.set(goHomeEditingAtom, true);
    const { getByLabelText } = renderBar(onAddWidget);
    fireEvent.click(getByLabelText('Add widget'));
    expect(onAddWidget).toHaveBeenCalledTimes(1);
  });
});
