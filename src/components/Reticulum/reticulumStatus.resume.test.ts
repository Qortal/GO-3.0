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

  it('says that it connects while the hubs are dialled again', async () => {
    vi.useFakeTimers();
    stubFrames();
    vi.resetModules();
    getStatus.mockResolvedValue({ online: false, announces: 0 });
    const { allowReticulumStart, subscribeReticulumStatus } =
      await import('./reticulumStatus');
    const phases: string[] = [];
    const off = subscribeReticulumStatus(({ phase }) => phases.push(phase));
    const phase = () => phases[phases.length - 1];
    allowReticulumStart();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(phase()).toBe('offline');

    // Android has taken the network from GO in the background.
    setHidden(true);
    await vi.advanceTimersByTimeAsync(100_000);
    phases.length = 0;
    setHidden(false);
    expect(phase()).toBe('connecting');
    runFrame();
    await vi.advanceTimersByTimeAsync(20_000);
    expect(phases).not.toContain('offline');

    // Nothing answers: it says so after a while.
    await vi.advanceTimersByTimeAsync(60_000);
    expect(phase()).toBe('offline');
    off();
  });

  it('says so too when it had not noticed that they were gone', async () => {
    vi.useFakeTimers();
    stubFrames();
    vi.resetModules();
    const online = { online: true, announces: 0, rxBytes: 5, links: 2 };
    getStatus.mockResolvedValue(online);
    const { allowReticulumStart, subscribeReticulumStatus } =
      await import('./reticulumStatus');
    const phases: string[] = [];
    const off = subscribeReticulumStatus(({ phase }) => phases.push(phase));
    allowReticulumStart();
    await vi.advanceTimersByTimeAsync(100_000);
    expect(phases[phases.length - 1]).toBe('online');

    // The page stands still soon after GO has left the screen.
    setHidden(true);
    await vi.advanceTimersByTimeAsync(30_000);
    getStatus.mockResolvedValue({ online: false, announces: 0 });
    setHidden(false);
    phases.length = 0;
    runFrame();
    await vi.advanceTimersByTimeAsync(500);
    expect(phases[phases.length - 1]).toBe('connecting');
    getStatus.mockResolvedValue(online);
    await vi.advanceTimersByTimeAsync(3_000);
    expect(phases[phases.length - 1]).toBe('online');
    expect(phases).not.toContain('offline');
    off();
  });
});
