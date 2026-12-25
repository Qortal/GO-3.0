import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ADDRESS = 'QVosNNasvHkNBAQ6rCYVepY3ax8XQsyv1H';
/** What a backup file holds. */
const NEW_KEY = {
  address0: ADDRESS,
  encryptedSeed: 'new-seed',
  salt: 'new-salt',
  iv: 'new-iv',
  version: 2,
  mac: 'new-mac',
  kdfThreads: 16,
};

const device = vi.hoisted(() => ({
  android: true,
  wallets: [] as Record<string, unknown>[],
}));
const seedKdf = vi.hoisted(() =>
  vi.fn(async (_phrase: string) => new Uint8Array(1))
);

vi.mock('../background/background.ts', () => ({
  getWallets: vi.fn(async () => structuredClone(device.wallets)),
  storeWallets: vi.fn(async (next: Record<string, unknown>[]) => {
    device.wallets = structuredClone(next);
  }),
  walletVersion: 2,
}));
vi.mock('../utils/chromeStorage', () => ({
  getData: vi.fn(async () => null),
  storeData: vi.fn(async () => 'Data saved successfully'),
}));
vi.mock('../utils/globalApi', () => ({
  getArbitraryEndpointReact: () => '/arbitrary/resources/search',
  getBaseApiReactForAvatar: () => '',
  getBaseApiReactForPrimaryName: () => '',
}));
vi.mock('../App', () => ({
  getArbitrarySearchSimpleEndpointReact: () =>
    '/arbitrary/resources/searchsimple',
  getBaseApiReact: () => '',
  getBaseApiReactForPrimaryName: () => '',
}));
vi.mock('../utils/generateWallet/phrase-wallet.ts', () => ({
  default: class {
    generateSaveWalletData = async () => ({ ...NEW_KEY });
  },
}));
vi.mock('../utils/decryptWallet.ts', () => ({
  decryptStoredWalletFromSeedPhrase: seedKdf,
}));
vi.mock('../constants/decryptWallet.ts', () => ({ crypto: {} }));
vi.mock('../encryption/kdf', () => ({ prewarmKdfWorkers: vi.fn() }));
vi.mock('./index.ts', () => ({
  PasswordField: ({ value, onChange }) =>
    createElement('input', {
      'aria-label': 'wallet password',
      onChange,
      type: 'password',
      value,
    }),
}));
vi.mock('../utils/lastAuthenticatedWallet', () => ({
  getLastAuthenticatedWalletAddress: () => '',
  hasAttemptedLastWalletAutoSelectThisSession: () => true,
  markLastWalletAutoSelectAttemptedThisSession: vi.fn(),
}));
vi.mock('../atoms/global', async () => {
  const { atom } = await import('jotai');
  return {
    mobileLoginSettingsOpenAtom: atom(false),
    selectedNodeInfoAtom: atom<{ url: string; apikey: string } | null>(null),
  };
});
vi.mock('../utils/platform', () => ({ isCapacitor: () => false }));
vi.mock('../utils/androidApp', () => ({ isAndroidApp: () => device.android }));
vi.mock('../utils/walletBiometricAuth', () => ({
  disableBiometricUnlock: vi.fn(async () => undefined),
  getBiometricEnabledAddresses: vi.fn(async () => []),
  getBiometricEnabledAddressesSync: vi.fn(() => []),
  prefetchWalletSessionProbe: vi.fn(),
  prewarmBiometricUnlockKdf: vi.fn(async () => undefined),
  syncBiometricAutoPromptFlag: vi.fn(),
  syncBiometricPasswordCache: vi.fn(async () => undefined),
  updateEarlyBiometricPromptForTopWallet: vi.fn(),
  warmUpBiometricHardware: vi.fn(async () => undefined),
}));
vi.mock('../plugins/QortalBiometric', () => ({
  isQortalBiometricHardwareAvailable: vi.fn(async () => false),
}));
vi.mock('../hooks/useSecureScreen', () => ({ useSecureScreen: vi.fn() }));

import i18n from '../i18n/i18n';
import { lightTheme } from '../styles/theme-light';
import { WalletsView } from './App/WalletsView';

const text = (key: string, options = {}) =>
  i18n.t(`auth:entry.${key}`, options) as string;
const setExtState = vi.fn();
const setRawWallet = vi.fn();
const onBack = vi.fn();

const renderPage = async (page: 'backup' | 'authenticate') => {
  const view = render(
    <Provider store={createStore()}>
      <ThemeProvider theme={lightTheme}>
        <WalletsView
          onBack={onBack}
          rawWallet={null}
          setExtState={setExtState}
          setRawWallet={setRawWallet}
        />
      </ThemeProvider>
    </Provider>
  );
  fireEvent.click(await screen.findByText(text(`import_choice_${page}_title`)));
  return view;
};

const fileInput = (view: { container: HTMLElement }) =>
  view.container.querySelector('input[type="file"]') as HTMLInputElement;
const pick = (
  view: { container: HTMLElement },
  contents: string,
  name = `qortal_backup_${ADDRESS}.json`,
  type = 'application/json'
) =>
  act(async () => {
    fireEvent.change(fileInput(view), {
      target: { files: [new File([contents], name, { type })] },
    });
  });

beforeEach(() => {
  device.android = true;
  device.wallets = [];
  vi.clearAllMocks();
});

describe('importing an account from a backup file', () => {
  it.each([
    ['a file of something else', '{"hello":"world"}'],
    ['a backup that was cut off', '{"address0":"QVosNNasvHkNB'],
  ])('says that %s holds no account', async (_label, contents) => {
    const view = await renderPage('backup');
    await pick(view, contents);

    expect(await screen.findByText(text('import_backup_invalid'))).toBeTruthy();
    expect(device.wallets).toEqual([]);
    expect(setExtState).not.toHaveBeenCalled();
  });

  it('leaves that message behind when another page is opened', async () => {
    const view = await renderPage('backup');
    await pick(view, 'not a backup');
    await screen.findByText(text('import_backup_invalid'));

    fireEvent.click(
      screen.getByRole('button', {
        name: i18n.t('core:action.back', {
          postProcess: 'capitalizeFirstChar',
        }),
      })
    );
    expect(screen.getByText(text('import_choice_seed_title'))).toBeTruthy();
    expect(screen.queryByText(text('import_backup_invalid'))).toBeNull();
  });

  it.each(['backup', 'authenticate'] as const)(
    'lets Android 8 and 9 offer GO backups on the %s page',
    async (page) => {
      const view = await renderPage(page);
      // There a .json file has the type of plain data.
      expect(fileInput(view).accept.split(',')).toEqual(
        expect.arrayContaining([
          'application/json',
          'application/octet-stream',
          'text/plain',
        ])
      );
      const contents = JSON.stringify(NEW_KEY);
      await pick(view, contents, undefined, 'application/octet-stream');
      await waitFor(() => expect(setExtState).toHaveBeenCalledTimes(1));
      if (page === 'backup') {
        expect(device.wallets).toEqual([expect.objectContaining(NEW_KEY)]);
      } else {
        expect(setRawWallet).toHaveBeenCalledWith(
          expect.objectContaining(NEW_KEY)
        );
      }
    }
  );

  it('asks for JSON files only on the desktop, as before', async () => {
    device.android = false;
    const view = await renderPage('backup');
    expect(fileInput(view).accept).toBe('application/json,.json');
  });
});
