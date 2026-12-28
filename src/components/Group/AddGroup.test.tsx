import { createContext, type ReactNode } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createStore, Provider } from 'jotai';
import i18n from '../../i18n/i18n';

vi.mock('../../App', () => ({
  getBaseApiReact: () => 'http://node',
  QORTAL_APP_CONTEXT: createContext({ show: vi.fn() }),
}));
vi.mock('../../background/background.ts', () => ({
  getFee: vi.fn(async () => ({ fee: '0.01' })),
}));
vi.mock('./UserListOfInvites', () => ({ UserListOfInvites: () => null }));

import { QORTAL_APP_CONTEXT } from '../../App';
import { txListAtom } from '../../atoms/global';
import { subscribeToEvent, unsubscribeFromEvent } from '../../utils/events';
import { AddGroup } from './AddGroup';

/** GO's messages at the bottom of the screen. */
const onMessage = vi.fn();
const messages = () =>
  onMessage.mock.calls.map(([event]) => event.detail?.message);
const show = vi.fn(async () => undefined);
const sendMessage = vi.fn(async () => ({ signature: 'sig' }));

const openForm = () => {
  const store = createStore();
  const Context = QORTAL_APP_CONTEXT.Provider as (props: {
    children: ReactNode;
    value: unknown;
  }) => ReactNode;
  render(
    <Provider store={store}>
      <Context value={{ show }}>
        <AddGroup address="Qme" open setOpen={vi.fn()} />
      </Context>
    </Provider>
  );
  return store;
};

const fill = (name: string, description: string) => {
  fireEvent.change(screen.getByLabelText('Group name'), {
    target: { value: name },
  });
  fireEvent.change(screen.getByLabelText('Description'), {
    target: { value: description },
  });
};
const create = () =>
  fireEvent.click(screen.getByRole('button', { name: 'Create Group' }));

describe('creating a group', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.stubGlobal('sendMessage', sendMessage);
    subscribeToEvent('openGlobalSnackBar', onMessage);
  });
  afterEach(() => {
    unsubscribeFromEvent('openGlobalSnackBar', onMessage);
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('counts the name and the description as the chain does', () => {
    openForm();
    fill('Друзья', 'Привет');
    expect(screen.getByText('12 / 32')).toBeInTheDocument();
    expect(screen.getByText('12 / 128')).toBeInTheDocument();
  });

  it('refuses a description the chain has no room for, before any fee', async () => {
    openForm();
    fill('Friends', 'Ж'.repeat(65));
    expect(screen.getByText('130 / 128')).toBeInTheDocument();
    create();
    await waitFor(() =>
      expect(messages()).toEqual([
        'Description is too long. Please shorten it.',
      ])
    );
    expect(show).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it.each([
    ['too long', 'Ж'.repeat(17)],
    ['too short', 'ab'],
  ])('refuses a name that is %s, before any fee', async (_why, name) => {
    openForm();
    fill(name, 'A group');
    create();
    await waitFor(() =>
      expect(messages()).toEqual([
        expect.stringMatching(/^The name must be 3 to 32 characters long/),
      ])
    );
    expect(show).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('sends the name and the description without the spaces a keyboard adds', async () => {
    const store = openForm();
    fill('Qortal  devs ', 'For developers ');
    create();
    await waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith(
        'createGroup',
        expect.objectContaining({
          groupName: 'Qortal devs',
          groupDescription: 'For developers',
        })
      )
    );
    await waitFor(() => expect(store.get(txListAtom)).toHaveLength(1));
    expect((store.get(txListAtom)[0] as { label: string }).label).toContain(
      'Qortal devs:'
    );
  });

  it('shows the spelling the chain uses before the group is created', async () => {
    openForm();
    fill('Team™', 'A group');
    fireEvent.blur(screen.getByLabelText('Group name'));
    expect(screen.getByLabelText('Group name')).toHaveValue('TeamTM');
    create();
    await waitFor(() =>
      expect(sendMessage).toHaveBeenCalledWith(
        'createGroup',
        expect.objectContaining({ groupName: 'TeamTM' })
      )
    );
  });

  it('takes a name and a description that just fit', async () => {
    openForm();
    fill('Ж'.repeat(16), 'Ж'.repeat(64));
    create();
    await waitFor(() => expect(sendMessage).toHaveBeenCalledTimes(1));
  });
});
