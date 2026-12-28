import { act, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const device = vi.hoisted(() => ({
  wallets: [] as Record<string, unknown>[],
}));

vi.mock('../background/background.ts', () => ({
  getWallets: vi.fn(async () => device.wallets),
  storeWallets: vi.fn(async () => undefined),
}));
vi.mock('./Group/groupApi', () => ({
  getPrimaryNameForAvatar: vi.fn(async () => null),
}));
vi.mock('../utils/walletAvatarCache', () => ({
  clearWalletAvatarCache: vi.fn(async () => undefined),
  getWalletAvatarCache: vi.fn(async () => null),
  resolveWalletAvatarSrc: vi.fn(() => ''),
}));
vi.mock('../utils/walletPrimaryNameCache', () => ({
  forgetWalletPrimaryName: vi.fn(async () => undefined),
}));
vi.mock('../utils/walletBiometricAuth', () => ({
  biometricUnlockWallet: vi.fn(async () => false),
  isBiometricHardwareAvailable: vi.fn(async () => false),
  isBiometricUnlockConfigured: vi.fn(async () => false),
  prefetchWalletSessionProbe: vi.fn(),
  prewarmBiometricUnlockKdf: vi.fn(async () => undefined),
  syncBiometricAutoPromptFlag: vi.fn(),
  warmUpBiometricHardware: vi.fn(async () => undefined),
  wasEarlyBiometricPromptCancelled: vi.fn(() => false),
}));
vi.mock('../encryption/kdf', () => ({ prewarmKdfWorkers: vi.fn() }));
vi.mock('./Auth/ConnectionModeModal', () => ({
  ConnectionModeModal: () => null,
}));
vi.mock('./Auth/MobileLoginSettingsModal', () => ({
  MobileLoginSettingsModal: () => null,
}));
vi.mock('./QortalUserAvatar', () => ({ QortalUserAvatar: () => null }));
vi.mock('../hooks/useSecureScreen', () => ({ useSecureScreen: vi.fn() }));

import { isLoadingAuthenticateAtom } from '../atoms/global';
import { storeWallets } from '../background/background.ts';
import { ANDROID_BACK_EVENT } from '../bridge/capacitorBridge';
import i18n from '../i18n/i18n';
import { lightTheme } from '../styles/theme-light';
import { AuthenticationForm } from './AuthenticationForm';

const ADDRESS = 'QVosNNasvHkNBAQ6rCYVepY3ax8XQsyv1H';
/** An account restored from the backup file GO makes. */
const RESTORED = {
  address0: ADDRESS,
  filename: `qortal_backup_${ADDRESS}.json`,
};
const onBack = vi.fn();
const onWalletUpdated = vi.fn();

const renderForm = async (rawWallet: Record<string, string>) => {
  const store = createStore();
  render(
    <Provider store={store}>
      <ThemeProvider theme={lightTheme}>
        <AuthenticationForm
          rawWallet={rawWallet}
          selectedNode={null}
          walletToBeDecryptedError=""
          initialPasswordFallback
          onBack={onBack}
          onAuthenticate={vi.fn(async () => undefined)}
          onWalletUpdated={onWalletUpdated}
        />
      </ThemeProvider>
    </Provider>
  );
  await act(async () => undefined);
  return store;
};

const openDetails = () =>
  fireEvent.click(
    screen.getByRole('button', {
      name: i18n.t('auth:entry.wallet_edit_aria_label'),
    })
  );
const nameField = () =>
  screen.queryByPlaceholderText(
    i18n.t('auth:entry.wallet_edit_account_name_placeholder')
  );

const saveDetails = () =>
  act(async () => {
    fireEvent.click(
      screen.getByRole('button', {
        name: i18n.t('auth:entry.wallet_edit_save'),
      })
    );
  });

const pressBack = () => {
  const back = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(back);
  });
  return back.defaultPrevented;
};

beforeEach(() => {
  vi.clearAllMocks();
  device.wallets = [];
  // jsdom has no matchMedia; the form checks the viewport size.
  window.matchMedia ??= ((query: string) => ({
    addEventListener: vi.fn(),
    addListener: vi.fn(),
    dispatchEvent: vi.fn(),
    matches: false,
    media: query,
    onchange: null,
    removeEventListener: vi.fn(),
    removeListener: vi.fn(),
  })) as unknown as typeof window.matchMedia;
});

describe('an account restored from a backup file', () => {
  it('shows its short address, not the file name, and can be named', async () => {
    device.wallets = [RESTORED];
    await renderForm(RESTORED);
    expect(screen.queryByText(new RegExp(`${ADDRESS}|json`))).toBeNull();
    expect(screen.getAllByText('QVos…yv1H').length).toBeGreaterThan(0);

    openDetails();
    fireEvent.change(nameField() as HTMLElement, {
      target: { value: 'Savings' },
    });
    await saveDetails();
    expect(storeWallets).toHaveBeenCalledWith([
      { ...RESTORED, name: 'Savings', note: '' },
    ]);
  });

  it('shows its short address when the file was the second backup', async () => {
    const second = {
      address0: ADDRESS,
      filename: `qortal_backup_${ADDRESS} (1).json`,
    };
    device.wallets = [second];
    await renderForm(second);
    expect(screen.queryByText(new RegExp(`${ADDRESS}|json`))).toBeNull();
    expect(screen.getAllByText('QVos…yv1H').length).toBeGreaterThan(0);
  });

  it('has no name field when it is not kept on this device', async () => {
    device.wallets = [{ address0: 'QOther' }];
    await renderForm(RESTORED);
    openDetails();
    expect(nameField()).toBeNull();
  });

  // GO's first backup of an account is locked just like the stored one, a
  // later one has a key, and maybe a password, of its own.
  it.each(['stored-seed', 'file-seed'])(
    'keeps the stored name and note when it is opened from its file (%s)',
    async (encryptedSeed) => {
      const stored = {
        address0: ADDRESS,
        encryptedSeed: 'stored-seed',
        name: 'Savings',
        note: 'for the house',
      };
      const opened = { ...RESTORED, encryptedSeed };
      device.wallets = [stored];
      await renderForm(opened);
      openDetails();
      expect(nameField()).toHaveValue('Savings');
      expect(screen.getByDisplayValue('for the house')).toBeTruthy();

      await saveDetails();
      expect(storeWallets).toHaveBeenCalledWith([stored]);
      // Its password still opens it.
      expect(onWalletUpdated).toHaveBeenCalledWith({
        ...opened,
        name: 'Savings',
        note: 'for the house',
      });
    }
  );
});

describe('Android Back on the sign-in page', () => {
  it('goes to the account list', async () => {
    await renderForm(RESTORED);
    expect(pressBack()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('does nothing while the account is being unlocked', async () => {
    const store = await renderForm(RESTORED);
    act(() => store.set(isLoadingAuthenticateAtom, true));
    expect(pressBack()).toBe(true);
    expect(onBack).not.toHaveBeenCalled();
  });

  it('does not leave the page from under its open window', async () => {
    await renderForm(RESTORED);
    openDetails();
    pressBack();
    expect(onBack).not.toHaveBeenCalled();
  });
});
