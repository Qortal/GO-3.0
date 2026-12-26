import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

const { appListeners, handleQortalDeepLink, launch } = vi.hoisted(() => ({
  appListeners: new Map<string, (event: unknown) => void>(),
  handleQortalDeepLink: vi.fn(),
  launch: { url: undefined as string | undefined },
}));

vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...actual,
    Capacitor: Object.create(actual.Capacitor, {
      isNativePlatform: { value: () => true },
      getPlatform: { value: () => 'android' },
    }),
  };
});
vi.mock('@capacitor/app', () => ({
  App: {
    getLaunchUrl: async () => (launch.url ? { url: launch.url } : undefined),
    getState: async () => ({ isActive: true }),
    addListener: async (name: string, listener: (e: unknown) => void) => {
      appListeners.set(name, listener);
      return { remove: async () => {} };
    },
  },
}));
vi.mock('@capacitor/splash-screen', () => ({
  SplashScreen: { hide: async () => {} },
}));
vi.mock('../utils/receivedChatFiles', () => ({
  installReceivedChatFileCleanup: vi.fn(),
}));
vi.mock('../utils/paymentLink', () => ({ handleQortalDeepLink }));

const PAY = 'qortal://pay?recipient=Alice&amount=5';
const NEXT = 'qortal://APP/Q-Tube';

/** The page as Android starts it, or loads it again. */
async function loadPage(): Promise<void> {
  vi.resetModules();
  appListeners.clear();
  const { installCapacitorBridge } = await import('./capacitorBridge');
  installCapacitorBridge();
  await vi.waitFor(() => expect(appListeners.has('appUrlOpen')).toBe(true), {
    timeout: 20_000,
  });
}

const tapLink = (url: string) => appListeners.get('appUrlOpen')?.({ url });

/** Waits for a link to open; what the page opened before it is then in too. */
const linksOpened = async (last: string) => {
  await vi.waitFor(
    () => expect(handleQortalDeepLink.mock.lastCall).toEqual([last]),
    { timeout: 20_000 }
  );
  return handleQortalDeepLink.mock.calls.map(([url]) => url);
};

describe('the link GO was started with', { timeout: 60_000 }, () => {
  // The first import is the slow one.
  beforeAll(async () => {
    await import('./capacitorBridge');
  }, 60_000);

  beforeEach(() => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    vi.spyOn(console, 'error').mockImplementation(() => {});
    window.sessionStorage.clear();
    handleQortalDeepLink.mockClear();
    launch.url = undefined;
  });

  afterEach(() => {
    vi.restoreAllMocks();
    window.sessionStorage.clear();
  });

  it('is not opened again when the page reloads', async () => {
    launch.url = PAY;
    await loadPage();
    expect(await linksOpened(PAY)).toEqual([PAY]);

    await loadPage();
    tapLink(NEXT);
    expect(await linksOpened(NEXT)).toEqual([PAY, NEXT]);
  });

  it('opens again when it is tapped again', async () => {
    launch.url = PAY;
    await loadPage();
    await linksOpened(PAY);
    await loadPage();
    tapLink(NEXT);
    await linksOpened(NEXT);
    tapLink(PAY);
    expect(await linksOpened(PAY)).toEqual([PAY, NEXT, PAY]);
  });

  it('is nothing after a start from the icon', async () => {
    await loadPage();
    tapLink(NEXT);
    expect(await linksOpened(NEXT)).toEqual([NEXT]);
  });
});
