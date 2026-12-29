import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from '@testing-library/react';
import { createStore, Provider } from 'jotai';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Status = {
  online: boolean;
  interfaces: number;
  rxBytes: number;
  links?: number;
  peersHeard?: number;
  hubs?: { name: string; state: string; peersHeard?: number }[];
};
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

const showBadge = async (online: string[], language = 'en') => {
  vi.resetModules();
  const { default: i18n, ensureLanguageLoaded } =
    await import('../../i18n/i18n');
  await ensureLanguageLoaded(language);
  await i18n.changeLanguage(language);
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

  it('looks for people until the first link, in the language of the app', async () => {
    const alone = { online: true, interfaces: 1, rxBytes: 400, links: 0 };
    native.status = alone;
    const badge = await showBadge([OWN]);
    expect(badge.text()).toBe('Looking for people…');
    expect(screen.getByRole('button').getAttribute('aria-label')).toBe(
      'Reticulum: Looking for people…'
    );
    await badge.native({ ...alone, links: 1 });
    expect(badge.text()).toBe('1online');

    cleanup();
    const german = await showBadge([OWN], 'de');
    await german.native(alone);
    expect(german.text()).toBe('Suche nach Leuten…');
  });

  it('lists each hub with what it does, and how many were heard', async () => {
    native.status = {
      online: true,
      interfaces: 1,
      rxBytes: 400,
      links: 0,
      peersHeard: 5,
      hubs: [
        { name: 'Community Hub', state: 'turned away' },
        { name: 'found hub 1a2b3c', state: 'online', peersHeard: 5 },
        { name: 'Third Hub', state: 'offline', peersHeard: 0 },
      ],
    };
    await showBadge([OWN]);
    await act(async () => {
      fireEvent.keyDown(screen.getByRole('button'), { key: 'Enter' });
    });
    expect(
      screen.getAllByRole('listitem').map((row) => row.textContent)
    ).toEqual([
      'Community Hub: turns Your internet address away, for up to 12 hours',
      'Found hub 1a2b3c: connected · people heard: 5',
      'Third Hub: not reachable',
    ]);
    expect(screen.getByText('People heard').parentElement?.textContent).toBe(
      'People heard5'
    );
    expect(screen.getByText(/^Nobody has answered yet/)).toBeTruthy();
  });

  it('shows no empty lines over a native part that does not say', async () => {
    native.status = { online: true, interfaces: 1, rxBytes: 400 };
    const badge = await showBadge([OWN]);
    expect(badge.text()).toBe('1online');
    await act(async () => {
      fireEvent.click(screen.getByRole('button'));
    });
    expect(screen.queryAllByRole('listitem')).toEqual([]);
    expect(screen.queryByText('People heard')).toBeNull();
  });
});
