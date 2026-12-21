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
vi.mock('../../i18n/i18n', async () => ({
  default: (await import('i18next')).default,
}));
vi.mock('../Group/ReticulumGroupAbout', () => ({
  getReticulumGroupMetadata: vi.fn(async () => ({
    groupId: 7,
    groupName: 'Seven',
    isOpen: true,
    memberCount: 3,
  })),
}));

import { QORTAL_APP_CONTEXT } from '../../App';
import {
  memberGroupsAtom,
  memberGroupsLoadedAddressAtom,
  rawWalletAtom,
  txListAtom,
  userInfoAtom,
} from '../../atoms/global';
import { getFee } from '../../background/background';
import { useModal } from '../../hooks/useModal';
import { lightTheme } from '../../styles/theme-light';
import { checkTransactionFee } from '../../transactions/paymentSafety';
import { ReticulumEventLinkPreviews } from './ReticulumEventLinkPreview';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const FIRST = `Q${'F'.repeat(33)}`;
const NEXT = `Q${'N'.repeat(33)}`;
const EVENT_LINK =
  'qortal://use-group/action-calendar/groupid-7/eventid-14f883c2-6636-4b18-8f4b-bfd6f6f6e07c';
type Store = ReturnType<typeof createStore>;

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

/**
 * A calendar event link of group 7, which FIRST is not a member of, so its
 * card offers Join; GO's task list holds `txList`.
 */
const renderCard = (txList: object[] = []) => {
  const store = createStore();
  store.set(memberGroupsAtom, [] as never);
  store.set(txListAtom, txList as never);
  store.set(rawWalletAtom, { address0: FIRST } as never);
  store.set(userInfoAtom, { address: FIRST } as never);
  store.set(memberGroupsLoadedAddressAtom, FIRST as never);
  render(
    <Provider store={store}>
      <ThemeProvider theme={lightTheme}>
        <I18nextProvider i18n={i18n}>
          <FeeDialog>
            <ReticulumEventLinkPreviews source={EVENT_LINK} />
          </FeeDialog>
        </I18nextProvider>
      </ThemeProvider>
    </Provider>
  );
  return store;
};

const switchAccount = (store: Store) =>
  act(() => {
    store.set(rawWalletAtom, { address0: NEXT } as never);
    store.set(userInfoAtom, { address: NEXT } as never);
  });

const pressJoin = async () => {
  const join = await screen.findByText('Join');
  await act(async () => {
    fireEvent.click(join);
  });
};

const types = (store: Store) =>
  (store.get(txListAtom) as { type: string }[]).map((record) => record.type);

const records = (store: Store) =>
  (store.get(txListAtom) as { type: string; groupId: number }[]).map(
    ({ type, groupId }) => ({ type, groupId })
  );

/** Another account unlocked, before its account info is in. */
const unlockNext = (store: Store) =>
  act(() => {
    store.set(rawWalletAtom, { address0: NEXT } as never);
  });

let feeAnswer: (fee: object) => void;
const answerFee = () =>
  act(async () => {
    feeAnswer({ fee: '0.01' });
  });
const accept = async () => {
  const button = await screen.findByText('accept fee');
  await act(async () => {
    fireEvent.click(button);
  });
};

/** The node's answers to the joins sent, one by one. */
let sendAnswers: ((response: unknown) => void)[];

beforeEach(() => {
  vi.mocked(getFee).mockReset();
  vi.mocked(getFee).mockImplementation(
    () =>
      new Promise((resolve) => {
        feeAnswer = resolve;
      }) as never
  );
  sendAnswers = [];
  window.sendMessage = vi.fn(
    () =>
      new Promise((resolve) => {
        sendAnswers.push(resolve);
      })
  ) as never;
});

afterEach(() => {
  delete window.sendMessage;
  vi.restoreAllMocks();
});

describe("a calendar event card's Join belongs to the account that pressed it (GO)", () => {
  it('joins for the account that pressed Join while it stays signed in', async () => {
    const store = renderCard();
    await pressJoin();
    await answerFee();
    await accept();
    expect(window.sendMessage).toHaveBeenCalledWith(
      'joinGroup',
      expect.objectContaining({ groupId: 7 })
    );
    await act(async () => {
      sendAnswers[0]({ signature: 'seven' });
    });

    expect(types(store)).toEqual(['joined-group']);
  });

  it('asks nothing when another account is signed in by the time the fee is known', async () => {
    const store = renderCard();
    await pressJoin();
    switchAccount(store);
    await answerFee();

    expect(screen.queryByText('accept fee')).not.toBeInTheDocument();
    expect(window.sendMessage).not.toHaveBeenCalled();
  });

  it('sends nothing when another account is signed in by the time the fee is accepted', async () => {
    const store = renderCard();
    await pressJoin();
    await answerFee();
    const button = await screen.findByText('accept fee');
    switchAccount(store);
    await act(async () => {
      fireEvent.click(button);
    });

    expect(window.sendMessage).not.toHaveBeenCalled();
    expect(types(store)).toEqual([]);
  });

  it("keeps the join off the next account's task list when the node answers after the account changed", async () => {
    const store = renderCard();
    await pressJoin();
    await answerFee();
    await accept();
    expect(window.sendMessage).toHaveBeenCalledTimes(1);
    switchAccount(store);
    await act(async () => {
      sendAnswers[0]({ signature: 'seven' });
    });

    expect(types(store)).toEqual([]);
  });
});

describe("a calendar event card's Join and a join on its way (GO)", () => {
  it('is off while the join window or Find groups is still sending a join of the group', async () => {
    renderCard([{ type: 'joining-group', groupId: 7, done: false }]);

    const pending = await screen.findByText('calendar.pending');
    expect(pending.closest('button')).toBeDisabled();
    expect(screen.queryByText('Join')).not.toBeInTheDocument();
  });

  it('sends nothing when a join of the group went out while its confirmation was up', async () => {
    const store = renderCard();
    await pressJoin();
    await answerFee();
    const button = await screen.findByText('accept fee');
    // The join window's join of the group, being sent.
    act(() => {
      store.set(txListAtom, [
        { type: 'joining-group', groupId: 7, done: false },
      ] as never);
    });
    await act(async () => {
      fireEvent.click(button);
    });

    expect(window.sendMessage).not.toHaveBeenCalled();
    expect(types(store)).toEqual(['joining-group']);
  });

  it('says why when GO refuses the fee, and asks nothing', async () => {
    let refusal: Error | undefined;
    try {
      checkTransactionFee('2.5', 'JOIN_GROUP');
    } catch (error) {
      refusal = error as Error;
    }
    vi.mocked(getFee).mockRejectedValue(refusal);
    renderCard();
    await pressJoin();

    expect(await screen.findByRole('alert')).toHaveTextContent(
      refusal?.message as string
    );
    expect(screen.queryByText('accept fee')).not.toBeInTheDocument();
    expect(window.sendMessage).not.toHaveBeenCalled();
  });
});

describe("a calendar event card's join on GO's task list (GO)", () => {
  it('is there from the moment its fee is accepted; the join sent takes its place', async () => {
    const store = renderCard();
    await pressJoin();
    await answerFee();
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
  });

  it('is taken off when the node refuses the join, which says why', async () => {
    const store = renderCard();
    await pressJoin();
    await answerFee();
    await accept();
    await act(async () => {
      sendAnswers[0]({ error: 'refused' });
    });

    expect(records(store)).toEqual([]);
    expect(await screen.findByRole('alert')).toHaveTextContent('refused');
    expect(await screen.findByText('Join')).not.toBeDisabled();
  });

  it('sends nothing when the account is in the group by the time its fee is accepted', async () => {
    const store = renderCard();
    await pressJoin();
    await answerFee();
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

describe("a calendar event card says why its join didn't go, in GO's words (GO)", () => {
  it("says the join didn't go when the fee can't be looked up", async () => {
    vi.mocked(getFee).mockRejectedValue(new TypeError('Failed to fetch'));
    renderCard();
    await pressJoin();

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('calendar.sourceGroupJoinError');
    expect(alert).not.toHaveTextContent('Failed to fetch');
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
    unlockNext(store);
    await act(async () => {
      feeRefused(new TypeError('Failed to fetch'));
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  it("says nothing to another account signed in by the time the node refused, and keeps the join off that account's task list", async () => {
    const store = renderCard();
    await pressJoin();
    await answerFee();
    await accept();
    unlockNext(store);
    await act(async () => {
      sendAnswers[0]({ error: 'refused' });
    });

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
    expect(records(store)).toEqual([]);
  });
});
