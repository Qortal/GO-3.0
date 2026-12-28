import { beforeEach, describe, expect, it, vi } from 'vitest';

// The Android app: every alert goes to native code, which hands its target
// back when it is tapped.
const { showAlertNotification } = vi.hoisted(() => ({
  showAlertNotification: vi.fn(async () => ({ success: true })),
}));
vi.mock('../plugins/QortalBackground', () => ({
  QortalBackground: { showAlertNotification },
}));
vi.mock('@capacitor/core', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@capacitor/core')>();
  return {
    ...actual,
    Capacitor: Object.create(actual.Capacitor, {
      isNativePlatform: { value: () => true },
    }),
  };
});
vi.mock('../utils/platform', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../utils/platform')>()),
  isCapacitor: () => true,
}));
vi.mock('@capacitor/local-notifications', () => ({
  LocalNotifications: {
    createChannel: vi.fn(async () => undefined),
    checkPermissions: vi.fn(async () => ({ display: 'granted' })),
  },
}));
vi.mock('../utils/chromeStorage', () => ({
  getData: vi.fn(async (key: string) =>
    key === 'walletInfo' ? { address0: 'Qme' } : null
  ),
  storeData: vi.fn(async () => undefined),
  removeKeysAndLogout: vi.fn(async () => undefined),
}));
vi.mock('../qortal/qortal-requests.ts', () => ({
  getNotificationOsPushDisabled: vi.fn(() => false),
}));
vi.mock('../qortal/qortal-requests', () => ({
  getNotificationOsPushDisabled: vi.fn(() => false),
}));
vi.mock('./background-cases', () => ({}));
vi.mock('../chatComputePow.worker.js?worker', () => ({
  default: class {
    postMessage() {}
  },
}));

/** What native code is told to open for the alert just shown. */
const shownTarget = async () => {
  await vi.waitFor(() => expect(showAlertNotification).toHaveBeenCalled(), {
    timeout: 4_000,
  });
  const [[shown]] = showAlertNotification.mock.calls as unknown as [
    [{ target?: string }],
  ];
  return shown.target === undefined ? undefined : JSON.parse(shown.target);
};

describe('what a tap on an Android alert opens', () => {
  let fire: typeof import('./background').fireOsNotificationPayment;

  beforeEach(async () => {
    showAlertNotification.mockClear();
    ({ fireOsNotificationPayment: fire } =
      await vi.importActual<typeof import('./background')>('./background'));
  }, 60_000);

  it('is the channel and message of a group alert, in its account', async () => {
    const mention = {
      channelId: 'dev',
      eventId: 'event-1',
      qChatMention: true,
      from: 5,
    };
    await fire({}, 'Five', 'Hi', undefined, null, mention, {
      alertKey: 'reticulum-mention:5',
      fromAddress: '5',
      notificationType: 'group',
    });
    expect(await shownTarget()).toEqual({ ...mention, account: 'Qme' });
  });

  it("is the link of a Q-App's alert", async () => {
    await fire({}, 'Q-Tube', 'New', undefined, 'qortal://APP/Q-Tube/video/abc');
    expect(await shownTarget()).toEqual({
      link: 'qortal://APP/Q-Tube/video/abc',
      account: 'Qme',
    });
  });

  it("is nothing, not the wallet, for a Q-App's alert without a link", async () => {
    await fire({}, 'Q-Tube', 'New', undefined, undefined);
    expect(await shownTarget()).toBeUndefined();
  });
});
