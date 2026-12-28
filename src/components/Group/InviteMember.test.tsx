import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n, { ensureLanguageLoaded } from '../../i18n/i18n';
import { getFee } from '../../background/background.ts';
import { InviteMember } from './InviteMember';

vi.mock('../../App', () => ({ getBaseApiReact: () => 'http://node' }));
vi.mock('../../background/background.ts', () => ({ getFee: vi.fn() }));
vi.mock('../../hooks/useNameSearch', () => ({
  useNameSearch: () => ({ results: [], isLoading: false }),
}));

const setInfoSnack = vi.fn();
const setOpenSnack = vi.fn();
const sendMessage = vi.fn();

const invite = (invitee: string, show: () => Promise<unknown>) => {
  render(
    <InviteMember
      groupId={42}
      setInfoSnack={setInfoSnack}
      setOpenSnack={setOpenSnack}
      show={show}
    />
  );
  // The other combobox is the expiry list.
  fireEvent.change(screen.getByPlaceholderText('Name or address'), {
    target: { value: invitee },
  });
  fireEvent.click(screen.getByRole('button', { name: /invite/i }));
};

describe('inviting someone to a group', () => {
  beforeEach(async () => {
    await i18n.changeLanguage('en');
    vi.mocked(getFee).mockResolvedValue({ timestamp: 1, fee: '0.01' });
    vi.stubGlobal('sendMessage', sendMessage);
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.clearAllMocks();
  });

  it('is quiet when the fee is declined', async () => {
    const show = vi.fn(() => Promise.reject({ isCanceled: true }));
    invite('alice', show);
    await waitFor(() => expect(show).toHaveBeenCalled());
    await Promise.resolve();
    expect(setInfoSnack).not.toHaveBeenCalled();
    expect(setOpenSnack).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: /invite/i })).toBeEnabled();
  });

  it.each([
    [new Error('No connection'), 'No connection'],
    [{ message: 'Not an admin' }, 'Not an admin'],
    [undefined, 'An error occurred'],
  ])('says what went wrong (%o)', async (reason, message) => {
    sendMessage.mockRejectedValue(reason);
    invite(
      'alice',
      vi.fn(async () => undefined)
    );
    await waitFor(() =>
      expect(setInfoSnack).toHaveBeenCalledWith({ type: 'error', message })
    );
  });

  it('refuses a name with invisible characters in the chosen language', async () => {
    await ensureLanguageLoaded('de');
    await i18n.changeLanguage('de');
    const show = vi.fn();
    render(
      <InviteMember
        groupId={42}
        setInfoSnack={setInfoSnack}
        setOpenSnack={setOpenSnack}
        show={show}
      />
    );
    fireEvent.change(screen.getByPlaceholderText('Name or address'), {
      target: { value: 'ali\u200bce' },
    });
    fireEvent.click(screen.getByRole('button', { name: /einladen/i }));
    expect(setInfoSnack).toHaveBeenCalledWith({
      type: 'error',
      message: 'Namen mit unsichtbaren Zeichen können nicht eingeladen werden.',
    });
    expect(show).not.toHaveBeenCalled();
  });
});
