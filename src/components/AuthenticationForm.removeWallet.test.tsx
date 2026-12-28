import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../background/background.ts', () => ({
  getWallets: vi.fn(async () => []),
  removeStoredSession: vi.fn(async () => undefined),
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
  disableBiometricUnlock: vi.fn(async () => undefined),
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
vi.mock('./Auth/WalletAccountEditDialog', () => ({
  WalletAccountEditDialog: ({ onRemove }: { onRemove: () => void }) => (
    <button onClick={onRemove}>remove account</button>
  ),
}));
vi.mock('../utils/receivedChatFiles', () => ({
  clearReceivedChatFiles: vi.fn(async () => 0),
}));
vi.mock('../utils/mobileFileShare', () => ({
  clearStagedShareFiles: vi.fn(async () => undefined),
}));
vi.mock('./QortalUserAvatar', () => ({ QortalUserAvatar: () => null }));
vi.mock('../lib/qdnAvatars', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../lib/qdnAvatars')>()),
  clearQdnAvatarCache: vi.fn(async () => undefined),
}));
vi.mock('../lib/qdnAvatars/prewarmSources', () => ({
  clearQdnAvatarPrewarmPeerNames: vi.fn(),
}));
vi.mock('../hooks/useSecureScreen', () => ({ useSecureScreen: vi.fn() }));

import {
  getWallets,
  removeStoredSession,
  storeWallets,
} from '../background/background.ts';
import { clearQdnAvatarCache } from '../lib/qdnAvatars';
import { clearQdnAvatarPrewarmPeerNames } from '../lib/qdnAvatars/prewarmSources';
import { clearStagedShareFiles } from '../utils/mobileFileShare';
import { clearReceivedChatFiles } from '../utils/receivedChatFiles';
import { clearWalletAvatarCache } from '../utils/walletAvatarCache';
import { disableBiometricUnlock } from '../utils/walletBiometricAuth';
import {
  getCachedWalletKdfKey,
  setCachedWalletKdfKey,
} from '../utils/walletKdfSessionCache';
import { forgetWalletPrimaryName } from '../utils/walletPrimaryNameCache';
import {
  isWalletUnlockedInSession,
  markWalletUnlockedInSession,
} from '../utils/walletUnlockSession';
import {
  chooseName,
  chosenNameFor,
  rememberAccountNames,
} from '../utils/chosenName';
import { lightTheme } from '../styles/theme-light';
import { AuthenticationForm } from './AuthenticationForm';

const ADDRESS = 'QVosNNasvHkNBAQ6rCYVepY3ax8XQsyv1H';

const renderForm = (onWalletRemoved: () => void) =>
  render(
    <Provider store={createStore()}>
      <ThemeProvider theme={lightTheme}>
        <AuthenticationForm
          rawWallet={{ address0: ADDRESS }}
          selectedNode={null}
          walletToBeDecryptedError=""
          initialPasswordFallback
          onBack={vi.fn()}
          onAuthenticate={vi.fn(async () => undefined)}
          onWalletRemoved={onWalletRemoved}
        />
      </ThemeProvider>
    </Provider>
  );

describe('AuthenticationForm account removal', () => {
  beforeEach(() => {
    vi.clearAllMocks();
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

  it('leaves no received chat files behind when an account is removed (N-22)', async () => {
    vi.mocked(getWallets).mockResolvedValue([
      { address0: ADDRESS },
      { address0: 'QOther' },
    ]);
    const onWalletRemoved = vi.fn();
    render(
      <Provider store={createStore()}>
        <ThemeProvider theme={lightTheme}>
          <AuthenticationForm
            rawWallet={{ address0: ADDRESS }}
            selectedNode={null}
            walletToBeDecryptedError=""
            initialPasswordFallback
            onBack={vi.fn()}
            onAuthenticate={vi.fn(async () => undefined)}
            onWalletRemoved={onWalletRemoved}
          />
        </ThemeProvider>
      </Provider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'remove account' }));

    await waitFor(() => expect(onWalletRemoved).toHaveBeenCalled());
    expect(storeWallets).toHaveBeenCalledWith([{ address0: 'QOther' }]);
    expect(forgetWalletPrimaryName).toHaveBeenCalledWith(ADDRESS);
    expect(clearWalletAvatarCache).toHaveBeenCalledWith(ADDRESS);
    expect(clearReceivedChatFiles).toHaveBeenCalledTimes(1);
    // Nor the copies of them made for Share or "Open with".
    expect(clearStagedShareFiles).toHaveBeenCalledTimes(1);
    // Cached avatars and DM partner names show who the account talked to.
    expect(clearQdnAvatarCache).toHaveBeenCalledTimes(1);
    expect(clearQdnAvatarPrewarmPeerNames).toHaveBeenCalledTimes(1);
  });

  it('forgets the names the removed account chose to use', async () => {
    vi.mocked(getWallets).mockResolvedValue([
      { address0: ADDRESS },
      { address0: 'QOther' },
    ]);
    localStorage.clear();
    rememberAccountNames(ADDRESS, ['Alice', 'Bob']);
    chooseName(ADDRESS, 'Bob', 'Alice');
    chooseName('QOther', 'Carol Two', 'Carol');
    const onWalletRemoved = vi.fn();
    render(
      <Provider store={createStore()}>
        <ThemeProvider theme={lightTheme}>
          <AuthenticationForm
            rawWallet={{ address0: ADDRESS }}
            selectedNode={null}
            walletToBeDecryptedError=""
            initialPasswordFallback
            onBack={vi.fn()}
            onAuthenticate={vi.fn(async () => undefined)}
            onWalletRemoved={onWalletRemoved}
          />
        </ThemeProvider>
      </Provider>
    );

    fireEvent.click(screen.getByRole('button', { name: 'remove account' }));

    await waitFor(() => expect(onWalletRemoved).toHaveBeenCalled());
    expect(localStorage.getItem(`chosen-name-v1:${ADDRESS}`)).toBeNull();
    expect(chosenNameFor(ADDRESS)).toBeNull();
    // Other accounts on the device keep theirs.
    expect(localStorage.getItem('chosen-name-v1:QOther')).not.toBeNull();
  });

  it('deletes the fingerprint password and the stored sign-in before it leaves', async () => {
    vi.mocked(getWallets).mockResolvedValue([
      { address0: ADDRESS },
      { address0: 'QOther' },
    ]);
    const done: string[] = [];
    const later = (step: string) => async () => {
      await new Promise((resolve) => setTimeout(resolve, 5));
      done.push(step);
    };
    vi.mocked(disableBiometricUnlock).mockImplementationOnce(
      later('fingerprint password')
    );
    vi.mocked(removeStoredSession).mockImplementationOnce(
      later('stored sign-in')
    );
    const onWalletRemoved = vi.fn(() => done.push('back to the list'));
    renderForm(onWalletRemoved);

    fireEvent.click(screen.getByRole('button', { name: 'remove account' }));

    await waitFor(() => expect(onWalletRemoved).toHaveBeenCalled());
    expect(done.slice(0, 2).sort()).toEqual([
      'fingerprint password',
      'stored sign-in',
    ]);
    expect(done[2]).toBe('back to the list');
    expect(vi.mocked(disableBiometricUnlock).mock.calls).toEqual([[ADDRESS]]);
    expect(vi.mocked(removeStoredSession).mock.calls).toEqual([[ADDRESS]]);
  });

  it('deletes them also when another clean-up step fails', async () => {
    vi.mocked(getWallets).mockResolvedValue([{ address0: ADDRESS }]);
    vi.mocked(clearWalletAvatarCache).mockRejectedValueOnce(new Error('disk'));
    vi.mocked(clearReceivedChatFiles).mockRejectedValueOnce(new Error('disk'));
    const onWalletRemoved = vi.fn();
    renderForm(onWalletRemoved);

    fireEvent.click(screen.getByRole('button', { name: 'remove account' }));

    await waitFor(() => expect(onWalletRemoved).toHaveBeenCalled());
    expect(disableBiometricUnlock).toHaveBeenCalledWith(ADDRESS);
    expect(removeStoredSession).toHaveBeenCalledWith(ADDRESS);
  });

  it('keeps nothing of the account in memory to unlock it with', async () => {
    vi.mocked(getWallets).mockResolvedValue([
      { address0: ADDRESS },
      { address0: 'QOther' },
    ]);
    for (const address of [ADDRESS, 'QOther']) {
      markWalletUnlockedInSession(address);
      setCachedWalletKdfKey(address, 'password', new Uint8Array([1]));
    }
    const onWalletRemoved = vi.fn();
    renderForm(onWalletRemoved);

    fireEvent.click(screen.getByRole('button', { name: 'remove account' }));

    await waitFor(() => expect(onWalletRemoved).toHaveBeenCalled());
    expect(isWalletUnlockedInSession(ADDRESS)).toBe(false);
    expect(getCachedWalletKdfKey(ADDRESS, 'password')).toBeUndefined();
    expect(isWalletUnlockedInSession('QOther')).toBe(true);
    expect(getCachedWalletKdfKey('QOther', 'password')).toBeDefined();
  });
});
