import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type ServiceModule = typeof import('./mobileBackgroundService');
type I18nModule = typeof import('../i18n/i18n');

const native = vi.hoisted(() => ({ platform: true }));
const told = vi.hoisted(
  () =>
    ({}) as {
      bridge?: (status: unknown) => void;
      reticulum?: (state: unknown) => void;
    }
);
const plugin = vi.hoisted(
  () =>
    ({}) as {
      setLocalizedStrings?: ReturnType<typeof vi.fn>;
      setOutboxCount?: ReturnType<typeof vi.fn>;
      updatePersistentStatus?: ReturnType<typeof vi.fn>;
      isIgnoringBatteryOptimizations?: ReturnType<typeof vi.fn>;
    }
);

vi.mock('../plugins/QortalBackground', () => ({ QortalBackground: plugin }));
vi.mock('./platform', () => ({ isCapacitor: () => native.platform }));
vi.mock('@capacitor/preferences', () => ({
  Preferences: { get: vi.fn(), set: vi.fn() },
}));
vi.mock('../bridge/capacitorBridge', () => ({
  getMobileReticulumStatus: () => null,
  onMobileReticulumStatus: (callback: (status: unknown) => void) => {
    told.bridge = callback;
    return () => {};
  },
}));
vi.mock('../components/Reticulum/reticulumStatus', async (importOriginal) => ({
  getDeviceOnline: () => true,
  reticulumDisplayPhase: (
    await importOriginal<
      typeof import('../components/Reticulum/reticulumStatus')
    >()
  ).reticulumDisplayPhase,
  subscribeDeviceOnline: () => () => {},
  subscribeReticulumStatus: (callback: (state: unknown) => void) => {
    told.reticulum = callback;
    return () => {};
  },
}));

const NATIVE_KEYS = [
  'battery_pause_text',
  'fgs_timeout_text',
  'fgs_timeout_title',
  'message_alert_text',
  'message_alert_title',
  'message_alert_title_unknown',
  'status_paused_text',
  'status_paused_title',
  'status_syncing_background',
  'status_waiting_short',
  'status_waiting_text',
];

/** Fresh module state (and a fresh i18next instance) per test. */
async function load(): Promise<{
  service: ServiceModule;
  i18n: I18nModule['default'];
}> {
  vi.resetModules();
  const { default: i18n } = await import('../i18n/i18n');
  if (!i18n.isInitialized) {
    await new Promise<void>((resolve) =>
      i18n.on('initialized', () => resolve())
    );
  }
  const service = await import('./mobileBackgroundService');
  return { service, i18n };
}

const lastStrings = (): Record<string, string> => {
  const calls = plugin.setLocalizedStrings?.mock.calls ?? [];
  return (calls[calls.length - 1]?.[0] as { strings: Record<string, string> })
    .strings;
};

describe('native localized strings', () => {
  beforeEach(() => {
    native.platform = true;
    plugin.setLocalizedStrings = vi.fn().mockResolvedValue({ ok: true });
    plugin.setOutboxCount = vi.fn().mockResolvedValue({ ok: true });
  });
  afterEach(() => {
    delete plugin.setLocalizedStrings;
    delete plugin.setOutboxCount;
    vi.restoreAllMocks();
  });

  it('pushes every key once at install, with {{count}} left for native', async () => {
    const { service } = await load();
    service.installNativeLocalizedStrings();
    service.installNativeLocalizedStrings();
    expect(plugin.setLocalizedStrings).toHaveBeenCalledTimes(1);
    const strings = lastStrings();
    expect(Object.keys(strings).sort()).toEqual(NATIVE_KEYS);
    expect(strings.status_waiting_text).toContain('{{count}}');
    expect(strings.message_alert_title).toContain('{{name}}');
    expect(strings.fgs_timeout_title).toBe('GO paused');
    expect(strings.battery_pause_text).toContain('6 hours on battery');
  });

  it('a language change triggers one push with the new texts', async () => {
    const { service, i18n } = await load();
    service.installNativeLocalizedStrings();
    expect(plugin.setLocalizedStrings).toHaveBeenCalledTimes(1);
    const english = lastStrings();

    await i18n.changeLanguage('de');
    // German loads lazily; its bundle arriving pushes the real texts.
    await vi.waitFor(() =>
      expect(plugin.setLocalizedStrings).toHaveBeenCalledTimes(2)
    );
    const german = lastStrings();
    expect(german.fgs_timeout_title).toBe('GO pausiert');
    expect(german.status_waiting_text).toContain('{{count}}');
    expect(german).not.toEqual(english);

    // The rest of the bundles landing does not push the same texts again.
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(plugin.setLocalizedStrings).toHaveBeenCalledTimes(2);
    await i18n.changeLanguage('en');
  });

  it('leaves out a key missing from every locale (never a raw key path)', async () => {
    const { service, i18n } = await load();
    const exists = i18n.exists.bind(i18n);
    vi.spyOn(i18n, 'exists').mockImplementation(((key: string, opts?: never) =>
      key.endsWith('.status_syncing_background')
        ? false
        : exists(key, opts)) as typeof i18n.exists);
    const strings = service.buildNativeLocalizedStrings();
    expect(strings).not.toHaveProperty('status_syncing_background');
    expect(
      Object.values(strings).some((v) => v.includes('background_sync.'))
    ).toBe(false);
    expect(Object.keys(strings)).toHaveLength(NATIVE_KEYS.length - 1);
  });

  it('is harmless on an APK without the method', async () => {
    delete plugin.setLocalizedStrings;
    const { service, i18n } = await load();
    expect(() => service.installNativeLocalizedStrings()).not.toThrow();
    await expect(i18n.changeLanguage('fr')).resolves.toBeDefined();
    await i18n.changeLanguage('en');
  });

  it('swallows a native rejection', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    plugin.setLocalizedStrings = vi
      .fn()
      .mockRejectedValue(new Error('UNIMPLEMENTED'));
    const { service } = await load();
    service.installNativeLocalizedStrings();
    await vi.waitFor(() => expect(warn).toHaveBeenCalled());
  });

  it('does nothing off native', async () => {
    native.platform = false;
    const { service } = await load();
    service.installNativeLocalizedStrings();
    service.reportOwnOutboxCount(3);
    expect(plugin.setLocalizedStrings).not.toHaveBeenCalled();
    expect(plugin.setOutboxCount).not.toHaveBeenCalled();
  });
});

describe('status notification', () => {
  it('says that GO looks for people while a hub is up and nobody is linked', async () => {
    const { service, i18n } = await load();
    const both = (links?: number, others = 1) => [
      service.reticulumPhaseLabel('online', true, others, true, links),
      service.reticulumStatusKind('online', true, others, true, links),
    ];
    expect(both(0)).toEqual(['Looking for people…', 'starting']);
    expect(both(1)).toEqual(['Reticulum online', 'online']);
    expect(both()).toEqual(['Reticulum online', 'online']);
    expect(both(0, 3)).toEqual(['Reticulum online', 'online']);
    await i18n.changeLanguage('fr');
    await vi.waitFor(() => expect(both(0)[0]).toBe('Recherche de personnes…'));
    await i18n.changeLanguage('en');
  });

  it('is told how many are linked', async () => {
    const { service } = await load();
    let label = '';
    service.subscribeMobilePersistentStatusUpdates(
      () =>
        ({ onlineCount: 1 }) as ReturnType<
          Parameters<typeof service.subscribeMobilePersistentStatusUpdates>[0]
        >,
      (snapshot) => {
        label = snapshot.reticulumLabel;
      }
    );
    told.bridge?.({ bridgeState: 'ready' });
    told.reticulum?.({ phase: 'online', status: { links: 0 } });
    expect(label).toBe('Looking for people…');
    told.reticulum?.({ phase: 'online', status: { links: 1 } });
    expect(label).toBe('Reticulum online');
  });

  it('goes on after the clock was set back', async () => {
    native.platform = true;
    plugin.setLocalizedStrings = vi.fn(async () => {});
    plugin.updatePersistentStatus = vi.fn(async () => {});
    const { service } = await load();
    const online = (count: number) =>
      service.updateMobilePersistentStatus({
        reticulumKind: 'online',
        onlineCount: count,
      } as Parameters<typeof service.updateMobilePersistentStatus>[0]);
    vi.useFakeTimers();
    try {
      await online(3);
      expect(plugin.updatePersistentStatus).toHaveBeenCalledTimes(1);
      vi.setSystemTime(Date.now() - 3_600_000);
      await online(4);
      expect(plugin.updatePersistentStatus).toHaveBeenCalledTimes(2);
    } finally {
      vi.useRealTimers();
    }
  });
});

describe('own outbox count', () => {
  beforeEach(() => {
    native.platform = true;
    plugin.setLocalizedStrings = vi.fn().mockResolvedValue({ ok: true });
    plugin.setOutboxCount = vi.fn().mockResolvedValue({ ok: true });
  });
  afterEach(() => {
    delete plugin.setLocalizedStrings;
    delete plugin.setOutboxCount;
    vi.restoreAllMocks();
  });

  it('sends changes only, in order', async () => {
    const { service } = await load();
    for (const n of [3, 3, 0, 0, 2, Number.NaN, -1]) {
      service.reportOwnOutboxCount(n);
    }
    await vi.waitFor(() =>
      expect(plugin.setOutboxCount).toHaveBeenCalledTimes(4)
    );
    expect(plugin.setOutboxCount?.mock.calls).toEqual([
      [{ count: 3 }],
      [{ count: 0 }],
      [{ count: 2 }],
      [{ count: 0 }],
    ]);
  });

  it('is harmless on an APK without the method', async () => {
    delete plugin.setOutboxCount;
    const { service } = await load();
    expect(() => service.reportOwnOutboxCount(1)).not.toThrow();
  });

  it('swallows a native rejection', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    plugin.setOutboxCount = vi
      .fn()
      .mockRejectedValueOnce(new Error('UNIMPLEMENTED'))
      .mockResolvedValue({ ok: true });
    const { service } = await load();
    service.reportOwnOutboxCount(1);
    service.reportOwnOutboxCount(2);
    await vi.waitFor(() =>
      expect(plugin.setOutboxCount).toHaveBeenCalledTimes(2)
    );
    expect(warn).toHaveBeenCalled();
  });
});

describe('boot battery prompt', () => {
  const DAY = 24 * 60 * 60 * 1000;
  const NOW = Date.UTC(2026, 9, 2, 12, 0, 0);
  let prefs: Map<string, string>;

  beforeEach(async () => {
    native.platform = true;
    prefs = new Map();
    const { Preferences } = await import('@capacitor/preferences');
    vi.mocked(Preferences.get).mockImplementation((async ({ key }) => ({
      value: prefs.get(key) ?? null,
    })) as typeof Preferences.get);
    vi.mocked(Preferences.set).mockImplementation((async ({ key, value }) => {
      prefs.set(key, value);
    }) as typeof Preferences.set);
    plugin.isIgnoringBatteryOptimizations = vi
      .fn()
      .mockResolvedValue({ ignoring: false });
  });
  afterEach(() => {
    delete plugin.isIgnoringBatteryOptimizations;
    vi.restoreAllMocks();
  });

  it('shows while GO is not exempt, never once exempt', async () => {
    const { service } = await load();
    await expect(
      service.shouldShowBatteryOptimizationPrompt(NOW)
    ).resolves.toBe(true);
    plugin.isIgnoringBatteryOptimizations?.mockResolvedValue({
      ignoring: true,
    });
    await expect(
      service.shouldShowBatteryOptimizationPrompt(NOW)
    ).resolves.toBe(false);
  });

  it("'Not now' keeps it away for 14 days, not just until the next start", async () => {
    const { service } = await load();
    await service.snoozeBatteryOptimizationPrompt(NOW);
    await expect(
      service.shouldShowBatteryOptimizationPrompt(NOW + DAY)
    ).resolves.toBe(false);
    await expect(
      service.shouldShowBatteryOptimizationPrompt(NOW + 14 * DAY - 1)
    ).resolves.toBe(false);
    await expect(
      service.shouldShowBatteryOptimizationPrompt(NOW + 14 * DAY)
    ).resolves.toBe(true);
    // A clock set far back does not hide it for good.
    await expect(
      service.shouldShowBatteryOptimizationPrompt(NOW - 30 * DAY)
    ).resolves.toBe(true);
  });

  it("'Never show this again' still hides it for good", async () => {
    const { service } = await load();
    await service.dismissBatteryOptimizationPrompt();
    await expect(
      service.shouldShowBatteryOptimizationPrompt(NOW + 400 * DAY)
    ).resolves.toBe(false);
  });

  it('falls back to the exemption check when preferences cannot be read', async () => {
    const { Preferences } = await import('@capacitor/preferences');
    vi.mocked(Preferences.get).mockRejectedValue(new Error('gone'));
    const { service } = await load();
    await expect(
      service.shouldShowBatteryOptimizationPrompt(NOW)
    ).resolves.toBe(true);
  });
});
