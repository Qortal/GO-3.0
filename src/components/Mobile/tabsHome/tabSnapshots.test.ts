import { describe, expect, it, vi } from 'vitest';
import { createStore } from 'jotai';
import {
  captureTabSnapshot,
  clearTabSnapshots,
  frameIsUncovered,
  pruneTabSnapshots,
  tabSnapshotsAtom,
  visiblePart,
} from './tabSnapshots';

const capture = vi.hoisted(() => vi.fn());
vi.mock('@capacitor/core', async (original) => ({
  ...(await original<typeof import('@capacitor/core')>()),
  registerPlugin: () => ({ capture }),
}));
vi.mock('../../../utils/androidApp', async (original) => ({
  ...(await original<typeof import('../../../utils/androidApp')>()),
  isAndroidApp: () => true,
}));

describe('visiblePart', () => {
  it('clips the frame to the screen', () => {
    expect(
      visiblePart(
        { left: -10, top: 52, right: 400, bottom: 900 },
        { width: 390, height: 844 }
      )
    ).toEqual({ x: 0, y: 52, width: 390, height: 792 });
  });

  it('gives nothing for a frame that is off screen', () => {
    expect(
      visiblePart(
        { left: -800, top: 0, right: -410, bottom: 800 },
        { width: 390, height: 844 }
      )
    ).toBeNull();
  });
});

describe('frameIsUncovered', () => {
  const area = { x: 0, y: 0, width: 100, height: 100 };

  it('is true when every sample point hits the frame', () => {
    const frame = document.createElement('iframe');
    expect(frameIsUncovered(frame, area, () => frame)).toBe(true);
  });

  it('is false when something sits over part of it', () => {
    const frame = document.createElement('iframe');
    const dialog = document.createElement('div');
    expect(
      frameIsUncovered(frame, area, (x, y) =>
        x > 60 && y > 60 ? dialog : frame
      )
    ).toBe(false);
  });
});

describe('pruneTabSnapshots / clearTabSnapshots', () => {
  it('drops the pictures of closed tabs and frees them', () => {
    const revoke = vi.fn();
    const original = URL.revokeObjectURL;
    URL.revokeObjectURL = revoke;
    try {
      const store = createStore();
      store.set(tabSnapshotsAtom, {
        a: { url: 'blob:a', at: 1 },
        b: { url: 'blob:b', at: 2 },
      });
      pruneTabSnapshots(['b'], store);
      expect(Object.keys(store.get(tabSnapshotsAtom))).toEqual(['b']);
      expect(revoke).toHaveBeenCalledWith('blob:a');

      clearTabSnapshots(store);
      expect(store.get(tabSnapshotsAtom)).toEqual({});
      expect(revoke).toHaveBeenCalledWith('blob:b');
    } finally {
      URL.revokeObjectURL = original;
    }
  });
});

describe('captureTabSnapshot', () => {
  it('takes no picture of an app that has drawn nothing yet', async () => {
    const frame = document.createElement('iframe');
    frame.id = 'browser-iframe-t1';
    frame.getBoundingClientRect = () => new DOMRect(0, 0, 300, 400);
    document.body.append(frame);
    const hitTest = document.elementFromPoint;
    document.elementFromPoint = () => frame;
    const createObjectURL = URL.createObjectURL;
    URL.createObjectURL = () => 'blob:t1';
    try {
      const store = createStore();
      capture.mockResolvedValueOnce({ blank: true });
      expect(await captureTabSnapshot('t1', store)).toBe(false);
      expect(store.get(tabSnapshotsAtom)).toEqual({});

      capture.mockResolvedValueOnce({ base64: 'AAAA', width: 1, height: 1 });
      expect(await captureTabSnapshot('t1', store)).toBe(true);
      capture.mockResolvedValueOnce({ blank: true });
      expect(await captureTabSnapshot('t1', store)).toBe(false);
      expect(store.get(tabSnapshotsAtom)).toHaveProperty('t1.url', 'blob:t1');
    } finally {
      frame.remove();
      document.elementFromPoint = hitTest;
      URL.createObjectURL = createObjectURL;
    }
  });
});
