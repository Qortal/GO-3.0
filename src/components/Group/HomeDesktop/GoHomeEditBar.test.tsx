import { Activity } from 'react';
import { act, fireEvent, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ThemeProvider, createTheme } from '@mui/material';
import { Provider as JotaiProvider, createStore } from 'jotai';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import {
  type SavedGoWidget,
  goWidgetsEnabledAtom,
  savedGoWidgetsAtom,
} from '../../Mobile/widgets/goWidgets';
import { GoHomeEditBar, GoHomeEditButton } from './GoHomeEditBar';
import {
  addGoHomeWidgetWindow,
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

type PickerProps = {
  open: boolean;
  added: { name: string }[];
  count?: number;
  movable?: { name: string }[];
  onAdd: (listing: {
    name: string;
    identifier: string | null;
    title: string;
    description: string;
    updated: number;
  }) => void;
};
const picker = vi.hoisted(() => ({ props: null as PickerProps | null }));
vi.mock('../../Mobile/widgets/WidgetPicker', () => ({
  WidgetPicker: (props: PickerProps) => {
    picker.props = props;
    return null;
  },
}));

const ADDRESS = 'QEditBarTester';
const OTHER_ACCOUNT = 'QOtherAccount';

const screenWidget = (name: string, y = 0): SavedGoWidget => ({
  name,
  identifier: null,
  x: 0,
  y,
  w: 4,
  h: 2,
  sizedBy: 'default',
});

const listing = (name: string) => ({
  name,
  identifier: null,
  title: name,
  description: '',
  updated: 1,
});

describe('Edit Home bar', () => {
  let store: ReturnType<typeof createStore>;
  let innerWidth: number;
  const setScreen = (width: number) =>
    Object.defineProperty(window, 'innerWidth', {
      configurable: true,
      value: width,
    });

  beforeEach(() => {
    store = createStore();
    picker.props = null;
    innerWidth = window.innerWidth;
    setScreen(375);
  });

  afterEach(() => {
    localStorage.clear();
    setScreen(innerWidth);
  });

  const renderBar = (widgets = false) =>
    render(
      <JotaiProvider store={store}>
        <ThemeProvider theme={createTheme()}>
          <GoHomeEditButton />
          <GoHomeEditBar address={ADDRESS} widgets={widgets} />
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

  it('closes the "Show a window" menu on Back before editing ends', () => {
    updateGoHomeArrangement(ADDRESS, (arrangement) =>
      withGoHomeHidden(arrangement, 'status', true)
    );
    store.set(goHomeEditingAtom, true);
    const { getByLabelText } = renderBar();
    fireEvent.click(getByLabelText('Show a window'));
    expect(document.body.querySelector('[role="menu"]')).not.toBeNull();

    const back = new Event(ANDROID_BACK_EVENT, { cancelable: true });
    act(() => {
      window.dispatchEvent(back);
    });
    expect(back.defaultPrevented).toBe(true);
    // Only the menu closed: Home is still being edited.
    expect(store.get(goHomeEditingAtom)).toBe(true);
    expect(toolbar()).not.toBeNull();

    act(() => {
      window.dispatchEvent(new Event(ANDROID_BACK_EVENT, { cancelable: true }));
    });
    expect(store.get(goHomeEditingAtom)).toBe(false);
  });

  it('ends when Home is parked in its <Activity> (another section shows)', () => {
    const home = (mode: 'visible' | 'hidden') => (
      <JotaiProvider store={store}>
        <ThemeProvider theme={createTheme()}>
          <Activity mode={mode}>
            <GoHomeEditButton />
            <GoHomeEditBar address={ADDRESS} widgets />
          </Activity>
        </ThemeProvider>
      </JotaiProvider>
    );
    store.set(goHomeEditingAtom, true);
    const view = render(home('visible'));
    expect(toolbar()).not.toBeNull();
    act(() => {
      view.rerender(home('hidden'));
    });
    expect(store.get(goHomeEditingAtom)).toBe(false);
    // Back on Home: not editing, and Back is free for other things.
    act(() => {
      view.rerender(home('visible'));
    });
    expect(toolbar()).toBeNull();
    const back = new Event(ANDROID_BACK_EVENT, { cancelable: true });
    act(() => {
      window.dispatchEvent(back);
    });
    expect(back.defaultPrevented).toBe(false);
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

  it("shows Qortino's and the hotkeys' windows again, each by name", () => {
    updateGoHomeArrangement(ADDRESS, (arrangement) =>
      withGoHomeHidden(
        withGoHomeHidden(arrangement, 'qortino', true),
        'workspace',
        true
      )
    );
    store.set(goHomeEditingAtom, true);
    const { getByLabelText, getByRole } = renderBar();
    fireEvent.click(getByLabelText('Show a window'));
    const items = Array.from(
      document.body.querySelectorAll('[role="menuitem"]')
    ).map((item) => item.textContent);
    expect(items).toEqual(['Hotkeys', 'Qortino']);
    fireEvent.click(getByRole('menuitem', { name: 'Qortino' }));
    expect(readGoHomeArrangement(ADDRESS).hidden).toEqual(['workspace']);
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
    const first = renderBar();
    expect(first.queryByLabelText('Add widget')).toBeNull();
    expect(picker.props).toBeNull();
    first.unmount();
    store.set(goHomeEditingAtom, true);
    const { getByLabelText } = renderBar(true);
    expect(picker.props?.open).toBe(false);
    fireEvent.click(getByLabelText('Add widget'));
    expect(picker.props?.open).toBe(true);
  });

  it('adds a widget window, one place per widget and one limit for both', () => {
    store.set(savedGoWidgetsAtom, [
      {
        name: 'Torq',
        identifier: 'go-widget-news',
        x: 0,
        y: 0,
        w: 4,
        h: 5,
        sizedBy: 'default',
      },
    ]);
    store.set(goHomeEditingAtom, true);
    const { getByLabelText } = renderBar(true);
    fireEvent.click(getByLabelText('Add widget'));
    // The picker marks the widgets screen's widgets as added too.
    expect(picker.props?.added.map((widget) => widget.name)).toEqual(['Torq']);
    act(() => {
      picker.props?.onAdd({
        name: 'Clock',
        identifier: null,
        title: 'Clock',
        description: '',
        updated: 1,
      });
    });
    expect(picker.props?.open).toBe(false);
    const windows = readGoHomeArrangement(ADDRESS).widgetWindows;
    expect(windows).toMatchObject([
      { name: 'Clock', identifier: null, title: 'Clock', w: 4, h: 5 },
    ]);
    expect(picker.props?.added.map((widget) => widget.name)).toEqual([
      'Clock',
      'Torq',
    ]);
  });

  it('adds no widget once both places together are full', () => {
    store.set(
      savedGoWidgetsAtom,
      Array.from({ length: 11 }, (_, index) => ({
        name: `W${index}`,
        identifier: null,
        x: 0,
        y: index * 2,
        w: 4,
        h: 2,
        sizedBy: 'default' as const,
      }))
    );
    updateGoHomeArrangement(ADDRESS, (arrangement) =>
      addGoHomeWidgetWindow(arrangement, { name: 'Clock', identifier: null })
    );
    store.set(goHomeEditingAtom, true);
    const { getByLabelText } = renderBar(true);
    expect((getByLabelText('Add widget') as HTMLButtonElement).disabled).toBe(
      true
    );
  });
  it("counts every account's Home widgets on the phone, and marks them added", () => {
    // Another account's Home has a widget: it is in its one place, and
    // counts towards the phone's limit.
    updateGoHomeArrangement(OTHER_ACCOUNT, (arrangement) =>
      addGoHomeWidgetWindow(arrangement, { name: 'Clock', identifier: null })
    );
    store.set(
      savedGoWidgetsAtom,
      Array.from({ length: 11 }, (_, index) =>
        screenWidget(`W${index}`, index * 2)
      )
    );
    store.set(goHomeEditingAtom, true);
    const { getByLabelText } = renderBar(true);
    expect(picker.props?.added.map((widget) => widget.name)).toContain('Clock');
    expect(picker.props?.count).toBe(12);
    expect((getByLabelText('Add widget') as HTMLButtonElement).disabled).toBe(
      true
    );
  });

  it('moves a widget off the switched-off widgets screen when it is added', () => {
    store.set(goWidgetsEnabledAtom, false);
    store.set(
      savedGoWidgetsAtom,
      Array.from({ length: 12 }, (_, index) =>
        screenWidget(`W${index}`, index * 2)
      )
    );
    store.set(goHomeEditingAtom, true);
    const { getByLabelText } = renderBar(true);
    // Nobody sees them: not added anywhere, and they can still come over
    // at the limit (each is moved).
    expect(picker.props?.added).toEqual([]);
    expect(picker.props?.count).toBe(12);
    expect(picker.props?.movable).toHaveLength(12);
    expect((getByLabelText('Add widget') as HTMLButtonElement).disabled).toBe(
      false
    );
    fireEvent.click(getByLabelText('Add widget'));
    act(() => {
      picker.props?.onAdd(listing('W3'));
    });
    expect(readGoHomeArrangement(ADDRESS).widgetWindows).toMatchObject([
      { name: 'W3', identifier: null },
    ]);
    expect(
      store.get(savedGoWidgetsAtom).map((widget) => widget.name)
    ).not.toContain('W3');
    expect(store.get(savedGoWidgetsAtom)).toHaveLength(11);
    // A new one still doesn't fit.
    act(() => {
      picker.props?.onAdd(listing('Fresh'));
    });
    expect(readGoHomeArrangement(ADDRESS).widgetWindows).toHaveLength(1);
  });
  it('makes a new widget window half the width of a tablet’s Home', () => {
    setScreen(800);
    store.set(goHomeEditingAtom, true);
    const { getByLabelText } = renderBar(true);
    fireEvent.click(getByLabelText('Add widget'));
    act(() => {
      picker.props?.onAdd(listing('Clock'));
    });
    expect(readGoHomeArrangement(ADDRESS).widgetWindows).toMatchObject([
      { name: 'Clock', w: 2, h: 5 },
    ]);
  });
});
