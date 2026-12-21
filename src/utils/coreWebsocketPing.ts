/**
 * How long a Core node lets a WebSocket stay silent before it closes it
 * (close 1001 "Connection Idle Timeout"; 30 s on the public node
 * ext-node.qortal.link).
 */
export const CORE_WEBSOCKET_IDLE_CLOSE_MS = 30_000;

/**
 * Core node WebSocket keepalive: the next ping goes out this long after the
 * last pong, so a socket with nothing to say is never silent long enough for
 * the node to close it.
 *
 * A closed socket reopens 10 s later and starts over: the active-chats socket
 * sends the whole group list again, the notifications socket asks for its
 * history, and GO redraws for both. With a 45 s ping while hidden, that
 * happened every 40 s for as long as GO sat in the background. Hidden, the
 * ping now comes after 25 s, which still leaves room for a late timer; on
 * screen after 20 s as before.
 */
export function coreWebsocketPingMs(): number {
  return typeof document !== 'undefined' && document.hidden ? 25_000 : 20_000;
}
