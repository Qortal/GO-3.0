import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { Provider, createStore, useSetAtom } from 'jotai';

const mocks = vi.hoisted(() => ({
  canOpenDevZips: true,
  restore: vi.fn(),
  save: vi.fn(),
  takeInNewest: vi.fn(),
}));

vi.mock('react-i18next', async (importOriginal) => ({
  ...(await importOriginal<typeof import('react-i18next')>()),
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string) => key,
  }),
}));
vi.mock('../../Save/useSaveSettingsToQdn', () => ({
  useSaveSettingsToQdn: () => mocks.save,
}));
vi.mock('../../Save/useRestoreSettingsFromQdn', () => ({
  useRestoreSettingsFromQdn: () => mocks.restore,
}));
vi.mock('../../Save/useTakeInNewestSettings', () => ({
  useTakeInNewestSettings: () => mocks.takeInNewest,
}));
vi.mock('../devMode/devModeApp', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../devMode/devModeApp')>()),
  canOpenDevZips: () => mocks.canOpenDevZips,
}));
// The window is AppsPrivate's own; here only that it comes and goes, and
// that what it holds stays.
vi.mock('../../Apps/AppsPrivate', async () => {
  const { useState } = await import('react');
  return {
    AppsPrivate: ({
      open,
      onClose,
      onUpdateRequestTaken,
      updateRequest,
    }: {
      open: boolean;
      onClose: () => void;
      onUpdateRequestTaken: () => void;
      updateRequest: { identifier: string } | null;
    }) => {
      const [typed, setTyped] = useState('');
      return open ? (
        <>
          {updateRequest ? (
            <button onClick={onUpdateRequestTaken}>
              update {updateRequest.identifier}
            </button>
          ) : null}
          <input
            aria-label="typed"
            onChange={(event) => setTyped(event.target.value)}
            value={typed}
          />
          <button onClick={onClose}>private window</button>
        </>
      ) : null;
    },
  };
});

import {
  isUsingImportExportSettingsAtom,
  sortablePinnedAppsAtom,
  userInfoAtom,
} from '../../../atoms/global';
import { savedAppsStateAtom } from '../../Apps/AppsLauncher/savedAppsSync';
import { savingSettingsAtom } from '../../Save/savingSettings';
import { subscribeToEvent, unsubscribeFromEvent } from '../../../utils/events';
import { appsBottomSearchShownAtom } from '../appsSearch/bottomSearchState';
import { goDevModeEnabledAtom } from '../devMode/devModeApp';
import { AppsTopBarActions } from './AppsTopBarActions';
import {
  appsTopBarSlotAtom,
  layoutRestoresStartedAtom,
  layoutSheetOpenAtom,
  privateAppToUpdateAtom,
} from './appsTopBarState';
import { LAYOUT_CHECK_MS, LAYOUT_SHEET_CHECK_MS } from './useLayoutSync';
import { textRoomFor } from './useTextRoom';

const ADDRESS = 'Qphone';
const PINS = [{ name: 'Q-Mail', service: 'APP' }];

/** The top bar's place for them. */
const TopBar = () => {
  const setSlot = useSetAtom(appsTopBarSlotAtom);
  return <div data-testid="top-bar" ref={setSlot} />;
};

const setUp = ({
  hasCopy = true,
  pins = PINS as unknown[],
  devMode = false,
  isMyAppsShown = false,
  status = 'read' as 'read' | 'unknown',
  withTopBar = true,
  searchAtBottom = true,
} = {}) => {
  const store = createStore();
  store.set(appsBottomSearchShownAtom, searchAtBottom);
  store.set(userInfoAtom, { address: ADDRESS, name: 'alice' });
  store.set(isUsingImportExportSettingsAtom, false as never);
  store.set(goDevModeEnabledAtom, devMode);
  store.set(sortablePinnedAppsAtom, pins as never);
  store.set(savedAppsStateAtom, {
    address: ADDRESS,
    status,
    saved: {
      pins: PINS,
      data: { folders: [], bookmarks: [] },
      order: [],
    } as never,
    hasCopy,
  });
  const onToggleMyApps = vi.fn();
  const ui = (isShown: boolean) => (
    <Provider store={store}>
      <ThemeProvider theme={createTheme()}>
        {withTopBar ? <TopBar /> : null}
        <AppsTopBarActions
          isMyAppsShown={isMyAppsShown}
          isShown={isShown}
          myAddress={ADDRESS}
          myName="alice"
          onToggleMyApps={onToggleMyApps}
        />
      </ThemeProvider>
    </Provider>
  );
  const view = render(ui(true));
  return {
    onToggleMyApps,
    store,
    setShown: (isShown: boolean) => view.rerender(ui(isShown)),
  };
};

const labels = () =>
  Array.from(screen.getByTestId('top-bar').querySelectorAll('button')).map(
    (button) => button.getAttribute('aria-label')
  );
const layoutButton = () =>
  screen.getByRole('button', { name: /^core:launcher\.restore: / });

const snacks: unknown[] = [];
const onSnack = (event: CustomEvent) => snacks.push(event.detail);

beforeEach(() => {
  mocks.canOpenDevZips = true;
  mocks.restore.mockReset();
  mocks.save.mockReset();
  mocks.takeInNewest.mockReset();
  mocks.takeInNewest.mockResolvedValue('read');
  snacks.length = 0;
  localStorage.clear();
  subscribeToEvent('openGlobalSnackBar', onSnack);
});
afterEach(() => {
  vi.useRealTimers();
  unsubscribeFromEvent('openGlobalSnackBar', onSnack);
});

describe('AppsTopBarActions', () => {
  it('puts its buttons in the top bar', () => {
    setUp({ devMode: true });
    expect(labels()).toEqual([
      'core:launcher.restore: core:launcher.synced',
      'core:go_dev_mode.title',
      'core:tabs.my_apps',
      'core:private_apps.title',
    ]);
  });

  it('has none while the top bar is not on screen', () => {
    setUp({ withTopBar: false });
    expect(screen.queryAllByRole('button')).toEqual([]);
  });

  it('leaves out Dev Mode while it is off', () => {
    setUp();
    expect(labels()).not.toContain('core:go_dev_mode.title');
  });

  it('leaves out Dev Mode where no zip can be opened', () => {
    mocks.canOpenDevZips = false;
    setUp({ devMode: true });
    expect(labels()).not.toContain('core:go_dev_mode.title');
  });

  describe('its words', () => {
    // Every word is 60px wide, in a place of `room` pixels.
    const inRoom = (room: number) => {
      vi.spyOn(HTMLElement.prototype, 'clientWidth', 'get').mockReturnValue(
        room
      );
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockReturnValue({
        width: 60,
      } as DOMRect);
    };
    const words = () =>
      Array.from(screen.getByTestId('top-bar').querySelectorAll('button')).map(
        (button) => button.textContent
      );
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('are beside the icons of My apps and private apps', () => {
      inRoom(300);
      setUp();
      expect(words()).toEqual([
        '',
        'core:tabs.my_apps_short',
        'core:tabs.private_short',
      ]);
    });

    it('take the place of the icons where there is no room for both', () => {
      inRoom(220);
      setUp();
      expect(words()).toEqual([
        '',
        'core:tabs.my_apps_short',
        'core:tabs.private_short',
      ]);
      expect(
        Array.from(
          screen.getByTestId('top-bar').querySelectorAll('button')
        ).map((button) => button.querySelectorAll('svg').length)
      ).toEqual([2, 0, 0]);
    });

    it('go when there is no room for them', () => {
      inRoom(200);
      setUp();
      expect(words()).toEqual(['', '', '']);
    });

    it('go with Dev Mode on: four icons', () => {
      inRoom(300);
      setUp({ devMode: true });
      expect(words()).toEqual(['', '', '', '']);
    });

    it('are left out beside a search field in the bar', () => {
      inRoom(300);
      setUp({ searchAtBottom: false });
      expect(words()).toEqual(['', '', '']);
    });

    it('have the last one cut short before all of them go', () => {
      const words = { full: [54, 48], short: [54, 26] };
      expect(textRoomFor(224, 1, words)).toBe('full');
      expect(textRoomFor(203, 1, words)).toBe('short');
      expect(textRoomFor(195, 1, words)).toBe('bare');
      expect(textRoomFor(172, 1, words)).toBe('bare-short');
      expect(textRoomFor(160, 1, words)).toBe('none');
      expect(textRoomFor(186, 0, words)).toBe('full');
    });
  });

  it('has a tick while the layout is the one on QDN, a dot once it is not', () => {
    const { store } = setUp();
    expect(screen.getByTestId('layout-synced')).toBeInTheDocument();
    expect(screen.queryByTestId('layout-not-synced')).toBeNull();

    act(() => {
      store.set(sortablePinnedAppsAtom, [
        ...PINS,
        { name: 'Q-Tube', service: 'APP' },
      ] as never);
    });
    expect(screen.queryByTestId('layout-synced')).toBeNull();
    expect(screen.getByTestId('layout-not-synced')).toBeInTheDocument();
    expect(layoutButton()).toHaveAccessibleName(
      'core:launcher.restore: core:launcher.not_synced'
    );
  });

  it('has no layout button while QDN holds none', () => {
    setUp({ hasCopy: false });
    expect(labels()).toEqual(['core:tabs.my_apps', 'core:private_apps.title']);
  });

  it('saves the layout from its sheet, and shows that it is at it', async () => {
    let finish: (outcome: string) => void = () => undefined;
    const { store } = setUp({ pins: [] });
    mocks.save.mockImplementation(async () => {
      store.set(savingSettingsAtom, true);
      const outcome = await new Promise((resolve) => {
        finish = resolve;
      });
      store.set(savingSettingsAtom, false);
      return outcome;
    });
    fireEvent.click(layoutButton());
    expect(store.get(layoutSheetOpenAtom)).toBe(true);

    fireEvent.click(
      await screen.findByRole('button', {
        name: 'core:message.generic.save_qdn',
      })
    );
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(store.get(layoutSheetOpenAtom)).toBe(false);
    expect(screen.getByTestId('top-bar')).toContainElement(
      screen.getByRole('progressbar', { hidden: true })
    );

    await act(async () => finish('saved'));
    expect(screen.queryByRole('progressbar', { hidden: true })).toBeNull();
    expect(snacks).toEqual([
      { message: 'core:message.success.published_qdn', type: 'success' },
    ]);
  });

  it('says what went wrong with saving, and nothing when called off', async () => {
    mocks.save.mockResolvedValueOnce('canceled');
    mocks.save.mockRejectedValueOnce(new Error('no answer'));
    setUp({ pins: [] });
    for (const expected of [[], [{ message: 'no answer', type: 'error' }]]) {
      fireEvent.click(layoutButton());
      const save = await screen.findByRole('button', {
        name: 'core:message.generic.save_qdn',
      });
      await act(async () => {
        fireEvent.click(save);
      });
      expect(snacks).toEqual(expected);
      await waitFor(() =>
        expect(screen.queryByTestId('restore-layout-state')).toBeNull()
      );
    }
  });

  it('counts a restore as it starts, for the tiles to glide', async () => {
    mocks.restore.mockResolvedValue('restored');
    const { store } = setUp({ pins: [] });
    fireEvent.click(layoutButton());
    fireEvent.click(
      await screen.findByRole('button', {
        name: 'core:launcher.restore_action',
      })
    );
    expect(store.get(layoutRestoresStartedAtom)).toBe(1);
    await waitFor(() => expect(store.get(layoutSheetOpenAtom)).toBe(false));
  });

  it('goes to My apps and back, and shows when it is there', () => {
    const { onToggleMyApps } = setUp({ isMyAppsShown: true });
    const button = screen.getByRole('button', { name: 'core:tabs.my_apps' });
    expect(button).toHaveAttribute('aria-pressed', 'true');
    fireEvent.click(button);
    expect(onToggleMyApps).toHaveBeenCalledTimes(1);
  });

  it('opens the private app window, again after it was closed', () => {
    setUp();
    const open = () =>
      fireEvent.click(
        screen.getByRole('button', { name: 'core:private_apps.title' })
      );
    open();
    fireEvent.change(screen.getByLabelText('typed'), {
      target: { value: 'my-app' },
    });
    fireEvent.click(screen.getByText('private window'));
    expect(screen.queryByText('private window')).toBeNull();
    open();
    expect(screen.getByText('private window')).toBeInTheDocument();
    // With what was typed in it before.
    expect(screen.getByLabelText('typed')).toHaveValue('my-app');
  });

  it('opens the private app window on an app asked for elsewhere', () => {
    const { store } = setUp();
    act(() =>
      store.set(privateAppToUpdateAtom, {
        groupId: 42,
        identifier: 'q-notes',
        name: 'alice',
        service: 'DOCUMENT',
      })
    );
    fireEvent.click(screen.getByText('update q-notes'));
    // Taken: the window stays open, and is not brought to it again.
    expect(store.get(privateAppToUpdateAtom)).toBeNull();
    expect(screen.queryByText('update q-notes')).toBeNull();
    fireEvent.click(screen.getByText('private window'));
    expect(screen.queryByText('private window')).toBeNull();
  });

  it('takes the buttons, the sheet and the window along when the library leaves', async () => {
    const { store, setShown } = setUp();
    fireEvent.click(
      screen.getByRole('button', { name: 'core:private_apps.title' })
    );
    act(() => store.set(layoutSheetOpenAtom, true));
    await screen.findByTestId('restore-layout-state');

    setShown(false);
    expect(labels()).toEqual([]);
    expect(screen.queryByText('private window')).toBeNull();
    expect(store.get(layoutSheetOpenAtom)).toBe(false);

    // Back on screen, both stay closed.
    setShown(true);
    expect(labels()).toHaveLength(3);
    expect(screen.queryByText('private window')).toBeNull();
    expect(store.get(layoutSheetOpenAtom)).toBe(false);
  });
});

describe('whether the layout on QDN is still the one known here', () => {
  const setVisible = (state: 'visible' | 'hidden') => {
    vi.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
  };
  const wait = (ms: number) =>
    act(async () => {
      await vi.advanceTimersByTimeAsync(ms);
    });

  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('is asked as the window comes on screen, at most once a minute', async () => {
    const { setShown } = setUp();
    await wait(0);
    expect(mocks.takeInNewest).toHaveBeenCalledTimes(1);

    setShown(false);
    setShown(true);
    await wait(0);
    expect(mocks.takeInNewest).toHaveBeenCalledTimes(1);

    setShown(false);
    await wait(LAYOUT_CHECK_MS);
    expect(mocks.takeInNewest).toHaveBeenCalledTimes(1);
    setShown(true);
    await wait(0);
    expect(mocks.takeInNewest).toHaveBeenCalledTimes(2);
  });

  it('is asked when GO comes back to the front with the window on screen', async () => {
    const { setShown } = setUp();
    await wait(LAYOUT_CHECK_MS);
    setVisible('hidden');
    expect(mocks.takeInNewest).toHaveBeenCalledTimes(1);
    setVisible('visible');
    expect(mocks.takeInNewest).toHaveBeenCalledTimes(2);

    setShown(false);
    await wait(LAYOUT_CHECK_MS);
    setVisible('visible');
    expect(mocks.takeInNewest).toHaveBeenCalledTimes(2);
  });

  it('is asked sooner for the sheet', async () => {
    setUp();
    await wait(LAYOUT_SHEET_CHECK_MS);
    fireEvent.click(layoutButton());
    await wait(0);
    expect(mocks.takeInNewest).toHaveBeenCalledTimes(2);
  });

  it('is asked again at the next opening after no answer', async () => {
    mocks.takeInNewest.mockRejectedValueOnce(new Error('no answer'));
    const { setShown } = setUp();
    await wait(0);
    setShown(false);
    setShown(true);
    await wait(0);
    expect(mocks.takeInNewest).toHaveBeenCalledTimes(2);
    expect(snacks).toEqual([]);
  });

  it('is left to sign-in until that has read it', async () => {
    setUp({ status: 'unknown' });
    await wait(0);
    expect(mocks.takeInNewest).not.toHaveBeenCalled();
  });

  it('is left to a save under way', async () => {
    const { store } = setUp();
    await wait(LAYOUT_CHECK_MS);
    act(() => store.set(savingSettingsAtom, true));
    setVisible('visible');
    expect(mocks.takeInNewest).toHaveBeenCalledTimes(1);
  });
});
