/**
 * Engine host: runs inside the dedicated mobile chat worker AFTER the shims
 * (fs, sqlite, Buffer, process) are initialised by engine.worker.ts.
 *
 * Mirrors the desktop wiring in electron/src/setup.ts:
 *  - constructs the ReticulumResourceStore and ReticulumChatManager,
 *  - implements the 67 `reticulumChat:*` invoke handlers over the manager,
 *  - forwards the manager's events to the main thread (which fans them out to
 *    the preload-twin subscribers exactly like sendToRenderer did),
 *  - implements signing via RPC to the renderer's existing
 *    `signReticulumChatEvent` background case, and Qortal group member/admin
 *    validation and join-request checks via direct core API calls,
 *  - takes Q-Chat keys from the page (setE2eKeys and the rest of Hub's
 *    reticulum-chat-e2e-ipc) and keeps them in the engine's memory only.
 */
import {
  getBootFaultLogs,
  getBootFaultOverflow,
  getBootFaultRepeatsFolded,
  getLogKeyCounts,
  getRecentLogs,
  warn as logWarn,
  type LogKeyCount,
} from './shims/logger';
import {
  getEngineIoStats,
  installOpfsFlushProbe,
  noteEngineRpc,
  noteSocketFrame,
  type EngineIoStats,
} from './engineIoStats';
import type { MobileFsStats } from './shims/fs';
import {
  apiHostOf,
  apiSchemeOf,
  createGroupValidatorStats,
  GROUP_VALIDATION_BATCH_MAX,
  GROUP_VALIDATION_TIMEOUT_MS,
  groupValidationFailReason,
  membershipProbeResult,
  recordGroupValidationBatch,
  recordGroupValidationUnsent,
  redactDiagnosticText,
  runGroupJoinRequestsRequest,
  runGroupValidationBatchRequest,
  runGroupValidationRequest,
  toWorkerNodeConfig,
  type GroupValidationBatchOutcome,
  type GroupValidationRow,
  type GroupValidatorStats,
  type MembershipProbeResult,
  type WorkerNodeConfig,
} from './groupValidation';
import {
  startReticulumChatManager,
  stopReticulumChatManager,
  getReticulumChatManager,
} from '../../../electron/src/reticulum-chat';
import {
  registerReticulumChatE2eIpc,
  reticulumChatAdminGroupsStaleForRenderer,
  reticulumChatGroupKeyNoticeForRenderer,
  reticulumChatKeysNeededForRenderer,
  type ReticulumChatE2eIpcManager,
} from '../../../electron/src/reticulum-chat-e2e-ipc';
import type {
  ReticulumChatAuthorGapScannerDiagnostics,
  ReticulumChatChannelMetadataDiagnostics,
  ReticulumChatDigestQueueDiagnostics,
  ReticulumChatEngineQueueDiagnostics,
} from '../../../electron/src/reticulum-chat';
import * as fs from 'fs';
// Aliased to the sqlite-wasm shim in the worker build (a mock in tests).
import * as sqliteShim from 'better-sqlite3';
import type { MobileSqliteStats } from './shims/better-sqlite3';
import {
  EMPTY_RETICULUM_CHAT_FILES_PAGE,
  reticulumChatFilesOptions,
} from '../../../electron/src/reticulum-chat-files';
import { ReticulumResourceStore } from '../../../electron/src/reticulum-resource-store';
import { MobileReticulumBridge } from './wireBridge';
import type { ServingStats } from './wireBridge';
import { ReticulumResourceStaging } from './resourceStaging';
import type { NativeFsFn } from './resourceStaging';
import { base64ToBytes } from '../../utils/bytesBase64';
import {
  createLatencyStats,
  noteLatency,
  summarizeLatency,
  type LatencySummary,
} from './latencyStats';
import {
  getLoopLagSnapshot,
  runTimedTask,
  type LoopLagSnapshot,
} from './loopLag';
import {
  createNativeRequestStats,
  type NativeRequestSnapshot,
} from './nativeRequestStats';
import {
  createMacrotaskScheduler,
  SocketEventPump,
  type SocketEventFrame,
} from './socketEventPump';

type WorkerOut =
  | { t: 'evt'; channel: string; payload: unknown }
  | { t: 'rpcres'; id: number; ok: boolean; value?: unknown; error?: string }
  | {
      t: 'cmd';
      id: number;
      action: string;
      payload: Record<string, unknown>;
      timeoutMs?: number;
    }
  | { t: 'sign'; id: number; fields: Record<string, unknown> }
  | { t: 'nativefs'; id: number; op: string; args: Record<string, unknown> }
  | { t: 'engine-ready' }
  | { t: 'engine-failed'; error: string }
  | {
      t: 'identity-ack';
      destinationHash: string;
      identityPublicKeyBase64?: string | null;
    }
  | { t: 'direct-bridge'; connected: boolean }
  | {
      t: 'own-outbox';
      pending: boolean;
      pendingCount: number;
      uncopiedCount: number;
    }
  | {
      t: 'bridge-traffic';
      seconds: number;
      commands: Array<[string, number]>;
      events: Array<[string, number]>;
      resourceBytes: Array<[string, number]>;
      // Non-zero per-window deltas of manager.getDeliveryCounters().
      delivery?: Array<[string, number]>;
    };

const post = (msg: WorkerOut) => {
  (self as unknown as Worker).postMessage(msg);
};

// ── bridge traffic accounting ────────────────────────────────────────────────
// One summary a minute of what crosses the bridge, so a battery or sync
// report from the field can be matched to actual command/event volume.

const BRIDGE_TRAFFIC_REPORT_MS = 60_000;
const bridgeCommandCounts = new Map<string, number>();
const bridgeEventCounts = new Map<string, number>();
const bridgeResourceBytes = new Map<string, number>();
let bridgeTrafficWindowStart = Date.now();

const countBridge = (map: Map<string, number>, key: string): void => {
  map.set(key, (map.get(key) ?? 0) + 1);
};

let localCompactRouteHash = '';
const compactRouteHash = (hexHash: string): string => {
  if (!/^[0-9a-f]{32}$/i.test(hexHash)) return '';
  let binary = '';
  for (let i = 0; i < hexHash.length; i += 2) {
    binary += String.fromCharCode(parseInt(hexHash.slice(i, i + 2), 16));
  }
  return btoa(binary)
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/g, '');
};

/** `action:kind` for chat wires so the summary shows which protocol messages dominate. */
const bridgeTrafficKey = (name: string, payload: unknown): string => {
  const p = (payload ?? {}) as Record<string, any>;
  const wire =
    p.message ?? p.wire ?? (Array.isArray(p.messages) ? p.messages[0] : null);
  const kind =
    wire && typeof wire === 'object'
      ? (wire.k ?? wire.t ?? wire.type)
      : undefined;
  if (!kind) {
    // Resource lifecycle events carry a status (advertised/progress/complete/...).
    if (typeof p.status === 'string' && p.status) {
      const meta = (p.metadata ?? {}) as Record<string, unknown>;
      const logical =
        meta.logicalResourceType ?? meta.resourceType ?? p.resourceType;
      const size = Number(p.size ?? meta.size ?? 0);
      if (
        (p.status === 'received' || p.status === 'sent') &&
        Number.isFinite(size) &&
        size > 0
      ) {
        const dir = p.status === 'received' ? 'rx' : 'tx';
        bridgeResourceBytes.set(
          dir,
          (bridgeResourceBytes.get(dir) ?? 0) + size
        );
      }
      return typeof logical === 'string' && logical
        ? `${name}:${p.status}:${logical.replace(/^reticulum_chat_/, '')}`
        : `${name}:${p.status}`;
    }
    return name;
  }
  if (kind === 'group_state_digest_v3' && typeof wire.o === 'string') {
    // Distinguish our own digests from ones we relay for other peers.
    if (!localCompactRouteHash) {
      localCompactRouteHash = compactRouteHash(
        bridge?.getLocalDestinationHash() ?? ''
      );
    }
    const origin =
      localCompactRouteHash && wire.o === localCompactRouteHash ? 'own' : 'fwd';
    return `${name}:${String(kind)}:${origin}`;
  }
  return `${name}:${String(kind)}`;
};

// Delivery counters are cumulative in the engine; the summary carries what
// changed since the previous one. A smaller value means the manager was
// restarted, so its whole value is new.
let lastDeliveryCounters: Record<string, number> = {};
const deliveryCounterDeltas = (): Array<[string, number]> => {
  const m = getReticulumChatManager() as
    | { getDeliveryCounters?: () => Record<string, number> }
    | undefined;
  if (!m || typeof m.getDeliveryCounters !== 'function') return [];
  let current: Record<string, number>;
  try {
    current = m.getDeliveryCounters() ?? {};
  } catch {
    return [];
  }
  const deltas: Array<[string, number]> = [];
  for (const [key, value] of Object.entries(current)) {
    const n = Number(value);
    if (!Number.isFinite(n)) continue;
    const prev = lastDeliveryCounters[key] ?? 0;
    const delta = n >= prev ? n - prev : n;
    if (delta > 0) deltas.push([key, delta]);
  }
  lastDeliveryCounters = { ...current };
  return deltas;
};

const flushBridgeTraffic = (): void => {
  const now = Date.now();
  const seconds = Math.round((now - bridgeTrafficWindowStart) / 1000);
  bridgeTrafficWindowStart = now;
  const delivery = deliveryCounterDeltas();
  if (
    bridgeCommandCounts.size === 0 &&
    bridgeEventCounts.size === 0 &&
    delivery.length === 0
  ) {
    return;
  }
  const top = (map: Map<string, number>): Array<[string, number]> =>
    [...map.entries()].sort((a, b) => b[1] - a[1]).slice(0, 20);
  post({
    t: 'bridge-traffic',
    seconds,
    commands: top(bridgeCommandCounts),
    events: top(bridgeEventCounts),
    resourceBytes: [...bridgeResourceBytes.entries()],
    ...(delivery.length ? { delivery } : {}),
  });
  bridgeCommandCounts.clear();
  bridgeEventCounts.clear();
  bridgeResourceBytes.clear();
};
setInterval(flushBridgeTraffic, BRIDGE_TRAFFIC_REPORT_MS);

// ── main-thread RPC plumbing (commands + signing) ────────────────────────────

let nextOutId = 1;
const pendingOut = new Map<
  number,
  {
    resolve: (v: any) => void;
    reject: (e: Error) => void;
    /** Command action, `nativefs:<op>` or `sign` (no ids), for diagnostics. */
    label: string;
    startedAt: number;
  }
>();

/**
 * Worker -> native round trips, timeouts and late replies (Copy diagnostics).
 * Round trips are recorded only where a real reply arrives, never in the
 * shared resolve/reject wrappers.
 */
const nativeRequests = createNativeRequestStats();

function nativeRequestSnapshot(now = Date.now()): NativeRequestSnapshot {
  return nativeRequests.snapshot(
    [...pendingSocket.values(), ...pendingOut.values()],
    now
  );
}

/**
 * Commands that ran out of time here while their reply may still come: in
 * the field every timed-out command got its reply, up to 40 s late. The
 * timeout error carries `lateReply`, which resolves with that reply, or with
 * null once none can come (LATE_REPLY_WAIT_MS passed, the socket closed, or
 * more than LATE_REPLY_WAITERS_MAX are waiting). The bridge uses it so a
 * send that did go out is not sent again.
 */
const LATE_REPLY_WAIT_MS = 120_000;
const LATE_REPLY_WAITERS_MAX = 256;
const lateReplyWaiters = new Map<
  string,
  { at: number; resolve: (frame: unknown) => void }
>();

function pruneLateReplyWaiters(now: number): void {
  for (const [key, waiter] of lateReplyWaiters) {
    if (now - waiter.at < LATE_REPLY_WAIT_MS) break;
    lateReplyWaiters.delete(key);
    waiter.resolve(null);
  }
  while (lateReplyWaiters.size >= LATE_REPLY_WAITERS_MAX) {
    const [key, waiter] = lateReplyWaiters.entries().next().value as [
      string,
      { resolve: (frame: unknown) => void },
    ];
    lateReplyWaiters.delete(key);
    waiter.resolve(null);
  }
}

/** `err` with a non-enumerable `lateReply` promise for the command `key`. */
function withLateReply(err: Error, key: string): Error {
  const now = Date.now();
  pruneLateReplyWaiters(now);
  const lateReply = new Promise<unknown>((resolve) => {
    lateReplyWaiters.set(key, { at: now, resolve });
  });
  Object.defineProperty(err, 'lateReply', { value: lateReply });
  return err;
}

/** A reply to `key` arrived after its timeout (null: it never will). */
function settleLateReply(key: string, frame: unknown): void {
  const waiter = lateReplyWaiters.get(key);
  if (!waiter) return;
  lateReplyWaiters.delete(key);
  waiter.resolve(frame);
}

function abandonLateReplies(prefix: string): void {
  for (const [key, waiter] of lateReplyWaiters) {
    if (!key.startsWith(prefix)) continue;
    lateReplyWaiters.delete(key);
    waiter.resolve(null);
  }
}

function requestMain<T>(
  msg:
    | Omit<Extract<WorkerOut, { t: 'cmd' }>, 'id'>
    | Omit<Extract<WorkerOut, { t: 'sign' }>, 'id'>
    | Omit<Extract<WorkerOut, { t: 'nativefs' }>, 'id'>,
  timeoutMs = 30_000
): Promise<T> {
  const id = nextOutId++;
  const label =
    msg.t === 'cmd'
      ? String((msg as any).action || 'cmd')
      : msg.t === 'nativefs'
        ? `nativefs:${(msg as any).op}`
        : msg.t;
  const startedAt = Date.now();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingOut.delete(id);
      nativeRequests.timedOut(`m-${id}`, label);
      const err = new Error(
        `worker->main request timed out: ${(msg as any).action ?? msg.t}`
      );
      reject(msg.t === 'cmd' ? withLateReply(err, `m-${id}`) : err);
    }, timeoutMs);
    pendingOut.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
      label,
      startedAt,
    });
    post({ ...(msg as any), id });
  });
}

// ── direct native bridge socket ──────────────────────────────────────────────
//
// Plugin calls and `notifyListeners` events both cross the WebView main thread,
// which Q-App iframes share. A busy app (or a long GC) stalls that thread for
// seconds, so a DM page authorization or a digest send waits long enough for
// the remote side to time out. The native plugin exposes a loopback WebSocket
// (BridgeSocketServer.kt) that this worker talks to directly; commands, Python
// events and resource staging all take that path when it is up, and fall back
// to the main-thread relay when it is not.

type BridgeSocketInfo = { url: string; token: string };

/**
 * Kotlin's chat-resource staging folder, sent once with the bridge socket
 * info; '' until then. Resource staging builds new native paths in it
 * instead of asking Kotlin for each one (resourceStaging.ts allocate).
 */
let stagingNativeDir = '';

const PY_EVENTS_FOR_ENGINE = new Set([
  'ready',
  'reticulum_chat_message',
  'reticulum_chat_resource',
  'reticulum_resource',
  'reticulum_resource_session',
  'qchat_file_transfer',
  'overlay_link_state',
]);

/** Python's stall watchdog events: logged by the host, not engine input. */
const PY_DIAGNOSTIC_EVENTS = new Set([
  'bridge_stall_diagnostic',
  'bridge_executor_recovered',
  'bridge_thread_population',
]);

const SOCKET_RECONNECT_MIN_MS = 1_000;
const SOCKET_RECONNECT_MAX_MS = 30_000;
// Loopback socket to the native bridge: no NAT or proxy to keep alive, the
// ping only detects a dead server. 60 s is plenty and 4x fewer wakeups.
const SOCKET_KEEPALIVE_MS = 60_000;

let socketInfo: BridgeSocketInfo | null = null;
let socket: WebSocket | null = null;
let socketOpen = false;
let socketReconnectDelay = SOCKET_RECONNECT_MIN_MS;
let socketReconnectTimer: ReturnType<typeof setTimeout> | null = null;
let socketKeepaliveTimer: ReturnType<typeof setInterval> | null = null;
let socketClosedByUs = false;
// Set when an open socket is lost; the next open tells the engine, since
// frames may have been dropped while it was down.
let socketReopenPending = false;
let nextSocketId = 1;
const pendingSocket = new Map<
  string,
  {
    resolve: (v: any) => void;
    reject: (e: Error) => void;
    timer: ReturnType<typeof setTimeout>;
    /** Command action or `nativefs:<op>` (no ids), for diagnostics. */
    label: string;
    startedAt: number;
  }
>();

function bridgeSocketAvailable(): boolean {
  return socketOpen && socket !== null && socket.readyState === WebSocket.OPEN;
}

function failPendingSocketRequests(reason: string): void {
  // Replies still owed on this socket died with it.
  abandonLateReplies('w-');
  nativeRequests.lostOnClose(pendingSocket.size);
  for (const [id, pending] of pendingSocket) {
    clearTimeout(pending.timer);
    pendingSocket.delete(id);
    pending.reject(new Error(reason));
  }
}

function socketRequest<T>(
  frame: Record<string, unknown>,
  id: string,
  timeoutMs: number,
  label: string
): Promise<T> {
  const startedAt = Date.now();
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      pendingSocket.delete(id);
      nativeRequests.timedOut(id, label);
      const err = new Error(`worker->native request timed out: ${label}`);
      // Commands only ('w-'); a late staging reply has no use.
      reject(id.startsWith('w-') ? withLateReply(err, id) : err);
    }, timeoutMs);
    pendingSocket.set(id, {
      resolve: (v) => {
        clearTimeout(timer);
        resolve(v);
      },
      reject: (e) => {
        clearTimeout(timer);
        reject(e);
      },
      timer,
      label,
      startedAt,
    });
    try {
      socket!.send(JSON.stringify(frame));
    } catch (err) {
      clearTimeout(timer);
      pendingSocket.delete(id);
      reject(err instanceof Error ? err : new Error(String(err)));
    }
  });
}

function handleSocketFrame(raw: string): void {
  let frame: any;
  try {
    frame = JSON.parse(raw);
  } catch {
    return;
  }
  if (!frame || typeof frame !== 'object') return;
  const type = frame.type;
  if (type === 'resp') {
    const id = String(frame.id ?? '');
    const pending = pendingSocket.get(id);
    if (pending) {
      pendingSocket.delete(id);
      nativeRequests.replied(pending.label, pending.startedAt);
      pending.resolve(frame);
    } else if (id.startsWith('w-')) {
      // A reply to one of our commands after it timed out (or was lost).
      // Responses to the main thread's own commands ('cmd-…', Kotlin's) are
      // not ours; ignore them.
      nativeRequests.unknownReply(id);
      settleLateReply(id, frame);
    }
    return;
  }
  if (type === 'fsres') {
    const id = String(frame.id ?? '');
    const pending = pendingSocket.get(id);
    if (!pending) {
      if (id.startsWith('fs-')) nativeRequests.unknownReply(id);
      return;
    }
    pendingSocket.delete(id);
    nativeRequests.replied(pending.label, pending.startedAt);
    if (frame.error) pending.reject(new Error(String(frame.error)));
    else pending.resolve(frame.result ?? {});
    return;
  }
  if (type === 'event') {
    const eventName = String(frame.event || '');
    if (
      !PY_EVENTS_FOR_ENGINE.has(eventName) &&
      !PY_DIAGNOSTIC_EVENTS.has(eventName)
    ) {
      // Not for this worker (the main thread gets every frame anyway).
      noteBridgeEventTiming(frame);
      return;
    }
    // Replies above settle at once; events wait their turn in order, so a
    // reply never queues behind a backlog of engine work (socketEventPump.ts).
    socketEvents.push(frame, Date.now());
  }
}

/** One Python event frame from the socket, handed to the engine in order. */
function handleSocketEventFrame(frame: SocketEventFrame): void {
  // Timed here, not on receipt: "Python to engine" includes the queue wait.
  noteBridgeEventTiming(frame);
  const eventName = String(frame.event || '');
  // Python's stall watchdog: logged here, never handed to the engine.
  if (PY_DIAGNOSTIC_EVENTS.has(eventName)) {
    handlePythonEvent(eventName, frame.payload ?? {});
    return;
  }
  if (!PY_EVENTS_FOR_ENGINE.has(eventName)) return;
  const payload = frame.payload ?? {};
  stampProviderAuthTiming(eventName, frame, payload);
  handlePythonEvent(eventName, payload);
}

/** Runs the event pump's slices; tests swap it for a synchronous or manual one. */
let socketEventSchedule: (run: () => void) => void = createMacrotaskScheduler();

const socketEvents = new SocketEventPump({
  handle: handleSocketEventFrame,
  schedule: (run) =>
    socketEventSchedule(() => runTimedTask('socket', () => run())),
  onError: (err) =>
    logWarn(
      `[MobileChat] socket_event_failed error=${redactDiagnosticText(
        err instanceof Error ? err.message : String(err)
      ).slice(0, 160)}`
    ),
});

/**
 * Tests: how the socket event pump runs its slices (`null` restores the
 * MessageChannel scheduler). Returns the pump for its stats and drainAll.
 */
export function setSocketEventScheduleForTests(
  schedule: ((run: () => void) => void) | null
): SocketEventPump {
  socketEventSchedule = schedule ?? createMacrotaskScheduler();
  return socketEvents;
}

const finiteStampValue = (value: unknown): number | null =>
  typeof value === 'number' && Number.isFinite(value) ? value : null;

/**
 * Python event timing on the direct socket path (Copy diagnostics): Python
 * stamps `_queuedAtMs` when it queues an event and `_writeAtMs` when it writes
 * it, both on the device wall clock. `toWorker` covers Python stdout, Kotlin,
 * the WebSocket and the wait in this worker's queue.
 */
const bridgeEventToWorker = createLatencyStats();
const bridgePythonQueue = createLatencyStats();
const BRIDGE_STAMP_MAX_SKEW_MS = 10 * 60_000;

function noteBridgeEventTiming(frame: Record<string, unknown>): void {
  const writeAt = finiteStampValue(frame._writeAtMs);
  if (writeAt === null) return;
  const now = Date.now();
  const recv = now - writeAt;
  if (recv >= -1_000 && recv <= BRIDGE_STAMP_MAX_SKEW_MS) {
    noteLatency(bridgeEventToWorker, Math.max(0, recv), now);
  }
  const queuedAt = finiteStampValue(frame._queuedAtMs);
  if (queuedAt !== null) {
    const q = writeAt - queuedAt;
    if (q >= 0 && q <= BRIDGE_STAMP_MAX_SKEW_MS) {
      noteLatency(bridgePythonQueue, q, now);
    }
  }
}

/**
 * Provider request events ('auth', 'auth_ended') carry Python's own queue and
 * write stamps on the frame. Copy them into the payload with this worker's
 * receive time, so the engine can tell bridge queueing from transport delay
 * on a DM page serve. Local IPC only; nothing here reaches the wire.
 */
function stampProviderAuthTiming(
  eventName: string,
  frame: Record<string, unknown>,
  payload: unknown
): void {
  if (
    eventName !== 'reticulum_chat_resource' &&
    eventName !== 'reticulum_resource'
  ) {
    return;
  }
  if (!payload || typeof payload !== 'object') return;
  const target = payload as Record<string, unknown>;
  if (target.status !== 'auth' && target.status !== 'auth_ended') return;
  const queuedAt = finiteStampValue(frame._queuedAtMs);
  const writeAt = finiteStampValue(frame._writeAtMs);
  if (queuedAt !== null) target._pyQueuedAtMs = queuedAt;
  if (writeAt !== null) target._pyWriteAtMs = writeAt;
  target._workerRecvAtMs = Date.now();
}

function connectBridgeSocket(): void {
  if (!socketInfo || socket) return;
  socketClosedByUs = false;
  const url = `${socketInfo.url}?token=${encodeURIComponent(socketInfo.token)}`;
  let ws: WebSocket;
  try {
    ws = new WebSocket(url);
  } catch (err) {
    console.warn('[MobileChat] bridge socket connect failed', err);
    scheduleBridgeSocketReconnect();
    return;
  }
  socket = ws;
  ws.onopen = () => {
    if (socket !== ws) return;
    socketOpen = true;
    socketReconnectDelay = SOCKET_RECONNECT_MIN_MS;
    console.log('[MobileChat] bridge_socket_connected');
    post({ t: 'direct-bridge', connected: true });
    // The staging sweep needs this socket; a `ready` may have come first.
    bridge?.sweepStagingOnce();
    if (socketReopenPending) {
      socketReopenPending = false;
      callManagerHook('notifyBridgeSocketReopened');
    }
    if (socketKeepaliveTimer) clearInterval(socketKeepaliveTimer);
    socketKeepaliveTimer = setInterval(() => {
      if (bridgeSocketAvailable()) {
        try {
          ws.send('{"type":"ping"}');
        } catch {
          /* close handler will follow */
        }
      }
    }, SOCKET_KEEPALIVE_MS);
  };
  ws.onmessage = (ev) => {
    if (typeof ev.data === 'string') {
      const raw = ev.data;
      const startedAt = performance.now();
      runTimedTask('socket', () => handleSocketFrame(raw));
      // Frames handled back to back were queued behind each other.
      noteSocketFrame(startedAt, performance.now());
    }
  };
  ws.onerror = () => {
    /* onclose follows */
  };
  ws.onclose = (ev) => {
    if (socket !== ws) return;
    const wasOpen = socketOpen;
    socket = null;
    socketOpen = false;
    if (socketKeepaliveTimer) {
      clearInterval(socketKeepaliveTimer);
      socketKeepaliveTimer = null;
    }
    failPendingSocketRequests('bridge socket closed');
    if (wasOpen) {
      console.warn(
        `[MobileChat] bridge_socket_closed code=${ev.code} reason=${ev.reason || 'none'}`
      );
      post({ t: 'direct-bridge', connected: false });
      if (!socketClosedByUs) socketReopenPending = true;
    }
    if (!socketClosedByUs) scheduleBridgeSocketReconnect();
  };
}

function scheduleBridgeSocketReconnect(): void {
  if (socketReconnectTimer || socketClosedByUs || !socketInfo) return;
  const delay = socketReconnectDelay;
  socketReconnectDelay = Math.min(
    SOCKET_RECONNECT_MAX_MS,
    socketReconnectDelay * 2
  );
  socketReconnectTimer = setTimeout(() => {
    socketReconnectTimer = null;
    connectBridgeSocket();
  }, delay);
}

function setBridgeSocketInfo(info: BridgeSocketInfo): void {
  if (
    socketInfo &&
    socketInfo.url === info.url &&
    socketInfo.token === info.token
  ) {
    if (!socket) connectBridgeSocket();
    return;
  }
  socketInfo = info;
  if (socket) {
    // Endpoint changed (native side restarted): drop the stale connection;
    // onclose reconnects to the new endpoint.
    const stale = socket;
    if (socketOpen) socketReopenPending = true;
    socket = null;
    socketOpen = false;
    try {
      stale.close();
    } catch {
      /* ignore */
    }
  }
  connectBridgeSocket();
}

function closeBridgeSocket(): void {
  socketClosedByUs = true;
  socketReopenPending = false;
  if (socketReconnectTimer) {
    clearTimeout(socketReconnectTimer);
    socketReconnectTimer = null;
  }
  if (socketKeepaliveTimer) {
    clearInterval(socketKeepaliveTimer);
    socketKeepaliveTimer = null;
  }
  const current = socket;
  socket = null;
  socketOpen = false;
  failPendingSocketRequests('bridge socket closed');
  try {
    current?.close();
  } catch {
    /* ignore */
  }
}

const sendPythonCommand = (
  action: string,
  payload: Record<string, unknown>,
  timeoutMs = 20_000
): Promise<{ ok: boolean; error?: string; payload?: Record<string, any> }> => {
  countBridge(bridgeCommandCounts, bridgeTrafficKey(action, payload));
  if (bridgeSocketAvailable()) {
    const id = `w-${nextSocketId++}`;
    return socketRequest(
      { type: 'cmd', id, action, payload },
      id,
      timeoutMs + 5_000,
      action
    );
  }
  return requestMain<{
    ok: boolean;
    error?: string;
    payload?: Record<string, any>;
  }>({ t: 'cmd', action, payload, timeoutMs }, timeoutMs + 5_000);
};

const nativeFs = (
  op: string,
  args: Record<string, unknown>
): Promise<Record<string, unknown>> => {
  if (bridgeSocketAvailable()) {
    const id = `fs-${nextSocketId++}`;
    return socketRequest(
      { type: 'fs', id, op, args },
      id,
      30_000,
      `nativefs:${op}`
    );
  }
  return requestMain<Record<string, unknown>>(
    { t: 'nativefs', op, args },
    30_000
  );
};

// ── environment fed from the main thread ─────────────────────────────────────

// Only the base URL and whether a key exists; the API key itself is never
// sent to the worker (see groupValidation.ts).
let config: WorkerNodeConfig = { apiBase: '', apiKeyConfigured: null };

/** Resource-session counters of the mobile bridge (wireBridge.ts). */
export type ResourceSessionStats = {
  inFlight: Record<string, number>;
  oldestInFlightMs: number | null;
  oldestInFlightType: string | null;
  /** Keyed `<logicalType>:<ok|reason>`. */
  results: Record<string, number>;
};

/** `debug:diagnostics` payload. */
export type EngineDiagnosticsSnapshot = {
  /** `host:port` membership checks go to. */
  apiHost: string;
  /** `http` / `https` of that base (no path, query or key). */
  apiScheme: string;
  apiKeyConfigured: boolean | null;
  validator: GroupValidatorStats;
  /** `null` while the bridge does not report them. */
  resourceSessions: ResourceSessionStats | null;
  /** First warnings/errors since the worker booted. */
  bootFaultLogs: string[];
};

/**
 * `debug:sync-health` payload: everything new in Copy diagnostics, in one RPC
 * (`debug:diagnostics` is unchanged apart from the validator snapshot).
 * Read-only: counters and summaries of work that already ran.
 */
export type EngineSyncHealthSnapshot = {
  at: number;
  /** How long this RPC waited in the worker before running: the engine's backlog right now. */
  rpcQueueMs: number | null;
  /** When startEngine ran in this worker. */
  workerStartedAt: number;
  loop: LoopLagSnapshot;
  bridgeEvents: {
    toWorker: LatencySummary | null;
    toWorkerRecent: LatencySummary | null;
    pythonQueue: LatencySummary | null;
  };
  native: NativeRequestSnapshot;
  serving: ServingStats | null;
  /** Null when no manager is running. */
  engine: {
    scanner: ReticulumChatAuthorGapScannerDiagnostics | null;
    digestQueues: ReticulumChatDigestQueueDiagnostics | null;
    queues: ReticulumChatEngineQueueDiagnostics | null;
    /** Non-zero delivery counters, top 40 by value. */
    counters: Record<string, number>;
    // Optional below: present only when the engine has the getter, so an
    // older engine's answer (and its report) is unchanged.
    /** Per subscribed group: admin flags, snapshots, skipped/deferred metadata. */
    channels?: ReticulumChatChannelMetadataDiagnostics | null;
    /** Database size, event and search rows, search/mention write shortcuts. */
    db?: EngineDbDiagnostics | null;
    /**
     * Membership, local-storage and serving counters the report always shows,
     * even when they are not in the top 40 (non-zero ones only).
     */
    focusCounters?: Record<string, number>;
  } | null;
  /** The first engine getter that threw: `<getter>: <redacted message>`. The others are still filled. */
  engineError?: string;
  log: {
    bootFaultOverflow: number;
    keyCounts: LogKeyCount[];
    /** Per-event fault lines the boot buffer counted but did not keep. */
    bootFaultRepeatsFolded?: number;
  };
  // Optional below (an older worker leaves them out).
  /** The OPFS handle pool and file index of the fs shim (getMobileFsStats). */
  storage?: MobileFsStats | null;
  /** Journal mode per open database, SAH pool slots, statement cache. */
  sqlite?: MobileSqliteStats | null;
  /** RPC time per method, OPFS flushes, SQLite commits, socket backlog. */
  io?: EngineIoStats | null;
  /** Python's last CPU-hungry window: the hottest thread families' top frames. */
  pythonCpuStacks?: PythonCpuStacks | null;
};

/** The manager's getStorageDiagnostics (database size, rows, index writes). */
export type EngineDbDiagnostics = {
  sizeBytes: number | null;
  freeBytes: number | null;
  events: number | null;
  searchRows: number | null;
  countedAt: number;
  indexWrites?: {
    searchWritten?: number;
    searchUnchanged?: number;
    searchNoMirror?: number;
    mentionsWritten?: number;
    mentionsUnchanged?: number;
    ftsCheck?: {
      state?: string;
      mirrorRows?: number | null;
      ftsRows?: number | null;
      rebuilt?: boolean;
    };
  };
};

/**
 * Stack samples Python takes of its busiest thread families when a window
 * used a lot of CPU (bridge_thread_population `#cpu` stacks), cut to file and
 * function names, innermost frame first. No values, paths or code text.
 */
export type PythonCpuStacks = {
  at: number;
  /** Process CPU in that window (1/100 s ticks) and per family, top 5. */
  totalCpuTicks: number;
  cpuTicksByGroup: Array<{ name: string; ticks: number }>;
  samples: Array<{ group: string; frames: string[] }>;
};

const SYNC_HEALTH_COUNTERS_MAX = 40;
const SYNC_HEALTH_RECENT_MS = 600_000;

type SyncHealthManager = {
  getAuthorGapScannerDiagnostics?: () => ReticulumChatAuthorGapScannerDiagnostics;
  getDigestQueueDiagnostics?: () => ReticulumChatDigestQueueDiagnostics;
  getEngineQueueDiagnostics?: () => ReticulumChatEngineQueueDiagnostics;
  getDeliveryCounters?: () => Record<string, number>;
  getChannelMetadataDiagnostics?: () => ReticulumChatChannelMetadataDiagnostics;
  getStorageDiagnostics?: () => EngineDbDiagnostics;
};

/**
 * Counters the report prints on their own lines (membership deferrals,
 * local storage failures, provider auths skipped as stale), whatever their
 * rank among all counters.
 */
const SYNC_HEALTH_FOCUS_COUNTERS = new Set([
  'membershipDeferred',
  'membershipDeferredDropped',
  'membershipDeferredEvicted',
  'membershipNullFromBackoff',
  'membershipPrefetchPages',
  'membershipPrefetchAuthors',
  'authorGapMembershipRefund',
  'localImportFailure',
  'providerAuthSkipped',
  'providerAuthEndedQueuedDropped',
  'dmNotifyStale',
  'providerServeShed',
  'requesterMembershipStaleAllowed',
  'serveFreshOnlyAtArrival',
  // A local timeout whose reply came late but ok: its retry was not sent.
  'controlRetryLateOkCancelled',
  'bridgeLocalTimeout',
]);
const SYNC_HEALTH_FOCUS_PREFIXES = [
  'providerAuthSkipped_',
  'providerServeShed_',
];
const SYNC_HEALTH_FOCUS_MAX = 40;

function focusDeliveryCounters(
  counters: Record<string, number> | null | undefined
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(counters ?? {})
      .filter(
        ([key, value]) =>
          (SYNC_HEALTH_FOCUS_COUNTERS.has(key) ||
            SYNC_HEALTH_FOCUS_PREFIXES.some((prefix) =>
              key.startsWith(prefix)
            )) &&
          Number.isFinite(Number(value)) &&
          Number(value) > 0
      )
      .map(([key, value]) => [key, Number(value)] as [string, number])
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .slice(0, SYNC_HEALTH_FOCUS_MAX)
  );
}

function topDeliveryCounters(
  counters: Record<string, number> | null | undefined
): Record<string, number> {
  return Object.fromEntries(
    Object.entries(counters ?? {})
      .map(([key, value]) => [key, Number(value)] as [string, number])
      .filter(([, value]) => Number.isFinite(value) && value > 0)
      .sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
      .slice(0, SYNC_HEALTH_COUNTERS_MAX)
  );
}

/** The engine part of `debug:sync-health`; every getter in its own try/catch. */
function readEngineSyncHealth(): Pick<
  EngineSyncHealthSnapshot,
  'engine' | 'engineError'
> {
  const m = getReticulumChatManager() as unknown as
    | SyncHealthManager
    | undefined;
  if (!m) return { engine: null };
  let engineError: string | undefined;
  const read = <T>(getter: string, fn: () => T, fallback: T): T => {
    try {
      return fn();
    } catch (err) {
      engineError ??= `${getter}: ${redactDiagnosticText(
        err instanceof Error ? err.message : String(err)
      ).slice(0, 160)}`;
      return fallback;
    }
  };
  const engine = {
    scanner: read(
      'getAuthorGapScannerDiagnostics',
      () => m.getAuthorGapScannerDiagnostics?.() ?? null,
      null
    ),
    digestQueues: read(
      'getDigestQueueDiagnostics',
      () => m.getDigestQueueDiagnostics?.() ?? null,
      null
    ),
    queues: read(
      'getEngineQueueDiagnostics',
      () => m.getEngineQueueDiagnostics?.() ?? null,
      null
    ),
    counters: read(
      'getDeliveryCounters',
      () => topDeliveryCounters(m.getDeliveryCounters?.()),
      {}
    ),
  };
  const extra: Pick<
    NonNullable<EngineSyncHealthSnapshot['engine']>,
    'channels' | 'db' | 'focusCounters'
  > = {};
  if (typeof m.getChannelMetadataDiagnostics === 'function') {
    extra.channels = read(
      'getChannelMetadataDiagnostics',
      () => m.getChannelMetadataDiagnostics!(),
      null
    );
  }
  if (typeof m.getStorageDiagnostics === 'function') {
    extra.db = read(
      'getStorageDiagnostics',
      () => m.getStorageDiagnostics!(),
      null
    );
  }
  const focus = safeRead(
    () => focusDeliveryCounters(m.getDeliveryCounters?.()),
    {}
  );
  if (Object.keys(focus).length) extra.focusCounters = focus;
  return {
    engine: { ...engine, ...extra },
    ...(engineError ? { engineError } : {}),
  };
}

function emptyLoopLagSnapshot(): LoopLagSnapshot {
  return {
    installed: false,
    since: 0,
    lag: null,
    lagRecent: null,
    lagPerMinute: [],
    longestTaskMs: 0,
    longestTaskKind: null,
    longestTaskAt: null,
    tasksOver50Ms: 0,
    tasksOver1s: 0,
    suspendedCount: 0,
    suspendedMaxMs: 0,
  };
}

function emptyNativeRequestSnapshot(): NativeRequestSnapshot {
  return {
    pending: 0,
    oldestPending: [],
    rtt: null,
    rttRecent: null,
    byLabel: [],
    timeouts: 0,
    lateReplies: 0,
    lateByMaxMs: 0,
    unmatchedReplies: 0,
    lostOnClose: 0,
  };
}

function safeRead<T>(fn: () => T, fallback: T): T {
  try {
    return fn();
  } catch {
    return fallback;
  }
}

function snapshotSyncHealth(options?: {
  sentAt?: unknown;
}): EngineSyncHealthSnapshot {
  const now = Date.now();
  const sentAt = Number(options?.sentAt);
  const { engine, engineError } = readEngineSyncHealth();
  return {
    at: now,
    rpcQueueMs:
      Number.isFinite(sentAt) && sentAt > 0 ? Math.max(0, now - sentAt) : null,
    workerStartedAt: engineStartedAt,
    loop: safeRead(() => getLoopLagSnapshot(now), emptyLoopLagSnapshot()),
    bridgeEvents: safeRead(
      () => ({
        toWorker: summarizeLatency(bridgeEventToWorker, now),
        toWorkerRecent: summarizeLatency(
          bridgeEventToWorker,
          now,
          SYNC_HEALTH_RECENT_MS
        ),
        pythonQueue:
          summarizeLatency(bridgePythonQueue, now, SYNC_HEALTH_RECENT_MS) ??
          summarizeLatency(bridgePythonQueue, now),
      }),
      { toWorker: null, toWorkerRecent: null, pythonQueue: null }
    ),
    native: safeRead(
      () => nativeRequestSnapshot(now),
      emptyNativeRequestSnapshot()
    ),
    serving: safeRead(
      () =>
        (
          bridge as { getServingStats?: (now?: number) => ServingStats } | null
        )?.getServingStats?.(now) ?? null,
      null
    ),
    engine,
    ...(engineError ? { engineError } : {}),
    log: safeRead(
      () => ({
        bootFaultOverflow: getBootFaultOverflow(),
        keyCounts: getLogKeyCounts(40),
        bootFaultRepeatsFolded: getBootFaultRepeatsFolded(),
      }),
      { bootFaultOverflow: 0, keyCounts: [], bootFaultRepeatsFolded: 0 }
    ),
    storage: safeRead(
      () =>
        (
          fs as unknown as { getMobileFsStats?: () => MobileFsStats }
        ).getMobileFsStats?.() ?? null,
      null
    ),
    sqlite: safeRead(
      () =>
        (
          sqliteShim as unknown as {
            getMobileSqliteStats?: () => MobileSqliteStats;
          }
        ).getMobileSqliteStats?.() ?? null,
      null
    ),
    io: safeRead(
      () => ({
        ...getEngineIoStats(now),
        socketQueue: safeRead(() => socketEvents.stats(now), null),
      }),
      null
    ),
    pythonCpuStacks: lastPythonCpuStacks,
  };
}

let presencePeers: Array<Record<string, unknown>> = [];
let presenceLeases: Array<Record<string, unknown>> = [];

// ── Qortal group validation (port of setup.ts validateQortalGroupMember) ────

const GROUP_VALIDATION_TTL_MS = 5 * 60_000;
const GROUP_VALIDATION_NEGATIVE_TTL_MS = 30_000;
/** Checks for one group that arrive this close together share a request. */
const GROUP_VALIDATION_BATCH_WINDOW_MS = 15;
/**
 * Validate requests out at once. Chromium allows 6 sockets per HTTP/1.1 host
 * and the page fetches avatars and QDN data from the same node.
 */
const GROUP_VALIDATION_MAX_IN_FLIGHT = 3;
/** Checks waiting for a request; past this a check answers "unknown". */
const GROUP_VALIDATION_QUEUE_MAX = 512;
/** Longest a cold boot holds checks back until the main thread names the node. */
const GROUP_VALIDATION_CONFIG_WAIT_MS = 3_000;

/** Engine-driven checks only; the diagnostics probe does not count here. */
const groupValidatorStats = createGroupValidatorStats();

const groupValidationCache = new Map<
  string,
  { row: GroupValidationRow; expiresAt: number }
>();
const groupValidationInFlight = new Map<
  string,
  Promise<GroupValidationRow | null>
>();

/** Validator fetches in flight right now (engine checks only). */
let validatorInFlight = 0;

type GroupValidationWaiter = {
  address: string;
  resolve: (row: GroupValidationRow | null) => void;
};

type GroupValidationQueue = {
  waiting: GroupValidationWaiter[];
  /** The merge window for the next request is open. */
  windowTimer: ReturnType<typeof setTimeout> | null;
  /** This group's requests out now. */
  inFlight: number;
};

const groupValidationQueues = new Map<number, GroupValidationQueue>();
/** Groups whose next request may go as soon as a slot is free, oldest first. */
const groupValidationReady = new Set<number>();
/** Checks waiting in any group's queue. */
let groupValidationWaiting = 0;
/** The main thread has pushed its node config ('config' message). */
let validatorConfigPushed = false;
let validatorConfigTimer: ReturnType<typeof setTimeout> | null = null;

/**
 * One Core answer for (group, address), batched per group.
 *
 * Core's validate endpoint answers the addresses it is sent. Walking the whole
 * member list instead (the obvious `/groups/members/{id}?limit=0`) downloads
 * megabytes for large groups and routinely times out, which reads as
 * "membership unavailable" and silently stops this device from advertising
 * the attachments it already holds.
 *
 * Page imports ask about many authors of one group at once. As one POST each,
 * every answer then waited its turn in the busy worker (median 1.3 s in
 * reports), so checks for one group that arrive within
 * GROUP_VALIDATION_BATCH_WINDOW_MS, or while that group's request is out,
 * share one request of up to GROUP_VALIDATION_BATCH_MAX addresses, with at
 * most GROUP_VALIDATION_MAX_IN_FLIGHT requests out. The 12 s timer starts when
 * a request is sent, not while it queues.
 *
 * No API key (CORS rejects it; see groupValidation.ts). Unlike desktop there is
 * deliberately no fallback to the public node: users on a private node (e.g.
 * over an SSH tunnel) chose it for privacy, and a fallback would send their
 * group ids and member addresses to ext-node.qortal.link.
 */
function fetchGroupValidationRow(
  groupId: number,
  address: string
): Promise<GroupValidationRow | null> {
  if (groupValidationWaiting >= GROUP_VALIDATION_QUEUE_MAX) {
    // Unknown, not "no": the engine asks again after its retry window.
    recordGroupValidationUnsent(
      groupValidatorStats,
      [address],
      'queue_full',
      Date.now(),
      { own: (a) => isLocalSignerAddress(groupId, a) }
    );
    noteMembershipFetchFailure('queue_full', 1);
    return Promise.resolve(null);
  }
  return new Promise((resolve) => {
    const queue: GroupValidationQueue = groupValidationQueues.get(groupId) ?? {
      waiting: [],
      windowTimer: null,
      inFlight: 0,
    };
    groupValidationQueues.set(groupId, queue);
    queue.waiting.push({ address, resolve });
    groupValidationWaiting += 1;
    if (queue.waiting.length >= GROUP_VALIDATION_BATCH_MAX) {
      markGroupValidationReady(groupId);
    } else if (queue.inFlight === 0 && !queue.windowTimer) {
      queue.windowTimer = setTimeout(() => {
        queue.windowTimer = null;
        markGroupValidationReady(groupId);
      }, GROUP_VALIDATION_BATCH_WINDOW_MS);
    }
    // Otherwise this group's request is out: the check rides on the next one.
  });
}

function markGroupValidationReady(groupId: number): void {
  const queue = groupValidationQueues.get(groupId);
  if (!queue) return;
  if (queue.windowTimer) {
    clearTimeout(queue.windowTimer);
    queue.windowTimer = null;
  }
  groupValidationReady.add(groupId);
  pumpGroupValidation();
}

/**
 * Whether checks may go out. At a cold boot the worker's base can still be the
 * public node while the main thread's getApiKey is pending; a private-node
 * user's group ids and member addresses must not go there. So checks wait
 * for the main thread's config push (or a boot config that already says
 * whether a key is set), for GROUP_VALIDATION_CONFIG_WAIT_MS at most.
 */
function validatorConfigSettled(): boolean {
  return (
    validatorConfigPushed ||
    config.apiKeyConfigured !== null ||
    Date.now() - engineStartedAt >= GROUP_VALIDATION_CONFIG_WAIT_MS
  );
}

/** The 'config' message arrived: checks held at boot can go now. */
function releaseValidatorConfigHold(): void {
  validatorConfigPushed = true;
  if (validatorConfigTimer) {
    clearTimeout(validatorConfigTimer);
    validatorConfigTimer = null;
  }
  pumpGroupValidation();
}

/** Send ready batches while request slots are free. */
function pumpGroupValidation(): void {
  if (!validatorConfigSettled()) {
    validatorConfigTimer ??= setTimeout(
      () => {
        validatorConfigTimer = null;
        pumpGroupValidation();
      },
      Math.max(
        0,
        engineStartedAt + GROUP_VALIDATION_CONFIG_WAIT_MS - Date.now()
      )
    );
    return;
  }
  for (const groupId of groupValidationReady) {
    if (validatorInFlight >= GROUP_VALIDATION_MAX_IN_FLIGHT) return;
    groupValidationReady.delete(groupId);
    const queue = groupValidationQueues.get(groupId);
    if (!queue || queue.waiting.length === 0) continue;
    const waiters = queue.waiting.splice(0, GROUP_VALIDATION_BATCH_MAX);
    groupValidationWaiting -= waiters.length;
    // A second full batch need not wait for this one.
    if (queue.waiting.length >= GROUP_VALIDATION_BATCH_MAX) {
      groupValidationReady.add(groupId);
    }
    queue.inFlight += 1;
    validatorInFlight += 1;
    groupValidatorStats.maxInFlight = Math.max(
      groupValidatorStats.maxInFlight ?? 0,
      validatorInFlight
    );
    void runGroupValidationBatch(groupId, waiters).finally(() => {
      validatorInFlight -= 1;
      queue.inFlight -= 1;
      if (queue.waiting.length > 0) {
        // Checks that arrived while this request was out go next.
        groupValidationReady.add(groupId);
      } else if (queue.inFlight === 0 && !queue.windowTimer) {
        groupValidationQueues.delete(groupId);
      }
      pumpGroupValidation();
    });
  }
}

function requestGroupValidation(
  groupId: number,
  addresses: string[]
): Promise<GroupValidationBatchOutcome> {
  return runGroupValidationBatchRequest(config.apiBase, groupId, addresses);
}

function recordGroupValidationOutcome(
  groupId: number,
  outcome: GroupValidationBatchOutcome,
  retried = false
): void {
  recordGroupValidationBatch(
    groupValidatorStats,
    outcome,
    apiHostOf(config.apiBase),
    Date.now(),
    { own: (address) => isLocalSignerAddress(groupId, address), retried }
  );
  // A retried request (stall re-fetch, a 400 split into singles) is answered
  // by its follow-up, which logs if it fails too; the counters above still
  // record this one's reason.
  if (retried) return;
  let unknown = 0;
  for (const row of outcome.rows.values()) if (!row) unknown += 1;
  if (unknown > 0) {
    noteMembershipFetchFailure(groupValidationFailReason(outcome), unknown);
  }
}

/** One fault line per failure reason per minute, at most. */
const MEMBERSHIP_FETCH_FAIL_LOG_MS = 60_000;
const membershipFetchFailLog = new Map<
  string,
  { at: number; suppressed: number }
>();

/**
 * A throttled fault line for membership checks that came back unknown, so the
 * first ones land in the worker's boot buffer with their reason and node
 * (Copy diagnostics pseudonymises a private node host).
 */
function noteMembershipFetchFailure(reason: string, addresses: number): void {
  const now = Date.now();
  const key = /^[\w:-]{1,32}$/.test(reason) ? reason : 'other';
  const entry = membershipFetchFailLog.get(key);
  if (entry && now - entry.at < MEMBERSHIP_FETCH_FAIL_LOG_MS) {
    entry.suppressed += 1;
    return;
  }
  if (!entry && membershipFetchFailLog.size >= 32) return;
  logWarn(
    `[MobileChat] membership_fetch_failed reason=${key} host=${
      apiHostOf(config.apiBase) || 'none'
    } addresses=${addresses}${entry?.suppressed ? ` suppressed=${entry.suppressed}` : ''}`
  );
  membershipFetchFailLog.set(key, { at: now, suppressed: 0 });
}

/**
 * One batch for one group. Every waiter is resolved, `null` (unknown) for
 * whatever stays unanswered. Two follow-ups:
 * - the abort timer fired after a worker stall (timedOut + graced): Core most
 *   likely answered in time and the reply sat behind the stall, so ask once
 *   more at once instead of arming the engine's 10 s refusal for every
 *   address; the first request counts as `stall_abort`, not unavailable;
 * - Core refused the list with 400 (INVALID_ADDRESS fails the whole list):
 *   ask one address at a time so the valid ones still get answers.
 */
async function runGroupValidationBatch(
  groupId: number,
  waiters: GroupValidationWaiter[]
): Promise<void> {
  const addresses = waiters.map((waiter) => waiter.address);
  let rows = new Map<string, GroupValidationRow | null>();
  try {
    let outcome = await requestGroupValidation(groupId, addresses);
    if (outcome.timedOut && outcome.graced) {
      recordGroupValidationOutcome(groupId, outcome, true);
      outcome = await requestGroupValidation(groupId, addresses);
    }
    if (outcome.status === 400 && outcome.rows.size > 1) {
      recordGroupValidationOutcome(groupId, outcome, true);
      rows = await validateGroupAddressesSingly(groupId, addresses);
    } else {
      recordGroupValidationOutcome(groupId, outcome);
      rows = outcome.rows;
    }
  } catch (err) {
    console.warn('[MobileChat] group validation batch failed', err);
  } finally {
    for (const waiter of waiters) {
      waiter.resolve(rows.get(waiter.address) ?? null);
    }
  }
}

/**
 * After a 400 for a list: one request per address, in turn, inside the
 * batch's slot. A failure that is not about the address (no answer, 5xx,
 * group unknown) would repeat for every other one, a timeout each, so the
 * rest stay unknown instead.
 */
async function validateGroupAddressesSingly(
  groupId: number,
  addresses: string[]
): Promise<Map<string, GroupValidationRow | null>> {
  const rows = new Map<string, GroupValidationRow | null>();
  for (let i = 0; i < addresses.length; i += 1) {
    const address = addresses[i];
    const outcome = await requestGroupValidation(groupId, [address]);
    recordGroupValidationOutcome(groupId, outcome);
    const row = outcome.rows.get(address) ?? null;
    rows.set(address, row);
    if (row || outcome.status === 400 || outcome.reason === 'missing_row') {
      continue;
    }
    recordGroupValidationUnsent(
      groupValidatorStats,
      addresses.slice(i + 1),
      'split_stopped',
      Date.now(),
      { own: (a) => isLocalSignerAddress(groupId, a) }
    );
    if (i + 1 < addresses.length) {
      noteMembershipFetchFailure('split_stopped', addresses.length - i - 1);
    }
    break;
  }
  return rows;
}

/** Whether `address` is this account's own (the probe target reads the same fields). */
function isLocalSignerAddress(groupId: number, address: string): boolean {
  const m = getReticulumChatManager() as unknown as
    | {
        localGroupAddresses?: Map<number, string>;
        getLocalDmAddresses?: () => string[];
      }
    | undefined;
  if (!m) return false;
  try {
    if (
      m.localGroupAddresses instanceof Map &&
      m.localGroupAddresses.get(groupId) === address
    ) {
      return true;
    }
    return m.getLocalDmAddresses?.().includes(address) ?? false;
  } catch {
    return false;
  }
}

/**
 * The validator counters for `debug:diagnostics`, with the engine's own-address
 * counters (answered from the group list, boot waits, Core denials) merged in.
 * The arrays are copied so postMessage clones a stable snapshot.
 */
function snapshotValidatorStats(): GroupValidatorStats {
  let counters: Record<string, number> = {};
  try {
    counters =
      (
        getReticulumChatManager() as unknown as
          | { getDeliveryCounters?: () => Record<string, number> }
          | undefined
      )?.getDeliveryCounters?.() ?? {};
  } catch {
    counters = {};
  }
  return {
    ...groupValidatorStats,
    recentNetworkMs: [...(groupValidatorStats.recentNetworkMs ?? [])],
    recentWorkerWaitMs: [...(groupValidatorStats.recentWorkerWaitMs ?? [])],
    failByReason: { ...(groupValidatorStats.failByReason ?? {}) },
    recentFailures: (groupValidatorStats.recentFailures ?? []).map(
      (failure) => ({ ...failure })
    ),
    ownListAnswers: counters.ownMembershipLocalAnswer ?? 0,
    ownBootWaits: counters.ownMembershipBootWaitReady ?? 0,
    ownBootWaitTimeouts: counters.ownMembershipBootWaitTimeout ?? 0,
    ownCoreDenied: counters.ownMembershipCoreDenied ?? 0,
  };
}

async function validateGroupRole(
  groupId: number,
  address: string,
  role: 'member' | 'admin'
): Promise<boolean | null> {
  const normalized = address.trim();
  if (!Number.isInteger(groupId) || groupId <= 0 || !normalized) return false;
  const key = `${groupId}:${normalized}`;
  const read = (row: GroupValidationRow) =>
    role === 'admin' ? row.isAdmin : row.isMember;
  const cached = groupValidationCache.get(key);
  if (cached && cached.expiresAt > Date.now()) return read(cached.row);
  let request = groupValidationInFlight.get(key);
  if (!request) {
    request = fetchGroupValidationRow(groupId, normalized)
      .then((row) => {
        if (row) {
          groupValidationCache.set(key, {
            row,
            expiresAt:
              Date.now() +
              (row.isMember
                ? GROUP_VALIDATION_TTL_MS
                : GROUP_VALIDATION_NEGATIVE_TTL_MS),
          });
        }
        return row;
      })
      .finally(() => {
        groupValidationInFlight.delete(key);
      });
    groupValidationInFlight.set(key, request);
  }
  const row = await request;
  return row ? read(row) : null;
}

async function validateGroupMember(
  groupId: number,
  address: string
): Promise<boolean | null> {
  return validateGroupRole(groupId, address, 'member');
}

async function validateGroupAdmin(
  groupId: number,
  address: string
): Promise<boolean | null> {
  return validateGroupRole(groupId, address, 'admin');
}

/**
 * Core's membership answer for many accounts of one group at once (the
 * engine picks the Hubs a key notice goes to directly with it). Each account
 * goes through the same cache and per-group batches as a single check, so
 * one call of up to GROUP_VALIDATION_BATCH_MAX new accounts is one request.
 * The map holds the accounts Core answered (true: member); one it left
 * unanswered is left out, which the engine reads as "not confirmed". Null
 * when Core answered none.
 */
async function validateGroupMembers(
  groupId: number,
  addresses: string[]
): Promise<Map<string, boolean> | null> {
  if (!Number.isInteger(groupId) || groupId <= 0) return null;
  const normalized = [
    ...new Set(
      (Array.isArray(addresses) ? addresses : [])
        .map((address) => (typeof address === 'string' ? address.trim() : ''))
        .filter(Boolean)
    ),
  ];
  if (normalized.length === 0) return new Map();
  const answers = await Promise.all(
    normalized.map((address) => validateGroupRole(groupId, address, 'member'))
  );
  const members = new Map<string, boolean>();
  normalized.forEach((address, index) => {
    const answer = answers[index];
    if (answer !== null) members.set(address, answer);
  });
  return members.size > 0 ? members : null;
}

/** One join-request list read per group at a time; callers share it. */
const groupJoinRequestsInFlight = new Map<
  number,
  Promise<Set<string> | null>
>();

/**
 * Whether the selected Core lists an open join request from `address` (the
 * engine asks before it shows an admin a "Notify the admins" note from
 * someone who asked to join). The engine caches answers for a minute. Null
 * when Core can't tell, also while a cold boot still holds checks back
 * (validatorConfigSettled): the answer comes from the user's own Core or not
 * at all.
 */
async function validateGroupJoinRequest(
  groupId: number,
  address: string
): Promise<boolean | null> {
  const normalized = typeof address === 'string' ? address.trim() : '';
  if (!Number.isInteger(groupId) || groupId <= 0 || !normalized) return false;
  if (!validatorConfigSettled()) return null;
  let request = groupJoinRequestsInFlight.get(groupId);
  if (!request) {
    request = runGroupJoinRequestsRequest(config.apiBase, groupId)
      .then((outcome) => outcome.joiners)
      .catch(() => null)
      .finally(() => {
        groupJoinRequestsInFlight.delete(groupId);
      });
    groupJoinRequestsInFlight.set(groupId, request);
  }
  const joiners = await request;
  return joiners ? joiners.has(normalized) : null;
}

/**
 * The local signer's address for `groupId`, or for the first group it signs
 * in when none is given: what the diagnostics membership probe checks.
 */
function pickMembershipProbeTarget(
  groupId?: number
): { groupId: number; address: string } | null {
  const m = getReticulumChatManager() as unknown as
    | {
        localGroupAddresses?: Map<number, string>;
        localGroupIds?: Set<number>;
        getLocalDmAddresses?: () => string[];
      }
    | undefined;
  if (!m) return null;
  const addresses =
    m.localGroupAddresses instanceof Map
      ? m.localGroupAddresses
      : new Map<number, string>();
  const fallbackAddress = m.getLocalDmAddresses?.()[0] ?? '';
  if (Number.isInteger(groupId) && groupId > 0) {
    const address = addresses.get(groupId) || fallbackAddress;
    return address ? { groupId, address } : null;
  }
  for (const [id, address] of addresses) {
    if (address) return { groupId: id, address };
  }
  const firstGroup =
    m.localGroupIds instanceof Set ? [...m.localGroupIds][0] : undefined;
  return firstGroup && fallbackAddress
    ? { groupId: firstGroup, address: fallbackAddress }
    : null;
}

async function probeGroupMembership(options?: {
  groupId?: unknown;
  timeoutMs?: unknown;
}): Promise<MembershipProbeResult> {
  const host = apiHostOf(config.apiBase);
  const requested = Number(options?.groupId);
  const target = pickMembershipProbeTarget(requested);
  if (!target) {
    // Nothing sent: a DM-only account, or groups not pushed yet after boot.
    return {
      host,
      groupId: null,
      status: null,
      ok: false,
      isMember: null,
      error:
        Number.isInteger(requested) && requested > 0
          ? `no local signer for group ${requested} yet`
          : 'no local group membership yet',
      ms: 0,
      skipped: true,
    };
  }
  const timeoutMs = Math.min(
    GROUP_VALIDATION_TIMEOUT_MS,
    Math.max(1_000, Number(options?.timeoutMs) || GROUP_VALIDATION_TIMEOUT_MS)
  );
  // The request the engine sends, but past the cache and outside the counters.
  const outcome = await runGroupValidationRequest(
    config.apiBase,
    target.groupId,
    target.address,
    { timeoutMs }
  );
  return membershipProbeResult(outcome, host, target.groupId);
}

async function signLocalFields(fields: Record<string, unknown>): Promise<{
  authorAddress: string;
  authorPublicKey: string;
  signature: string;
} | null> {
  try {
    // Signing hops worker -> WebView main thread -> background signer. A busy
    // main thread or a JIT-less WebView (nacl in the interpreter) can push it
    // past 15 s; a timeout here silently drops the control message.
    const result = await requestMain<any>({ t: 'sign', fields }, 45_000);
    if (
      result &&
      typeof result.authorAddress === 'string' &&
      typeof result.authorPublicKey === 'string' &&
      typeof result.signature === 'string'
    ) {
      return result;
    }
    if (result && typeof result.error === 'string' && result.error) {
      console.warn('[MobileChat] control signing rejected', result.error);
    }
  } catch (err) {
    console.warn('[MobileChat] control signing failed', err);
  }
  return null;
}

// ── engine lifecycle ─────────────────────────────────────────────────────────

let bridge: MobileReticulumBridge | null = null;
let resourceStore: ReticulumResourceStore | null = null;

const RETICULUM_CHAT_ONLINE_SINCE_MS = 5 * 60_000;

/**
 * Desktop defaults to a 10 GB attachment cache. A phone cannot carry that: the
 * blobs live in OPFS, and the worker's sync-fs shim must hold an open handle
 * per file, so an unbounded cache turns directly into renderer memory.
 */
const MOBILE_RESOURCE_LIMIT_BYTES = 512 * 1024 * 1024;

function readGroupState<T>(fallback: T, read: () => T): T {
  try {
    return read();
  } catch (err) {
    console.warn('[MobileChat] group state read failed', err);
    return fallback;
  }
}

/** The same for a read that takes a while. */
async function readGroupStateLater<T>(
  fallback: T,
  read: () => Promise<T>
): Promise<T> {
  try {
    return await read();
  } catch (err) {
    console.warn('[MobileChat] group state read failed', err);
    return fallback;
  }
}

const OVERLAY_RECOVERY_REPLAY_DEBOUNCE_MS = 1_500;
/** Overlay health can flap; never replay subscriptions faster than this. */
const OVERLAY_RECOVERY_REPLAY_MIN_INTERVAL_MS = 30_000;
const MEMBERSHIP_REANNOUNCE_DEBOUNCE_MS = 1_500;
let overlayRecoveryReplayTimer: ReturnType<typeof setTimeout> | null = null;
let lastOverlayRecoveryReplayAt = 0;
let membershipReannounceTimer: ReturnType<typeof setTimeout> | null = null;
/** A full subscription replay went out since the overlay became usable. */
let reannouncedSinceUsable = false;

/**
 * The engine's "overlay healthy": python has at least one admitted overlay
 * link, the only kind it sends chat frames on. The presence snapshot's own
 * `healthy` also counts account endpoints kept for an hour and connected hub
 * interfaces, so it read true at app start before any link existed: sign-in
 * DM discovery, the DM summary and the pending sweep then ran into a bridge
 * with no links, and backed off for 15 min (summary) or up to 2 h (sweep).
 * Now they wait for the first link (`overlay-availability`).
 */
function isOverlayUsable(): boolean {
  return bridge?.hasAdmittedOverlayLink?.() === true;
}

function subscribedGroupCount(): number {
  const m = getReticulumChatManager() as any;
  const subs = m?.getSubscriptions?.();
  return Array.isArray(subs) ? subs.length : 0;
}

function isSubscribedGroup(m: any, groupId: unknown): boolean {
  const subs = m?.getSubscriptions?.();
  return Array.isArray(subs) && subs.includes(Number(groupId));
}

/** Sorted group ids of the last `setLocalGroupMemberships`; null before it. */
let lastMembershipGroupIdsKey: string | null = null;

function membershipGroupIdsKey(memberships: unknown[]): string {
  return memberships
    .map((entry) =>
      Number(
        entry && typeof entry === 'object'
          ? (entry as { groupId?: unknown }).groupId
          : entry
      )
    )
    .filter((groupId) => Number.isInteger(groupId) && groupId > 0)
    .sort((a, b) => a - b)
    .join(',');
}

/**
 * First-session attach often marks the overlay healthy before Group.tsx has
 * called subscribeGroup. A replay then no-ops on an empty set and never runs
 * again until process death. Debounce until memberships exist, then announce.
 */
function scheduleMembershipReannounce(reason: string): void {
  if (membershipReannounceTimer) clearTimeout(membershipReannounceTimer);
  membershipReannounceTimer = setTimeout(() => {
    membershipReannounceTimer = null;
    const m = getReticulumChatManager() as any;
    if (!m || !isOverlayUsable()) return;
    const count = subscribedGroupCount();
    if (count === 0) return;
    try {
      m.reannounceSubscriptions();
      reannouncedSinceUsable = true;
      console.log(
        `[MobileChat] membership_reannounce reason=${reason} groups=${count}`
      );
    } catch (err) {
      console.warn('[MobileChat] membership reannounce failed', err);
    }
  }, MEMBERSHIP_REANNOUNCE_DEBOUNCE_MS);
}

/**
 * The engine worker can attach after python already admitted our own Hub's
 * overlay link, in which case no `overlay_link_state` transition will arrive
 * for it. Same-account leases from the presence snapshot are the other way we
 * learn about own devices; introduce ourselves to each one once, so the Hub
 * records this device's features and can serve it DM pages.
 */
const OWN_DEVICE_INTRODUCTION_MIN_INTERVAL_MS = 10 * 60_000;
const introducedOwnDevicePeersAt = new Map<string, number>();

function introduceNewOwnDevicePeers(): void {
  const m = getReticulumChatManager() as
    | {
        announceSubscriptionsToPeer?: (peer: string) => void;
        notifyOwnDevicePeerAdmitted?: (peer: string) => void;
        getLocalDmAddresses?: () => string[];
      }
    | undefined;
  if (!m) return;
  const localAddresses = new Set(m.getLocalDmAddresses?.() ?? []);
  if (localAddresses.size === 0) return;
  const localHash = String(
    bridge?.getLocalDestinationHash?.() || ''
  ).toLowerCase();
  const now = Date.now();
  for (const lease of presenceLeases) {
    const address = String(lease?.address || '');
    const hash = String(lease?.destinationHash || '').toLowerCase();
    if (!hash || hash === localHash || !localAddresses.has(address)) continue;
    const lastAt = introducedOwnDevicePeersAt.get(hash) ?? 0;
    if (now - lastAt < OWN_DEVICE_INTRODUCTION_MIN_INTERVAL_MS) continue;
    introducedOwnDevicePeersAt.set(hash, now);
    try {
      m.announceSubscriptionsToPeer?.(hash);
      m.notifyOwnDevicePeerAdmitted?.(hash);
    } catch (err) {
      console.warn('[MobileChat] own device introduction failed', err);
    }
  }
  if (introducedOwnDevicePeersAt.size > 64) {
    for (const [hash, at] of introducedOwnDevicePeersAt) {
      if (now - at > OWN_DEVICE_INTRODUCTION_MIN_INTERVAL_MS) {
        introducedOwnDevicePeersAt.delete(hash);
      }
    }
  }
}

/**
 * Group subscription and digest fanouts hard-fail with `no_route` whenever the
 * overlay has no reachable neighbors, which happens every time the phone sleeps
 * or loses its hub links. Desktop replays subscriptions as soon as topology
 * becomes usable again; without the same trigger here the device can sit
 * unsubscribed indefinitely and simply stops receiving other clients' messages.
 */
function onOverlayHealthRecovered(): void {
  const recovered = getReticulumChatManager() as any;
  if (!recovered) return;
  try {
    recovered.notifyOverlayHealthChanged(true);
  } catch (err) {
    console.warn('[MobileChat] overlay health notify failed', err);
  }
  if (subscribedGroupCount() === 0) {
    scheduleMembershipReannounce('overlay_recovered_waiting_memberships');
    return;
  }
  const now = Date.now();
  if (
    now - lastOverlayRecoveryReplayAt <
    OVERLAY_RECOVERY_REPLAY_MIN_INTERVAL_MS
  ) {
    return;
  }
  if (overlayRecoveryReplayTimer) clearTimeout(overlayRecoveryReplayTimer);
  overlayRecoveryReplayTimer = setTimeout(() => {
    overlayRecoveryReplayTimer = null;
    lastOverlayRecoveryReplayAt = Date.now();
    try {
      (getReticulumChatManager() as any)?.reannounceSubscriptions();
      reannouncedSinceUsable = true;
      console.log('[MobileChat] overlay_recovered_subscriptions_replayed');
    } catch (err) {
      console.warn('[MobileChat] subscription replay failed', err);
    }
  }, OVERLAY_RECOVERY_REPLAY_DEBOUNCE_MS);
}

/** When startEngine ran in this worker (ms since epoch); 0 before. */
let engineStartedAt = 0;

export function startEngine(initial: unknown): void {
  engineStartedAt = Date.now();
  config = toWorkerNodeConfig(initial);
  // Copy diagnostics: count and time OPFS flushes (SQLite syncs).
  installOpfsFlushProbe();
  bridge = new MobileReticulumBridge(
    sendPythonCommand,
    new ReticulumResourceStaging(nativeFs as NativeFsFn, () => stagingNativeDir)
  );
  // Desktop wires this through PresenceManager's `reticulum-peer-verified`:
  // every newly admitted overlay neighbour gets a targeted hello_v3 plus our
  // group subscriptions, so it learns our protocol features (self_dm_v1 is
  // what lets a same-account Hub serve DM pages to this device). If the
  // neighbour is one of our own devices, also pull the open conversations.
  bridge.on('overlay-peer-admitted', ({ peerHash }: { peerHash: string }) => {
    const m = getReticulumChatManager() as
      | {
          announceSubscriptionsToPeer?: (peer: string) => void;
          notifyOwnDevicePeerAdmitted?: (peer: string) => void;
        }
      | undefined;
    if (!m || !peerHash) return;
    try {
      m.announceSubscriptionsToPeer?.(peerHash);
      m.notifyOwnDevicePeerAdmitted?.(peerHash);
    } catch (err) {
      console.warn('[MobileChat] overlay admitted introduction failed', err);
    }
  });
  // The first admitted link is when the overlay really becomes usable: the
  // engine resumes deferred DM discovery and the pending sweep, and the
  // subscriptions are replayed. Losing the last link re-arms the replay.
  bridge.on('overlay-availability', ({ available }: { available: boolean }) => {
    if (!available) {
      reannouncedSinceUsable = false;
      return;
    }
    introduceNewOwnDevicePeers();
    setTimeout(() => onOverlayHealthRecovered(), 0);
  });
  resourceStore = new ReticulumResourceStore({
    policy: { limitBytes: MOBILE_RESOURCE_LIMIT_BYTES },
  });
  const manager = startReticulumChatManager(bridge as any, undefined, {
    signLocalFields,
    validateGroupMember,
    validateGroupMembers,
    validateGroupAdmin,
    validateGroupJoinRequest,
    getVerifiedReticulumPeers: () => presencePeers as any,
    getAccountEndpointLeases: () => presenceLeases as any,
    hasGoodOverlayHealth: () => isOverlayUsable(),
    resourceStore,
    // A phone is a leaf: it consumes group digests/notices but does not relay
    // them along interest routes (that was ~6-10 bridge sends a second).
    relayGroupControl: false,
    // The fs shim already fires the watch callbacks; the 2 s desktop poll
    // would wake the worker 1,800 times an hour (worker timers are not
    // throttled while hidden).
    localNotifyScanIntervalMs: 60_000,
    // Older GO builds marked own DMs 'sent' when the bridge accepted the
    // authorize, before any byte arrived. Re-pend those once per address so
    // they are served again and only marked delivered on transport proof.
    repairPrematureDmSentOnce: true,
    // Delivery ticks for own group posts and Saved Messages: proof is a
    // completed fetch from this phone (own device or member's node), from
    // transfers the bridge already reports. Nothing new on the wire.
    trackOwnPostDelivery: true,
    // A send, an own-Hub serve or an outgoing request never waits on the
    // worker's membership fetch for this account's own address; the pushed
    // group list answers and Core is refreshed in the background.
    ownMembershipLocalFirst: true,
    // Phone-only engine habits (one manager, private OPFS, slow worker):
    // see ReticulumChatMobileProfile. Desktop leaves every flag off.
    mobileProfile: {
      localNotifyInMemory: true,
      localFailuresAreLocal: true,
      reprojectSkippedChannelMetadata: true,
      metadataSnapshotRecovery: true,
      lenientStaleSnapshotSigner: true,
      adminPublicSnapshotFallback: true,
      keepMembershipDeferredPulls: true,
      prefetchPageAuthorMemberships: true,
      authorGapNoHistoryExclusion: true,
      recentGapsFirst: true,
      gapDenialBackoff: true,
      immediateProviderAuth: true,
      rotatableServeBusy: true,
      inlineDigestBuilds: true,
      gapOutcomeAges: true,
      authorGapAgeAware: true,
      snapshotVouchedChannelRows: true,
      // Covers a phone waking or the node restarting; a member kicked in the
      // last hour could at most read recent history during the outage.
      staleMemberServeTtlMs: 60 * 60 * 1000,
      shedHistoryServesUnderLoad: true,
      verifyServeAtArrival: true,
      lateOkCancelsRetry: true,
    },
  });
  attachManagerListeners(manager);
  post({ t: 'engine-ready' });
}

const MANAGER_EVENTS = [
  'event',
  'typing',
  'landState',
  'landChat',
  'landAction',
  'landCall',
  'summaryChanged',
  'directEvent',
  'directCallHistory',
  'directTyping',
  'directSummaryChanged',
  'deviceStateChanged',
  'resource',
  'silenceChanged',
  'calendarChanged',
  'calendarReminderDue',
  'ownPostDelivery',
  'groupAccessRequest',
] as const;

/**
 * Q-Chat key events (docs/qchat-encryption.md, "How a Hub gets its keys"):
 * each passes the same check as on desktop before it reaches the page, so
 * none goes out while locked, none with a bad shape, and none about the
 * admin key list of a group the account doesn't administer.
 */
const E2E_MANAGER_EVENTS = [
  ['keysNeeded', reticulumChatKeysNeededForRenderer],
  ['groupKeyNotice', reticulumChatGroupKeyNoticeForRenderer],
  ['adminGroupsStale', reticulumChatAdminGroupsStaleForRenderer],
] as const;

function attachManagerListeners(manager: any): void {
  for (const eventName of MANAGER_EVENTS) {
    manager.on(eventName, (payload: unknown) => {
      post({ t: 'evt', channel: `reticulumChat:${eventName}`, payload });
    });
  }
  for (const [eventName, forRenderer] of E2E_MANAGER_EVENTS) {
    manager.on(eventName, (payload: unknown) => {
      let checked: unknown = null;
      try {
        checked = forRenderer(payload, manager);
      } catch (err) {
        console.warn(`[MobileChat] ${eventName} check failed`, err);
      }
      if (checked) {
        post({
          t: 'evt',
          channel: `reticulumChat:${eventName}`,
          payload: checked,
        });
      }
    });
  }
  // Own messages still waiting to leave the phone: the native keep-alive
  // holds the page awake for a short grace window while this is pending.
  // The engine emits changes only, so hand over the starting state too.
  manager.on('ownOutboxState', (payload: unknown) => postOwnOutbox(payload));
  if (typeof manager.getOwnOutboxState === 'function') {
    try {
      postOwnOutbox(manager.getOwnOutboxState());
    } catch (err) {
      console.warn('[MobileChat] own outbox state failed', err);
    }
  }
}

function postOwnOutbox(payload: unknown): void {
  if (!payload || typeof payload !== 'object') return;
  const state = payload as {
    pending?: unknown;
    pendingCount?: unknown;
    uncopiedCount?: unknown;
  };
  post({
    t: 'own-outbox',
    pending: state.pending === true,
    pendingCount: Number(state.pendingCount) || 0,
    uncopiedCount: Number(state.uncopiedCount) || 0,
  });
}

// ── invoke dispatcher (port of the 67 setup.ts ipc handlers) ─────────────────

type Handler = (...args: any[]) => unknown | Promise<unknown>;

const manager = () => getReticulumChatManager() as any;

const notRunning = {
  success: false,
  error: 'Reticulum chat manager is not running',
};

/**
 * Device-state calls arrive from the renderer before `setLocalDmAddresses`
 * on a cold start; register the owner the same way `getDirectSummaries` does
 * so the manager accepts it as a local DM address.
 */
function ensureDeviceStateOwner(m: any, ownerAddress: unknown): string {
  const owner = typeof ownerAddress === 'string' ? ownerAddress.trim() : '';
  if (!owner) return owner;
  const registered: string[] = m.getLocalDmAddresses?.() ?? [];
  if (!registered.includes(owner)) m.setLocalDmAddresses([owner]);
  return owner;
}

/**
 * The account lifecycle generation, bumped at each sign-out
 * (clearLocalAccountState), and the one an account was last registered in
 * (setLocalDmAddresses). Q-Chat keys are taken only while the two match: after
 * a sign-out, none until an account registers again (setup.ts in Hub).
 */
let accountLifecycleGeneration = 0;
let e2eKeysAccountGeneration: number | null = null;

const handlers: Record<string, Handler> = {
  setLocalGroupMemberships: (groupIds) => {
    const m = manager();
    if (!m) return notRunning;
    const memberships = Array.isArray(groupIds) ? groupIds : [];
    m.setLocalGroupMemberships(memberships);
    // Group.tsx re-applies the memberships whenever its group list renders
    // again, nearly always with the same groups. Replay everything only when
    // the groups changed, or when no replay has gone out since the overlay
    // came up (first session: links before memberships).
    const key = membershipGroupIdsKey(memberships);
    const changed = key !== lastMembershipGroupIdsKey;
    lastMembershipGroupIdsKey = key;
    if (isOverlayUsable() && (changed || !reannouncedSinceUsable)) {
      scheduleMembershipReannounce('memberships_applied');
    }
    return { success: true };
  },
  setPublicGroupDirectory: (groupIds) => {
    const m = manager();
    if (!m) return notRunning;
    m.setPublicGroupDirectory(Array.isArray(groupIds) ? groupIds : []);
    return { success: true };
  },
  getPublicGroupActivity: () =>
    manager()?.getPublicGroupActivitySummaries() ?? [],
  getPublicGroupActivitySnapshot: () =>
    manager()?.getPublicGroupActivitySnapshot() ?? {
      availableGroupIds: [],
      observedAt: Date.now(),
      summaries: [],
    },
  setLocalDmAddresses: (addresses) => {
    const m = manager();
    if (!m) return notRunning;
    const list = Array.isArray(addresses) ? addresses : [];
    m.setLocalDmAddresses(list);
    e2eKeysAccountGeneration =
      list.length > 0 ? accountLifecycleGeneration : null;
    return { success: true };
  },
  clearLocalAccountState: async () => {
    accountLifecycleGeneration += 1;
    const m = manager();
    if (m) await m.clearLocalAccountState();
    return { success: true };
  },
  // Whether a DM conversation encrypts, and the peer's streams' readiness
  // (docs/qchat-encryption.md, "Encrypted DMs").
  getDirectE2eState: (localAddress, peerAddress) => {
    const m = manager();
    if (!m) return notRunning;
    const state = m.getDirectE2eState(
      String(localAddress ?? ''),
      String(peerAddress ?? '')
    );
    if (!state) return { success: false, error: 'not_local_account' };
    return { success: true, ...state };
  },
  // The app's lock state. While locked the engine holds no Q-Chat keys or
  // opened text and takes none (docs/qchat-encryption.md).
  setLocked: (locked) => {
    if (typeof locked !== 'boolean') {
      return { success: false, error: 'locked must be a boolean' };
    }
    manager()?.setLocked(locked);
    return { success: true };
  },
  // "Notify the admins": `j` = a join request waits, `r` = waiting for the
  // key. The page answers `not-ready` itself while chat is off.
  sendGroupAccessPing: async (groupId, reason, targetAddresses) => {
    const m = manager();
    if (!m) return { ok: false, reason: 'not-ready' };
    if (
      typeof groupId !== 'number' ||
      (reason !== 'j' && reason !== 'r') ||
      !Array.isArray(targetAddresses)
    ) {
      return { ok: false, reason: 'invalid' };
    }
    try {
      return await m.sendGroupAccessPing(
        groupId,
        reason,
        targetAddresses.filter(
          (address): address is string => typeof address === 'string'
        )
      );
    } catch (err) {
      console.warn('[MobileChat] group access note failed', err);
      return { ok: false, reason: 'unsent' };
    }
  },
  getSilence: (ownerAddress, targetAddress, scopeType, groupId) =>
    manager()?.getSilence(ownerAddress, targetAddress, scopeType, groupId) ??
    null,
  listSilences: (ownerAddress, scopeType, groupId) =>
    manager()?.listSilences(ownerAddress, scopeType, groupId) ?? [],
  setSilence: (ownerAddress, targetAddress, scopeType, durationMs, groupId) => {
    const m = manager();
    if (!m) return notRunning;
    try {
      const silence = m.setSilence(
        ownerAddress,
        targetAddress,
        scopeType,
        durationMs,
        groupId
      );
      return { success: true, silence };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },
  clearSilence: (ownerAddress, targetAddress, scopeType, groupId) => {
    const m = manager();
    if (!m) return notRunning;
    try {
      const silence = m.clearSilence(
        ownerAddress,
        targetAddress,
        scopeType,
        groupId
      );
      return { success: true, silence };
    } catch (error) {
      return {
        success: false,
        error: error instanceof Error ? error.message : String(error),
      };
    }
  },
  setBlockedAddresses: (ownerAddress, addresses) => {
    const m = manager();
    if (!m) return notRunning;
    m.setBlockedAddresses(ownerAddress, addresses);
    return { success: true };
  },
  setActiveDirectChat: (localAddress, peerAddress, active) => {
    const m = manager();
    if (!m) return notRunning;
    m.setActiveDirectChat(localAddress, peerAddress, active === true);
    return { success: true };
  },
  publishDirectEvent: async (event) => {
    const m = manager();
    if (!m) return notRunning;
    const result = await m.publishDirectEvent(event);
    if (result.ok) return { success: true };
    return { success: false, error: result.error ?? result.reason };
  },
  getDirectAuthorStreamId: (authorAddress) => {
    const m = manager();
    if (!m) throw new Error('Reticulum chat manager is not running');
    return m.getDirectAuthorStreamId(authorAddress);
  },
  getDirectExpiryPreference: (ownerAddress, peerAddress) => {
    const m = manager();
    if (!m) return notRunning;
    return {
      success: true,
      preference: m.getDirectExpiryPreference(
        String(ownerAddress || '').trim(),
        String(peerAddress || '').trim()
      ),
    };
  },
  setDirectExpiryPreference: (ownerAddress, peerAddress, durationMs) => {
    const m = manager();
    if (!m) return notRunning;
    const preference = m.setDirectExpiryPreference(
      String(ownerAddress || '').trim(),
      String(peerAddress || '').trim(),
      durationMs == null ? null : Number(durationMs)
    );
    return preference
      ? { success: true, preference }
      : { success: false, error: 'Invalid DM expiry preference' };
  },
  getCalendarEvents: (groupId, rangeStart, rangeEnd) => {
    const m = manager();
    if (!m) throw new Error('Reticulum chat manager is not running');
    return m.getCalendarEvents(
      Number(groupId),
      Number(rangeStart),
      Number(rangeEnd)
    );
  },
  getCalendarEvent: (groupId, eventId, preferredOccurrenceStart) => {
    const m = manager();
    if (!m) throw new Error('Reticulum chat manager is not running');
    return m.getCalendarEvent(
      Number(groupId),
      String(eventId || ''),
      preferredOccurrenceStart == null
        ? undefined
        : Number(preferredOccurrenceStart)
    );
  },
  createCalendarEvent: (groupId, input, eventId) => {
    const m = manager();
    if (!m) throw new Error('Reticulum chat manager is not running');
    return m.createCalendarEvent(Number(groupId), input, eventId);
  },
  updateCalendarEvent: (groupId, eventId, input) => {
    const m = manager();
    if (!m) throw new Error('Reticulum chat manager is not running');
    return m.updateCalendarEvent(Number(groupId), String(eventId), input);
  },
  deleteCalendarEvent: (groupId, eventId) => {
    const m = manager();
    if (!m) throw new Error('Reticulum chat manager is not running');
    return m.deleteCalendarEvent(Number(groupId), String(eventId));
  },
  getCalendarReminder: (ownerAddress, groupId, eventId) => {
    const m = manager();
    if (!m) throw new Error('Reticulum chat manager is not running');
    return m.getCalendarReminder(
      String(ownerAddress || '').trim(),
      Number(groupId),
      String(eventId || '')
    );
  },
  setCalendarReminder: (ownerAddress, groupId, eventId, offsetMs) => {
    const m = manager();
    if (!m) throw new Error('Reticulum chat manager is not running');
    return m.setCalendarReminder(
      String(ownerAddress || '').trim(),
      Number(groupId),
      String(eventId || ''),
      offsetMs == null ? null : Number(offsetMs)
    );
  },
  sendDirectTyping: async (localAddress, peerAddress, active) => {
    const m = manager();
    if (!m) return notRunning;
    const result = await m.sendDirectTyping(
      localAddress,
      peerAddress,
      active === true
    );
    if (result.ok) return { success: true };
    return { success: false, error: result.error ?? result.reason };
  },
  getDirectHistory: (myAddress, peerAddress, limit) =>
    manager()?.getDirectHistory(myAddress, peerAddress, limit) ?? [],
  getDirectHistoryBefore: (
    myAddress,
    peerAddress,
    beforeTimestamp,
    beforeEventId,
    limit
  ) =>
    manager()?.getDirectHistoryBefore(
      String(myAddress || '').trim(),
      String(peerAddress || '').trim(),
      Number(beforeTimestamp),
      String(beforeEventId || ''),
      Number(limit) || 200
    ) ?? [],
  getOwnDirectFriendEvents: (myAddress, peerAddress) =>
    manager()?.getOwnDirectFriendEvents(
      String(myAddress || '').trim(),
      String(peerAddress || '').trim()
    ) ?? [],
  getDirectHistoryFrom: (myAddress, peerAddress, fromEventId, limit) =>
    manager()?.getDirectHistoryFrom(
      String(myAddress || '').trim(),
      String(peerAddress || '').trim(),
      String(fromEventId || ''),
      Number(limit) || 1000
    ) ?? [],
  searchDirectMessages: (myAddress, query, limit) =>
    manager()?.searchDirectMessages(
      String(myAddress || '').trim(),
      String(query || ''),
      Number(limit) || 60
    ) ?? [],
  getDirectSummaries: (myAddress, peerAddress) => {
    const m = manager();
    if (!m) return [];
    const address = typeof myAddress === 'string' ? myAddress.trim() : '';
    if (address) m.setLocalDmAddresses([address]);
    return m.getDirectSummaries(
      address,
      typeof peerAddress === 'string' ? peerAddress.trim() : undefined
    );
  },
  getDirectCallHistory: (ownerAddress, peerAddress, limit, unreadOnly) =>
    manager()?.getDirectCallHistory(
      String(ownerAddress || '').trim(),
      typeof peerAddress === 'string' ? peerAddress.trim() : undefined,
      Number(limit) || 100,
      unreadOnly === true
    ) ?? [],
  // GO's hosted Hub CallManager (page, src/bridge/hubCall) reports call
  // outcomes here, as desktop setup.ts attachCallListeners does in main.
  recordDirectCallHistory: async (update) => {
    const m = manager();
    if (!m) return notRunning;
    const u = (update ?? {}) as Record<string, unknown>;
    const outcome = String(u.outcome || '');
    const direction = u.direction === 'inbound' ? 'inbound' : 'outbound';
    if (
      !['answered', 'declined', 'missed', 'cancelled', 'no_answer'].includes(
        outcome
      ) ||
      (u.direction !== 'inbound' && u.direction !== 'outbound')
    ) {
      return { success: false, error: 'invalid call history update' };
    }
    await m.recordDirectCallHistory({
      callId: String(u.callId || '').trim(),
      localAddress: String(u.localAddress || '').trim(),
      remoteAddress: String(u.remoteAddress || '').trim(),
      direction,
      outcome,
      startedAt: Number(u.startedAt) || 0,
      endedAt: Number(u.endedAt) || 0,
    });
    return { success: true };
  },
  // QortalLand DM voice: the endpoint the signed Land call authenticated
  // (desktop setup.ts gcall:join reads it in main). Null when unknown.
  getActiveLandCallMediaPeerDestinationHash: (chatId, localAddress, callId) =>
    manager()?.getActiveLandCallMediaPeerDestinationHash?.(
      String(chatId || ''),
      String(localAddress || ''),
      String(callId || '')
    ) ?? null,
  markDirectRead: (myAddress, peerAddress, upToTimestamp) => {
    const m = manager();
    if (!m) return notRunning;
    m.markDirectRead(myAddress, peerAddress, Number(upToTimestamp));
    return { success: true };
  },
  setDeviceState: (ownerAddress, key, value, options) => {
    const m = manager();
    if (!m) return notRunning;
    const owner = ensureDeviceStateOwner(m, ownerAddress);
    try {
      return m.setDeviceState(
        owner,
        String(key ?? ''),
        value === null || value === undefined ? null : String(value),
        options && typeof options === 'object' ? options : undefined
      );
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : String(err),
      };
    }
  },
  getDeviceStates: (ownerAddress, keyPrefix) => {
    const m = manager();
    if (!m) return [];
    const owner = ensureDeviceStateOwner(m, ownerAddress);
    if (!owner) return [];
    return m.getDeviceStates(
      owner,
      typeof keyPrefix === 'string' ? keyPrefix : undefined
    );
  },
  getDeviceStateSyncPeers: (ownerAddress) => {
    const m = manager();
    if (!m) return [];
    const owner = typeof ownerAddress === 'string' ? ownerAddress.trim() : '';
    if (!owner) return [];
    return m.getDeviceStateSyncPeers(owner);
  },
  subscribeGroup: (groupId) => {
    const m = manager();
    if (!m) return notRunning;
    try {
      const wasSubscribed = isSubscribedGroup(m, groupId);
      m.subscribeGroup(groupId);
      // Opening a chat, a channel, the members list or Qortal Land calls this
      // for a group that is already subscribed; subscribeChannel then sends
      // the open group's active subscription. A full replay (hello + every
      // group page + 20 digests to every neighbour) is only for a new group,
      // and for the first session, where the overlay comes up before
      // Group.tsx has subscribed anything.
      if (
        isOverlayUsable() &&
        (!reannouncedSinceUsable ||
          (!wasSubscribed && isSubscribedGroup(m, groupId)))
      ) {
        scheduleMembershipReannounce('subscribe_group');
      }
      return { success: true };
    } catch (err) {
      return {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : 'Reticulum chat subscribe failed',
      };
    }
  },
  subscribeChannel: (groupId, channelId) => {
    const m = manager();
    if (!m) return notRunning;
    try {
      m.subscribeChannel(groupId, channelId);
      return { success: true };
    } catch (err) {
      return {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : 'Reticulum channel subscribe failed',
      };
    }
  },
  unsubscribeChannel: (groupId, channelId) => {
    const m = manager();
    if (!m) return notRunning;
    m.unsubscribeChannel(groupId, channelId);
    return { success: true };
  },
  unsubscribeGroup: (groupId) => {
    const m = manager();
    if (!m) return notRunning;
    m.unsubscribeGroup(groupId);
    return { success: true };
  },
  publishEvent: async (event) => {
    const m = manager();
    if (!m) return notRunning;
    const result = await m.publishEvent(event);
    if (result.ok) {
      return { success: true, duplicate: result.duplicate === true };
    }
    return {
      success: false,
      error: result.error ?? result.reason,
      stored: result.stored === true,
    };
  },
  reserveAuthorSequence: async (groupId, authorAddress, scope) => {
    const m = manager();
    if (!m) throw new Error('Reticulum chat manager is not running');
    // `a`: an admins-only event, on the account's admin stream.
    return m.reserveAuthorSequence(
      groupId,
      authorAddress,
      scope === 'a' ? 'a' : null
    );
  },
  releaseAuthorSequence: (
    groupId,
    authorAddress,
    authorStreamId,
    authorSeq
  ) => {
    const m = manager();
    if (!m) return false;
    return m.releaseAuthorSequence(
      groupId,
      authorAddress,
      authorStreamId,
      authorSeq
    );
  },
  sendTyping: (
    groupId,
    channelIdOrAuthorAddress,
    authorAddressOrActive,
    activeMaybe
  ) => {
    const m = manager();
    if (!m) return notRunning;
    try {
      const channelId =
        typeof activeMaybe === 'boolean' ? channelIdOrAuthorAddress : 'general';
      const authorAddress =
        typeof activeMaybe === 'boolean'
          ? String(authorAddressOrActive || '')
          : channelIdOrAuthorAddress;
      const active =
        typeof activeMaybe === 'boolean'
          ? activeMaybe
          : authorAddressOrActive === true;
      m.sendTyping(groupId, channelId, authorAddress, active);
      return { success: true };
    } catch (err) {
      return {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : 'Reticulum chat typing send failed',
      };
    }
  },
  sendLandState: async (groupId, authorAddress, state) => {
    const m = manager();
    if (!m) return notRunning;
    try {
      await m.sendLandState(groupId, authorAddress, state);
      return { success: true };
    } catch (err) {
      return {
        success: false,
        error:
          err instanceof Error ? err.message : 'QortalLand state send failed',
      };
    }
  },
  sendLandChat: async (message) => {
    const m = manager();
    if (!m) return notRunning;
    try {
      const result = await m.sendLandChat(message);
      if (!result.ok) {
        return { success: false, error: result.error ?? result.reason };
      }
      return { success: true };
    } catch (err) {
      return {
        success: false,
        error:
          err instanceof Error ? err.message : 'QortalLand chat send failed',
      };
    }
  },
  sendLandAction: async (groupId, action) => {
    const m = manager();
    if (!m) return notRunning;
    try {
      const result = await m.sendLandAction(groupId, action);
      if (!result.ok) {
        return { success: false, error: result.error ?? result.reason };
      }
      return { success: true };
    } catch (err) {
      return {
        success: false,
        error:
          err instanceof Error ? err.message : 'QortalLand action send failed',
      };
    }
  },
  sendLandCall: async (groupId, call) => {
    const m = manager();
    if (!m) return notRunning;
    try {
      const result = await m.sendLandCall(groupId, call);
      if (!result.ok) {
        return { success: false, error: result.error ?? result.reason };
      }
      return { success: true };
    } catch (err) {
      return {
        success: false,
        error:
          err instanceof Error ? err.message : 'QortalLand call send failed',
      };
    }
  },
  requestResource: async (groupId, manifest, eventId) => {
    const m = manager();
    if (!m) return notRunning;
    try {
      const result = await m.requestResource(
        groupId,
        manifest,
        typeof eventId === 'string' && eventId ? eventId : undefined
      );
      if (result.ok) return { success: true };
      return { success: false, error: result.error ?? result.reason };
    } catch (err) {
      return {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : 'Reticulum resource request failed',
      };
    }
  },
  requestDirectResource: async (myAddress, peerAddress, manifest, eventId) => {
    const m = manager();
    if (!m) return notRunning;
    try {
      const result = await m.requestDirectResource(
        myAddress,
        peerAddress,
        manifest,
        typeof eventId === 'string' && eventId ? eventId : undefined
      );
      if (result.ok) return { success: true };
      return { success: false, error: result.error ?? result.reason };
    } catch (err) {
      return {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : 'Reticulum direct resource request failed',
      };
    }
  },
  cancelResource: async (fileHash) => {
    const hash = typeof fileHash === 'string' ? fileHash.trim() : '';
    if (!hash) return { success: false, error: 'Invalid file hash' };
    const m = manager();
    if (!m) return notRunning;
    try {
      return { success: true, canceled: await m.cancelResource(hash) };
    } catch (err) {
      return {
        success: false,
        error:
          err instanceof Error
            ? err.message
            : 'Reticulum resource cancel failed',
      };
    }
  },
  getHistory: (groupId, channelIdOrLimit, limitMaybe, optionsMaybe) => {
    const m = manager();
    const channelId =
      typeof channelIdOrLimit === 'string' && channelIdOrLimit
        ? channelIdOrLimit
        : 'general';
    const limit =
      typeof channelIdOrLimit === 'number' ? channelIdOrLimit : limitMaybe;
    return m
      ? readGroupState([], () =>
          m.getHistory(groupId, channelId, limit, optionsMaybe)
        )
      : [];
  },
  getMessageHistory: (groupId, channelIdOrLimit, limitMaybe, optionsMaybe) => {
    const m = manager();
    const channelId =
      typeof channelIdOrLimit === 'string' && channelIdOrLimit
        ? channelIdOrLimit
        : 'general';
    const limit =
      typeof channelIdOrLimit === 'number' ? channelIdOrLimit : limitMaybe;
    return m
      ? readGroupState([], () =>
          m.getMessageHistory(groupId, channelId, limit, optionsMaybe)
        )
      : [];
  },
  getMessageHistoryPage: (groupId, channelId, limit, options) => {
    const m = manager();
    const fallback = {
      events: [],
      oldestCursor: null,
      newestCursor: null,
      hasMore: false,
    };
    return m
      ? readGroupState(fallback, () =>
          m.getMessageHistoryPage(
            groupId,
            channelId || 'general',
            limit,
            options
          )
        )
      : fallback;
  },
  getDiscussionIndex: (groupId, channelId) => {
    const m = manager();
    const fallback = { replyCounts: {}, rootByEventId: {} };
    return m
      ? readGroupState(fallback, () =>
          m.getDiscussionIndex(groupId, channelId || 'general')
        )
      : fallback;
  },
  getDiscussionMessages: (groupId, channelId, eventId) => {
    const m = manager();
    return m
      ? readGroupState([], () =>
          m.getDiscussionMessages(groupId, channelId, eventId)
        )
      : [];
  },
  // The pictures, files and links of a chat that are on this phone.
  listGroupFiles: (groupId, options) => {
    const m = manager();
    return m
      ? readGroupStateLater(EMPTY_RETICULUM_CHAT_FILES_PAGE, () =>
          m.listGroupFiles(groupId, reticulumChatFilesOptions(options))
        )
      : EMPTY_RETICULUM_CHAT_FILES_PAGE;
  },
  listDirectFiles: (myAddress, peerAddress, options) =>
    manager()?.listDirectFiles(
      String(myAddress || '').trim(),
      String(peerAddress || '').trim(),
      reticulumChatFilesOptions(options)
    ) ?? EMPTY_RETICULUM_CHAT_FILES_PAGE,
  lookFurtherBackForFiles: (groupId, channelId) => {
    const m = manager();
    return m
      ? readGroupStateLater(false, () =>
          m.lookFurtherBackForFiles(
            groupId,
            typeof channelId === 'string' ? channelId : undefined
          )
        )
      : false;
  },
  getChannelMetadataHistory: (groupId, limit) => {
    const m = manager();
    return m
      ? readGroupState([], () => m.getChannelMetadataHistory(groupId, limit))
      : [];
  },
  getChannels: (groupId, includeArchived) => {
    const m = manager();
    return m
      ? readGroupState([], () =>
          m.getChannels(groupId, includeArchived === true)
        )
      : [];
  },
  getCategories: (groupId) => {
    const m = manager();
    return m ? readGroupState([], () => m.getCategories(groupId)) : [];
  },
  getChannelMetadataBundle: (groupId, includeArchived) => {
    const m = manager();
    const fallback = {
      channels: [],
      categories: [],
      ready: false,
      snapshotVersion: 0,
    };
    return m
      ? readGroupState(fallback, () =>
          m.getChannelMetadataBundle(groupId, includeArchived === true)
        )
      : fallback;
  },
  // The engine reads the settings from its own stored copy of the event
  // (opened there when sealed); nothing the page passes besides the ID.
  applyChannelMetadata: async (eventId) => {
    if (typeof eventId !== 'string' || !eventId) return { success: false };
    const m = manager();
    if (!m) return { success: false };
    const applied = await m.applyChannelMetadataEvent(eventId);
    return { success: applied };
  },
  getSyncState: (groupId) => {
    const m = manager();
    return m ? readGroupState({}, () => m.getSyncState(groupId)) : {};
  },
  getSummaries: (myAddress) => {
    const m = manager();
    const address = typeof myAddress === 'string' ? myAddress : '';
    return m ? m.getChatSummaries(address, RETICULUM_CHAT_ONLINE_SINCE_MS) : [];
  },
  search: (query, options) => {
    const safeQuery = typeof query === 'string' ? query : '';
    const safeOptions = options && typeof options === 'object' ? options : {};
    return manager()?.searchEvents(safeQuery, safeOptions) ?? [];
  },
  getMessageWindowAroundEvent: (groupId, channelId, eventId, options) => {
    const m = manager();
    const safeOptions = options && typeof options === 'object' ? options : {};
    return m
      ? readGroupState([], () =>
          m.getMessageWindowAroundEvent(
            groupId,
            channelId,
            eventId,
            safeOptions
          )
        )
      : [];
  },
  getMessageWindowPageAroundEvent: (groupId, channelId, eventId, options) => {
    const m = manager();
    const safeOptions = options && typeof options === 'object' ? options : {};
    const fallback = {
      events: [],
      oldestCursor: null,
      newestCursor: null,
      hasOlder: false,
      hasNewer: false,
    };
    return m
      ? readGroupState(fallback, () =>
          m.getMessageWindowPageAroundEvent(
            groupId,
            channelId,
            eventId,
            safeOptions
          )
        )
      : fallback;
  },
  indexSearchText: (eventId, text) => {
    if (typeof eventId !== 'string' || typeof text !== 'string') {
      return { success: false };
    }
    const m = manager();
    return { success: m ? m.indexSearchText(eventId, text) : false };
  },
  deleteSearchText: (eventId) => {
    if (typeof eventId !== 'string') return { success: false };
    const m = manager();
    return { success: m ? m.deleteSearchText(eventId) : false };
  },
  replaceMentions: (eventId, mentionedAddresses) => {
    if (typeof eventId !== 'string' || !Array.isArray(mentionedAddresses)) {
      return { success: false };
    }
    const m = manager();
    return {
      success: m
        ? m.replaceMentionsForEvent(eventId, mentionedAddresses)
        : false,
    };
  },
  deleteMentions: (eventId) => {
    if (typeof eventId !== 'string') return { success: false };
    const m = manager();
    return { success: m ? m.deleteMentionsForEvent(eventId) : false };
  },
  markRead: (groupId, channelIdOrTimestamp, upToTimestamp, myAddress) => {
    const channelId =
      typeof channelIdOrTimestamp === 'string'
        ? channelIdOrTimestamp
        : 'general';
    const timestamp =
      typeof channelIdOrTimestamp === 'number'
        ? channelIdOrTimestamp
        : Number(upToTimestamp);
    const address =
      typeof channelIdOrTimestamp === 'number'
        ? typeof upToTimestamp === 'string'
          ? upToTimestamp
          : myAddress
        : myAddress;
    const normalizedAddress = typeof address === 'string' ? address : '';
    manager()?.markRead(groupId, channelId, timestamp, normalizedAddress);
    return { success: true };
  },
  markGroupsRead: (groupIds, myAddress) => {
    const m = manager();
    if (!m) {
      return {
        success: false,
        error: 'Reticulum chat is unavailable',
        groupsMarked: 0,
        channelsMarked: 0,
      };
    }
    const normalizedGroupIds = Array.isArray(groupIds)
      ? groupIds
          .map((groupId: unknown) => Number(groupId))
          .filter((groupId: number) => Number.isInteger(groupId) && groupId > 0)
      : [];
    const address = typeof myAddress === 'string' ? myAddress.trim() : '';
    const result = m.markGroupsRead(normalizedGroupIds, address);
    return { success: true, ...result };
  },
  getSubscriptions: () => manager()?.getSubscriptions() ?? [],
  updateMentionBadge: () => ({ success: true }),
};

// ── reticulumResource:* handlers ─────────────────────────────────────────────
// Desktop serves these from setup.ts over a custom protocol. Mobile has no
// custom protocol, so `resource:bytes` hands the raw bytes to the main thread
// and the twin turns them into a blob: URL.

// Must match the desktop allowlist in electron/src/setup.ts exactly; DMs send
// `reticulum-dm-resource`.
const RESOURCE_NAMESPACES = new Set([
  'reticulum-group-resource',
  'reticulum-dm-resource',
]);

// How long a file is kept for a message that waits to be sent again. The page
// lets go of it before that, unless GO is closed first.
const HELD_RESOURCE_LEASE_MS = 7 * 24 * 60 * 60_000;
/** The leases on those files, by the id the page gave each. */
const heldResourceLeases = new Map<string, string>();

function decodeBase64(base64: string): Uint8Array {
  const clean = base64.includes(',')
    ? base64.slice(base64.indexOf(',') + 1)
    : base64;
  return base64ToBytes(clean.replace(/\s/g, ''));
}

const resourceHandlers: Record<string, Handler> = {
  // "Copy diagnostics": node/validator state, bridge session counters and the
  // first warnings since boot. Hosts only; the API key never reaches here.
  'debug:diagnostics': (): EngineDiagnosticsSnapshot => {
    let resourceSessions: ResourceSessionStats | null = null;
    try {
      resourceSessions =
        (
          bridge as {
            getResourceSessionStats?: () => ResourceSessionStats;
          } | null
        )?.getResourceSessionStats?.() ?? null;
    } catch {
      resourceSessions = null;
    }
    return {
      apiHost: apiHostOf(config.apiBase),
      apiScheme: apiSchemeOf(config.apiBase),
      apiKeyConfigured: config.apiKeyConfigured,
      validator: snapshotValidatorStats(),
      resourceSessions,
      bootFaultLogs: getBootFaultLogs(),
    };
  },
  // "Copy diagnostics", everything added in v0.0.17: loop lag, bridge and
  // native request timing, serving, engine queues and counters, log counts.
  // Counters only; nothing here does work of its own.
  'debug:sync-health': (options?: {
    sentAt?: unknown;
  }): EngineSyncHealthSnapshot => snapshotSyncHealth(options),
  // One live membership check for the local signer (optionally in `groupId`).
  'debug:membership-probe': (options?: {
    groupId?: unknown;
    timeoutMs?: unknown;
  }) => probeGroupMembership(options),
  // Lab/diagnostics: the self-DM (Saved Messages) view of the engine for the
  // signed-in addresses. Read-only; used from the page as
  // window.reticulumChat.debugSelfDm().
  'debug:logs': (filter?: string) => getRecentLogs(filter),
  'debug:selfDm': () => {
    const m = getReticulumChatManager() as any;
    if (!m) return { ready: false };
    const owners: string[] = [...(m.localDmAddresses ?? [])];
    const local = String(m.localPeerHash?.() ?? '');
    const leases = (m.getAccountEndpointLeasesForRouting?.() ?? [])
      .filter((l: any) => owners.includes(String(l.address)))
      .map((l: any) => ({
        address: String(l.address).slice(0, 8),
        hash: String(l.destinationHash),
        verification: l.verification,
        lastSeen: l.lastSeen,
        expiresAt: l.expiresAt,
        features: [
          ...(m.peerProtocolFeatures?.get?.(String(l.destinationHash)) ?? []),
        ],
        supportsSelfDm:
          m.peerSupportsSelfDm?.(String(l.destinationHash)) ?? null,
        verifiedSelfDmPeer: owners.length
          ? (m.isVerifiedSelfDmPeer?.(owners[0], String(l.destinationHash)) ??
            null)
          : null,
      }));
    return {
      ready: true,
      localPeerHash: local,
      owners: owners.map((o) => o.slice(0, 8)),
      leases,
      selfDmPeerHashes: owners.length
        ? (m.selfDmPeerHashes?.(owners[0]) ?? [])
        : [],
      warmLinkPeers: m.selfDmWarmLinkPeers?.() ?? [],
      pinnedAppliedKey: m.selfDmWarmLinkAppliedKey ?? null,
      knownFeaturePeers: m.peerProtocolFeatures?.size ?? null,
      directDmPulls: [...(m.directDmPulls?.keys?.() ?? [])],
      presenceLeases: presenceLeases.length,
    };
  },
  'resource:importBase64': async (payload: any) => {
    const store = resourceStore;
    if (!store) return { success: false, error: 'Resource store not running' };
    const namespace = String(payload?.namespace ?? '');
    if (!RESOURCE_NAMESPACES.has(namespace)) {
      return { success: false, error: 'Invalid chat resource namespace' };
    }
    const fileName = String(payload?.fileName || 'resource.bin').trim();
    const mimeType =
      String(payload?.mimeType || '').trim() || 'application/octet-stream';
    let bytes: Uint8Array;
    try {
      bytes = decodeBase64(String(payload?.base64 ?? ''));
    } catch {
      return { success: false, error: 'Invalid base64 resource data' };
    }
    if (bytes.byteLength === 0) {
      return { success: false, error: 'Invalid base64 resource data' };
    }
    // importLocalFileAsync wants a path, so stage the bytes in the shim fs.
    const tempDir = '/tmp/reticulum-resource-imports';
    const tempPath = `${tempDir}/${Date.now()}-${Math.random().toString(16).slice(2)}`;
    try {
      fs.mkdirSync(tempDir, { recursive: true });
      fs.writeFileSync(tempPath, bytes);
      const manifest = await store.importLocalFileAsync({
        sourcePath: tempPath,
        namespace,
        ownerId: String(payload?.ownerId || '').trim() || undefined,
        fileName,
        mimeType,
        encrypted: payload?.encrypted === true,
        metadata:
          payload?.metadata && typeof payload.metadata === 'object'
            ? payload.metadata
            : undefined,
      });
      return { success: true, manifest };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Resource import failed',
      };
    } finally {
      try {
        fs.unlinkSync(tempPath);
      } catch {
        /* already gone */
      }
    }
  },
  'resource:bytes': async (fileHash: string) => {
    const store = resourceStore;
    if (!store) return { success: false, error: 'Resource store not running' };
    const hash = String(fileHash ?? '').trim();
    if (!hash) return { success: false, error: 'Invalid file hash' };
    try {
      const manifest = store.getManifest(hash);
      if (!manifest) return { success: false, error: 'Unknown resource' };
      // Do not assemble here: finalize hashes the whole file on this worker
      // and will miss the 45s RPC window (and starve chat) right after login.
      // Callers already poll getStatus / requestResource until a verified
      // assembled path exists.
      const assembled = store.getVerifiedAssembledPath(hash);
      if (!assembled)
        return { success: false, error: 'Resource not assembled' };
      const buf = fs.readFileSync(assembled);
      const bytes = new Uint8Array(
        buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength)
      );
      return { success: true, bytes, manifest };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Resource read failed',
      };
    }
  },
  'resource:getStatus': (fileHash: string) => {
    const store = resourceStore;
    if (!store) return { success: false, error: 'Resource store not running' };
    const hash = String(fileHash ?? '').trim();
    if (!hash) return { success: false, error: 'Invalid file hash' };
    try {
      const manifest = store.getManifest(hash);
      if (!manifest) return { success: false, error: 'Unknown resource' };
      const complete = Boolean(store.getVerifiedAssembledPath(hash));
      const completedBytes = complete
        ? manifest.sizeBytes
        : store.getCompletedBytes(hash);
      const totalBytes = Math.max(0, Number(manifest.sizeBytes || 0));
      const runtime = manager()?.getResourceDownloadStatus?.(hash) ?? null;
      const runtimeProgress =
        runtime && typeof runtime.progress === 'number'
          ? Math.max(0, Math.min(1, runtime.progress))
          : null;
      const runtimeBytes =
        runtime && typeof runtime.bytesTransferred === 'number'
          ? Math.max(0, Math.min(totalBytes, runtime.bytesTransferred))
          : null;
      return {
        success: true,
        manifest,
        bytesTransferred: runtimeBytes ?? completedBytes,
        totalBytes,
        progress: Math.max(
          totalBytes > 0 ? Math.min(1, completedBytes / totalBytes) : 0,
          runtimeProgress ?? 0
        ),
        complete,
        latestRangeUpdatedAt: store.getLatestRangeUpdatedAt(hash) || null,
        checkedAt: Date.now(),
        runtime,
      };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Resource status failed',
      };
    }
  },
  'resource:hold': (holdId: string, fileHash: string) => {
    const store = resourceStore;
    if (!store) return { success: false, error: 'Resource store not running' };
    try {
      heldResourceLeases.set(
        String(holdId),
        store.acquireLease(fileHash, 'save', HELD_RESOURCE_LEASE_MS)
      );
      return { success: true };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Resource hold failed',
      };
    }
  },
  'resource:release': (holdId: string) => {
    const leaseId = heldResourceLeases.get(String(holdId));
    heldResourceLeases.delete(String(holdId));
    if (leaseId) resourceStore?.releaseLease(leaseId);
    return { success: true };
  },
  'resource:getStorageStatus': () => {
    const store = resourceStore;
    if (!store) return { success: false, error: 'Resource store not running' };
    try {
      return { success: true, status: store.getStorageStatus() };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Storage status failed',
      };
    }
  },
  'resource:cleanupStorage': async () => {
    const store = resourceStore;
    if (!store) return { success: false, error: 'Resource store not running' };
    try {
      const result = await store.cleanupStorage('manual');
      return { success: true, result, status: store.getStorageStatus() };
    } catch (err) {
      return {
        success: false,
        error: err instanceof Error ? err.message : 'Storage cleanup failed',
      };
    }
  },
};

Object.assign(handlers, resourceHandlers);

// ── Q-Chat keys and the group marker (docs/qchat-encryption.md) ──────────────
// setE2eKeys, getE2eGroups, markE2eGroup and sendGroupKeyNotice, with the
// same checks as desktop's IPC. Keys stay in the engine's memory; nothing
// here stores or logs them. Only GO's own page reaches this worker:
// window.reticulumChat exists in the top page alone, and Q-App iframes load
// from the node's origin with no path to it, so there is no frame to check.

const RETICULUM_CHAT_CHANNEL_PREFIX = 'reticulumChat:';

registerReticulumChatE2eIpc(
  {
    handle: (channel, listener) => {
      if (!channel.startsWith(RETICULUM_CHAT_CHANNEL_PREFIX)) {
        throw new Error(`Unexpected chat channel: ${channel}`);
      }
      handlers[channel.slice(RETICULUM_CHAT_CHANNEL_PREFIX.length)] = (
        ...args: unknown[]
      ) => listener(null, ...args);
    },
  },
  {
    assertHubMainFrame: () => {},
    getManager: () =>
      (manager() as ReticulumChatE2eIpcManager | undefined) ?? null,
    accountGeneration: () => accountLifecycleGeneration,
    registeredAccountGeneration: () => e2eKeysAccountGeneration,
    // The page answers `not_running` itself while chat is off (index.ts).
    isChatEnabled: () => true,
  }
);

// ── worker message pump ──────────────────────────────────────────────────────

/**
 * Call an optional manager hook (lifecycle, network, socket). Older engines
 * lack them, and a failure must not reach the message pump.
 */
function callManagerHook(name: string, ...args: unknown[]): void {
  const m = getReticulumChatManager() as unknown as
    | Record<string, unknown>
    | undefined;
  const hook = m?.[name];
  if (typeof hook !== 'function') return;
  try {
    const result = hook.apply(m, args);
    if (result && typeof (result as Promise<unknown>).catch === 'function') {
      (result as Promise<unknown>).catch((err) => {
        console.warn(`[MobileChat] ${name} failed`, err);
      });
    }
  } catch (err) {
    console.warn(`[MobileChat] ${name} failed`, err);
  }
}

export function handleMainMessage(data: any): void {
  if (!data || typeof data !== 'object') return;
  if (data.t === 'lifecycle') {
    if (data.state === 'foreground' || data.state === 'background') {
      callManagerHook('notifyAppLifecycle', data.state);
    }
    return;
  }
  if (data.t === 'network-regained') {
    callManagerHook('notifyNetworkRegained');
    return;
  }
  if (data.t === 'relay-profile') {
    // 'full' (charging on an unmetered network): relay group digests and
    // notices along interest routes like a desktop does. The manager starts
    // as a leaf; the main thread re-sends the profile after every boot.
    // 'metered' (mobile data): hand out little of what others can get
    // elsewhere.
    if (['full', 'leaf', 'metered'].includes(data.profile)) {
      callManagerHook('setRelayGroupControl', data.profile === 'full');
      callManagerHook('setMeteredNetwork', data.profile === 'metered');
    }
    return;
  }
  if (data.t === 'rpc') {
    const { id, method, args } = data;
    void (async () => {
      // Copy diagnostics: time per method, and the part that blocks the worker.
      const startedAt = performance.now();
      let syncMs = 0;
      let ok = false;
      try {
        const handler = handlers[method];
        if (!handler)
          throw new Error(`Unknown reticulumChat method: ${method}`);
        const pending = handler(...(Array.isArray(args) ? args : []));
        syncMs = performance.now() - startedAt;
        const value = await pending;
        post({ t: 'rpcres', id, ok: true, value });
        ok = true;
      } catch (err) {
        post({
          t: 'rpcres',
          id,
          ok: false,
          error: err instanceof Error ? err.message : String(err),
        });
      } finally {
        try {
          noteEngineRpc(
            String(method),
            syncMs || performance.now() - startedAt,
            performance.now() - startedAt,
            ok
          );
        } catch {
          /* diagnostics only */
        }
      }
    })();
    return;
  }
  if (data.t === 'cmdres' || data.t === 'signres') {
    const pending = pendingOut.get(data.id);
    if (pending) {
      pendingOut.delete(data.id);
      nativeRequests.replied(pending.label, pending.startedAt);
      if (data.t === 'cmdres') pending.resolve(data.frame);
      else if (data.t === 'signres' && data.error && !data.result) {
        pending.reject(new Error(String(data.error)));
      } else {
        pending.resolve(data.result);
      }
    } else {
      nativeRequests.unknownReply(`m-${data.id}`);
      if (data.t === 'cmdres') settleLateReply(`m-${data.id}`, data.frame);
    }
    return;
  }
  if (data.t === 'nativefsres') {
    const pending = pendingOut.get(data.id);
    if (pending) {
      pendingOut.delete(data.id);
      nativeRequests.replied(pending.label, pending.startedAt);
      if (data.error) pending.reject(new Error(String(data.error)));
      else pending.resolve(data.result ?? {});
    } else {
      nativeRequests.unknownReply(`m-${data.id}`);
    }
    return;
  }
  if (data.t === 'pyevent') {
    handlePythonEvent(String(data.event || ''), data.payload);
    return;
  }
  if (data.t === 'bridge-socket') {
    if (
      typeof data.stagingDir === 'string' &&
      data.stagingDir.startsWith('/')
    ) {
      stagingNativeDir = data.stagingDir;
    }
    if (typeof data.url === 'string' && typeof data.token === 'string') {
      setBridgeSocketInfo({ url: data.url, token: data.token });
    }
    return;
  }
  if (data.t === 'presence-state') {
    presencePeers = Array.isArray(data.peers) ? data.peers : [];
    presenceLeases = Array.isArray(data.leases) ? data.leases : [];
    // `data.healthy` is not used for the engine: it counts saved endpoints,
    // so it is true before any link exists (see isOverlayUsable). Recovery
    // runs on the bridge's `overlay-availability` instead.
    if (isOverlayUsable()) introduceNewOwnDevicePeers();
    // Leases are what make an own device pinnable and pullable; the engine
    // throttles the resulting reconcile/catch-up itself.
    try {
      (
        getReticulumChatManager() as
          | { notifyOwnDeviceLeasesChanged?: () => void }
          | undefined
      )?.notifyOwnDeviceLeasesChanged?.();
    } catch (err) {
      console.warn('[MobileChat] own device lease refresh failed', err);
    }
    return;
  }
  if (data.t === 'config') {
    // Pick known fields rather than spreading, so no key from an older push
    // can linger in the worker.
    config = toWorkerNodeConfig(data.config, config);
    releaseValidatorConfigHold();
    return;
  }
  if (data.t === 'local-identity') {
    bridge?.setLocalIdentity(
      data.destinationHash,
      data.identityPublicKeyBase64
    );
    const appliedHash = bridge?.getLocalDestinationHash() ?? '';
    console.log(
      `[MobileChat] local_identity_applied hash=${appliedHash || 'none'} identityKey=${Boolean(data.identityPublicKeyBase64)}`
    );
    if (appliedHash) {
      post({
        t: 'identity-ack',
        destinationHash: appliedHash,
        identityPublicKeyBase64:
          typeof data.identityPublicKeyBase64 === 'string'
            ? data.identityPublicKeyBase64
            : null,
      });
    }
    return;
  }
  if (data.t === 'stop') {
    // The stopping engine's keys go with it; a new one waits for an account.
    e2eKeysAccountGeneration = null;
    closeBridgeSocket();
    // Frames still queued were for the engine that is stopping now.
    socketEvents.clear();
    try {
      stopReticulumChatManager();
      resourceStore?.close?.();
    } catch (err) {
      console.warn('[MobileChat] stop failed', err);
    }
    bridge?.markStopped();
    return;
  }
}

/** A Python bridge event, whether relayed by the main thread or received directly. */
function handlePythonEvent(event: string, payload: unknown): void {
  countBridge(bridgeEventCounts, bridgeTrafficKey(event, payload));
  if (event === 'ready') {
    bridge?.markReady((payload ?? {}) as Record<string, unknown>);
    const readyHash = bridge?.getLocalDestinationHash() ?? '';
    if (readyHash) {
      const ready = (payload ?? {}) as Record<string, unknown>;
      post({
        t: 'identity-ack',
        destinationHash: readyHash,
        identityPublicKeyBase64:
          typeof ready.identityPublicKeyBase64 === 'string'
            ? ready.identityPublicKeyBase64
            : null,
      });
    }
    return;
  }
  if (PY_DIAGNOSTIC_EVENTS.has(event)) {
    // Python's stall watchdog. One compact line goes through the engine
    // logger, so it reaches the log ring and Copy diagnostics (logcat is
    // muted on some vendor builds).
    const detail = (payload ?? {}) as Record<string, unknown>;
    const stacks = detail.stacks;
    if (event === 'bridge_thread_population') {
      // Copy diagnostics keeps the top frames of the CPU samples only.
      lastPythonCpuStacks =
        pythonCpuStacksFromPayload(payload, Date.now()) ?? lastPythonCpuStacks;
    }
    logWarn(
      `[MobileChat] ${event} ${summarizeBridgeDiagnosticEvent(event, payload)}`
    );
    // Stacks for remote devtools only (logcat already has them from Python);
    // stall dumps only, at most 6.
    if (
      event === 'bridge_stall_diagnostic' &&
      stacks &&
      typeof stacks === 'object'
    ) {
      for (const [thread, stack] of Object.entries(
        stacks as Record<string, string>
      ).slice(0, 6)) {
        console.warn(`[MobileChat] ${event} thread=${thread}\n${stack}`);
      }
    }
    return;
  }
  bridge?.dispatchPythonEvent(event, payload);
}

const bridgeTaskLabelPartIsWord = (part: string): boolean =>
  part.length > 0 &&
  part.length <= 40 &&
  !(part.length >= 6 && /^[0-9a-f]+$/i.test(part)) &&
  /^[a-z][a-z_-]*$/.test(part);

/**
 * A lane task name without the ids some names carry (peer prefixes, envelope
 * ids, route keys): the kind, plus the second part only when it is a plain
 * word. Same rule as `_task_label` in qortal_presence_host.py.
 */
function bridgeTaskLabel(name: unknown): string {
  const parts = String(name ?? '').split(':');
  let head = parts[0].slice(0, 32);
  if (
    !head
      .replace(/_/g, '-')
      .split('-')
      .every(
        (word) => bridgeTaskLabelPartIsWord(word) || /^\d{1,3}$/.test(word)
      )
  ) {
    head = 'task';
  }
  if (parts.length > 1 && bridgeTaskLabelPartIsWord(parts[1])) {
    return `${head}:${parts[1]}`.slice(0, 48);
  }
  return head;
}

/**
 * Python's str(exc) from the RNS executor loop: keep the wording, drop the
 * values it can carry (bytes reprs of destination hashes, quoted keys and
 * text, long hex or numbers, addresses).
 */
function scrubBridgeErrorText(text: unknown): string {
  return redactDiagnosticText(String(text ?? ''))
    .replace(/\s+/g, ' ')
    .replace(/\bb(["'])(?:\\.|(?!\1)[^\\])*\1/g, '<bytes>')
    .replace(/(?:\\x[0-9a-f]{2})+/gi, '<bytes>')
    .replace(/"[^"]*"/g, '"…"')
    .replace(/'([^']*)'/g, (match, inner: string) =>
      /^[A-Za-z_]{1,24}$/.test(inner) ? match : "'…'"
    )
    .replace(/\bQ[1-9A-HJ-NP-Za-km-z]{25,40}\b/g, '<address>')
    .replace(/\b\d{5,}\b/g, '<n>')
    .replace(/\b(?:0x)?[0-9a-f]{8,}\b/gi, '<hex>')
    .trim()
    .slice(0, 160);
}

/** The last bridge_thread_population window that had CPU stack samples. */
let lastPythonCpuStacks: PythonCpuStacks | null = null;
const PYTHON_CPU_STACK_FRAMES = 4;
const PYTHON_CPU_STACK_SAMPLES = 12;
const PYTHON_STACK_FRAME_RE = /File "([^"]*)", line (\d+), in ([^\s]+)/g;

/**
 * The `#cpu<n>` stack samples of a bridge_thread_population event as
 * `function (file.py:line)` frames, innermost first: file base names and
 * function names only, never paths, code text or values. Null when the event
 * has no CPU samples.
 */
export function pythonCpuStacksFromPayload(
  payload: unknown,
  at: number
): PythonCpuStacks | null {
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<
    string,
    unknown
  >;
  const stacks =
    p.stacks && typeof p.stacks === 'object'
      ? (p.stacks as Record<string, unknown>)
      : {};
  const samples: PythonCpuStacks['samples'] = [];
  for (const [key, text] of Object.entries(stacks)) {
    const cpu = /^(.*)#cpu\d+$/.exec(key);
    if (!cpu || typeof text !== 'string') continue;
    const frames: string[] = [];
    for (const match of text.matchAll(PYTHON_STACK_FRAME_RE)) {
      const file = (match[1].split(/[\\/]/).pop() ?? '').replace(
        /[^\w.-]/g,
        '_'
      );
      const fn = match[3].replace(/[^\w<>.]/g, '_').slice(0, 48);
      frames.push(`${fn} (${file.slice(0, 48)}:${match[2]})`);
    }
    if (!frames.length) continue;
    samples.push({
      group: cpu[1].replace(/[^\w ()_.-]/g, '_').slice(0, 48),
      frames: frames.reverse().slice(0, PYTHON_CPU_STACK_FRAMES),
    });
    if (samples.length >= PYTHON_CPU_STACK_SAMPLES) break;
  }
  if (!samples.length) return null;
  const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
  return {
    at,
    totalCpuTicks: Math.max(0, Math.round(Number(p.totalCpuTicks) || 0)),
    cpuTicksByGroup: list(p.cpuTicksByGroup)
      .slice(0, 5)
      .map((g) => {
        const entry = (g && typeof g === 'object' ? g : {}) as Record<
          string,
          unknown
        >;
        return {
          name: String(entry.name ?? '')
            .replace(/[^\w ()_.-]/g, '_')
            .slice(0, 48),
          ticks: Math.max(0, Math.round(Number(entry.ticks) || 0)),
        };
      }),
    samples,
  };
}

/** One compact line per watchdog event: lanes, queues and CPU tops, never stacks or tracebacks. */
export function summarizeBridgeDiagnosticEvent(
  event: string,
  payload: unknown
): string {
  const p = (payload && typeof payload === 'object' ? payload : {}) as Record<
    string,
    any
  >;
  const int = (v: unknown) =>
    Number.isFinite(Number(v)) ? Math.round(Number(v)) : 0;
  const list = (v: unknown): any[] => (Array.isArray(v) ? v : []);
  if (event === 'bridge_stall_diagnostic') {
    const stuck =
      list(p.stuckLanes)
        .slice(0, 6)
        .map(
          (l: any) =>
            `${String(l?.lane ?? '')}:${bridgeTaskLabel(l?.task)}:${
              Number(l?.seconds) || 0
            }s:q${int(l?.queueDepth)}`
        )
        .join(',') || 'none';
    return `executor_stalled=${p.executorStalled === true} executor_idle_s=${
      Number(p.executorIdleSeconds) || 0
    } cmd_q=${int(p.cmdQueueDepth)}/${int(p.cmdQueueMax)} threads=${int(
      p.threadCount
    )} stuck=${stuck}`;
  }
  if (event === 'bridge_executor_recovered') {
    return `error=${scrubBridgeErrorText(p.error)}`;
  }
  const cpuTop = list(p.cpuTicksByGroup)
    .slice(0, 5)
    .map((g: any) => `${String(g?.name ?? '')}:${int(g?.ticks)}`)
    .join(',');
  const groupsTop = list(p.groups)
    .slice(0, 5)
    .map((g: any) => `${String(g?.name ?? '')}:${int(g?.count)}`)
    .join(',');
  return `threads=${int(p.threadCount)} cpu_total=${int(
    p.totalCpuTicks
  )} cpu_top=${cpuTop} groups_top=${groupsTop}`;
}
