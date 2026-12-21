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
  txListAtom,
  userInfoAtom,
} from '../../atoms/global';
import { getFee } from '../../background/background';
import { useModal } from '../../hooks/useModal';
import { lightTheme } from '../../styles/theme-light';
import { checkTransactionFee } from '../../transactions/paymentSafety';
import { subscribeToEvent, unsubscribeFromEvent } from '../../utils/events';
import { getReticulumGroupMetadata } from '../Group/ReticulumGroupAbout';
import { ReticulumGroupInvitePreviews } from './ReticulumGroupInvitePreview';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const FIRST = `Q${'F'.repeat(33)}`;
const NEXT = `Q${'N'.repeat(33)}`;

/** App's fee confirmation, as App provides it through its context. */
const FeeDialog = ({ children }: { children: ReactNode }) => {
  const { show, onOk, onCancel, isShow } = useModal();
  return (
    <QORTAL_APP_CONTEXT.Provider value={{ show } as never}>
      {children}
      {isShow && (
        <>
          <button onClick={() => onOk(undefined)}>accept fee</button>
          <button onClick={onCancel}>decline fee</button>
        </>
      )}
    </QORTAL_APP_CONTEXT.Provider>
  );
};

/** Group 7's invite card for FIRST; GO's task list holds `txList`. */
const renderCard = (txList: object[] = []) => {
  const store = createStore();
  store.set(memberGroupsAtom, [] as never);
  store.set(txListAtom, txList as never);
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

const records = (store: ReturnType<typeof createStore>) =>
  (store.get(txListAtom) as { type: string; groupId: number }[]).map(
    ({ type, groupId }) => ({ type, groupId })
  );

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

describe("a chat invite card says why its join didn't go (GO)", () => {
  /** What GO's fee check throws for a fee the node quotes. */
  const refusalOf = (nodeFee: string) => {
    try {
      checkTransactionFee(nodeFee, 'JOIN_GROUP');
    } catch (error) {
      return error as Error;
    }
    throw new Error(`${nodeFee} QORT passes the check`);
  };

  let snacks: { message?: unknown; type?: unknown }[];
  const onSnack = (event: Event) => {
    const { message, type } = (event as CustomEvent).detail;
    snacks.push({ message, type });
  };

  beforeEach(() => {
    snacks = [];
    subscribeToEvent('openGlobalSnackBar', onSnack);
    window.localStorage.clear();
    vi.mocked(getFee).mockReset();
    vi.mocked(getFee).mockResolvedValue({ fee: '0.01' } as never);
    window.sendMessage = vi.fn(async () => ({ signature: 'seven' })) as never;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    unsubscribeFromEvent('openGlobalSnackBar', onSnack);
    delete window.sendMessage;
    vi.restoreAllMocks();
  });

  it.each([
    ['above the 1 QORT limit', '2.5', 'fee_above_limit'],
    ["it can't read", 'NaN', 'fee_invalid'],
  ])(
    'says why when the node asks a fee %s, and asks and sends nothing',
    async (_case, nodeFee, key) => {
      const refusal = refusalOf(nodeFee);
      expect(refusal.message).toContain(key);
      vi.mocked(getFee).mockRejectedValue(refusal);
      renderCard();
      await pressJoin();

      expect(snacks).toEqual([{ message: refusal.message, type: 'error' }]);
      expect(screen.queryByText('accept fee')).not.toBeInTheDocument();
      expect(window.sendMessage).not.toHaveBeenCalled();
      // Join is offered again.
      expect(await screen.findByText('action.join_group')).not.toBeDisabled();
    }
  );

  it("says the join didn't go when the fee can't be looked up", async () => {
    vi.mocked(getFee).mockRejectedValue(new TypeError('Failed to fetch'));
    renderCard();
    await pressJoin();

    expect(snacks).toEqual([
      { message: 'find_groups.join_error', type: 'error' },
    ]);
  });

  it('says nothing when the fee is declined', async () => {
    renderCard();
    await pressJoin();
    await act(async () => {
      fireEvent.click(await screen.findByText('decline fee'));
    });

    expect(window.sendMessage).not.toHaveBeenCalled();
    expect(snacks).toEqual([]);
  });

  it("says once, in GO's words, that the join didn't go when the node or the connection refuses it", async () => {
    window.sendMessage = vi.fn(async () => ({
      error: 'Failed to fetch',
      message: 'Failed to fetch',
    })) as never;
    renderCard();
    await pressJoin();
    await act(async () => {
      fireEvent.click(await screen.findByText('accept fee'));
    });

    expect(snacks).toEqual([
      { message: 'find_groups.join_error', type: 'error' },
    ]);
    expect(await screen.findByText('action.join_group')).not.toBeDisabled();
  });

  it('says why when GO refuses the fee the node asks at sending', async () => {
    const refusal = refusalOf('2.5');
    window.sendMessage = vi.fn(async () => ({
      error: refusal.message,
      code: 'FEE_NOT_APPROVED',
      message: refusal.message,
    })) as never;
    renderCard();
    await pressJoin();
    await act(async () => {
      fireEvent.click(await screen.findByText('accept fee'));
    });

    expect(snacks).toEqual([{ message: refusal.message, type: 'error' }]);
  });

  it('says nothing to another account signed in by the time the fee lookup failed', async () => {
    let feeRefused!: (error: Error) => void;
    vi.mocked(getFee).mockImplementation(
      () =>
        new Promise((_resolve, reject) => {
          feeRefused = reject;
        }) as never
    );
    const store = renderCard();
    await pressJoin();
    switchAccount(store);
    await act(async () => {
      feeRefused(refusalOf('2.5'));
    });

    expect(snacks).toEqual([]);
  });
});

describe("a chat invite card's Join and a join on its way (GO)", () => {
  beforeEach(() => {
    window.localStorage.clear();
    vi.mocked(getFee).mockReset();
    vi.mocked(getFee).mockResolvedValue({ fee: '0.01' } as never);
    window.sendMessage = vi.fn(async () => ({ signature: 'seven' })) as never;
  });

  afterEach(() => {
    delete window.sendMessage;
    vi.restoreAllMocks();
  });

  it.each(['joining-group', 'joined-group', 'joined-group-request'])(
    "is off while GO's task list has a %s record of the group that isn't done",
    async (type) => {
      renderCard([{ type, groupId: 7, done: false }]);

      const pending = await screen.findByText('invite.pending');
      expect(pending.closest('button')).toBeDisabled();
      expect(screen.queryByText('action.join_group')).not.toBeInTheDocument();
    }
  );

  it('sends nothing when a join of the group went out while its confirmation was up', async () => {
    const store = renderCard();
    await pressJoin();
    const accept = await screen.findByText('accept fee');
    // The join window's join of the group, being sent.
    act(() => {
      store.set(txListAtom, [
        { type: 'joining-group', groupId: 7, done: false },
      ] as never);
    });
    await act(async () => {
      fireEvent.click(accept);
    });

    expect(window.sendMessage).not.toHaveBeenCalled();
  });
});

describe("a chat invite card's join on GO's task list (GO)", () => {
  /** The node's answers to the joins sent, one by one. */
  let sendAnswers: ((response: unknown) => void)[];

  const accept = async () => {
    const button = await screen.findByText('accept fee');
    await act(async () => {
      fireEvent.click(button);
    });
  };

  beforeEach(() => {
    window.localStorage.clear();
    vi.mocked(getFee).mockReset();
    vi.mocked(getFee).mockResolvedValue({ fee: '0.01' } as never);
    sendAnswers = [];
    window.sendMessage = vi.fn(
      () =>
        new Promise((resolve) => {
          sendAnswers.push(resolve);
        })
    ) as never;
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  afterEach(() => {
    delete window.sendMessage;
    vi.restoreAllMocks();
  });

  it('is there from the moment its fee is accepted; the join sent takes its place', async () => {
    const store = renderCard();
    await pressJoin();
    await accept();

    expect(window.sendMessage).toHaveBeenCalledTimes(1);
    expect(records(store)).toEqual([{ type: 'joining-group', groupId: 7 }]);

    await act(async () => {
      sendAnswers[0]({ signature: 'seven' });
    });
    expect(store.get(txListAtom)).toEqual([
      expect.objectContaining({
        type: 'joined-group',
        groupId: 7,
        signature: 'seven',
        done: false,
      }),
    ]);
    expect(screen.getByText('invite.joined').closest('button')).toBeDisabled();
  });

  it('is replaced, for a closed group, by the request that was sent', async () => {
    vi.mocked(getReticulumGroupMetadata).mockResolvedValueOnce({
      groupId: 7,
      groupName: 'Seven',
      isOpen: false,
      memberCount: 3,
    } as never);
    const store = renderCard();
    const apply = await screen.findByText('invite.apply');
    await act(async () => {
      fireEvent.click(apply);
    });
    await accept();
    expect(records(store)).toEqual([{ type: 'joining-group', groupId: 7 }]);

    await act(async () => {
      sendAnswers[0]({ signature: 'seven' });
    });
    expect(store.get(txListAtom)).toEqual([
      expect.objectContaining({
        type: 'joined-group-request',
        groupId: 7,
        signature: 'seven',
      }),
    ]);
  });

  it('is taken off when the node refuses the join, so it can be tried again', async () => {
    const store = renderCard();
    await pressJoin();
    await accept();
    await act(async () => {
      sendAnswers[0]({ error: 'refused' });
    });

    expect(records(store)).toEqual([]);
    expect(await screen.findByText('action.join_group')).not.toBeDisabled();
  });

  it("is kept off the next account's task list, and the card keeps no Join state for it, when the node answers after the account changed", async () => {
    const store = renderCard();
    await pressJoin();
    await accept();
    switchAccount(store);
    await act(async () => {
      sendAnswers[0]({ signature: 'seven' });
    });

    expect(records(store)).toEqual([]);
    expect(
      window.localStorage.getItem('reticulum-group-invite-action:7')
    ).toBeNull();
    expect(await screen.findByText('action.join_group')).not.toBeDisabled();
  });

  it('sends nothing when the account is in the group by the time its fee is accepted', async () => {
    const store = renderCard();
    await pressJoin();
    const button = await screen.findByText('accept fee');
    act(() => {
      store.set(memberGroupsAtom, [{ groupId: 7 }] as never);
    });
    await act(async () => {
      fireEvent.click(button);
    });

    expect(window.sendMessage).not.toHaveBeenCalled();
    expect(records(store)).toEqual([]);
  });
});
