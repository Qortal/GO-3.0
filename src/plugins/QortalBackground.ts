import { registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';

export type AlertNotificationActionEvent = {
  /** What the tapped alert is about, as given to showAlertNotification. */
  target?: string;
  fromAddress?: string;
  type?: 'direct' | 'group' | 'general';
  /** When it was tapped. */
  at?: number;
};

export type IncomingCallActionEvent = {
  callId?: string;
  action?: 'accept' | 'decline' | 'open';
};

/** When GO keeps chat running after it leaves the screen. */
export type BackgroundSyncMode = 'off' | 'charging' | 'always';

/**
 * 'full' = charging on an unmetered network (stable for 2 min): relay group
 * traffic and keep desktop-sized neighbour caps. 'metered' = on mobile data:
 * the phone defaults, with little handed out to others. 'leaf' = phone defaults.
 */
export type RelayProfile = 'full' | 'leaf' | 'metered';

/**
 * One detected vendor freeze, as the native side recorded it
 * (VendorFreezeLog.Entry). Entries come in recording order; sort by `at`.
 */
export type VendorFreezeRecord = {
  /** Wall-clock epoch ms of the service tick that noticed the freeze. */
  at: number;
  /**
   * From the last tick before the freeze to `at`, so `at - gapMs` is when
   * the freeze began; includes up to one 25 s tick interval.
   */
  gapMs: number;
  /**
   * GO was exempt from battery optimisation both at the last tick before
   * the freeze and when it was noticed.
   */
  ignoring: boolean;
  /** On the charger at the last tick before the freeze. */
  charging: boolean;
};

/** Which page openVendorBatterySettings() reached. */
export type VendorBatterySettingsPage = 'vendor' | 'app_details';

export type BackgroundSyncState = {
  mode: BackgroundSyncMode;
  charging: boolean;
  unmetered: boolean;
  relayProfile: RelayProfile;
  /** The WebView is being kept visible to Chromium while GO is off screen. */
  keepAliveActive: boolean;
  /** Times the vendor froze GO although it was meant to stay awake. */
  vendorFreezeCount: number;
  vendorFreezeLastAt: number | null;
  manufacturer: string;
  /**
   * Up to 50 recorded freezes, oldest first; when its log is full, native
   * drops stale or short episodes first. Missing on older native builds.
   */
  vendorFreezeRecent?: VendorFreezeRecord[];
  /**
   * GO is exempt now. Null when the system cannot say; missing on older
   * native builds.
   */
  ignoringBatteryOptimizations?: boolean | null;
  /**
   * Device facts for Copy diagnostics, read on each call; missing on older
   * native builds or when the phone cannot say. PowerManager thermal status
   * 0 (none) to 6 (shutdown), Android 10+ only.
   */
  thermalStatus?: number | null;
  /** Android's battery saver is on. */
  powerSave?: boolean | null;
  /** Battery temperature in °C (EXTRA_TEMPERATURE / 10). */
  batteryTempC?: number | null;
  /** EXTRA_PLUGGED by name; 'none' on battery, 'unknown' when missing. */
  plugType?:
    | 'none'
    | 'ac'
    | 'usb'
    | 'wireless'
    | 'dock'
    | 'other'
    | 'unknown'
    | null;
  /** Battery level 0-100. */
  batteryPct?: number | null;
};

export type VendorFreezeDetectedEvent = {
  count: number;
  lastAt: number;
  manufacturer: string;
  /** Newer native builds only. */
  gapMs?: number;
  ignoring?: boolean;
  charging?: boolean;
};

/** A friend whose direct messages may wake the frozen page and alert. */
export type MessageAlertFriend = {
  address: string;
  name: string;
  /** Base58; must belong to `address`, native takes that as given. */
  publicKey: string;
  /** Newest event of the chat this phone has (dmNotifyCursor), or ''. */
  cursor: string;
};

/** A friend's device announced something new while the page was frozen. */
export type MessageWakeEvent = {
  from: string;
  /** Names the event (dmNotifyCursor); '' when the sender left it out. */
  cursor: string;
};

/** A direct-message alert in the tray. */
export type MessageAlertShown = {
  from: string;
  /**
   * The event a plain alert is about: native code posted it because the page
   * did not have that event yet. Empty for an alert of the page.
   */
  cursor: string;
};

/**
 * 'held': found and dealt with; 'waiting': found, its alert still waits its
 * turn; 'missing': could not be fetched.
 */
export type MessageWakeResult = 'held' | 'waiting' | 'missing';

/**
 * GO's time, kept by Android (GoClock): the phone's clock compared with the
 * node's, and the correction in use when the phone's clock is wrong.
 */
export type GoClockState = {
  /** Subtract from the phone's clock; 0 = no correction in use. */
  offsetMs: number;
  /**
   * Phone minus true time of the last reading, moved along when the phone's
   * clock was set; null = never measured since the phone started.
   */
  measuredOffsetMs: number | null;
  /** A second node gave the same time. */
  confirmed: boolean;
  /** Android sets the phone's clock by itself. */
  autoTime: boolean;
  /** Goes up with each change of the phone's clock and each reading. */
  rev: number;
};

export type GoClockReading = {
  /** Phone minus true time, ms: above 0 when the phone is ahead. */
  offsetMs: number;
  uncertaintyMs: number;
  confirmed: boolean;
};

export interface QortalBackgroundPlugin {
  /** Persisted natively; default 'charging'. Older native builds reject. */
  setBackgroundSyncMode(options: {
    mode: BackgroundSyncMode;
  }): Promise<{ ok: boolean }>;

  getBackgroundSyncState(): Promise<BackgroundSyncState>;

  /** True while own messages still wait to leave the phone. */
  setOutboxPending(options: { pending: boolean }): Promise<{ ok: boolean }>;

  /** How many own messages wait to send, for native status texts. */
  setOutboxCount(options: { count: number }): Promise<{ ok: boolean }>;

  /**
   * Translated texts for notifications the native side draws itself, kept
   * across restarts. Values may hold a literal `{{count}}` or `{{name}}` for
   * native to fill; a missing key falls back to the app's resources. Keys:
   * status_paused_title, status_paused_text, status_waiting_text,
   * status_waiting_short, fgs_timeout_title, fgs_timeout_text,
   * battery_pause_text, status_syncing_background, message_alert_title,
   * message_alert_title_unknown, message_alert_text.
   */
  setLocalizedStrings(options: {
    strings: Record<string, string>;
  }): Promise<{ ok: boolean }>;

  /**
   * Whose direct messages native code wakes the frozen page for (off screen
   * on battery; MessageWake.java). `friends` replaces the list before; the
   * cursors add to what native knows.
   */
  setMessageAlertContext(options: {
    address: string;
    alertsOn: boolean;
    friends: MessageAlertFriend[];
  }): Promise<{ ok: boolean }>;

  /** What came of a 'messageWake' event; the last answer ends the wake. */
  reportMessageWake(
    options: MessageWakeEvent & { result: MessageWakeResult }
  ): Promise<{ ok: boolean }>;

  /** The direct-message alerts in the tray, whichever page posted them. */
  getMessageAlerts(): Promise<{ alerts: MessageAlertShown[] }>;

  acknowledgeVendorFreezeHint(): Promise<{ ok: boolean }>;

  startPersistentStatus(options: {
    title?: string;
    detail?: string;
    nodeLabel?: string;
    syncLabel?: string;
    peersLabel?: string;
    statusKind?: 'starting' | 'online' | 'offline';
  }): Promise<{ success: boolean }>;

  updatePersistentStatus(options: {
    title?: string;
    detail?: string;
    nodeLabel?: string;
    syncLabel?: string;
    peersLabel?: string;
    statusKind?: 'starting' | 'online' | 'offline';
  }): Promise<{ success: boolean }>;

  stopPersistentStatus(): Promise<{ success: boolean }>;

  showAlertNotification(options: {
    alertId?: number;
    /** Stable per-conversation tag; identity becomes (tag, id) in the tray. */
    alertTag?: string;
    title?: string;
    body?: string;
    iconUrl?: string;
    /** JSON of what a tap opens; comes back with alertNotificationAction. */
    target?: string;
    fromAddress?: string;
    notificationType?: 'direct' | 'group' | 'general' | 'payment' | 'update';
  }): Promise<{ success: boolean }>;

  showTransferNotification(options: {
    transferId: string;
    title?: string;
    text?: string;
    /** 0-100 for a determinate bar, -1 for indeterminate, -2 (default) for no bar. */
    progress?: number;
    ongoing?: boolean;
    /** Saved file a tap should open (content:// uri or path). */
    openUri?: string;
    openMimeType?: string;
    /** Pop up (heads-up) once rather than update quietly. */
    alert?: boolean;
    /** Button that opens the saved file, e.g. "Install". */
    actionLabel?: string;
    /** Button that ends the transfer (FileWriter's `downloadCancelled`). */
    cancelLabel?: string;
  }): Promise<{ success: boolean }>;

  dismissTransferNotification(options: {
    transferId: string;
  }): Promise<{ success: boolean }>;

  /** The tapped alert the page hasn't opened yet; it clears it then. */
  getPendingAlertNotification(): Promise<{
    target?: string;
    fromAddress?: string;
    type?: string;
    at?: number;
  }>;

  clearPendingAlertNotification(): Promise<{ success: boolean }>;

  showIncomingCallNotification(options: {
    callId: string;
    fromAddress?: string;
    fromName?: string;
  }): Promise<{ success: boolean }>;

  dismissIncomingCallNotification(): Promise<{ success: boolean }>;

  /** Clear Group/DM alert notifications from the Android tray. */
  dismissChatAlertNotifications(): Promise<{ success: boolean }>;

  /** Cancel a single Group/DM alert by (tag, hashed id). */
  dismissChatAlertNotification(options: {
    alertId: number;
    alertTag?: string;
  }): Promise<{ success: boolean }>;

  isIgnoringBatteryOptimizations(): Promise<{ ignoring: boolean }>;

  requestIgnoreBatteryOptimizations(): Promise<{ success: boolean }>;

  openAppBatterySettings(): Promise<{ success: boolean }>;

  /**
   * The phone's own battery page where one exists (vivo / iQOO), else GO's
   * App info page. Older native builds reject (method missing).
   */
  openVendorBatterySettings(): Promise<{
    opened: VendorBatterySettingsPage | null;
  }>;

  getClock(): Promise<GoClockState>;

  /**
   * Hands over a reading. Refused (`accepted` false, with the state now) when
   * `rev` is not the current one: the phone's clock was set in between.
   */
  setClockReading(
    options: GoClockReading & { rev: number }
  ): Promise<GoClockState & { accepted: boolean }>;

  /** Same radio probe as the tray: airplane / no Wi-Fi / no ethernet / no VPN. */
  getDeviceNetwork(): Promise<{ online: boolean }>;

  addListener(
    eventName: 'incomingCallAction',
    listenerFunc: (event: IncomingCallActionEvent) => void
  ): Promise<PluginListenerHandle>;

  addListener(
    eventName: 'deviceNetwork',
    listenerFunc: (event: { online: boolean }) => void
  ): Promise<PluginListenerHandle>;

  /** GO's default network was replaced; `at` is the phone's clock then. */
  addListener(
    eventName: 'defaultNetworkChanged',
    listenerFunc: (event: { at: number }) => void
  ): Promise<PluginListenerHandle>;

  /**
   * The phone's clock was set. `stepMs` = how far GO's own time moved by it,
   * about 0 when the correction made up for it.
   */
  addListener(
    eventName: 'clockChanged',
    listenerFunc: (event: GoClockState & { stepMs: number }) => void
  ): Promise<PluginListenerHandle>;

  addListener(
    eventName: 'relayProfileChanged',
    listenerFunc: (event: { profile: RelayProfile }) => void
  ): Promise<PluginListenerHandle>;

  addListener(
    eventName: 'vendorFreezeDetected',
    listenerFunc: (event: VendorFreezeDetectedEvent) => void
  ): Promise<PluginListenerHandle>;

  addListener(
    eventName: 'alertNotificationAction',
    listenerFunc: (event: AlertNotificationActionEvent) => void
  ): Promise<PluginListenerHandle>;

  addListener(
    eventName: 'messageWake',
    listenerFunc: (event: MessageWakeEvent) => void
  ): Promise<PluginListenerHandle>;

  /** Native code alerted for a friend's event the page did not fetch in time. */
  addListener(
    eventName: 'plainMessageAlert',
    listenerFunc: (event: MessageAlertShown) => void
  ): Promise<PluginListenerHandle>;

  /**
   * Fired every 25 s by the foreground service. Android throttles WebView
   * timers in the background; this native tick keeps presence heartbeats
   * flowing while the app is backgrounded.
   */
  addListener(
    eventName: 'presenceTick',
    listenerFunc: () => void
  ): Promise<PluginListenerHandle>;
}

export const QortalBackground =
  registerPlugin<QortalBackgroundPlugin>('QortalBackground');
