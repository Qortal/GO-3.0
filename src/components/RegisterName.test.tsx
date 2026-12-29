import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../i18n/i18n';
import { executeEvent } from '../utils/events';
import { RegisterName } from './RegisterName';

vi.mock('../App', () => ({ getBaseApiReact: () => 'http://node' }));
vi.mock('../utils/globalApi', () => ({
  getBaseApiReact: () => 'http://node',
}));
vi.mock('../background/background.ts', () => ({
  getFee: vi.fn(async () => ({ fee: '1.25' })),
}));

const FREE = { status: 404, body: { error: 401, message: 'name unknown' } };
const TAKEN = { status: 200, body: { name: 'alice', owner: 'Qalice' } };

const json = ({ status, body }: { status: number; body: unknown }) => ({
  status,
  json: async () => body,
});
const fetchMock = vi.fn();
const sendMessage = vi.fn(async () => ({ signature: 'sig' }));

const openDialog = async (detail = {}) => {
  render(
    <RegisterName
      balance={10}
      setInfoSnack={vi.fn()}
      setOpenSnack={vi.fn()}
      show={vi.fn()}
      userInfo={{ address: 'Qme' }}
    />
  );
  await act(async () => executeEvent('openRegisterName', detail));
};
const type = (value: string) =>
  fireEvent.change(screen.getByRole('textbox'), { target: { value } });
/** Past the wait for the typing to stop, and the answer read. */
const settle = () => act(async () => vi.advanceTimersByTimeAsync(600));
const registerButton = () =>
  screen.getByRole('button', { name: /register name/i });

describe('choosing a name to register', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.useFakeTimers();
    vi.stubGlobal('fetch', fetchMock);
    vi.stubGlobal('sendMessage', sendMessage);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    fetchMock.mockReset();
    sendMessage.mockClear();
  });

  it('lets a free name be registered', async () => {
    fetchMock.mockResolvedValue(json(FREE));
    await openDialog();
    type('bob');
    await settle();
    expect(screen.getByText('bob is available')).toBeInTheDocument();
    expect(registerButton()).toBeEnabled();
  });

  it('has the name it was opened for, checked as if it was typed', async () => {
    fetchMock.mockResolvedValue(json(FREE));
    await openDialog({ name: 'newcomer' });
    expect(screen.getByRole('textbox')).toHaveValue('newcomer');
    await settle();
    expect(screen.getByText('newcomer is available')).toBeInTheDocument();
    expect(sendMessage).not.toHaveBeenCalled();
  });

  it('shows the spelling that is registered before it is paid for', async () => {
    fetchMock.mockResolvedValue(json(FREE));
    await openDialog();
    type('Team™ ');
    await settle();
    expect(screen.getByText('TeamTM is available')).toBeInTheDocument();

    // A tap on Register leaves the field first. That must not start the check
    // again, or the button would be off when the tap arrives.
    fireEvent.blur(screen.getByRole('textbox'));
    expect(screen.getByRole('textbox')).toHaveValue('TeamTM');
    expect(registerButton()).toBeEnabled();
    fireEvent.click(registerButton());
    await settle();
    expect(sendMessage).toHaveBeenCalledWith(
      'registerName',
      expect.objectContaining({ name: 'TeamTM' })
    );
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('does not call a name free when the node could not be asked', async () => {
    fetchMock.mockRejectedValueOnce(new TypeError('Failed to fetch'));
    await openDialog();
    type('alice');
    await settle();
    expect(screen.queryByText(/is available/)).not.toBeInTheDocument();
    expect(
      screen.getByText(/Could not check whether this name is free/)
    ).toBeInTheDocument();
    expect(registerButton()).toBeDisabled();

    fetchMock.mockResolvedValueOnce(json(TAKEN));
    fireEvent.click(screen.getByRole('button', { name: 'Retry' }));
    await settle();
    expect(screen.getByText('alice is unavailable')).toBeInTheDocument();
    expect(registerButton()).toBeDisabled();
  });

  it('drops the answer for an older spelling', async () => {
    let answerOld: (value: unknown) => void;
    fetchMock.mockReturnValueOnce(
      new Promise((resolve) => {
        answerOld = resolve;
      })
    );
    await openDialog();
    type('alic');
    await settle();

    fetchMock.mockResolvedValueOnce(json(TAKEN));
    type('alice');
    await settle();
    await act(async () => answerOld(json(FREE)));
    expect(screen.getByText('alice is unavailable')).toBeInTheDocument();
    expect(registerButton()).toBeDisabled();
  });

  it('takes the last answer away as soon as the text changes', async () => {
    fetchMock.mockResolvedValue(json(FREE));
    await openDialog();
    type('bob');
    await settle();
    expect(registerButton()).toBeEnabled();

    type('bobb');
    expect(registerButton()).toBeDisabled();
    expect(screen.queryByText(/is available/)).not.toBeInTheDocument();
  });

  it('says how long a name can be', async () => {
    fetchMock.mockResolvedValue(json(FREE));
    await openDialog();
    type('Ж'.repeat(21));
    await settle();
    expect(
      screen.getByText(/The name must be 3 to 40 characters long/)
    ).toBeInTheDocument();
    expect(registerButton()).toBeDisabled();
  });
});
