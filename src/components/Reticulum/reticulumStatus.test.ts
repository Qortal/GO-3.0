import { describe, expect, it } from 'vitest';
import {
  reticulumDisplayLabel,
  reticulumDisplayPhase,
} from './reticulumStatus';

describe('reticulumDisplayPhase', () => {
  it('shows connecting when transport is up but no peers', () => {
    expect(reticulumDisplayPhase('online', 0, true)).toBe('connecting');
    expect(
      reticulumDisplayLabel(reticulumDisplayPhase('online', 0, true))
    ).toBe('connecting');
  });

  it('shows online only after peers are reached', () => {
    expect(reticulumDisplayPhase('online', 3, true)).toBe('online');
    expect(
      reticulumDisplayLabel(reticulumDisplayPhase('online', 3, true))
    ).toBe('online');
  });

  it('shows offline when the phone has no network', () => {
    expect(reticulumDisplayPhase('online', 5, false)).toBe('offline');
    expect(reticulumDisplayPhase('connecting', 0, false)).toBe('offline');
    expect(
      reticulumDisplayLabel(reticulumDisplayPhase('online', 5, false))
    ).toBe('offline');
  });

  it('shows online when peers are live even if transport reports offline', () => {
    expect(reticulumDisplayPhase('offline', 4, true)).toBe('online');
  });

  it('does not take its own account for a peer while no hub is up', () => {
    expect(reticulumDisplayPhase('offline', 1, true)).toBe('offline');
    expect(reticulumDisplayPhase('connecting', 1, true)).toBe('connecting');
    expect(reticulumDisplayPhase('online', 1, true)).toBe('online');
  });

  it('looks for people while a hub is up and nobody is there', () => {
    expect(reticulumDisplayPhase('online', 1, true, 0)).toBe('looking');
    expect(reticulumDisplayPhase('online', 0, true, 0)).toBe('looking');
    expect(reticulumDisplayLabel('looking')).toBe('looking for people');
    // From the first link on, or with somebody seen, it is over.
    expect(reticulumDisplayPhase('online', 1, true, 1)).toBe('online');
    expect(reticulumDisplayPhase('online', 2, true, 0)).toBe('online');
    // Without a hub there is nothing to look with.
    expect(reticulumDisplayPhase('connecting', 1, true, 0)).toBe('connecting');
    expect(reticulumDisplayPhase('online', 1, false, 0)).toBe('offline');
    expect(reticulumDisplayPhase('error', 1, true, 0)).toBe('error');
  });
});

describe('chat engine readiness in the badge store', () => {
  it('ignores a stale replay and keeps the newer live state', async () => {
    const {
      applyChatEngineReadiness,
      subscribeReticulumStatus,
      chatEngineLabel,
    } = await import('./reticulumStatus');
    const seen: Array<string | null> = [];
    const off = subscribeReticulumStatus((s) => seen.push(s.chatEngineState));
    applyChatEngineReadiness({ state: 'starting', revision: 5, since: 1000 });
    applyChatEngineReadiness({ state: 'ready', revision: 6, since: 2000 });
    // A replay that was answered before the `ready` transition arrives late.
    applyChatEngineReadiness({ state: 'starting', revision: 5, since: 1000 });
    off();
    expect(seen[seen.length - 1]).toBe('ready');
    expect(
      chatEngineLabel({ chatEngineState: 'ready', chatEngineSince: 2000 }, 9000)
    ).toBe('ready');
  });

  it('counts up while starting and stays plain for the first seconds', async () => {
    const { chatEngineLabel } = await import('./reticulumStatus');
    const since = 10_000;
    expect(
      chatEngineLabel(
        { chatEngineState: 'starting', chatEngineSince: since },
        since + 2_000
      )
    ).toBe('starting');
    expect(
      chatEngineLabel(
        { chatEngineState: 'starting', chatEngineSince: since },
        since + 47_000
      )
    ).toBe('starting · 47 s');
    expect(
      chatEngineLabel({ chatEngineState: null, chatEngineSince: null })
    ).toBe('idle');
  });
});
