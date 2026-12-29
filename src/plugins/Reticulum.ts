import { registerPlugin } from '@capacitor/core';
import type { PluginListenerHandle } from '@capacitor/core';

/** One of GO's hub connections: qortal_presence_host.py `_hub_summary`. */
export type ReticulumHub = {
  /** GO's own name for the hub, never an address. */
  name: string;
  /**
   * `silent`: connected, but nothing comes in; does not count as online.
   * `turned away`: the hub closes every connection from this address at once.
   */
  state: 'online' | 'silent' | 'offline' | 'paused' | 'turned away';
  /** Hubs and GOs whose announces came over it first. */
  peersHeard?: number;
};

export interface ReticulumStatus {
  started: boolean;
  online: boolean;
  networkName: string;
  /** IFAC code size in bytes (16 when network_name-derived IFAC is active). */
  ifacSize: number;
  /** Hub interfaces currently online. */
  interfaces: number;
  /** Destinations learned from announces (RNS path table size). */
  announces: number;
  rxBytes: number;
  txBytes: number;
  /** Hubs and GOs this phone is linked to now. */
  links?: number;
  /** Hubs and GOs heard since the start. */
  peersHeard?: number;
  hubs?: ReticulumHub[];
}

/**
 * One Python bridge lane (presence_bridge._scheduler_diagnostics). Maxima,
 * high-water marks and task counts are cumulative since the bridge started,
 * which outlives the page. `currentTask` is the kind of the running task
 * (ids stripped), `runningMs` how long it has run.
 */
export type PythonBridgeLaneDetail = {
  lane: string;
  queueDepth?: number;
  queueDepthHighWater?: number;
  queueMax?: number;
  dwellMsMax?: number;
  busyMsMax?: number;
  droppedTasks?: number;
  slowTaskCount?: number;
  completedTasks?: number;
  currentTask?: string;
  runningMs?: number;
  /** Kind of the task behind `busyMsMax` (ids stripped). */
  busyMaxTask?: string;
};

/** Python's open links by kind (transport_status detail `links`). */
export type PythonBridgeLinkCounts = {
  overlay?: number;
  audio?: number;
  /** Inbound links still being classified. */
  inboundHandshakes?: number;
  /** Resource sessions as `<in|out>:<lane>` -> count. */
  resourceSessions?: Record<string, number>;
  fileLinks?: number;
  /** RNS.Transport.active_links / pending_links. */
  rnsActive?: number;
  rnsPending?: number;
};

/** One hub's connection: qortal_presence_host.py `_hub_detail`. */
export type PythonHubDetail = ReticulumHub & {
  /** How long this connection has been up, or how long the hub is offline. */
  forMs?: number;
  /** Bytes over this connection: whole frames in, everything out. */
  rx?: number;
  tx?: number;
  /** Every byte that came in, frames or not (kernel). */
  rxRaw?: number;
  lastDataMs?: number;
  /** Bytes not acknowledged by the hub yet. */
  unsent?: number;
  silentRedials?: number;
  youngEnds?: number;
  /** The hub's Reticulum. Before 1.6 it doesn't say. */
  version?: string;
  /** It wants better stamps than GO makes, and passes on nothing without. */
  asksTooMuch?: boolean;
  lastEnd?: { how: string; afterMs: number; agoMs: number };
  lastDialFailed?: { why: string; agoMs: number };
};

/**
 * Python bridge counters for Copy diagnostics (getStatus({ detail: true })).
 * Only `error` when reading them failed; only `transportStartedAtMs` before
 * presence_bridge is loaded.
 */
export type PythonBridgeDetail = {
  hubs?: PythonHubDetail[];
  error?: string;
  /** RNS.Transport.start_time, epoch ms. */
  transportStartedAtMs?: number;
  lanes?: PythonBridgeLaneDetail[];
  cmdQueue?: number;
  cmdQueueMax?: number | null;
  eventQueue?: number;
  priorityEventQueue?: number;
  respQueue?: number;
  /** Time since the RNS executor loop last went round. */
  executorIdleMs?: number;
  /** Worst GIL probe lag since the last bridge_pressure log. */
  gilLagMsMax?: number;
  providerPendingAuth?: number;
  providerRefused?: Record<string, number>;
  jsonOutDrops?: number;
  /** Refusals as `<dm|history|other>:<busy_kind>` since the bridge started. */
  providerRefusedByBusyKind?: Record<string, number>;
  threadCount?: number;
  /** Frames queued for Kotlin's poll now, the most ever, and dropped at the cap. */
  outQueue?: number;
  outQueueHighWater?: number;
  outQueueDrops?: number;
  openFds?: number;
  /** Process CPU in total, and since the previous detail read over that window. */
  processCpuMs?: number;
  processCpuDeltaMs?: number;
  processCpuWindowMs?: number;
  links?: PythonBridgeLinkCounts;
  /** Watchdog threads of rejected RNS resources still running. */
  rejectedResourceWatchdogs?: number;
};

/** BridgeSocketServer.diagnostics(): the worker socket's frame counters. */
export type KotlinSocketDetail = {
  clients: number;
  /** Frames dropped on a full worker queue since the socket started. */
  dropped: number;
  queued: number;
  /** Largest single worker queue now. */
  queuedMax: number;
  queueCapacity: number;
  /** Frames kept for the next worker while none is connected. */
  handoverFrames: number;
};

/** Native process facts for Copy diagnostics, present without Python too. */
export type NativeProcessDetail = {
  /** When this app process started, epoch ms. */
  processStartedAtMs?: number;
  /** Null before the worker socket was first asked for. */
  socket?: KotlinSocketDetail | null;
  /** The last WebView renderer death (kept across restarts); null when none. */
  rendererGone?: { at: number; crashed: boolean; count: number } | null;
};

/** getStatus({ detail: true }); `bridge` only once the Python bridge started. */
export type ReticulumStatusDetail = ReticulumStatus & {
  bridge?: PythonBridgeDetail;
  native?: NativeProcessDetail;
  /** Packets by `<rx|tx>:<type>/<destination type>/<context>`, most bytes first. */
  packetMix?: Array<{ key: string; count: number; bytes: number }>;
  /** RNS crypto provider in use (e.g. `internal`, `PyCA`). */
  cryptoBackend?: string;
};

export interface ReticulumAnnounceEvent {
  destinationHash: string;
}

/** One newline-delimited JSON frame emitted by the Python presence bridge. */
export interface ReticulumPresenceFrameEvent {
  /** Raw JSON frame: `{"type":"resp"|"event", ...}` from presence_bridge.py. */
  frame: string;
}

/**
 * Native Reticulum transport bridge.
 *
 * Hosts the embedded Python presence bridge, which owns the RNS instance
 * connected to the Qortal community hubs (network_name = "qortal-hub"). Chat,
 * presence, voice calls and direct file transfer all ride on it; start() /
 * getStatus() report that instance's hub interfaces for the status badge.
 */
export interface ReticulumPlugin {
  /** Mark the transport status feed active; the bridge itself is started by presenceStart(). */
  start(options?: { networkName?: string }): Promise<ReticulumStatus>;

  /**
   * Current transport status (online, byte counters, announce count). The
   * badge polls it without options. `detail: true` (Copy diagnostics only)
   * adds `bridge` and `native` counters; older native builds ignore it.
   */
  getStatus(options?: { detail?: boolean }): Promise<ReticulumStatusDetail>;

  /**
   * Start the native (Chaquopy) Qortal presence bridge: a standalone RNS
   * instance + presence destination on the Qortal hubs. Idempotent.
   */
  presenceStart(): Promise<{ started: boolean }>;

  /**
   * Generic command passthrough to presence_bridge.py. Used by the mobile
   * presence coordinator to drive the overlay protocol the desktop normally
   * drives from presence.ts — e.g. `overlay_sync_state` (tell the bridge which
   * discovered peers to fan out to) and `publish_presence` with neighbor hashes.
   */
  presenceCommand(options: {
    action: string;
    payload?: Record<string, unknown>;
    /**
     * Optional command id. When provided, the bridge's `{type:"resp", id, ...}`
     * frame for this command carries the same id so the JS layer can correlate
     * request and response (see presenceCommandWithResult in capacitorBridge).
     */
    id?: string;
  }): Promise<{ ok: boolean; id?: string }>;

  /**
   * Logout: close the hub sockets while the Python bridge stays up. The
   * native default delay (5 s) lets an offline presence notice sent just
   * before leave first; the next presenceStart or status service start
   * redials. Clamped to 0-60 000 ms natively.
   */
  presencePauseNetwork(options?: {
    delayMs?: number;
    reason?: string;
  }): Promise<{ ok: boolean }>;

  /**
   * Loopback WebSocket endpoint for the chat engine worker. Commands sent on
   * it are fed to presence_bridge.py and every bridge frame is mirrored back,
   * bypassing the WebView main thread that plugin calls and listeners use.
   * The token must be presented as the `token` query parameter.
   */
  bridgeSocket(): Promise<{ url: string; token: string }>;

  /**
   * Stage a picked file (content:// / file:// URI) into app cache for a
   * Reticulum file transfer: copies the bytes and computes SHA-256.
   */
  qchatFilePrepare(options: {
    uri: string;
    name?: string;
  }): Promise<{ path: string; name: string; size: number; sha256: string }>;

  /** Unique bridge-writable save path for an inbound file transfer. */
  qchatFileSavePath(options: { fileName: string }): Promise<{ path: string }>;

  /**
   * Existence/size probe for a staged send or a received file. Any other
   * path reads as missing (FileOpenPolicy.java).
   */
  qchatFileStat(options: {
    path: string;
  }): Promise<{ exists: boolean; size: number }>;

  /**
   * Open a received or saved file (MediaStore content:// URI, or a path in
   * GO's received-file or share-staging folders or, on Android 8/9, in
   * Documents/Qortal Go or Downloads) in a viewer app. Rejects with code
   * NOT_FOUND for anything else. Received files stay in GO's private
   * storage: nothing copies them to Downloads (N-22).
   */
  qchatFileOpen(options: {
    uri: string;
    fileName?: string;
    /** Overrides the type guessed from the file extension. */
    mimeType?: string;
  }): Promise<{ ok: boolean }>;

  /**
   * Chat-engine resource staging. The engine's filesystem is OPFS inside a
   * worker, which the python bridge cannot read or write, so resource payloads
   * are handed over through real files in a private cache directory. All four
   * calls are confined to that directory.
   */
  chatResourcePath(options: { name?: string }): Promise<{ path: string }>;
  chatResourceWrite(options: {
    path: string;
    dataBase64: string;
  }): Promise<{ path: string; size: number }>;
  chatResourceRead(options: {
    path: string;
  }): Promise<{ dataBase64: string; size: number }>;
  chatResourceDelete(options: { path: string }): Promise<void>;

  /** Fired for every announce received from the Reticulum network. */
  addListener(
    eventName: 'announce',
    listenerFunc: (event: ReticulumAnnounceEvent) => void
  ): Promise<PluginListenerHandle>;

  /** Fired when transport status changes (e.g. comes online). */
  addListener(
    eventName: 'status',
    listenerFunc: (event: ReticulumStatus) => void
  ): Promise<PluginListenerHandle>;

  /** Fired for every JSON frame emitted by the Python presence bridge. */
  addListener(
    eventName: 'presence',
    listenerFunc: (event: ReticulumPresenceFrameEvent) => void
  ): Promise<PluginListenerHandle>;
}

const Reticulum = registerPlugin<ReticulumPlugin>('Reticulum');

export { Reticulum };
