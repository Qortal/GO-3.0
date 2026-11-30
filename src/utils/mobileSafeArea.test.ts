import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const native = vi.hoisted(() => ({
  platform: 'android',
  isNative: true,
  getInsets: vi.fn(),
}));

vi.mock('@capacitor/core', () => ({
  Capacitor: {
    isNativePlatform: () => native.isNative,
    getPlatform: () => native.platform,
  },
  registerPlugin: () => ({
    getInsets: (...args: unknown[]) => native.getInsets(...args),
  }),
}));

import { GO_WINDOW_METRICS_EVENT } from '../layout/goLayout';
import {
  __resetMobileSafeAreaForTests,
  initMobileSafeAreaInsets,
  windowMetricsFromInsets,
} from './mobileSafeArea';

const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

describe('mobileSafeArea', () => {
  let addSpy: ReturnType<typeof vi.spyOn>;

  beforeEach(() => {
    native.platform = 'android';
    native.isNative = true;
    native.getInsets.mockReset();
    __resetMobileSafeAreaForTests();
    delete window.__goWindowMetrics;
    addSpy = vi.spyOn(window, 'addEventListener');
  });

  afterEach(() => {
    addSpy.mockRestore();
    delete window.__goWindowMetrics;
    const style = document.documentElement.style;
    for (const side of ['top', 'bottom', 'left', 'right']) {
      style.removeProperty(`--safe-area-inset-${side}`);
    }
  });

  it('re-queries on resize but never on orientationchange', () => {
    native.getInsets.mockResolvedValue({
      top: 0,
      bottom: 0,
      left: 0,
      right: 0,
    });
    initMobileSafeAreaInsets();
    const events = addSpy.mock.calls.map((call) => call[0]);
    expect(events).toContain('resize');
    expect(events).not.toContain('orientationchange');
  });

  it('writes the CSS vars and publishes the window metrics', async () => {
    native.getInsets.mockResolvedValue({
      top: 24,
      bottom: 0,
      left: 0,
      right: 0,
      windowWidth: 825,
      windowHeight: 393,
      ime: 0,
      insetLeft: 0,
      insetRight: 48,
      smallestWidthDp: 392,
    });
    const seen: unknown[] = [];
    const onMetrics = (e: Event) => seen.push((e as CustomEvent).detail);
    window.addEventListener(GO_WINDOW_METRICS_EVENT, onMetrics);
    try {
      initMobileSafeAreaInsets();
      await flush();
    } finally {
      window.removeEventListener(GO_WINDOW_METRICS_EVENT, onMetrics);
    }
    const style = document.documentElement.style;
    expect(style.getPropertyValue('--safe-area-inset-top')).toBe('24px');
    expect(style.getPropertyValue('--safe-area-inset-right')).toBe('0px');
    const expected = {
      width: 825,
      height: 393,
      ime: 0,
      insetLeft: 0,
      insetRight: 48,
      smallestWidthDp: 392,
    };
    expect(window.__goWindowMetrics).toEqual(expected);
    expect(seen).toEqual([expected]);
  });

  it('publishes nothing when an older shell returns only the insets', async () => {
    native.getInsets.mockResolvedValue({
      top: 24,
      bottom: 16,
      left: 0,
      right: 0,
    });
    const onMetrics = vi.fn();
    window.addEventListener(GO_WINDOW_METRICS_EVENT, onMetrics);
    try {
      initMobileSafeAreaInsets();
      await flush();
    } finally {
      window.removeEventListener(GO_WINDOW_METRICS_EVENT, onMetrics);
    }
    expect(onMetrics).not.toHaveBeenCalled();
    expect(window.__goWindowMetrics).toBeUndefined();
    expect(
      document.documentElement.style.getPropertyValue(
        '--safe-area-inset-bottom'
      )
    ).toBe('16px');
  });

  describe('skips what native already wrote', () => {
    const metrics = {
      width: 411,
      height: 846,
      ime: 0,
      insetLeft: 0,
      insetRight: 0,
      smallestWidthDp: 411,
    };
    const reply = (top: number, m = metrics) => ({
      top,
      bottom: 0,
      left: 0,
      right: 0,
      windowWidth: m.width,
      windowHeight: m.height,
      ime: m.ime,
      insetLeft: m.insetLeft,
      insetRight: m.insetRight,
      smallestWidthDp: m.smallestWidthDp,
    });

    // What MainActivity's scripts leave in the page.
    function nativeWrote(top: number) {
      const style = document.documentElement.style;
      style.setProperty('--safe-area-inset-top', `${top}px`);
      style.setProperty('--safe-area-inset-bottom', '0px');
      style.setProperty('--safe-area-inset-left', '0px');
      style.setProperty('--safe-area-inset-right', '0px');
      window.__goWindowMetrics = { ...metrics };
    }

    async function run(answer: ReturnType<typeof reply>) {
      native.getInsets.mockResolvedValue(answer);
      const setProperty = vi.spyOn(
        document.documentElement.style,
        'setProperty'
      );
      const onMetrics = vi.fn();
      window.addEventListener(GO_WINDOW_METRICS_EVENT, onMetrics);
      try {
        initMobileSafeAreaInsets();
        await flush();
      } finally {
        window.removeEventListener(GO_WINDOW_METRICS_EVENT, onMetrics);
      }
      const calls = setProperty.mock.calls.map((c) => [c[0], c[1]]);
      setProperty.mockRestore();
      return { calls, onMetrics };
    }

    it('identical values: no setProperty and no go:window-metrics', async () => {
      nativeWrote(24);
      const { calls, onMetrics } = await run(reply(24));
      expect(calls).toEqual([]);
      expect(onMetrics).not.toHaveBeenCalled();
      expect(window.__goWindowMetrics).toEqual(metrics);
    });

    it('one changed value: only that one is written', async () => {
      nativeWrote(0);
      const { calls, onMetrics } = await run(reply(24));
      expect(calls).toEqual([['--safe-area-inset-top', '24px']]);
      expect(onMetrics).not.toHaveBeenCalled();
      expect(
        document.documentElement.style.getPropertyValue('--safe-area-inset-top')
      ).toBe('24px');
    });

    it('one changed metric: publishes the new metrics once', async () => {
      nativeWrote(24);
      const next = { ...metrics, height: 822 };
      const { calls, onMetrics } = await run(reply(24, next));
      expect(calls).toEqual([]);
      expect(onMetrics).toHaveBeenCalledTimes(1);
      expect(onMetrics.mock.calls[0][0].detail).toEqual(next);
      expect(window.__goWindowMetrics).toEqual(next);
    });

    it('a resize still asks native again, and writes nothing when equal', async () => {
      nativeWrote(24);
      native.getInsets.mockResolvedValue(reply(24));
      initMobileSafeAreaInsets();
      await flush();
      native.getInsets.mockClear();
      const setProperty = vi.spyOn(
        document.documentElement.style,
        'setProperty'
      );
      const onMetrics = vi.fn();
      window.addEventListener(GO_WINDOW_METRICS_EVENT, onMetrics);
      try {
        window.dispatchEvent(new Event('resize'));
        await flush();
      } finally {
        window.removeEventListener(GO_WINDOW_METRICS_EVENT, onMetrics);
      }
      // (Earlier tests' resize listeners stay on window and ask too.)
      expect(native.getInsets).toHaveBeenCalled();
      expect(setProperty).not.toHaveBeenCalled();
      expect(onMetrics).not.toHaveBeenCalled();
      setProperty.mockRestore();
    });
  });

  it('does nothing off Android', () => {
    native.platform = 'electron';
    initMobileSafeAreaInsets();
    expect(native.getInsets).not.toHaveBeenCalled();
    expect(addSpy.mock.calls.map((call) => call[0])).not.toContain('resize');
  });

  it('survives a shell without the plugin', async () => {
    native.getInsets.mockRejectedValue(new Error('not implemented'));
    initMobileSafeAreaInsets();
    await flush();
    expect(window.__goWindowMetrics).toBeUndefined();
  });

  describe('windowMetricsFromInsets', () => {
    it('needs a positive window size', () => {
      expect(windowMetricsFromInsets(null)).toBeNull();
      expect(
        windowMetricsFromInsets({ top: 0, bottom: 0, left: 0, right: 0 })
      ).toBeNull();
      expect(
        windowMetricsFromInsets({
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
          windowWidth: 0,
          windowHeight: 873,
        })
      ).toBeNull();
    });

    it('defaults missing fields to 0', () => {
      expect(
        windowMetricsFromInsets({
          top: 0,
          bottom: 0,
          left: 0,
          right: 0,
          windowWidth: 393,
          windowHeight: 873,
        })
      ).toEqual({
        width: 393,
        height: 873,
        ime: 0,
        insetLeft: 0,
        insetRight: 0,
        smallestWidthDp: 0,
      });
    });
  });
});
