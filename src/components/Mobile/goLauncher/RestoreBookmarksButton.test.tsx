import { beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { createStore, Provider } from 'jotai';

const restore = vi.fn();
const restoreArgs: unknown[][] = [];

vi.mock('react-i18next', () => ({
  initReactI18next: { type: '3rdParty', init: () => undefined },
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('../../Save/useRestoreSettingsFromQdn', () => ({
  useRestoreSettingsFromQdn: (...args: unknown[]) => {
    restoreArgs.push(args);
    return restore;
  },
}));

import {
  isUsingImportExportSettingsAtom,
  userInfoAtom,
} from '../../../atoms/global';
import { savedAppsStateAtom } from '../../Apps/AppsLauncher/savedAppsSync';
import { ANDROID_BACK_EVENT } from '../../../bridge/capacitorBridge';
import { RestoreBookmarksButton } from './RestoreBookmarksButton';

const ADDRESS = 'Qaddress';
const LABEL = 'core:launcher.restore_bookmarks';
const RESTORE = 'core:launcher.restore_action';

const setUp = ({
  hasCopy = true,
  name = 'simon' as string | null,
  status = 'read' as 'read' | 'unknown',
} = {}) => {
  const store = createStore();
  store.set(userInfoAtom, name ? { address: ADDRESS, name } : null);
  store.set(isUsingImportExportSettingsAtom, false as never);
  store.set(savedAppsStateAtom, {
    address: ADDRESS,
    status,
    saved: { pins: [], data: { folders: [], bookmarks: [] }, order: [] },
    hasCopy,
  });
  const onDone = vi.fn();
  render(
    <Provider store={store}>
      <RestoreBookmarksButton address={ADDRESS} onDone={onDone} />
    </Provider>
  );
  return { onDone };
};

beforeEach(() => {
  restore.mockReset();
  restoreArgs.length = 0;
});

describe('RestoreBookmarksButton', () => {
  it('is not shown while QDN holds no layout', () => {
    setUp({ hasCopy: false });
    expect(screen.queryByRole('button', { name: LABEL })).toBeNull();
  });

  it('is not shown before the settings on QDN were read', () => {
    setUp({ status: 'unknown' });
    expect(screen.queryByRole('button', { name: LABEL })).toBeNull();
  });

  it('is not shown without a name, which QDN needs', () => {
    setUp({ name: null });
    expect(screen.queryByRole('button', { name: LABEL })).toBeNull();
  });

  it('asks first, then restores the account’s layout and says so', async () => {
    const user = userEvent.setup();
    restore.mockResolvedValue('restored');
    const { onDone } = setUp();

    await user.click(screen.getByRole('button', { name: LABEL }));

    expect(restore).not.toHaveBeenCalled();
    expect(screen.getByText('core:launcher.restore_text')).toBeVisible();

    await user.click(screen.getByRole('button', { name: RESTORE }));

    expect(restore).toHaveBeenCalledTimes(1);
    expect(restoreArgs[restoreArgs.length - 1]).toEqual([ADDRESS, 'simon']);
    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith('success', 'core:launcher.restored')
    );
  });

  it('does nothing when called off', async () => {
    const user = userEvent.setup();
    setUp();

    await user.click(screen.getByRole('button', { name: LABEL }));
    await user.click(
      screen.getByRole('button', { name: 'core:action.cancel' })
    );

    expect(restore).not.toHaveBeenCalled();
  });

  it('says what went wrong', async () => {
    const user = userEvent.setup();
    restore.mockRejectedValue(new Error('node said no'));
    const { onDone } = setUp();

    await user.click(screen.getByRole('button', { name: LABEL }));
    await user.click(screen.getByRole('button', { name: RESTORE }));

    await waitFor(() =>
      expect(onDone).toHaveBeenCalledWith(
        'error',
        'core:launcher.restore_failed'
      )
    );
  });

  it('closes the question on Android back, and keeps it while restoring', async () => {
    const user = userEvent.setup();
    let finish: (value: string) => void = () => undefined;
    restore.mockReturnValue(
      new Promise((resolve) => {
        finish = resolve;
      })
    );
    setUp();
    const back = () => {
      const event = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
      act(() => {
        window.dispatchEvent(event);
      });
      return event.defaultPrevented;
    };

    await user.click(screen.getByRole('button', { name: LABEL }));
    expect(back()).toBe(true);
    await waitFor(() =>
      expect(screen.queryByText('core:launcher.restore_text')).toBeNull()
    );

    await user.click(screen.getByRole('button', { name: LABEL }));
    await user.click(screen.getByRole('button', { name: RESTORE }));
    // Consumed, so Tabs stays in edit mode, and the question stays.
    expect(back()).toBe(true);
    expect(screen.getByText('core:launcher.restore_text')).toBeVisible();

    await act(async () => {
      finish('restored');
    });
    await waitFor(() =>
      expect(screen.queryByText('core:launcher.restore_text')).toBeNull()
    );
  });
});
