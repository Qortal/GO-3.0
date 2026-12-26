import { act, render, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import { createElement } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const ALICE = 'QRj9ttCJoCmV4kb9GxSHP75ZQWWi7LqPQG';
const BOB = 'QM8eUjZLNTQS9wosWJbcvPEtAUeMkcEraS';
const phone = vi.hoisted(() => ({ native: true, autoOpened: true }));

vi.mock('../background/background.ts', () => ({
  getWallets: vi.fn(async () => null),
  storeWallets: vi.fn(async () => undefined),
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
vi.mock('../utils/generateWallet/phrase-wallet.ts', () => ({
  default: class {},
}));
vi.mock('../utils/decryptWallet.ts', () => ({
  decryptStoredWalletFromSeedPhrase: vi.fn(),
}));
vi.mock('../constants/decryptWallet.ts', () => ({ crypto: {} }));
vi.mock('../encryption/kdf', () => ({ prewarmKdfWorkers: vi.fn() }));
vi.mock('./index.ts', () => ({ PasswordField: () => null }));
vi.mock('./Auth/AuthShell', () => ({
  AuthButton: ({ children }: { children?: unknown }) =>
    createElement('button', null, children as never),
  AuthSectionLabel: ({ children }: { children?: unknown }) =>
    createElement('span', null, children as never),
}));
vi.mock('../utils/lastAuthenticatedWallet', () => ({
  getLastAuthenticatedWalletAddress: () => '',
  hasAttemptedLastWalletAutoSelectThisSession: () => phone.autoOpened,
  markLastWalletAutoSelectAttemptedThisSession: vi.fn(),
}));
vi.mock('../atoms/global', async () => {
  const { atom } = await import('jotai');
  return {
    mobileLoginSettingsOpenAtom: atom(false),
    selectedNodeInfoAtom: atom<{ url: string; apikey: string } | null>(null),
  };
});
vi.mock('../utils/platform', () => ({ isCapacitor: () => phone.native }));
vi.mock('../utils/walletBiometricAuth', () => ({
  forgetStaleBiometricAddresses: vi.fn(async () => false),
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

import { Wallets } from './Wallets';
import { getWallets } from '../background/background.ts';
import { lightTheme } from '../styles/theme-light';
import {
  forgetStaleBiometricAddresses,
  getBiometricEnabledAddressesSync,
  syncBiometricPasswordCache,
  updateEarlyBiometricPromptForTopWallet,
} from '../utils/walletBiometricAuth';

const settle = () =>
  act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 20));
  });

const renderWallets = (
  mode: 'entry' | 'import' = 'entry',
  setExtState: (state: string) => void = vi.fn()
) =>
  render(
    createElement(
      Provider,
      { store: createStore() },
      createElement(
        ThemeProvider,
        { theme: lightTheme },
        createElement(Wallets, { mode, setExtState, setRawWallet: vi.fn() })
      )
    )
  );

/** The account the launch prompt was last armed for. */
const launchPromptFor = () =>
  vi.mocked(updateEarlyBiometricPromptForTopWallet).mock.lastCall?.[0];

/** Holds the clean-up until the test lets it end. */
const holdCleanUp = () => {
  let finish: (forgotAny: boolean) => void;
  vi.mocked(forgetStaleBiometricAddresses).mockImplementationOnce(
    () =>
      new Promise<boolean>((resolve) => {
        finish = resolve;
      })
  );
  return async (forgotAny: boolean) => {
    vi.mocked(updateEarlyBiometricPromptForTopWallet).mockClear();
    await act(async () => finish(forgotAny));
    await settle();
  };
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.mocked(getBiometricEnabledAddressesSync).mockReturnValue([]);
  phone.native = true;
  phone.autoOpened = true;
  vi.mocked(getWallets).mockResolvedValue([
    { address0: ALICE },
    { address0: BOB },
  ]);
});

describe('fingerprint passwords of accounts removed earlier', () => {
  it('are cleaned up with the accounts read from storage', async () => {
    const finish = holdCleanUp();
    renderWallets();
    await waitFor(() =>
      expect(vi.mocked(forgetStaleBiometricAddresses).mock.calls).toEqual([
        [[ALICE, BOB]],
      ])
    );
    await settle();
    // Nothing was removed: the launch prompt stays as it is.
    await finish(false);
    expect(updateEarlyBiometricPromptForTopWallet).not.toHaveBeenCalled();
  });

  it('arm the launch prompt again for the top account afterwards', async () => {
    const finish = holdCleanUp();
    renderWallets();
    await waitFor(() =>
      expect(forgetStaleBiometricAddresses).toHaveBeenCalled()
    );
    await settle();
    // The accounts were put in another order in the meantime.
    vi.mocked(getWallets).mockResolvedValue([
      { address0: BOB },
      { address0: ALICE },
    ]);
    await finish(true);
    expect(launchPromptFor()).toBe(BOB);
  });

  it('are cleaned up at a start that opens the top account at once', async () => {
    phone.autoOpened = false;
    const finish = holdCleanUp();
    // As in the app: opening an account takes the list off the screen.
    const setExtState = vi.fn(() => view.unmount());
    const view = renderWallets('entry', setExtState);
    await waitFor(() =>
      expect(setExtState).toHaveBeenCalledWith('wallet-dropped')
    );
    expect(forgetStaleBiometricAddresses).toHaveBeenCalledWith([ALICE, BOB]);
    await finish(true);
    expect(launchPromptFor()).toBe(ALICE);
  });

  it('are cleaned up, not read, when no account is saved any more', async () => {
    vi.mocked(getWallets).mockResolvedValue([]);
    // As the real one: with no accounts given, all that ever had it.
    vi.mocked(getBiometricEnabledAddressesSync).mockImplementation(
      (addresses = []) => (addresses.length > 0 ? addresses : [ALICE])
    );
    const finish = holdCleanUp();
    renderWallets();
    await waitFor(() =>
      expect(vi.mocked(forgetStaleBiometricAddresses).mock.calls).toEqual([
        [[]],
      ])
    );
    await settle();
    await finish(true);
    expect(syncBiometricPasswordCache).not.toHaveBeenCalled();
    // No account at the top: no launch prompt.
    expect(updateEarlyBiometricPromptForTopWallet).toHaveBeenCalledTimes(1);
    expect(launchPromptFor()).toBeUndefined();
  });

  it('stay when the accounts could not be read', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    vi.mocked(getWallets).mockResolvedValueOnce(null);
    renderWallets();
    await settle();
    vi.mocked(getWallets).mockRejectedValueOnce(new Error('storage'));
    renderWallets();
    await settle();
    expect(getWallets).toHaveBeenCalledTimes(2);
    expect(forgetStaleBiometricAddresses).not.toHaveBeenCalled();
  });

  it('are no concern of the import screen or the desktop', async () => {
    renderWallets('import');
    await settle();
    phone.native = false;
    renderWallets('entry');
    await settle();
    expect(getWallets).toHaveBeenCalledTimes(2);
    expect(forgetStaleBiometricAddresses).not.toHaveBeenCalled();
  });
});
