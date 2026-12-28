import { act, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { GoClockState } from '../plugins/QortalBackground';

const clock = vi.hoisted(() => ({
  state: null as GoClockState | null,
  listeners: new Set<(stepMs: number) => void>(),
}));
vi.mock('../utils/goClock', () => ({
  getClockState: () => clock.state,
  subscribeGoClock: (listener: (stepMs: number) => void) => {
    clock.listeners.add(listener);
    return () => clock.listeners.delete(listener);
  },
}));

import '../i18n/i18n';
import { CoreSyncStatus } from './CoreSyncStatus';

const AN_HOUR = 3_600_000;
const measured = (state: Partial<GoClockState>) =>
  act(() => {
    clock.state = {
      offsetMs: 0,
      measuredOffsetMs: 0,
      confirmed: false,
      autoTime: false,
      rev: 1,
      ...state,
    };
    clock.listeners.forEach((listener) => listener(0));
  });

describe('CoreSyncStatus, the phone clock', () => {
  beforeEach(() => {
    clock.state = null;
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => ({ json: async () => ({}) }))
    );
  });
  afterEach(() => vi.unstubAllGlobals());

  it('shows only while it is off, with what GO does about it', async () => {
    render(<CoreSyncStatus useExternalTooltip compact />);
    await act(async () => {});
    const row = () => screen.queryByText('Phone clock');
    expect(row()).toBeNull();

    measured({ measuredOffsetMs: 2_000 });
    expect(row()).toBeNull();

    measured({ measuredOffsetMs: AN_HOUR });
    expect(row()).toBeVisible();
    expect(
      screen.getByText('60 min ahead — turn on automatic time')
    ).toBeVisible();

    measured({ measuredOffsetMs: AN_HOUR, offsetMs: AN_HOUR, confirmed: true });
    expect(screen.getByText('60 min ahead, corrected')).toBeVisible();

    // The person set the clock right.
    measured({ autoTime: true });
    expect(row()).toBeNull();
  });
});
