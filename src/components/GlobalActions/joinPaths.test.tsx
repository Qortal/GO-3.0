import { createContext, type ReactNode } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { createStore, Provider } from 'jotai';
import i18n from 'i18next';
import { I18nextProvider } from 'react-i18next';

// One fee lookup for every Join, whichever way its file imports it.
const { getFee } = vi.hoisted(() => ({ getFee: vi.fn() }));
vi.mock('../../background/background', () => ({ getFee }));
vi.mock('../../background/background.ts', () => ({ getFee }));
vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://node',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));
vi.mock('../../i18n/i18n', async () => ({
  default: (await import('i18next')).default,
}));
vi.mock('../Group/reticulumGroupScore', () => ({
  ensureReticulumGroupScore: vi.fn(),
  getReticulumGroupScoreColor: () => '#000',
  useReticulumGroupScore: () => null,
  useReticulumGroupScoreSnapshot: () => ({ groups: {}, holdings: {} }),
}));
vi.mock('../Group/ReticulumGroupLevel', () => ({
  GroupScoreBadge: () => null,
}));
vi.mock('../Group/CachedAvatars', () => ({
  CachedGroupAvatar: () => null,
  CachedUserAvatar: () => null,
}));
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

import { QORTAL_APP_CONTEXT } from '../../App';
import {
  memberGroupsAtom,
  memberGroupsLoadedAddressAtom,
  rawWalletAtom,
  txListAtom,
  userInfoAtom,
} from '../../atoms/global';
import { useModal } from '../../hooks/useModal';
import { lightTheme } from '../../styles/theme-light';
import { executeEvent } from '../../utils/events';
import { ReticulumEventLinkPreviews } from '../Chat/ReticulumEventLinkPreview';
import { ReticulumGroupInvitePreviews } from '../Chat/ReticulumGroupInvitePreview';
import { AddGroupList } from '../Group/AddGroupList';
import { JoinGroup } from './JoinGroup';

i18n.init({ lng: 'en', fallbackLng: 'en', resources: { en: { core: {} } } });

const seven = { groupId: 7, groupName: 'Seven', isOpen: true, memberCount: 3 };
const FIRST = `Q${'F'.repeat(33)}`;
const INVITE_LINK = 'qortal://use-group/action-join/groupid-7';
const EVENT_LINK =
  'qortal://use-group/action-calendar/groupid-7/eventid-14f883c2-6636-4b18-8f4b-bfd6f6f6e07c';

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

/** GO signed in as FIRST, not in group 7, with `children` on screen. */
const renderGo = (children: ReactNode) => {
  const store = createStore();
  store.set(memberGroupsAtom, [] as never);
  store.set(txListAtom, [] as never);
  store.set(rawWalletAtom, { address0: FIRST } as never);
  store.set(userInfoAtom, { address: FIRST } as never);
  store.set(memberGroupsLoadedAddressAtom, FIRST as never);
  render(
    <Provider store={store}>
      <ThemeProvider theme={lightTheme}>
        <I18nextProvider i18n={i18n}>
          <FeeDialog>{children}</FeeDialog>
        </I18nextProvider>
      </ThemeProvider>
    </Provider>
  );
  return store;
};

const findGroups = (
  <AddGroupList
    initialSelectedGroup={seven}
    onJoinedGroupOpen={vi.fn()}
    onOverviewClose={vi.fn()}
    overviewOnly
    setInfoSnack={vi.fn()}
    setOpenSnack={vi.fn()}
  />
);

/** Find groups' Join of Seven, whatever it says. */
const findGroupsJoin = () =>
  screen.getByRole('button', { hidden: true, name: /card_action_aria/ });

const click = async (element: Element) => {
  await act(async () => {
    fireEvent.click(element);
  });
};

const acceptFee = async () => click(await screen.findByText('accept fee'));

/** The node's answers to the joins sent, one by one. */
let sendAnswers: ((response: unknown) => void)[];
const answerFirstJoin = () =>
  act(async () => {
    sendAnswers[0]({ signature: 'seven' });
  });

beforeEach(() => {
  window.localStorage.clear();
  global.fetch = vi.fn(async (url: string) =>
    String(url).includes('limit=0')
      ? new Response(JSON.stringify([seven]))
      : new Response(JSON.stringify({ ...seven, owner: FIRST }))
  ) as unknown as typeof fetch;
  getFee.mockReset();
  getFee.mockResolvedValue({ fee: '0.01' });
  sendAnswers = [];
  window.sendMessage = vi.fn(
    () =>
      new Promise((resolve) => {
        sendAnswers.push(resolve);
      })
  ) as never;
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  delete window.sendMessage;
  vi.restoreAllMocks();
});

describe("one paid join of a group, between a chat card's Join and the others (GO)", () => {
  it("offers no Join in Find groups while a chat invite card's join is being sent, nor once it was sent", async () => {
    renderGo(
      <>
        <ReticulumGroupInvitePreviews source={INVITE_LINK} />
        {findGroups}
      </>
    );
    await click(await screen.findByText('action.join_group'));
    await acceptFee();
    expect(window.sendMessage).toHaveBeenCalledTimes(1);

    expect(findGroupsJoin()).toBeDisabled();
    expect(findGroupsJoin()).toHaveTextContent('find_groups.action_pending');
    await click(findGroupsJoin());
    expect(screen.queryByText('accept fee')).not.toBeInTheDocument();

    await answerFirstJoin();
    expect(findGroupsJoin()).toBeDisabled();
    expect(getFee).toHaveBeenCalledTimes(1);
    expect(window.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("offers no Join in the join window while a chat invite card's join is being sent", async () => {
    renderGo(
      <>
        <ReticulumGroupInvitePreviews source={INVITE_LINK} />
        <JoinGroup />
      </>
    );
    await click(await screen.findByText('action.join_group'));
    await acceptFee();
    expect(window.sendMessage).toHaveBeenCalledTimes(1);

    await act(async () => {
      executeEvent('globalActionJoinGroup', { groupId: '7' });
    });
    const close = await screen.findByText('action.close');
    const joinWindow = close.closest('[role="dialog"]') as HTMLElement;
    const windowJoin = await within(joinWindow).findByText(
      'find_groups.action_pending'
    );
    expect(windowJoin.closest('button')).toBeDisabled();
    expect(getFee).toHaveBeenCalledTimes(1);
    expect(window.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("offers no Join on a second invite card of the group while the first card's join is being sent, nor once it was sent", async () => {
    renderGo(
      <>
        <ReticulumGroupInvitePreviews source={INVITE_LINK} />
        <ReticulumGroupInvitePreviews source={INVITE_LINK} />
      </>
    );
    const [first] = await screen.findAllByText('action.join_group');
    await click(first);
    await acceptFee();
    expect(window.sendMessage).toHaveBeenCalledTimes(1);

    expect(screen.queryByText('action.join_group')).not.toBeInTheDocument();
    const pending = screen.getAllByText('invite.pending');
    expect(pending).toHaveLength(2);
    for (const label of pending) {
      expect(label.closest('button')).toBeDisabled();
    }

    await answerFirstJoin();
    expect(screen.queryByText('action.join_group')).not.toBeInTheDocument();
    expect(window.sendMessage).toHaveBeenCalledTimes(1);
  });

  it("offers no Join in Find groups while a calendar event card's join is being sent", async () => {
    renderGo(
      <>
        <ReticulumEventLinkPreviews source={EVENT_LINK} />
        {findGroups}
      </>
    );
    await click(await screen.findByText('Join'));
    await acceptFee();
    expect(window.sendMessage).toHaveBeenCalledTimes(1);

    expect(findGroupsJoin()).toBeDisabled();
    await click(findGroupsJoin());
    expect(screen.queryByText('accept fee')).not.toBeInTheDocument();
    expect(getFee).toHaveBeenCalledTimes(1);
    expect(window.sendMessage).toHaveBeenCalledTimes(1);
  });
});
