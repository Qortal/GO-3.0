import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

vi.mock('../../plugins/QortalBackground', () => ({
  QortalBackground: {
    showTransferNotification: vi.fn(async () => ({ success: true })),
    dismissTransferNotification: vi.fn(async () => ({ success: true })),
  },
}));
vi.mock('../../utils/platform', () => ({ isCapacitor: () => true }));

import '../../i18n/i18n';
import {
  beginQdnSaveNotification,
  getQdnTransfers,
  minimizeQdnTransfer,
  reportQdnTransferWaiting,
  resetQdnTransfersForTests,
} from '../../utils/qdnDownloadNotifications';
import { QdnDownloadsNotice } from './QdnDownloadsNotice';

describe('a running save in the notification panel', () => {
  beforeEach(() => {
    localStorage.clear();
    resetQdnTransfersForTests();
  });
  afterEach(() => act(() => resetQdnTransfersForTests()));

  it('is cancelled there, and says what it waits for', () => {
    const cancel = vi.fn();
    beginQdnSaveNotification('save:1', 'clip.mp4', {
      stage: 'saving',
      cancel,
    });
    reportQdnTransferWaiting('save:1', 0, 0);
    minimizeQdnTransfer('save:1');
    render(<QdnDownloadsNotice />);

    expect(
      screen.getByText('Waiting for the connection', { exact: false })
    ).toBeInTheDocument();
    expect(screen.getByRole('progressbar')).toHaveAttribute(
      'aria-valuenow',
      '0'
    );
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(cancel).toHaveBeenCalledTimes(1);
    // The row itself brings the card back; its button does not.
    expect(getQdnTransfers()[0].minimized).toBe(true);
  });

  it('has no Cancel for a save that cannot be cancelled', () => {
    beginQdnSaveNotification('save:2', 'clip.mp4', { stage: 'saving' });
    minimizeQdnTransfer('save:2');
    render(<QdnDownloadsNotice />);
    expect(screen.getByText('clip.mp4')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Cancel' })).toBeNull();
  });
});
