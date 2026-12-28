import { act, cleanup, render, screen } from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Status = { online: boolean; interfaces: number; rxBytes: number };
const native = vi.hoisted(() => ({
  status: { online: true, interfaces: 1, rxBytes: 0 } as Status,
  onStatus: null as null | ((status: unknown) => void),
}));
const full = () => ({
  started: true,
  networkName: 'qortal-hub',
  ifacSize: 16,
  announces: 0,
  txBytes: 80_000,
  ...native.status,
});

vi.mock('../../plugins/Reticulum', () => ({
  Reticulum: {
    addListener: vi.fn(async (name: string, cb: (s: unknown) => void) => {
      if (name === 'status') native.onStatus = cb;
      return { remove: async () => {} };
    }),
    start: vi.fn(async () => full()),
    getStatus: vi.fn(async () => full()),
  },
}));
vi.mock('../../bridge/capacitorBridge', () => ({
  onMobileReticulumStatus: () => () => {},
}));
vi.mock('./reticulumDiagnostics', () => ({}));
vi.mock('../../utils/mobileFileSave', () => ({}));

const OWN = 'QOwnAccount';

const showBadge = async (online: string[]) => {
  vi.resetModules();
  const { onlineAddressesAtom } = await import('../../atoms/presence');
  const status = await import('./reticulumStatus');
  const { default: ReticulumTopBadge } = await import('./ReticulumTopBadge');
  const store = createStore();
  store.set(onlineAddressesAtom, new Set(online));
  const { container } = render(
    <Provider store={store}>
      <ReticulumTopBadge />
    </Provider>
  );
  await act(async () => {
    status.allowReticulumStart();
    await new Promise((done) => setTimeout(done, 10));
  });
  return {
    text: () => container.textContent,
    native: (next: Status) =>
      act(async () => {
        native.status = next;
        native.onStatus?.(full());
      }),
    online: (addresses: string[]) =>
      act(async () => store.set(onlineAddressesAtom, new Set(addresses))),
  };
};

beforeEach(() => {
  native.status = { online: true, interfaces: 1, rxBytes: 0 };
});
afterEach(cleanup);

describe('ReticulumTopBadge', () => {
  it('does not say "1 online" over a hub that has sent nothing', async () => {
    const badge = await showBadge([OWN]);
    expect(badge.text()).toBe('connecting');
    // The host stopped counting the silent hub.
    await badge.native({ online: false, interfaces: 0, rxBytes: 0 });
    expect(badge.text()).toBe('connecting');
    expect(screen.queryByText('1')).toBeNull();
  });

  it('counts from the first byte on, as on a phone that works', async () => {
    const badge = await showBadge([OWN]);
    await badge.native({ online: true, interfaces: 2, rxBytes: 400 });
    expect(badge.text()).toBe('1online');
    await badge.online([OWN, 'QA', 'QB']);
    expect(badge.text()).toBe('3online');
  });

  it('drops the number when the hubs go and only the own account is left', async () => {
    const badge = await showBadge([OWN, 'QA']);
    await badge.native({ online: true, interfaces: 1, rxBytes: 400 });
    expect(badge.text()).toBe('2online');
    await badge.native({ online: false, interfaces: 0, rxBytes: 400 });
    await badge.online([OWN]);
    expect(badge.text()).toBe('connecting');
  });
});
