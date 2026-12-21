import { afterEach, describe, expect, it } from 'vitest';
import {
  CORE_WEBSOCKET_IDLE_CLOSE_MS,
  coreWebsocketPingMs,
} from './coreWebsocketPing';

const setHidden = (hidden: boolean) =>
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });

describe('coreWebsocketPingMs', () => {
  afterEach(() => {
    delete (document as { hidden?: boolean }).hidden;
  });

  it('pings every 20 s while GO is on screen', () => {
    setHidden(false);
    expect(coreWebsocketPingMs()).toBe(20_000);
  });

  it('pings a hidden socket before the node closes it as idle', () => {
    setHidden(true);
    // At least 5 s before the node's 30 s idle close, for a late timer.
    expect(coreWebsocketPingMs()).toBeLessThanOrEqual(
      CORE_WEBSOCKET_IDLE_CLOSE_MS - 5_000
    );
    // Still fewer wakes than on screen.
    expect(coreWebsocketPingMs()).toBeGreaterThanOrEqual(20_000);
  });
});
