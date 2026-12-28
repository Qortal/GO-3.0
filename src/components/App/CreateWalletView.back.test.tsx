import { act, render } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import { createRef } from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../hooks/useSecureScreen', () => ({ useSecureScreen: vi.fn() }));

import { isLoadingAuthenticateAtom } from '../../atoms/global';
import { ANDROID_BACK_EVENT } from '../../bridge/capacitorBridge';
import { lightTheme } from '../../styles/theme-light';
import { CreateWalletView } from './CreateWalletView';

const onReturnBack = vi.fn();

const renderStep = (creationStep: number, walletToBeDownloaded?: unknown) => {
  const store = createStore();
  render(
    <Provider store={store}>
      <ThemeProvider theme={lightTheme}>
        <CreateWalletView
          creationStep={creationStep}
          walletToBeDownloaded={walletToBeDownloaded}
          walletToBeDownloadedPassword=""
          walletToBeDownloadedPasswordConfirm=""
          walletToBeDownloadedError=""
          showSeed={false}
          storeAccount={false}
          generatorRef={{ current: { parsedString: 'alpha bravo charlie' } }}
          confirmRef={createRef<HTMLInputElement>()}
          onReturnBack={onReturnBack}
          onShowSeed={vi.fn()}
          onHideSeed={vi.fn()}
          onCreationStepNext={vi.fn()}
          setWalletToBeDownloadedPassword={vi.fn()}
          setWalletToBeDownloadedPasswordConfirm={vi.fn()}
          setStoredAccount={vi.fn()}
          onCreateAccount={vi.fn()}
          onBackupAccountConfirm={vi.fn(async () => false)}
          onEnterHub={vi.fn()}
          exportSeedphrase={vi.fn()}
        />
      </ThemeProvider>
    </Provider>
  );
  return store;
};

/** True when the press was used here; false sends GO to the background. */
const pressBack = () => {
  const back = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(back);
  });
  return back.defaultPrevented;
};

describe('Android Back while creating an account', () => {
  beforeEach(() => {
    onReturnBack.mockClear();
  });

  it.each([
    ['password', 1],
    ['seed phrase', 2],
  ])('goes one step back from the %s page', (_page, step) => {
    renderStep(step);
    expect(pressBack()).toBe(true);
    expect(onReturnBack).toHaveBeenCalledTimes(1);
  });

  it('does nothing while the account is being made', () => {
    const store = renderStep(2);
    act(() => store.set(isLoadingAuthenticateAtom, true));
    expect(pressBack()).toBe(true);
    expect(onReturnBack).not.toHaveBeenCalled();
  });

  it('does not lead past the backup page', () => {
    renderStep(2, { qortAddress: 'QAddress', wallet: {} });
    expect(pressBack()).toBe(false);
    expect(onReturnBack).not.toHaveBeenCalled();
  });
});
