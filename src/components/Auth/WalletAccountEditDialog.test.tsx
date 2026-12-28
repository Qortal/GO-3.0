import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ThemeProvider } from '@mui/material/styles';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n/i18n';
import { lightTheme } from '../../styles/theme-light';
import { WalletAccountEditDialog } from './WalletAccountEditDialog';

const onClose = vi.fn();
const onRemove = vi.fn();
const onSave = vi.fn();

const renderDialog = (displayName = 'Savings') =>
  render(
    <ThemeProvider theme={lightTheme}>
      <WalletAccountEditDialog
        open
        onClose={onClose}
        wallet={{ address0: 'QVosNNasvHkNBAQ6rCYVepY3ax8XQsyv1H' }}
        displayName={displayName}
        addressLabel="QVos…yv1H"
        canEditAccountName
        onSave={onSave}
        onRemove={onRemove}
      />
    </ThemeProvider>
  );

const button = (name: string) => screen.getByRole('button', { name });
const question = () =>
  screen.findByRole('dialog', {
    name: i18n.t('auth:entry.wallet_remove_title'),
  });

describe('removing an account from Account details', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('asks first, naming the account and what brings it back', async () => {
    renderDialog();
    fireEvent.click(button('Remove'));

    const asked = await question();
    expect(asked).toHaveTextContent('Savings');
    expect(asked).toHaveTextContent('QVos…yv1H');
    expect(asked).toHaveTextContent(i18n.t('auth:entry.wallet_remove_warning'));
    expect(onRemove).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    // Keeping the account is the first choice.
    expect(button('Cancel')).toHaveFocus();
  });

  it('keeps the account and the open window after Cancel', async () => {
    renderDialog();
    fireEvent.change(
      screen.getByPlaceholderText(
        i18n.t('auth:entry.wallet_edit_note_placeholder')
      ),
      { target: { value: 'a note' } }
    );
    fireEvent.click(button('Remove'));
    await question();
    fireEvent.click(button('Cancel'));

    await waitFor(() =>
      expect(
        screen.queryByText(i18n.t('auth:entry.wallet_remove_title'))
      ).toBeNull()
    );
    expect(onRemove).not.toHaveBeenCalled();
    expect(onClose).not.toHaveBeenCalled();
    fireEvent.click(button('Save'));
    expect(onSave).toHaveBeenCalledWith({ name: '', note: 'a note' });
  });

  it('removes it once confirmed', async () => {
    renderDialog();
    fireEvent.click(button('Remove'));
    await question();
    fireEvent.click(button('Remove'));

    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('shows the short address once for an account without a name', async () => {
    renderDialog('QVos…yv1H');
    fireEvent.click(button('Remove'));
    const asked = await question();
    expect(asked.textContent?.split('QVos…yv1H')).toHaveLength(2);
  });
});
