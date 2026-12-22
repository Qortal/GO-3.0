import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const store = vi.hoisted(() => ({
  beginQappFetch: vi.fn(),
  cancelQappFetch: vi.fn(),
  completeQappFetch: vi.fn(),
  failQappFetch: vi.fn(),
  reportQappFetchProgress: vi.fn(),
  // Not for frame reports: a frame must not reach a save through these.
  cancelQdnSaveNotification: vi.fn(),
  failQdnSaveNotification: vi.fn(),
}));
const nodeTrouble = vi.hoisted(() => vi.fn());

vi.mock('./qdnDownloadNotifications', () => store);
vi.mock('./globalApi', () => ({
  getBaseApiReact: () => 'http://node.test',
}));
vi.mock('../publicNode/publicNodeWatch', () => ({
  reportPublicNodeTrouble: nodeTrouble,
}));

import { startQappFetchProgressListener } from './qappFetchProgress';

const report = (
  phase: string,
  extra: Record<string, unknown> = {},
  origin = 'http://node.test'
) =>
  window.dispatchEvent(
    new MessageEvent('message', {
      origin,
      data: {
        __goQdnFetch: 1,
        phase,
        id: 'k1',
        service: 'AUDIO',
        name: 'Some Publisher',
        identifier: 'song',
        loaded: 0,
        total: 6_000_000,
        ...extra,
      },
    })
  );

describe('Q-App download reports', () => {
  let stop: () => void;
  let fetchSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    Object.values(store).forEach((fn) => fn.mockReset());
    nodeTrouble.mockReset();
    fetchSpy = vi.fn();
    vi.stubGlobal('fetch', fetchSpy);
    stop = startQappFetchProgressListener();
  });

  afterEach(() => {
    stop();
    vi.unstubAllGlobals();
  });

  it('follows a download without asking the node for its file name', () => {
    report('start');
    expect(store.beginQappFetch).toHaveBeenCalledWith(
      'qapp-fetch:k1',
      'Some Publisher',
      6_000_000
    );
    expect(fetchSpy).not.toHaveBeenCalled();

    report('progress', { loaded: 3_000_000 });
    expect(store.reportQappFetchProgress).toHaveBeenCalledWith(
      'qapp-fetch:k1',
      3_000_000,
      6_000_000
    );
    report('done', { loaded: 6_000_000 });
    expect(store.completeQappFetch).toHaveBeenCalledWith('qapp-fetch:k1');
  });

  it('routes errors and cancels to the quiet download only', () => {
    report('error', { message: 'aborted' });
    expect(store.failQappFetch).toHaveBeenCalledWith('qapp-fetch:k1');
    report('cancel');
    expect(store.cancelQappFetch).toHaveBeenCalledWith('qapp-fetch:k1');
    expect(store.failQdnSaveNotification).not.toHaveBeenCalled();
    expect(store.cancelQdnSaveNotification).not.toHaveBeenCalled();
  });

  it('passes on a node that did not answer', () => {
    report('node-trouble');
    expect(nodeTrouble).toHaveBeenCalledTimes(1);
  });

  it('ignores reports from anywhere but the node', () => {
    report('start', {}, 'http://elsewhere.test');
    report('cancel', {}, 'http://elsewhere.test');
    expect(store.beginQappFetch).not.toHaveBeenCalled();
    expect(store.cancelQappFetch).not.toHaveBeenCalled();
  });
});
