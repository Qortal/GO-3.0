import { useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, Provider } from 'jotai';

const restore = vi.fn();
const restoreArgs: unknown[][] = [];

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => undefined },
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, options?: Record<string, unknown>) =>
      options?.when ? `${key} ${options.when}` : key,
  }),
}));

vi.mock('../../Save/useRestoreSettingsFromQdn', () => ({
  useRestoreSettingsFromQdn: (...args: unknown[]) => {
    restoreArgs.push(args);
    return restore;
  },
}));

import {
  isUsingImportExportSettingsAtom,
  settingsQDNLastUpdatedAtom,
  userInfoAtom,
} from '../../../atoms/global';
import { savedAppsStateAtom } from '../../Apps/AppsLauncher/savedAppsSync';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import {
  forgetSettingsCopies,
  rememberSettingsCopy,
} from '../../../hooks/qdnSettingsCopy';
import {
  BACK_PRIORITY,
  registerAndroidBackHandler,
} from '../../../utils/androidBack';
import { subscribeToEvent, unsubscribeFromEvent } from '../../../utils/events';
import { savingSettingsAtom } from '../../Save/savingSettings';
import {
  RestoreLayoutButton,
  RestoreLayoutSheet,
  useCanRestoreLayout,
} from './RestoreLayoutFromQdn';

const ADDRESS = 'Qaddress';
const BUTTON = 'core:launcher.restore';
const RESTORE = 'core:launcher.restore_action';
const SAVED_AT = Date.UTC(2026, 11, 20, 9, 30);

/** The empty page's button (the top bar has its own) and the sheet. */
const Harness = ({
  hasUnsaved,
  onBeforeRestore,
  onSave,
}: {
  hasUnsaved: boolean;
  onBeforeRestore: () => void;
  onSave: () => void;
}) => {
  const canRestore = useCanRestoreLayout(ADDRESS);
  const [open, setOpen] = useState(false);
  return (
    <>
      {canRestore ? (
        <RestoreLayoutButton onClick={() => setOpen(true)} />
      ) : null}
      {/* The window behind it leaves the screen, and takes the sheet along. */}
      <button data-testid="leave" onClick={() => setOpen(false)} />
      <RestoreLayoutSheet
        address={ADDRESS}
        hasUnsaved={hasUnsaved}
        onBeforeRestore={onBeforeRestore}
        onClose={() => setOpen(false)}
        onPhone={{ pins: 3, folders: 0, bookmarks: 1 }}
        onSave={onSave}
        open={open}
      />
    </>
  );
};

const snacks: unknown[] = [];
const onSnack = (event: CustomEvent) => snacks.push(event.detail);

const setUp = ({
  hasCopy = true,
  name = 'simon' as string | null,
  status = 'read' as 'read' | 'unknown',
  importExport = false,
  hasUnsaved = false,
} = {}) => {
  const store = createStore();
  store.set(userInfoAtom, name ? { address: ADDRESS, name } : null);
  store.set(isUsingImportExportSettingsAtom, importExport as never);
  store.set(settingsQDNLastUpdatedAtom, 10 as never);
  store.set(savedAppsStateAtom, {
    address: ADDRESS,
    status,
    saved: {
      pins: [
        { name: 'Q-Tube', service: 'APP' },
        { name: 'Q-Mail', service: 'APP' },
      ],
      data: {
        folders: [{ id: 'f1', name: 'Media', createdAt: 1, updatedAt: 1 }],
        bookmarks: [],
      },
      order: [],
    } as never,
    hasCopy,
  });
  const onBeforeRestore = vi.fn();
  const onSave = vi.fn();
  render(
    <Provider store={store}>
      <Harness
        hasUnsaved={hasUnsaved}
        onBeforeRestore={onBeforeRestore}
        onSave={onSave}
      />
    </Provider>
  );
  return { onBeforeRestore, onSave, store };
};

const pressBack = () => {
  const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(event);
  });
  return event.defaultPrevented;
};

beforeEach(() => {
  restore.mockReset();
  restoreArgs.length = 0;
  snacks.length = 0;
  forgetSettingsCopies();
  subscribeToEvent('openGlobalSnackBar', onSnack);
});
afterEach(() => {
  unsubscribeFromEvent('openGlobalSnackBar', onSnack);
});

describe('Restore from QDN in the Apps window', () => {
  it('is offered once the settings on QDN were read and hold a layout', () => {
    setUp();
    expect(screen.getByRole('button', { name: BUTTON })).toBeInTheDocument();
  });

  it.each([
    ['QDN holds no layout', { hasCopy: false }],
    ['the settings on QDN were not read yet', { status: 'unknown' as const }],
    ['there is no name, which QDN needs', { name: null }],
    ['settings go to an export file', { importExport: true }],
  ])('is not offered when %s', (_, options) => {
    setUp(options);
    expect(screen.queryByRole('button', { name: BUTTON })).toBeNull();
  });

  it('says that both are the same, with nothing to save', async () => {
    const user = userEvent.setup();
    setUp();
    await user.click(screen.getByRole('button', { name: BUTTON }));

    expect(await screen.findByTestId('restore-layout-state')).toHaveTextContent(
      'core:launcher.synced'
    );
    expect(
      screen.queryByRole('button', { name: 'core:message.generic.save_qdn' })
    ).toBeNull();
  });

  it("offers to save this phone's layout instead while it differs", async () => {
    const user = userEvent.setup();
    const { onSave } = setUp({ hasUnsaved: true });
    await user.click(screen.getByRole('button', { name: BUTTON }));

    expect(await screen.findByTestId('restore-layout-state')).toHaveTextContent(
      'core:launcher.not_synced'
    );
    await user.click(
      screen.getByRole('button', { name: 'core:message.generic.save_qdn' })
    );
    expect(onSave).toHaveBeenCalledTimes(1);
    expect(restore).not.toHaveBeenCalled();
  });

  it('asks first, with when the layout was saved and what it holds', async () => {
    const user = userEvent.setup();
    rememberSettingsCopy(ADDRESS, { settings: {} as never, updated: SAVED_AT });
    setUp();

    await user.click(screen.getByRole('button', { name: BUTTON }));

    expect(restore).not.toHaveBeenCalled();
    expect(
      await screen.findByText('core:launcher.restore_title')
    ).toBeVisible();
    expect(screen.getByText('core:launcher.restore_text')).toBeVisible();
    const savedOn = screen.getByText(/^core:launcher\.restore_saved_on /);
    expect(savedOn.textContent).toContain('2026');
    // On QDN against this phone.
    expect(screen.getByTestId('restore-qdn-pins')).toHaveTextContent('2');
    expect(screen.getByTestId('restore-phone-pins')).toHaveTextContent('3');
    expect(screen.getByTestId('restore-qdn-folders')).toHaveTextContent('1');
    expect(screen.getByTestId('restore-phone-folders')).toHaveTextContent('0');
    expect(screen.getByTestId('restore-qdn-bookmarks')).toHaveTextContent('0');
    expect(screen.getByTestId('restore-phone-bookmarks')).toHaveTextContent(
      '1'
    );
  });

  it('restores, then closes and says so', async () => {
    const user = userEvent.setup();
    restore.mockResolvedValue('restored');
    const { onBeforeRestore } = setUp();

    await user.click(screen.getByRole('button', { name: BUTTON }));
    await user.click(await screen.findByRole('button', { name: RESTORE }));

    expect(onBeforeRestore).toHaveBeenCalledTimes(1);
    expect(restore).toHaveBeenCalledTimes(1);
    expect(restoreArgs[restoreArgs.length - 1]).toEqual([ADDRESS, 'simon']);
    await waitFor(() =>
      expect(snacks).toEqual([
        { message: 'core:launcher.restored', type: 'success' },
      ])
    );
    await waitFor(() =>
      expect(screen.queryByText('core:launcher.restore_text')).toBeNull()
    );
  });

  it('says when QDN turns out to hold nothing', async () => {
    const user = userEvent.setup();
    restore.mockResolvedValue('no-copy');
    setUp();

    await user.click(screen.getByRole('button', { name: BUTTON }));
    await user.click(await screen.findByRole('button', { name: RESTORE }));

    await waitFor(() =>
      expect(snacks).toEqual([
        { message: 'core:launcher.restore_no_copy', type: 'info' },
      ])
    );
  });

  it('says what went wrong and stays open for another try', async () => {
    const user = userEvent.setup();
    restore.mockRejectedValueOnce(
      new Error('core:launcher.restore_failed_text')
    );
    restore.mockResolvedValueOnce('restored');
    setUp();

    await user.click(screen.getByRole('button', { name: BUTTON }));
    await user.click(await screen.findByRole('button', { name: RESTORE }));

    expect(await screen.findByRole('alert')).toHaveTextContent(
      'core:launcher.restore_failed_text'
    );
    expect(snacks).toEqual([]);
    expect(screen.getByText('core:launcher.restore_text')).toBeVisible();

    await user.click(screen.getByRole('button', { name: RESTORE }));
    await waitFor(() =>
      expect(snacks).toEqual([
        { message: 'core:launcher.restored', type: 'success' },
      ])
    );
  });

  it('starts without an earlier failure, however it was left', async () => {
    const user = userEvent.setup();
    restore.mockRejectedValueOnce(new Error('no answer'));
    setUp();

    await user.click(screen.getByRole('button', { name: BUTTON }));
    await user.click(await screen.findByRole('button', { name: RESTORE }));
    expect(await screen.findByRole('alert')).toBeVisible();

    fireEvent.click(screen.getByTestId('leave'));
    await waitFor(() => expect(screen.queryByRole('alert')).toBeNull());
    await user.click(screen.getByRole('button', { name: BUTTON }));
    await screen.findByRole('button', { name: RESTORE });
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('waits for a save that is under way', async () => {
    const user = userEvent.setup();
    const { store } = setUp({ hasUnsaved: true });
    await user.click(screen.getByRole('button', { name: BUTTON }));
    const restoreButton = await screen.findByRole('button', { name: RESTORE });
    const saveButton = screen.getByRole('button', {
      name: 'core:message.generic.save_qdn',
    });

    act(() => store.set(savingSettingsAtom, true));
    expect(restoreButton).toBeDisabled();
    expect(saveButton).toBeDisabled();

    act(() => store.set(savingSettingsAtom, false));
    expect(restoreButton).toBeEnabled();
    expect(saveButton).toBeEnabled();
  });

  it('does nothing when called off', async () => {
    const user = userEvent.setup();
    setUp();

    await user.click(screen.getByRole('button', { name: BUTTON }));
    await user.click(
      await screen.findByRole('button', { name: 'core:action.cancel' })
    );

    await waitFor(() =>
      expect(screen.queryByText('core:launcher.restore_text')).toBeNull()
    );
    expect(restore).not.toHaveBeenCalled();
  });

  it('closes on Android back before a filter typed behind it clears', async () => {
    const user = userEvent.setup();
    const clearFilter = vi.fn(() => true);
    const unregister = registerAndroidBackHandler(
      clearFilter,
      BACK_PRIORITY.overlay
    );
    try {
      setUp();
      await user.click(screen.getByRole('button', { name: BUTTON }));
      await screen.findByText('core:launcher.restore_text');

      expect(pressBack()).toBe(true);
      expect(clearFilter).not.toHaveBeenCalled();
      await waitFor(() =>
        expect(screen.queryByText('core:launcher.restore_text')).toBeNull()
      );
      // Then the filter is next.
      expect(pressBack()).toBe(true);
      expect(clearFilter).toHaveBeenCalledTimes(1);
    } finally {
      unregister();
    }
  });

  it('closes on Android back, and stays while restoring', async () => {
    const user = userEvent.setup();
    let finish: (value: string) => void = () => undefined;
    restore.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    setUp();

    await user.click(screen.getByRole('button', { name: BUTTON }));
    await screen.findByText('core:launcher.restore_text');
    expect(pressBack()).toBe(true);
    await waitFor(() =>
      expect(screen.queryByText('core:launcher.restore_text')).toBeNull()
    );
    // Closed, it leaves the next press to the window.
    expect(pressBack()).toBe(false);

    await user.click(screen.getByRole('button', { name: BUTTON }));
    await user.click(await screen.findByRole('button', { name: RESTORE }));
    expect(pressBack()).toBe(true);
    expect(screen.getByText('core:launcher.restore_text')).toBeVisible();

    await act(async () => {
      finish('restored');
    });
    await waitFor(() =>
      expect(screen.queryByText('core:launcher.restore_text')).toBeNull()
    );
  });
});
