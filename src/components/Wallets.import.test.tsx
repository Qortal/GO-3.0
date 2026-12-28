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

const PHRASE =
  'ably abase abacus abject abbey airily abate access abrupt actor absent abducted absurd advice';
const ADDRESS = 'QVosNNasvHkNBAQ6rCYVepY3ax8XQsyv1H';
/** What a wallet made from the phrase and the new password looks like. */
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
  isBiometricUnlockConfigured: vi.fn(async () => false),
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

import { ANDROID_BACK_EVENT } from '../bridge/capacitorBridge';
import i18n from '../i18n/i18n';
import { lightTheme } from '../styles/theme-light';
import {
  disableBiometricUnlock,
  isBiometricUnlockConfigured,
} from '../utils/walletBiometricAuth';
import {
  clearWalletKdfSessionCache,
  getCachedWalletKdfKey,
  setCachedWalletKdfKey,
} from '../utils/walletKdfSessionCache';
import { WalletsView } from './App/WalletsView';
import { Wallets } from './Wallets';

const text = (key: string, options = {}) =>
  i18n.t(`auth:entry.${key}`, options) as string;
const setExtState = vi.fn();
const setRawWallet = vi.fn();
const onBack = vi.fn();

const renderPage = async (page: 'backup' | 'authenticate' | 'seed') => {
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

const typePhrase = (phrase: string) =>
  fireEvent.change(screen.getByLabelText(text('import_seed_label')), {
    target: { value: phrase },
  });
const typePassword = () =>
  fireEvent.change(screen.getByLabelText('wallet password'), {
    target: { value: 'new password' },
  });
const tapButton = (key: string) =>
  act(async () => {
    fireEvent.click(screen.getByRole('button', { name: text(key) }));
  });

const pressBack = () => {
  const back = new CustomEvent(ANDROID_BACK_EVENT, { cancelable: true });
  act(() => {
    window.dispatchEvent(back);
  });
  return back.defaultPrevented;
};

beforeEach(() => {
  device.android = true;
  device.wallets = [];
  clearWalletKdfSessionCache();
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

  it.each(['backup', 'authenticate'] as const)(
    "opens the %s page's file input on a tap, also where the browser has a picker of its own",
    async (page) => {
      // Android gets only the first file type from that one.
      const showOpenFilePicker = vi.fn(async () => []);
      vi.stubGlobal('showOpenFilePicker', showOpenFilePicker);
      vi.stubGlobal('isSecureContext', true);
      try {
        const view = await renderPage(page);
        const input = fileInput(view);
        const opened = vi.spyOn(input, 'click');
        fireEvent.click(input.parentElement as HTMLElement);
        await waitFor(() => expect(opened).toHaveBeenCalled());
        expect(showOpenFilePicker).not.toHaveBeenCalled();
      } finally {
        vi.unstubAllGlobals();
      }
    }
  );

  it('asks for JSON files only on the desktop, as before', async () => {
    device.android = false;
    const view = await renderPage('backup');
    expect(fileInput(view).accept).toBe('application/json,.json');
  });

  it('keeps an account that is already there and says how to use the file', async () => {
    const stored = { ...NEW_KEY, encryptedSeed: 'old-seed', name: 'Savings' };
    device.wallets = [stored];
    const view = await renderPage('backup');
    await pick(view, JSON.stringify(NEW_KEY));

    const hint = await screen.findByText(text('import_backup_duplicate'));
    expect(hint).toHaveTextContent(/keep their current password/);
    expect(device.wallets).toEqual([stored]);
  });
});

describe('importing an account from its seed phrase', () => {
  it('sets the new password on an account that is already there', async () => {
    const other = { address0: 'QOther', encryptedSeed: 'other-seed' };
    device.wallets = [
      {
        address0: ADDRESS,
        encryptedSeed: 'old-seed',
        salt: 'old-salt',
        iv: 'old-iv',
        version: 2,
        mac: 'old-mac',
        kdfThreads: 16,
        filename: 'savings.json',
        name: 'Savings',
        note: 'for the house',
      },
      other,
    ];
    setCachedWalletKdfKey(ADDRESS, 'new password', new Uint8Array([1]));
    await renderPage('seed');
    typePhrase(PHRASE);
    typePassword();
    await tapButton('import_account');

    expect(
      await screen.findByText(text('seed_import_password_set'))
    ).toBeTruthy();
    expect(device.wallets).toEqual([
      {
        ...NEW_KEY,
        filename: 'savings.json',
        name: 'Savings',
        note: 'for the house',
      },
      other,
    ]);
    // Neither the key of the old lock nor the old fingerprint password stays.
    expect(getCachedWalletKdfKey(ADDRESS, 'new password')).toBeUndefined();
    expect(disableBiometricUnlock).toHaveBeenCalledWith(ADDRESS);
  });

  it('says so when that turned the fingerprint unlock off', async () => {
    device.wallets = [{ ...NEW_KEY, encryptedSeed: 'old-seed' }];
    let isOn = true;
    vi.mocked(isBiometricUnlockConfigured).mockImplementationOnce(
      async () => isOn
    );
    vi.mocked(disableBiometricUnlock).mockImplementationOnce(async () => {
      isOn = false;
    });
    await renderPage('seed');
    typePhrase(PHRASE);
    typePassword();
    await tapButton('import_account');

    expect(
      await screen.findByText(text('seed_import_password_set_fingerprint'))
    ).toBeTruthy();
    expect(isOn).toBe(false);
  });

  it('adds a new account at the end of the list, as before', async () => {
    device.wallets = [{ address0: 'QOther' }];
    await renderPage('seed');
    typePhrase(PHRASE);
    typePassword();
    await tapButton('import_account');

    await waitFor(() =>
      expect(setExtState).toHaveBeenCalledWith('not-authenticated')
    );
    expect(device.wallets).toEqual([
      { address0: 'QOther' },
      { ...NEW_KEY, name: '' },
    ]);
    expect(disableBiometricUnlock).not.toHaveBeenCalled();
  });

  it('points out a misspelled word instead of opening another account', async () => {
    await renderPage('seed');
    typePhrase(
      PHRASE.replace('abacus', 'abaccus').replace('advice', 'advicce')
    );
    typePassword();
    await tapButton('import_account');

    // The phrase is hidden, and so are its words.
    expect(
      screen.getByText(
        text('seed_check_unknown_words', { words: 'word 3, word 14' })
      )
    ).toBeTruthy();
    expect(screen.queryByText(/abaccus/)).toBeNull();
    await tapButton('show_seed_phrase');
    expect(
      screen.getByText(
        text('seed_check_unknown_words', { words: 'abaccus, advicce' })
      )
    ).toBeTruthy();
    expect(screen.getByRole('alert')).toHaveTextContent(
      text('seed_check_warning')
    );
    expect(seedKdf).not.toHaveBeenCalled();
    expect(device.wallets).toEqual([]);

    // Put right, it is imported without another question.
    typePhrase(PHRASE);
    expect(screen.queryByRole('alert')).toBeNull();
    await tapButton('import_account');
    await waitFor(() => expect(seedKdf).toHaveBeenCalledWith(PHRASE));
  });

  it('notices a missing word', async () => {
    await renderPage('seed');
    typePhrase(PHRASE.replace('advice', ''));
    typePassword();
    await tapButton('import_account');

    expect(
      screen.getByText(text('seed_check_word_count', { typed: 13 }))
    ).toBeTruthy();
    expect(seedKdf).not.toHaveBeenCalled();
  });

  it('puts capitals and extra spaces right, and says so', async () => {
    await renderPage('seed');
    typePhrase(` ${PHRASE} `);
    expect(screen.queryByText(text('seed_check_corrected'))).toBeNull();
    typePhrase(` ${PHRASE.replace('ably abase', 'Ably  abase')} `);
    expect(screen.getByText(text('seed_check_corrected'))).toBeTruthy();
    typePassword();
    await tapButton('import_account');
    await waitFor(() => expect(seedKdf).toHaveBeenCalledWith(PHRASE));
  });

  it('still opens an account that was made with those capitals', async () => {
    const typed = PHRASE.replace('ably abase', 'Ably  abase');
    await renderPage('seed');
    typePhrase(` ${typed} `);
    typePassword();
    await tapButton('seed_import_anyway');
    await waitFor(() => expect(seedKdf).toHaveBeenCalledWith(typed));
  });

  it('imports a phrase of your own exactly as typed', async () => {
    await renderPage('seed');
    typePhrase(' My own  phrase ');
    typePassword();
    await tapButton('import_account');
    expect(seedKdf).not.toHaveBeenCalled();
    await tapButton('seed_import_anyway');
    await waitFor(() => expect(seedKdf).toHaveBeenCalledWith('My own  phrase'));
  });
});

describe('Android Back on the import pages', () => {
  it('goes back one page at a time, then to the account list', async () => {
    await renderPage('seed');
    expect(pressBack()).toBe(true);
    expect(screen.getByText(text('import_choice_seed_title'))).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();

    expect(pressBack()).toBe(true);
    expect(onBack).toHaveBeenCalledTimes(1);
  });

  it('leaves no phrase or password behind', async () => {
    await renderPage('seed');
    typePhrase('ably abaccus');
    typePassword();
    await tapButton('import_account');
    expect(screen.getByRole('alert')).toBeTruthy();

    pressBack();
    fireEvent.click(screen.getByText(text('import_choice_seed_title')));
    expect(screen.getByLabelText(text('import_seed_label'))).toHaveValue('');
    expect(screen.getByLabelText('wallet password')).toHaveValue('');
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('waits for an import that is running', async () => {
    let finish = () => {};
    seedKdf.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = () => resolve(new Uint8Array(1));
        })
    );
    await renderPage('seed');
    typePhrase(PHRASE);
    typePassword();
    await tapButton('import_account');

    expect(pressBack()).toBe(true);
    expect(screen.getByLabelText(text('import_seed_label'))).toBeTruthy();
    expect(onBack).not.toHaveBeenCalled();
    await act(async () => finish());
    await waitFor(() => expect(setExtState).toHaveBeenCalled());
  });
});

describe('the name of an account restored from a file', () => {
  const renderList = () =>
    render(
      <Provider store={createStore()}>
        <ThemeProvider theme={lightTheme}>
          <Wallets
            mode="entry"
            setExtState={setExtState}
            setRawWallet={setRawWallet}
          />
        </ThemeProvider>
      </Provider>
    );

  // A second backup of the account is saved beside the first, with a number.
  it.each(['', ' (1)'])(
    'is not the file name GO gave the backup%s',
    async (number) => {
      device.wallets = [
        {
          address0: ADDRESS,
          filename: `qortal_backup_${ADDRESS}${number}.json`,
        },
      ];
      renderList();
      expect(
        await screen.findByText(
          i18n.t('auth:authentication_form.unnamed_account')
        )
      ).toBeTruthy();
      expect(screen.queryByText(new RegExp(ADDRESS))).toBeNull();
    }
  );

  it('is the name of a renamed file, without its ending', async () => {
    device.wallets = [
      { address0: ADDRESS, filename: 'Savings.JSON' },
      { address0: 'QOther', filename: 'old.json', name: 'Holiday' },
      { address0: 'QThird', filename: 'Travel (2).json' },
    ];
    renderList();
    expect(await screen.findByText('Savings')).toBeTruthy();
    expect(screen.getByText('Travel (2)')).toBeTruthy();
    expect(screen.getByText('Holiday')).toBeTruthy();
  });
});
