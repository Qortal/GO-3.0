import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

// ── Module mocks (hoisted before any import) ────────────────────────────────
// Factories live in ./common.ts; async dynamic import is used because vi.mock()
// is hoisted before regular imports.

vi.mock('../qortal-requests', async () =>
  (await import('./common')).qortalRequestsFactory()
);
vi.mock('../../background/background', async () =>
  (await import('./common')).backgroundFactory()
);
vi.mock('../../encryption/encryption', async () =>
  (await import('./common')).encryptionFactory()
);
vi.mock('../../components/Chat/AdminSpaceInner', async () =>
  (await import('./common')).adminSpaceFactory()
);
vi.mock('../../components/Group/groupApi', async () =>
  (await import('./common')).groupApiFactory()
);
vi.mock('../../components/Group/groupDataPublishes', async () =>
  (await import('./common')).groupDataPublishesFactory()
);
vi.mock('../../components/Group/groupValidation', async () =>
  (await import('./common')).groupValidationFactory()
);
vi.mock('../../qdn/encryption/group-encryption', async () =>
  (await import('./common')).groupEncryptionFactory()
);
vi.mock('../../qdn/publish/publish', async () =>
  (await import('./common')).publishFactory()
);
vi.mock('../../transactions/TradeBotCreateRequest', async () =>
  (await import('./common')).tradeBotCreateFactory()
);
vi.mock('../../transactions/TradeBotDeleteRequest', async () =>
  (await import('./common')).tradeBotDeleteFactory()
);
vi.mock('../../transactions/signTradeBotTransaction', async () =>
  (await import('./common')).signTradeBotFactory()
);
vi.mock('../../transactions/transactions', async () =>
  (await import('./common')).transactionsFactory()
);
vi.mock('../../utils/events', async () =>
  (await import('./common')).eventsFactory()
);
vi.mock('../../utils/fileReading/index', async () =>
  (await import('./common')).fileReadingFactory()
);
vi.mock('../../utils/memeTypes', async () =>
  (await import('./common')).mimeTypesFactory()
);
vi.mock('../../utils/queue/queue', async () =>
  (await import('./common')).queueFactory()
);
vi.mock('../../utils/utils', async () =>
  (await import('./common')).utilsFactory()
);
vi.mock('short-unique-id', async () =>
  (await import('./common')).shortUidFactory()
);
vi.mock('../../utils/decode', async () =>
  (await import('./common')).decodeFactory()
);
vi.mock('i18next', async () => (await import('./common')).i18nFactory());
vi.mock('aes-js', async () => (await import('./common')).aesFactory());
vi.mock('../../encryption/Base58', async () =>
  (await import('./common')).base58Factory()
);
vi.mock('../../encryption/ed2curve', async () =>
  (await import('./common')).ed2curveFactory()
);
vi.mock('../../encryption/nacl-fast', async () =>
  (await import('./common')).naclFactory()
);
vi.mock('asmcrypto.js', async () =>
  (await import('./common')).asmcryptoFactory()
);
vi.mock('../../hooks/useQortalMessageListener', async () =>
  (await import('./common')).messageListenerFactory()
);

// ── Imports (after mocks) ────────────────────────────────────────────────────

import { openNewTab } from '../get';
import { executeEvent } from '../../utils/events';

const INVALID_LINK = 'auth:message.error.invalid_qortal_link';

describe("OPEN_NEW_TAB: a Q-App's link", () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('opens a link given as text', async () => {
    await expect(
      openNewTab({ qortalLink: 'qortal://APP/Q-Tube/video/abc' }, false)
    ).resolves.toBe(true);
    expect(executeEvent).toHaveBeenCalledWith('addTab', {
      data: {
        service: 'APP',
        name: 'Q-Tube',
        identifier: undefined,
        path: 'video/abc',
      },
    });
  });

  it('lets an app that is open show the page, when the Q-App asks', async () => {
    await openNewTab(
      { qortalLink: 'qortal://APP/Q-Tube/video/abc', navigateIfAlreadyOpen: 1 },
      false
    );
    expect(executeEvent).toHaveBeenCalledWith('addTab', {
      data: expect.objectContaining({
        name: 'Q-Tube',
        navigateIfAlreadyOpen: true,
      }),
    });
  });

  it("opens an app's page, not the app", async () => {
    await expect(
      openNewTab({ qortalLink: 'qortal://use-app-page/APP/Q-Blog' }, false)
    ).resolves.toBe(true);
    vi.runAllTimers();
    expect(vi.mocked(executeEvent).mock.calls).toEqual([
      ['open-apps-mode', {}],
      ['openAppPage', { data: { name: 'Q-Blog', service: 'APP' } }],
    ]);
  });

  // A group's link from a Q-App only opens the join window; with none to
  // open (none mounted here) the Q-App is told nothing opened.
  it("says so when a group's join window didn't open", async () => {
    await expect(
      openNewTab(
        { qortalLink: 'qortal://use-group/action-join/groupid-5' },
        false
      )
    ).rejects.toThrow(INVALID_LINK);
    expect(executeEvent).toHaveBeenCalledWith(
      'globalActionJoinGroup',
      expect.objectContaining({ groupId: '5', fromApp: true })
    );
  });

  it.each([
    ['an empty object', {}],
    ['a number', 5],
    ['a list', ['qortal://APP/Q-Tube']],
    [
      'an object shaped like a link GO has read',
      {
        kind: 'resource',
        link: 'qortal://APP/Q-Tube',
        service: 'WEBSITE',
        name: 'Another',
        path: 'elsewhere',
      },
    ],
    [
      "an object shaped like an app's page",
      { kind: 'page', link: 'x', service: 'IMAGE', name: 'Q-Shop' },
    ],
    // Audit GO-21.
    ['a link that climbs into another app', 'qortal://APP/Q-Wallets/../Evil'],
    ["an app's page with an unsafe name", 'qortal://use-app-page/APP/..'],
  ])('refuses %s as no link, and opens nothing', async (_what, qortalLink) => {
    await expect(openNewTab({ qortalLink }, false)).rejects.toThrow(
      INVALID_LINK
    );
    vi.runAllTimers();
    expect(executeEvent).not.toHaveBeenCalled();
  });
});
