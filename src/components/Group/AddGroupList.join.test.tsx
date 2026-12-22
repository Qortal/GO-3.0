import { createContext, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://node',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));
vi.mock('../../background/background.ts', () => ({ getFee: vi.fn() }));
vi.mock('./reticulumGroupScore', () => ({
  ensureReticulumGroupScore: vi.fn(),
  useReticulumGroupScoreSnapshot: () => ({ groups: {}, holdings: {} }),
}));
vi.mock('./ReticulumGroupLevel', () => ({ GroupScoreBadge: () => null }));
vi.mock('./CachedAvatars', () => ({
  CachedGroupAvatar: () => null,
  CachedUserAvatar: () => null,
}));
// jsdom lays nothing out: the list of groups gets a size to show its rows.
vi.mock('react-virtualized', async (importOriginal) => {
  const actual = await importOriginal<typeof import('react-virtualized')>();
  return {
    ...actual,
    AutoSizer: ({
      children,
    }: {
      children: (size: { height: number; width: number }) => ReactNode;
    }) => children({ height: 900, width: 400 }),
  };
});

import { QORTAL_APP_CONTEXT } from '../../App';
import {
  memberGroupsAtom,
  rawWalletAtom,
  txListAtom,
  userInfoAtom,
} from '../../atoms/global';
import { getFee } from '../../background/background.ts';
import { useModal } from '../../hooks/useModal';
import { lightTheme } from '../../styles/theme-light';
import { checkTransactionFee } from '../../transactions/paymentSafety';
import { executeEvent } from '../../utils/events';
import { JoinGroup } from '../GlobalActions/JoinGroup';
import { AddGroupList } from './AddGroupList';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const seven = { groupId: 7, groupName: 'Seven', isOpen: true, memberCount: 3 };
const FIRST = `Q${'F'.repeat(33)}`;
const NEXT = `Q${'N'.repeat(33)}`;
type Store = ReturnType<typeof createStore>;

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

/**
 * Find groups showing Seven, signed in as FIRST, with GO's task list holding
 * `txList`; the join window is there too, as in App.
 */
const renderFindGroups = (txList: object[] = [], group: object = seven) => {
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
            <AddGroupList
              initialSelectedGroup={group}
              onJoinedGroupOpen={vi.fn()}
              onOverviewClose={vi.fn()}
              overviewOnly
              setInfoSnack={vi.fn()}
              setOpenSnack={vi.fn()}
            />
            <JoinGroup />
          </FeeDialog>
        </I18nextProvider>
      </ThemeProvider>
    </Provider>
  );
  return store;
};

/** Find groups' Join of Seven, whatever it says. */
const findGroupsJoin = () =>
  screen.getByRole('button', { hidden: true, name: /card_action_aria/ });

const records = (store: Store) =>
  (store.get(txListAtom) as { type: string; groupId: number }[]).map(
    ({ type, groupId }) => ({ type, groupId })
  );

const acceptFee = async () => {
  const accept = await screen.findByText('accept fee');
  await act(async () => {
    fireEvent.click(accept);
  });
};

const switchAccount = (store: Store) =>
  act(() => {
    store.set(rawWalletAtom, { address0: NEXT } as never);
    store.set(userInfoAtom, { address: NEXT } as never);
  });

const pressFindGroupsJoin = async () => {
  await act(async () => {
    fireEvent.click(findGroupsJoin());
  });
};

/** The join window's dialog, opened by Seven's link. */
const openJoinWindow = async () => {
  await act(async () => {
    executeEvent('globalActionJoinGroup', { groupId: '7' });
  });
  const close = await screen.findByText('action.close');
  return close.closest('[role="dialog"]') as HTMLElement;
};

/** The node's answers to the joins sent, one by one. */
let sendAnswers: ((response: unknown) => void)[];

beforeEach(() => {
  global.fetch = vi.fn(async (url: string) =>
    String(url).includes('limit=0')
      ? new Response(JSON.stringify([seven]))
      : new Response(JSON.stringify({ ...seven, owner: FIRST }))
  ) as unknown as typeof fetch;
  vi.mocked(getFee).mockReset();
  vi.mocked(getFee).mockResolvedValue({ fee: '0.01' } as never);
  sendAnswers = [];
  window.sendMessage = vi.fn(
    () =>
      new Promise((resolve) => {
        sendAnswers.push(resolve);
      })
  ) as never;
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

afterEach(() => {
  delete window.sendMessage;
  vi.restoreAllMocks();
});

describe("Find groups' join on GO's task list", () => {
  it('is there from the moment its fee is accepted; the join sent takes its place', async () => {
    const store = renderFindGroups();
    await pressFindGroupsJoin();
    await acceptFee();

    expect(window.sendMessage).toHaveBeenCalledTimes(1);
    expect(records(store)).toEqual([{ type: 'joining-group', groupId: 7 }]);
    expect(findGroupsJoin()).toBeDisabled();

    await act(async () => {
      sendAnswers[0]({ signature: 'seven' });
    });
    expect(store.get(txListAtom)).toEqual([
      expect.objectContaining({
        type: 'joined-group',
        groupId: 7,
        signature: 'seven',
      }),
    ]);
  });

  it('is replaced, for a closed group, by the request that was sent', async () => {
    const store = renderFindGroups([], { ...seven, isOpen: false });
    await pressFindGroupsJoin();
    await acceptFee();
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

  it("is taken off when the join wasn't sent, so it can be tried again", async () => {
    window.sendMessage = vi.fn(async () => ({ error: 'refused' })) as never;
    const store = renderFindGroups();
    await pressFindGroupsJoin();
    await acceptFee();

    await waitFor(() => expect(records(store)).toEqual([]));
    expect(findGroupsJoin()).not.toBeDisabled();
  });

  it('is never written when the fee is declined', async () => {
    const store = renderFindGroups();
    await pressFindGroupsJoin();
    const decline = await screen.findByText('decline fee');
    await act(async () => {
      fireEvent.click(decline);
    });

    expect(window.sendMessage).not.toHaveBeenCalled();
    expect(records(store)).toEqual([]);
  });

  it("is kept off the next account's task list when the node answers after the account changed", async () => {
    const store = renderFindGroups();
    await pressFindGroupsJoin();
    await acceptFee();
    act(() => {
      store.set(rawWalletAtom, { address0: NEXT } as never);
      store.set(userInfoAtom, { address: NEXT } as never);
    });
    await act(async () => {
      sendAnswers[0]({ signature: 'seven' });
    });

    expect(records(store)).toEqual([]);
  });
});

describe('one paid join of a group, between Find groups and the join window', () => {
  it("offers no Join in the join window while Find groups' join is being sent", async () => {
    renderFindGroups();
    await pressFindGroupsJoin();
    await acceptFee();
    expect(window.sendMessage).toHaveBeenCalledTimes(1);

    const joinWindow = await openJoinWindow();
    const windowJoin = await within(joinWindow).findByText(
      'find_groups.action_pending'
    );
    expect(windowJoin.closest('button')).toBeDisabled();
    await act(async () => {
      fireEvent.click(windowJoin);
    });
    expect(screen.queryByText('accept fee')).not.toBeInTheDocument();
    expect(getFee).toHaveBeenCalledTimes(1);
    expect(window.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("offers no Join in Find groups while the join window's join is being sent", async () => {
    renderFindGroups();
    const joinWindow = await openJoinWindow();
    await within(joinWindow).findByText(/Seven/);
    await act(async () => {
      fireEvent.click(
        joinWindow.querySelector('.MuiDialogActions-root button') as Element
      );
    });
    await acceptFee();
    expect(window.sendMessage).toHaveBeenCalledTimes(1);

    await waitFor(() => expect(findGroupsJoin()).toBeDisabled());
    expect(findGroupsJoin()).toHaveTextContent('find_groups.action_pending');
  });

  it("sends nothing from Find groups when the join window's join went out while Find groups' fee was looked up", async () => {
    let feeAnswer!: (fee: object) => void;
    vi.mocked(getFee)
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            feeAnswer = resolve;
          }) as never
      )
      .mockResolvedValue({ fee: '0.01' } as never);
    const store = renderFindGroups();
    // Find groups' fee lookup is slow; the user joins from the join window.
    await pressFindGroupsJoin();
    const joinWindow = await openJoinWindow();
    await within(joinWindow).findByText(/Seven/);
    await act(async () => {
      fireEvent.click(
        joinWindow.querySelector('.MuiDialogActions-root button') as Element
      );
    });
    await acceptFee();
    expect(window.sendMessage).toHaveBeenCalledTimes(1);

    await act(async () => {
      feeAnswer({ fee: '0.01' });
    });
    const second = screen.queryByText('accept fee');
    if (second)
      await act(async () => {
        fireEvent.click(second);
      });

    expect(window.sendMessage).toHaveBeenCalledTimes(1);
    expect(records(store)).toEqual([{ type: 'joining-group', groupId: 7 }]);
  });

  it('sends nothing from Find groups when the account is in the group by the time its fee is accepted', async () => {
    const store = renderFindGroups();
    await pressFindGroupsJoin();
    const accept = await screen.findByText('accept fee');
    act(() => {
      store.set(memberGroupsAtom, [{ groupId: 7 }] as never);
    });
    await act(async () => {
      fireEvent.click(accept);
    });

    expect(window.sendMessage).not.toHaveBeenCalled();
    expect(records(store)).toEqual([]);
  });
});

describe("Find groups' join belongs to the account that pressed Join (GO)", () => {
  it('asks nothing when another account is signed in by the time the fee is known', async () => {
    let feeAnswer!: (fee: object) => void;
    vi.mocked(getFee).mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          feeAnswer = resolve;
        }) as never
    );
    const store = renderFindGroups();
    await pressFindGroupsJoin();
    switchAccount(store);
    await act(async () => {
      feeAnswer({ fee: '0.01' });
    });

    expect(screen.queryByText('accept fee')).not.toBeInTheDocument();
    expect(window.sendMessage).not.toHaveBeenCalled();
    expect(records(store)).toEqual([]);
  });

  it('sends nothing when another account is signed in by the time the fee is accepted', async () => {
    const store = renderFindGroups();
    await pressFindGroupsJoin();
    const accept = await screen.findByText('accept fee');
    switchAccount(store);
    await act(async () => {
      fireEvent.click(accept);
    });

    expect(window.sendMessage).not.toHaveBeenCalled();
    expect(records(store)).toEqual([]);
    expect(findGroupsJoin()).not.toBeDisabled();
  });
});

describe("Find groups says why its join didn't go (GO)", () => {
  it('says why when GO refuses the fee, and asks and sends nothing', async () => {
    let refusal: Error | undefined;
    try {
      checkTransactionFee('2.5', 'JOIN_GROUP');
    } catch (error) {
      refusal = error as Error;
    }
    vi.mocked(getFee).mockRejectedValue(refusal);
    const store = renderFindGroups();
    await pressFindGroupsJoin();

    expect(
      await screen.findByText(refusal?.message as string)
    ).toBeInTheDocument();
    expect(
      screen.queryByText('find_groups.join_error')
    ).not.toBeInTheDocument();
    expect(screen.queryByText('accept fee')).not.toBeInTheDocument();
    expect(window.sendMessage).not.toHaveBeenCalled();
    expect(records(store)).toEqual([]);
  });

  it("says the join didn't go, in GO's words, for any other failed fee lookup", async () => {
    vi.mocked(getFee).mockRejectedValue(new TypeError('Failed to fetch'));
    renderFindGroups();
    await pressFindGroupsJoin();

    expect(
      await screen.findByText('find_groups.join_error')
    ).toBeInTheDocument();
    expect(screen.queryByText('Failed to fetch')).not.toBeInTheDocument();
  });
});

describe("a Join pressed in the list of groups says why it didn't go (GO)", () => {
  /** Find groups' list, with no group's overview open. */
  const renderList = () => {
    const store = createStore();
    store.set(memberGroupsAtom, [] as never);
    store.set(txListAtom, [] as never);
    store.set(rawWalletAtom, { address0: FIRST } as never);
    store.set(userInfoAtom, { address: FIRST } as never);
    const setInfoSnack = vi.fn();
    const setOpenSnack = vi.fn();
    render(
      <Provider store={store}>
        <ThemeProvider theme={lightTheme}>
          <I18nextProvider i18n={i18n}>
            <FeeDialog>
              <AddGroupList
                onJoinedGroupOpen={vi.fn()}
                onOverviewClose={vi.fn()}
                setInfoSnack={setInfoSnack}
                setOpenSnack={setOpenSnack}
              />
            </FeeDialog>
          </I18nextProvider>
        </ThemeProvider>
      </Provider>
    );
    return { setInfoSnack, setOpenSnack };
  };

  const pressRowJoin = async () => {
    const join = await screen.findByRole('button', {
      name: /card_action_aria/,
    });
    await act(async () => {
      fireEvent.click(join);
    });
  };

  it('when GO refuses the fee', async () => {
    let refusal: Error | undefined;
    try {
      checkTransactionFee('2.5', 'JOIN_GROUP');
    } catch (error) {
      refusal = error as Error;
    }
    vi.mocked(getFee).mockRejectedValue(refusal);
    const { setInfoSnack, setOpenSnack } = renderList();
    await pressRowJoin();

    await waitFor(() =>
      expect(setInfoSnack).toHaveBeenCalledWith({
        type: 'error',
        message: refusal?.message,
      })
    );
    expect(setOpenSnack).toHaveBeenCalledWith(true);
    expect(screen.queryByText('accept fee')).not.toBeInTheDocument();
    expect(window.sendMessage).not.toHaveBeenCalled();
  });

  it("when the fee can't be looked up, in GO's words", async () => {
    vi.mocked(getFee).mockRejectedValue(new TypeError('Failed to fetch'));
    const { setInfoSnack, setOpenSnack } = renderList();
    await pressRowJoin();

    await waitFor(() =>
      expect(setInfoSnack).toHaveBeenCalledWith({
        type: 'error',
        message: 'find_groups.join_error',
      })
    );
    expect(setOpenSnack).toHaveBeenCalledWith(true);
  });

  /** A fee lookup that fails when the test says. */
  const slowFailingFee = () => {
    let fail!: (error: Error) => void;
    vi.mocked(getFee).mockImplementationOnce(
      () =>
        new Promise((_resolve, reject) => {
          fail = reject;
        }) as never
    );
    return (error: Error) =>
      act(async () => {
        fail(error);
      });
  };

  /** Opens Seven's overview from its row. */
  const openOverview = async () => {
    const name = await screen.findByText('Seven');
    await act(async () => {
      fireEvent.click(name);
    });
    return screen.findByRole('dialog');
  };

  it("when the group's overview was closed while the fee was looked up", async () => {
    const failFee = slowFailingFee();
    const { setInfoSnack, setOpenSnack } = renderList();
    const overview = await openOverview();
    await act(async () => {
      fireEvent.click(
        within(overview).getByRole('button', { name: /card_action_aria/ })
      );
    });
    await act(async () => {
      fireEvent.click(
        within(overview).getByRole('button', {
          name: 'find_groups.close_preview',
        })
      );
    });
    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    );
    await failFee(new TypeError('Failed to fetch'));

    await waitFor(() =>
      expect(setInfoSnack).toHaveBeenCalledWith({
        type: 'error',
        message: 'find_groups.join_error',
      })
    );
    expect(setOpenSnack).toHaveBeenCalledWith(true);
  });

  it("once, in the overview, when the group's overview was opened while the fee was looked up", async () => {
    const failFee = slowFailingFee();
    const { setInfoSnack } = renderList();
    await pressRowJoin();
    const overview = await openOverview();
    await failFee(new TypeError('Failed to fetch'));

    expect(
      await within(overview).findByText('find_groups.join_error')
    ).toBeInTheDocument();
    expect(setInfoSnack).not.toHaveBeenCalled();
  });

  it('once when the node refuses the join, and not when the fee is declined', async () => {
    window.sendMessage = vi.fn(async () => ({ error: 'refused' })) as never;
    const { setInfoSnack } = renderList();
    await pressRowJoin();
    await acceptFee();

    await waitFor(() =>
      expect(setInfoSnack).toHaveBeenCalledWith({
        type: 'error',
        message: 'refused',
      })
    );
    expect(setInfoSnack).toHaveBeenCalledTimes(1);

    setInfoSnack.mockClear();
    await pressRowJoin();
    const decline = await screen.findByText('decline fee');
    await act(async () => {
      fireEvent.click(decline);
    });
    expect(setInfoSnack).not.toHaveBeenCalled();
  });
});
