import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';

const saveSettings = vi.fn();

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('../../Chat/MessageDisplay', () => ({ extractComponents: vi.fn() }));

vi.mock('../../Save/useSaveSettingsToQdn', () => ({
  useSaveSettingsToQdn: (...args: unknown[]) => {
    useSaveSettingsToQdnArgs.push(args);
    return saveSettings;
  },
}));

const useSaveSettingsToQdnArgs: unknown[][] = [];

import {
  isUsingImportExportSettingsAtom,
  oldPinnedAppsAtom,
  settingsLocalLastUpdatedAtom,
  settingsQDNLastUpdatedAtom,
  sortablePinnedAppsAtom,
} from '../../../atoms/global';
import { savingSettingsAtom } from '../../Save/savingSettings';
import type { AppBookmarksForAddress } from '../AppBookmarks/bookmarkTypes';
import { launcherViewStorageKey } from './launcherItems';
import { launcherEditsAtom } from './launcherQdnSync';
import { savedAppsStateAtom } from './savedAppsSync';
import { LauncherSaveWindow, SAVED_NOTICE_MS } from './LauncherSaveWindow';

const ADDRESS = 'Qaddress';
const NAME = 'simon';
const TITLE = 'core:launcher.save_title';
const SAVE = 'core:message.generic.save_qdn';
const LATER = 'core:launcher.save_later';
const RETRY = 'core:launcher.save_retry';
const SAVED = 'core:message.success.published_qdn';
const FAILED = 'core:message.error.save_qdn';
const RESTORE = 'core:launcher.restore';
const RESTORE_TITLE = 'core:launcher.restore_title';
const RESTORE_TEXT = 'core:launcher.restore_text';
const RESTORE_ACTION = 'core:launcher.restore_action';
const RESTORED = 'core:launcher.restored';
const RESTORE_FAILED = 'core:launcher.restore_failed';
const CANCEL = 'core:action.cancel';

const bookmarks = (names: string[]): AppBookmarksForAddress => ({
  folders: [],
  bookmarks: names.map((name, index) => ({
    id: `b${index}`,
    name,
    service: 'APP',
    appName: name,
    path: '',
    link: `qortal://APP/${name}`,
    folderId: null,
    createdAt: 10,
    updatedAt: 20,
  })),
  updatedAt: 30,
});

/** An account whose saved settings are known and hold one bookmark. */
const setUp = ({
  data = bookmarks(['Q-Tube', 'Q-Mail']),
  edits = 1,
  savedBookmarks = bookmarks(['Q-Tube']),
  name = NAME as string | null,
  importExport = false as boolean | null,
  qdnLastUpdated = 100,
  onRestore = undefined as (() => Promise<'restored' | 'no-copy'>) | undefined,
}: {
  data?: AppBookmarksForAddress | null;
  edits?: number;
  savedBookmarks?: AppBookmarksForAddress | null;
  name?: string | null;
  importExport?: boolean | null;
  qdnLastUpdated?: number;
  onRestore?: () => Promise<'restored' | 'no-copy'>;
} = {}) => {
  const store = createStore();
  store.set(isUsingImportExportSettingsAtom, importExport);
  store.set(settingsQDNLastUpdatedAtom, qdnLastUpdated);
  store.set(settingsLocalLastUpdatedAtom, 50);
  store.set(sortablePinnedAppsAtom, []);
  store.set(oldPinnedAppsAtom, []);
  store.set(launcherEditsAtom, { address: ADDRESS, count: edits });
  store.set(savedAppsStateAtom, {
    address: ADDRESS,
    status: 'read',
    saved: {
      pins: [],
      data: savedBookmarks ?? { folders: [], bookmarks: [] },
      order: [],
    },
    hasCopy: !!savedBookmarks,
  });

  const view = render(
    <Provider store={store}>
      <ThemeProvider theme={createTheme()}>
        <LauncherSaveWindow
          bookmarks={data}
          myAddress={ADDRESS}
          myName={name}
          onRestore={onRestore}
        />
      </ThemeProvider>
    </Provider>
  );
  return { store, ...view };
};

beforeEach(() => {
  localStorage.clear();
  saveSettings.mockReset();
  saveSettings.mockResolvedValue('saved');
  useSaveSettingsToQdnArgs.length = 0;
  // The desktop app, which keeps bookmarks.
  (window as unknown as { appStorage: unknown }).appStorage = {
    get: async () => undefined,
    set: async () => undefined,
  };
});

afterEach(() => {
  vi.useRealTimers();
  delete (window as unknown as { appStorage?: unknown }).appStorage;
});

describe('LauncherSaveWindow', () => {
  it('offers to save what differs from the saved arrangement', () => {
    setUp();

    expect(screen.getByText(TITLE)).toBeVisible();
    expect(screen.getByRole('button', { name: SAVE })).toBeVisible();
    expect(screen.getByRole('button', { name: LATER })).toBeVisible();
  });

  it('stays away until something is rearranged', () => {
    setUp({ edits: 0 });

    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it('stays away when the arrangement is the one that is saved', () => {
    setUp({ data: bookmarks(['Q-Tube']) });

    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it('stays away without a registered name, which QDN needs', () => {
    setUp({ name: null });

    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it('stays away until what is on QDN was read', async () => {
    const { store } = setUp();
    expect(screen.getByText(TITLE)).toBeVisible();

    act(() => {
      store.set(savedAppsStateAtom, {
        address: ADDRESS,
        status: 'unknown',
        saved: null,
        hasCopy: false,
      });
    });

    await waitFor(() => expect(screen.queryByText(TITLE)).toBeNull());
  });

  it('stays away while the saved settings could not be read', () => {
    setUp({ qdnLastUpdated: -100 });

    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it('stays away while settings are imported from a file', () => {
    setUp({ importExport: true });

    expect(screen.queryByText(TITLE)).toBeNull();
  });

  it('saves, says so, and then goes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    setUp();

    await user.click(screen.getByRole('button', { name: SAVE }));

    expect(saveSettings).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(SAVED)).toBeVisible();
    expect(screen.queryByRole('button', { name: SAVE })).toBeNull();

    act(() => {
      vi.advanceTimersByTime(SAVED_NOTICE_MS + 500);
    });

    await waitFor(() => expect(screen.queryByText(SAVED)).toBeNull());
  });

  it('goes when saving is declined, and comes back with the next change', async () => {
    const user = userEvent.setup();
    saveSettings.mockResolvedValue('canceled');
    setUp();

    await user.click(screen.getByRole('button', { name: SAVE }));

    await waitFor(() => expect(screen.queryByText(TITLE)).toBeVisible());
    expect(screen.getByRole('button', { name: SAVE })).toBeEnabled();
  });

  it('says what went wrong and offers another try', async () => {
    const user = userEvent.setup();
    saveSettings.mockRejectedValue(new Error('node said no'));
    setUp();

    await user.click(screen.getByRole('button', { name: SAVE }));

    expect(await screen.findByText(FAILED)).toBeVisible();
    expect(screen.getByText('node said no')).toBeVisible();

    saveSettings.mockResolvedValue('saved');
    await user.click(screen.getByRole('button', { name: RETRY }));

    expect(saveSettings).toHaveBeenCalledTimes(2);
    expect(await screen.findByText(SAVED)).toBeVisible();
  });

  it('goes when it is put off, and comes back with the next change', async () => {
    const user = userEvent.setup();
    const { store } = setUp();

    await user.click(screen.getByRole('button', { name: LATER }));

    await waitFor(() => expect(screen.queryByText(TITLE)).toBeNull());
    expect(saveSettings).not.toHaveBeenCalled();

    act(() => {
      store.set(launcherEditsAtom, { address: ADDRESS, count: 2 });
    });

    expect(screen.getByText(TITLE)).toBeVisible();
  });

  it('stays put off when its page comes back on screen', async () => {
    const user = userEvent.setup();
    const { store, unmount } = setUp();
    await user.click(screen.getByRole('button', { name: LATER }));
    unmount();

    const again = () => (
      <Provider store={store}>
        <ThemeProvider theme={createTheme()}>
          <LauncherSaveWindow
            bookmarks={bookmarks(['Q-Tube', 'Q-Mail'])}
            myAddress={ADDRESS}
            myName={NAME}
          />
        </ThemeProvider>
      </Provider>
    );
    render(again());
    expect(screen.queryByText(TITLE)).toBeNull();

    act(() => {
      store.set(launcherEditsAtom, { address: ADDRESS, count: 2 });
    });
    expect(screen.getByText(TITLE)).toBeVisible();
  });

  it('counts the order of the tiles as something to save', () => {
    // The same two bookmarks, the other way round.
    localStorage.setItem(
      launcherViewStorageKey(ADDRESS),
      JSON.stringify({
        version: 1,
        order: ['bookmark:b1', 'bookmark:b0'],
        openFolders: [],
      })
    );
    setUp({
      data: bookmarks(['Q-Tube', 'Q-Mail']),
      savedBookmarks: bookmarks(['Q-Tube', 'Q-Mail']),
    });

    expect(screen.getByText(TITLE)).toBeVisible();
  });

  it('offers to save bookmarks made before anything was saved', () => {
    setUp({ savedBookmarks: null });

    expect(screen.getByText(TITLE)).toBeVisible();
  });

  it('saves for the signed-in account', () => {
    setUp();

    expect(
      useSaveSettingsToQdnArgs[useSaveSettingsToQdnArgs.length - 1]
    ).toEqual([ADDRESS, NAME]);
  });
});

describe('LauncherSaveWindow: restore from QDN (GO)', () => {
  it('offers no restore where it is not asked for (the desktop Hub)', () => {
    setUp();

    expect(screen.getByText(TITLE)).toBeVisible();
    expect(screen.queryByRole('button', { name: RESTORE })).toBeNull();
  });

  it('offers no restore while QDN holds no layout', () => {
    setUp({ savedBookmarks: null, onRestore: vi.fn() });

    expect(screen.getByText(TITLE)).toBeVisible();
    expect(screen.queryByRole('button', { name: RESTORE })).toBeNull();
  });

  it('asks first, restores, says so and then goes', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime });
    const onRestore = vi.fn();
    const { store } = setUp({ onRestore });
    // The restore puts back what is saved: nothing is left to save after it.
    onRestore.mockImplementation(async () => {
      store.set(savedAppsStateAtom, {
        address: ADDRESS,
        status: 'read',
        saved: {
          pins: [],
          data: bookmarks(['Q-Tube', 'Q-Mail']),
          order: [],
        },
        hasCopy: true,
      });
      return 'restored';
    });

    await user.click(screen.getByRole('button', { name: RESTORE }));

    // Unsaved changes here are dropped: nothing happens before a yes.
    expect(onRestore).not.toHaveBeenCalled();
    expect(screen.getByText(RESTORE_TITLE)).toBeVisible();
    expect(screen.getByText(RESTORE_TEXT)).toBeVisible();
    expect(screen.queryByRole('button', { name: SAVE })).toBeNull();

    await user.click(screen.getByRole('button', { name: RESTORE_ACTION }));

    expect(onRestore).toHaveBeenCalledTimes(1);
    expect(saveSettings).not.toHaveBeenCalled();
    expect(await screen.findByText(RESTORED)).toBeVisible();

    act(() => {
      vi.advanceTimersByTime(SAVED_NOTICE_MS + 500);
    });

    // Gone, and not back as the offer to save.
    await waitFor(() => {
      expect(screen.queryByRole('status')).toBeNull();
      expect(screen.queryByRole('dialog')).toBeNull();
    });
  });

  it('waits for a save started from the top bar', async () => {
    const { store } = setUp({ onRestore: vi.fn() });
    act(() => store.set(savingSettingsAtom, true));
    expect(screen.getByRole('button', { name: SAVE })).toBeDisabled();
    expect(screen.getByRole('button', { name: RESTORE })).toBeDisabled();

    act(() => store.set(savingSettingsAtom, false));
    expect(screen.getByRole('button', { name: SAVE })).toBeEnabled();
    expect(screen.getByRole('button', { name: RESTORE })).toBeEnabled();
  });

  it('goes back to the offer when the restore is called off', async () => {
    const user = userEvent.setup();
    const onRestore = vi.fn();
    setUp({ onRestore });

    await user.click(screen.getByRole('button', { name: RESTORE }));
    await user.click(screen.getByRole('button', { name: CANCEL }));

    expect(onRestore).not.toHaveBeenCalled();
    expect(screen.getByText(TITLE)).toBeVisible();
    expect(screen.getByRole('button', { name: SAVE })).toBeVisible();
  });

  it('says what went wrong, still offers Save, and asks again before another restore', async () => {
    const user = userEvent.setup();
    const onRestore = vi
      .fn()
      .mockRejectedValueOnce(new Error('node said no'))
      .mockResolvedValue('restored');
    setUp({ onRestore });

    await user.click(screen.getByRole('button', { name: RESTORE }));
    await user.click(screen.getByRole('button', { name: RESTORE_ACTION }));

    expect(await screen.findByText(RESTORE_FAILED)).toBeVisible();
    expect(screen.getByText('node said no')).toBeVisible();
    // What is here can still be saved instead.
    expect(screen.getByRole('button', { name: SAVE })).toBeEnabled();
    expect(screen.queryByRole('button', { name: RETRY })).toBeNull();

    // Another restore drops changes made since: it asks again first.
    await user.click(screen.getByRole('button', { name: RESTORE }));

    expect(onRestore).toHaveBeenCalledTimes(1);
    expect(screen.getByText(RESTORE_TITLE)).toBeVisible();

    await user.click(screen.getByRole('button', { name: RESTORE_ACTION }));

    expect(onRestore).toHaveBeenCalledTimes(2);
    expect(saveSettings).not.toHaveBeenCalled();
    expect(await screen.findByText(RESTORED)).toBeVisible();
  });

  it('saves what is here after a restore failed', async () => {
    const user = userEvent.setup();
    const onRestore = vi.fn().mockRejectedValue(new Error('node said no'));
    setUp({ onRestore });

    await user.click(screen.getByRole('button', { name: RESTORE }));
    await user.click(screen.getByRole('button', { name: RESTORE_ACTION }));
    expect(await screen.findByText(RESTORE_FAILED)).toBeVisible();

    await user.click(screen.getByRole('button', { name: SAVE }));

    expect(saveSettings).toHaveBeenCalledTimes(1);
    expect(onRestore).toHaveBeenCalledTimes(1);
    expect(await screen.findByText(SAVED)).toBeVisible();
  });

  it('closes the restore question on Android back, and keeps the card while restoring', async () => {
    const user = userEvent.setup();
    let finish: (value: 'restored' | 'no-copy') => void = () => undefined;
    const onRestore = vi.fn().mockReturnValue(
      new Promise<'restored' | 'no-copy'>((resolve) => {
        finish = resolve;
      })
    );
    setUp({ onRestore });
    const back = () => {
      const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
      act(() => {
        window.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };

    // Nothing to close while only the offer shows: Back goes on.
    expect(back()).toBe(false);

    await user.click(screen.getByRole('button', { name: RESTORE }));
    expect(back()).toBe(true);
    await waitFor(() => expect(screen.queryByText(RESTORE_TITLE)).toBeNull());
    expect(screen.getByText(TITLE)).toBeVisible();
    expect(onRestore).not.toHaveBeenCalled();

    await user.click(screen.getByRole('button', { name: RESTORE }));
    await user.click(screen.getByRole('button', { name: RESTORE_ACTION }));
    // Consumed, so Pinned stays and the restore's outcome is shown.
    expect(back()).toBe(true);
    expect(screen.getByText(RESTORE_TITLE)).toBeVisible();

    await act(async () => {
      finish('restored');
    });
    expect(await screen.findByText(RESTORED)).toBeVisible();
    expect(back()).toBe(false);
  });

  it('says so when QDN turns out to hold nothing', async () => {
    const user = userEvent.setup();
    setUp({ onRestore: vi.fn().mockResolvedValue('no-copy') });

    await user.click(screen.getByRole('button', { name: RESTORE }));
    await user.click(screen.getByRole('button', { name: RESTORE_ACTION }));

    expect(await screen.findByText(RESTORE_FAILED)).toBeVisible();
    expect(screen.getByText('core:launcher.restore_no_copy')).toBeVisible();
  });
});
