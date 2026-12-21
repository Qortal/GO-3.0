import { afterEach, describe, expect, it, vi } from 'vitest';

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
vi.mock('../../components/Chat/MessageDisplay', async () =>
  (await import('./common')).messageDisplayFactory()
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

import { saveFile } from '../get';
import { showSaveFilePicker } from '../../hooks/useQortalMessageListener';

// SAVE_FILE with a blob: saveFile answers once the file is written, not when
// the save starts. A failure GO has already shown (snack or card) reaches the
// listener as it is, so the card is not failed or cancelled a second time.
describe('saveFile with a blob', () => {
  const snack = {
    openSnackGlobal: false,
    setOpenSnackGlobal: vi.fn(),
    infoSnackCustom: null,
    setInfoSnackCustom: vi.fn(),
  };
  const blob = new Blob(['hello'], { type: 'text/plain' });
  const save = () =>
    saveFile(
      { filename: 'notes.txt', blob, transferId: 'qdn-1' },
      null,
      false,
      snack,
      { preApproved: true }
    );

  afterEach(() => {
    vi.clearAllMocks();
  });

  it('settles only when the write is done', async () => {
    let written: () => void = () => {};
    vi.mocked(showSaveFilePicker).mockReturnValue(
      new Promise<void>((resolve) => (written = resolve))
    );
    let settled = false;
    const result = save().finally(() => {
      settled = true;
    });

    await vi.waitFor(() =>
      expect(showSaveFilePicker).toHaveBeenCalledWith(
        {
          filename: 'notes.txt',
          mimeType: 'text/plain',
          blob,
          transferId: 'qdn-1',
        },
        snack
      )
    );
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(settled).toBe(false);

    written();
    await expect(result).resolves.toBe(true);
  });

  it('passes on a failure GO already reported, unchanged', async () => {
    const failed = Object.assign(new Error('disk full'), {
      saveReported: true,
    });
    vi.mocked(showSaveFilePicker).mockRejectedValue(failed);

    await expect(save()).rejects.toBe(failed);
  });
});
