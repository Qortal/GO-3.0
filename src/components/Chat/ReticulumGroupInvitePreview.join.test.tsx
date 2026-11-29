import { createContext, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://node',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));
vi.mock('../../background/background', () => ({ getFee: vi.fn() }));
vi.mock('../Group/ReticulumGroupAbout', () => ({
  getReticulumGroupMetadata: vi.fn(async () => ({
    groupId: 7,
    groupName: 'Seven',
    isOpen: true,
    memberCount: 3,
  })),
}));
vi.mock('../Group/groupApi', () => ({ getNameInfo: vi.fn(async () => '') }));
vi.mock('../../lib/qdnAvatars', () => ({
  useQdnGroupAvatar: () => ({ src: '' }),
}));
vi.mock('../Group/ReticulumGroupLevel', () => ({
  GroupScoreBadge: () => null,
}));
vi.mock('../Group/reticulumGroupScore', () => ({
  getReticulumGroupScoreColor: () => '#000',
  useReticulumGroupScore: () => null,
}));

import { QORTAL_APP_CONTEXT } from '../../App';
import {
  memberGroupsAtom,
  rawWalletAtom,
  userInfoAtom,
} from '../../atoms/global';
import { getFee } from '../../background/background';
import { useModal } from '../../hooks/useModal';
import { lightTheme } from '../../styles/theme-light';
import { ReticulumGroupInvitePreviews } from './ReticulumGroupInvitePreview';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const FIRST = `Q${'F'.repeat(33)}`;
const NEXT = `Q${'N'.repeat(33)}`;

/** App's fee confirmation, as App provides it through its context. */
const FeeDialog = ({ children }: { children: ReactNode }) => {
  const { show, onOk, isShow } = useModal();
  return (
    <QORTAL_APP_CONTEXT.Provider value={{ show } as never}>
      {children}
      {isShow && <button onClick={() => onOk(undefined)}>accept fee</button>}
    </QORTAL_APP_CONTEXT.Provider>
  );
};

const renderCard = () => {
  const store = createStore();
  store.set(memberGroupsAtom, [] as never);
  store.set(rawWalletAtom, { address0: FIRST } as never);
  store.set(userInfoAtom, { address: FIRST } as never);
  render(
    <Provider store={store}>
      <ThemeProvider theme={lightTheme}>
        <I18nextProvider i18n={i18n}>
          <FeeDialog>
            <ReticulumGroupInvitePreviews source="qortal://use-group/action-join/groupid-7" />
          </FeeDialog>
        </I18nextProvider>
      </ThemeProvider>
    </Provider>
  );
  return store;
};

const switchAccount = (store: ReturnType<typeof createStore>) =>
  act(() => {
    store.set(rawWalletAtom, { address0: NEXT } as never);
    store.set(userInfoAtom, { address: NEXT } as never);
  });

const pressJoin = async () => {
  const join = await screen.findByText('action.join_group');
  await act(async () => {
    fireEvent.click(join);
  });
};

describe("a chat invite card's Join belongs to the account that pressed it", () => {
  let feeAnswer: (fee: object) => void;

  beforeEach(() => {
    window.localStorage.clear();
    vi.mocked(getFee).mockReset();
    vi.mocked(getFee).mockImplementation(
      () =>
        new Promise((resolve) => {
          feeAnswer = resolve;
        }) as never
    );
    window.sendMessage = vi.fn(async () => ({})) as never;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    delete window.sendMessage;
    vi.restoreAllMocks();
  });

  it('joins for the account that pressed Join while it stays signed in', async () => {
    renderCard();
    await pressJoin();
    await act(async () => {
      feeAnswer({ fee: '0.01' });
    });
    await act(async () => {
      fireEvent.click(await screen.findByText('accept fee'));
    });

    expect(window.sendMessage).toHaveBeenCalledWith(
      'joinGroup',
      expect.objectContaining({ groupId: 7 })
    );
  });

  it('asks nothing when another account is signed in by the time the fee is known', async () => {
    const store = renderCard();
    await pressJoin();
    switchAccount(store);
    await act(async () => {
      feeAnswer({ fee: '0.01' });
    });

    expect(screen.queryByText('accept fee')).not.toBeInTheDocument();
    expect(window.sendMessage).not.toHaveBeenCalled();
  });

  it('sends nothing when another account is signed in by the time the fee is accepted', async () => {
    const store = renderCard();
    await pressJoin();
    await act(async () => {
      feeAnswer({ fee: '0.01' });
    });
    const accept = await screen.findByText('accept fee');
    switchAccount(store);
    await act(async () => {
      fireEvent.click(accept);
    });

    expect(window.sendMessage).not.toHaveBeenCalled();
    // Join is offered again.
    expect(await screen.findByText('action.join_group')).not.toBeDisabled();
  });
});
