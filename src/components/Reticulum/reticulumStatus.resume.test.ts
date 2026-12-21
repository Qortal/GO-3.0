import { afterEach, describe, expect, it, vi } from 'vitest';

const { getStatus, start } = vi.hoisted(() => {
  const status = { online: true, announces: 0 };
  return {
    getStatus: vi.fn(async () => status),
    start: vi.fn(async () => status),
  };
});

vi.mock('../../plugins/Reticulum', () => ({
  Reticulum: {
    addListener: vi.fn(async () => ({ remove: async () => {} })),
    start,
    getStatus,
  },
}));
vi.mock('../../plugins/QortalBackground', () => ({ QortalBackground: {} }));
vi.mock('../../bridge/capacitorBridge', () => ({
  onMobileReticulumStatus: () => () => {},
}));
vi.mock('../../utils/platform', () => ({ isCapacitor: () => false }));

let frames: FrameRequestCallback[] = [];
const runFrame = () => {
  const pending = frames;
  frames = [];
  for (const callback of pending) callback(0);
};

const setHidden = (hidden: boolean) => {
  Object.defineProperty(document, 'hidden', {
    configurable: true,
    get: () => hidden,
  });
  document.dispatchEvent(new Event('visibilitychange'));
};

describe('reticulum status on coming back', () => {
  const stubFrames = () => {
    frames = [];
    vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
      frames.push(callback);
      return frames.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => {});
  };

  afterEach(() => {
    delete (document as { hidden?: boolean }).hidden;
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  it('polls after the first frame back, once, and not if GO left again', async () => {
    const { allowReticulumStart, subscribeReticulumStatus } =
      await import('./reticulumStatus');
    const off = subscribeReticulumStatus(() => {});
    allowReticulumStart();
    // Let the start sequence register its visibility listener.
    await vi.waitFor(() => expect(start).toHaveBeenCalledTimes(1));
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(getStatus).not.toHaveBeenCalled();
    // Fake timers fake requestAnimationFrame too: stub frames after them.
    vi.useFakeTimers();
    stubFrames();

    setHidden(false);
    expect(getStatus).not.toHaveBeenCalled();
    runFrame();
    expect(getStatus).not.toHaveBeenCalled();
    vi.advanceTimersByTime(0);
    expect(getStatus).toHaveBeenCalledTimes(1);

    // Back and off again before the frame: no poll for that resume.
    setHidden(false);
    setHidden(true);
    runFrame();
    vi.advanceTimersByTime(1_000);
    expect(getStatus).toHaveBeenCalledTimes(1);
    off();
  });
});
