import { afterEach, expect, it, vi } from 'vitest';

const { getStatus, start } = vi.hoisted(() => {
  const status = { online: false, announces: 0 };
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

afterEach(() => {
  vi.useRealTimers();
});

it('says offline after 30 seconds although the clock was set back an hour', async () => {
  vi.useFakeTimers();
  const { allowReticulumStart, subscribeReticulumStatus } =
    await import('./reticulumStatus');
  let phase = '';
  const off = subscribeReticulumStatus((status) => {
    phase = status.phase;
  });
  allowReticulumStart();
  await vi.advanceTimersByTimeAsync(5_000);
  expect(phase).toBe('connecting');
  vi.setSystemTime(Date.now() - 3_600_000);
  await vi.advanceTimersByTimeAsync(50_000);
  expect(phase).toBe('offline');
  off();
});
