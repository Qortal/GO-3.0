import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import { createStore, Provider } from 'jotai';

const qdn = vi.hoisted(() => ({
  record: { hasPublishRecord: false, timestamp: 0 },
  settings: null as unknown,
  asked: 0,
  read: 0,
  fail: false,
}));

const sent = vi.hoisted(() => ({
  calls: [] as { action: string; payload: Record<string, unknown> }[],
}));

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('../../App', async () => {
  const { createContext } = await import('react');
  return {
    QORTAL_APP_CONTEXT: createContext({
      show: async () => undefined,
    }),
    getBaseApiReact: () => 'http://127.0.0.1:12391',
    getArbitraryEndpointReact: () => '/arbitrary/resources/searchsimple',
  };
});

vi.mock('../../background/background', () => ({
  getFee: async () => ({ fee: '0.01' }),
}));

vi.mock('../../qdn/encryption/group-encryption', () => ({
  objectToBase64: async (value: unknown) => JSON.stringify(value),
}));

vi.mock('../../hooks/qdnSavedSettings', () => ({
  getExtSavedSettingsRecord: async () => {
    qdn.asked += 1;
    if (qdn.fail) throw new Error('network error');
    return qdn.record;
  },
  getExtSavedSettings: async () => {
    qdn.read += 1;
    return qdn.settings;
  },
}));

vi.mock('../Chat/MessageDisplay', () => ({ extractComponents: vi.fn() }));

import { sortablePinnedAppsAtom } from '../../atoms/global';
import {
  pinnedAppsStorageKey,
  setPinnedAppsAccount,
} from '../../utils/pinnedAppsStorage';
import {
  forgetSettingsCopies,
  rememberSettingsCopy,
} from '../../hooks/qdnSettingsCopy';
import {
  emptySavedApps,
  olderFieldsOf,
  recordStores,
  type SavedApps,
  toSavedAppsField,
} from '../Apps/AppsLauncher/savedApps';
import {
  nothingCarried,
  saveSavedAppsBase,
  saveSavedAppsReplica,
} from '../Apps/AppsLauncher/savedAppsSync';
import { useRestoreSettingsFromQdn } from './useRestoreSettingsFromQdn';

const ADDRESS = 'Qaddress';
const NAME = 'simon';

const pin = (name: string) => ({ name, service: 'APP' });

const renderRestore = (pins: unknown[], name: string | null = NAME) => {
  const store = createStore();
  store.set(sortablePinnedAppsAtom, pins as never);
  const { result } = renderHook(
    () => useRestoreSettingsFromQdn(ADDRESS, name),
    { wrapper: ({ children }) => <Provider store={store}>{children}</Provider> }
  );
  return { store, result };
};

/** Saved apps holding these pins, each changed at `at`. */
const savedWith = (pins: unknown[], at: number) =>
  recordStores(
    emptySavedApps(),
    { pins: pins as never, data: null, order: null },
    () => at
  ).apps;

/** A copy saved by a Hub that knows saved apps. */
const copyOf = (apps: SavedApps) => ({
  ...olderFieldsOf(apps),
  savedApps: toSavedAppsField(apps),
});

/** This device read QDN's copy of `apps` at sign-in (QDN's time 100). */
const signedInWith = (apps: SavedApps) => {
  saveSavedAppsBase(ADDRESS, {
    updated: 100,
    hasCopy: true,
    hasBookmarks: true,
    carried: nothingCarried(),
    placeholders: [],
    seenAt: 100,
    apps,
  });
  saveSavedAppsReplica(ADDRESS, { seen: 100, apps });
  rememberSettingsCopy(ADDRESS, { settings: copyOf(apps), updated: 100 });
};

const names = (pins: unknown) =>
  (pins as { name: string }[] | null)?.map((entry) => entry.name);

/** The pin list this device kept. */
const keptHere = () =>
  JSON.parse(localStorage.getItem(pinnedAppsStorageKey(ADDRESS)) || 'null')
    ?.sortablePinnedApps;

beforeEach(() => {
  localStorage.clear();
  forgetSettingsCopies();
  setPinnedAppsAccount(ADDRESS);
  qdn.record = { hasPublishRecord: false, timestamp: 0 };
  qdn.settings = null;
  qdn.asked = 0;
  qdn.read = 0;
  qdn.fail = false;
  sent.calls = [];
  (window as unknown as { sendMessage: unknown }).sendMessage = vi.fn(
    async (action: string, payload: Record<string, unknown>) => {
      sent.calls.push({ action, payload });
      return {};
    }
  );
});

afterEach(() => {
  setPinnedAppsAccount(null);
  vi.unstubAllGlobals();
});

describe('restoring the layout saved on QDN', () => {
  it('restores a layout saved elsewhere since sign-in, dropping unsaved changes made here', async () => {
    const atSignIn = savedWith([pin('Q-Tube')], 50);
    signedInWith(atSignIn);
    // The desktop Hub pinned Q-Mail and saved after this phone signed in.
    qdn.record = { hasPublishRecord: true, timestamp: 500 };
    qdn.settings = copyOf(
      recordStores(
        atSignIn,
        { pins: [pin('Q-Tube'), pin('Q-Mail')], data: null, order: null },
        () => 450
      ).apps
    );
    // This phone pinned Ear-Bump and never saved it.
    const { store, result } = renderRestore([pin('Q-Tube'), pin('Ear-Bump')]);

    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current();
    });

    expect(outcome).toBe('restored');
    expect(qdn.read).toBe(1);
    expect(names(store.get(sortablePinnedAppsAtom))).toEqual([
      'Q-Tube',
      'Q-Mail',
    ]);
    expect(names(keptHere())).toEqual(['Q-Tube', 'Q-Mail']);
    // Restoring publishes nothing.
    expect(sent.calls).toEqual([]);
  });

  it('restores the copy read at sign-in when nothing newer was saved, without reading it again', async () => {
    signedInWith(savedWith([pin('Q-Tube'), pin('Q-Mail')], 50));
    qdn.record = { hasPublishRecord: true, timestamp: 100 };
    // Q-Mail unpinned here and Ear-Bump pinned, not saved.
    const { store, result } = renderRestore([pin('Q-Tube'), pin('Ear-Bump')]);

    await act(async () => {
      await result.current();
    });

    expect(qdn.read).toBe(0);
    expect(names(store.get(sortablePinnedAppsAtom))).toEqual([
      'Q-Tube',
      'Q-Mail',
    ]);
  });

  it('says so, and changes nothing, when QDN holds no layout', async () => {
    const { store, result } = renderRestore([pin('Ear-Bump')]);

    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current();
    });

    expect(outcome).toBe('no-copy');
    expect(names(store.get(sortablePinnedAppsAtom))).toEqual(['Ear-Bump']);
  });

  it('fails, changing nothing, when the copy on QDN cannot be read', async () => {
    signedInWith(savedWith([pin('Q-Tube')], 50));
    qdn.record = { hasPublishRecord: true, timestamp: 500 };
    qdn.settings = null;
    const { store, result } = renderRestore([pin('Q-Tube'), pin('Ear-Bump')]);

    await act(async () => {
      await expect(result.current()).rejects.toThrow(
        'core:launcher.restore_failed_text'
      );
    });

    expect(names(store.get(sortablePinnedAppsAtom))).toEqual([
      'Q-Tube',
      'Ear-Bump',
    ]);
  });

  it('needs a name, which the settings on QDN are found by', async () => {
    const { result } = renderRestore([pin('Q-Tube')], null);

    await act(async () => {
      await expect(result.current()).rejects.toThrow(
        'core:launcher.restore_failed_text'
      );
    });
    expect(qdn.asked).toBe(0);
  });

  it("restores what this device saved while the node doesn't list it yet", async () => {
    // Saved from here (nothing on QDN before): the node lists the new
    // publish only once a block takes it.
    const published = savedWith([pin('Q-Tube'), pin('Q-Mail')], 50);
    saveSavedAppsBase(ADDRESS, {
      updated: null,
      hasCopy: true,
      hasBookmarks: true,
      carried: nothingCarried(),
      placeholders: [],
      seenAt: 50,
      apps: published,
    });
    saveSavedAppsReplica(ADDRESS, { seen: 50, apps: published });
    qdn.record = { hasPublishRecord: false, timestamp: 0 };
    const { store, result } = renderRestore([pin('Q-Tube'), pin('Ear-Bump')]);

    let outcome: string | undefined;
    await act(async () => {
      outcome = await result.current();
    });

    expect(outcome).toBe('restored');
    expect(names(store.get(sortablePinnedAppsAtom))).toEqual([
      'Q-Tube',
      'Q-Mail',
    ]);
  });

  it("shows its own translated message, not the node's, when the node can't be reached", async () => {
    signedInWith(savedWith([pin('Q-Tube')], 50));
    qdn.fail = true;
    const { store, result } = renderRestore([pin('Q-Tube'), pin('Ear-Bump')]);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);

    await act(async () => {
      await expect(result.current()).rejects.toThrow(
        'core:launcher.restore_failed_text'
      );
    });

    expect(names(store.get(sortablePinnedAppsAtom))).toEqual([
      'Q-Tube',
      'Ear-Bump',
    ]);
  });
});
