import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n/i18n';

const mocks = vi.hoisted(() => ({
  downloadFromLocation: vi.fn(),
  setInfoSnack: vi.fn(),
}));

vi.mock('../../App', async () => {
  const { createContext: create } = await import('react');
  return {
    QORTAL_APP_CONTEXT: create({ downloadResource: () => {} }),
    getBaseApiReact: () => '',
  };
});
vi.mock('../../utils/downloadFromLocation', () => ({
  downloadFromLocation: mocks.downloadFromLocation,
}));

import { AttachmentCard } from './AttachmentEmbed';

const save = () => {
  render(
    <AttachmentCard
      encryptionType={undefined}
      errorMsg=""
      external={null}
      isLoadingParent={false}
      openExternal={() => {}}
      owner="alice"
      resourceData={{
        service: 'ATTACHMENT',
        name: 'alice',
        identifier: 'a1',
        fileName: 'report.pdf',
        mimeType: 'application/pdf',
      }}
      resourceDetails={{ status: { status: 'READY' } }}
      selectedGroupId={1}
      setInfoSnack={mocks.setInfoSnack}
      setOpenSnack={() => {}}
    />
  );
  fireEvent.click(screen.getByText('Save to disk'));
};

describe('an attachment in a chat', () => {
  beforeAll(async () => {
    await i18n.changeLanguage('en');
  });

  beforeEach(() => {
    mocks.setInfoSnack.mockReset();
  });

  it('says the name the saved file got', async () => {
    mocks.downloadFromLocation.mockResolvedValue({
      success: true,
      filePath: 'content://media/9',
      fileUri: 'content://media/9',
      fileName: 'report (1).pdf',
    });
    save();
    await waitFor(() =>
      expect(mocks.setInfoSnack).toHaveBeenCalledWith({
        type: 'success',
        message: 'Saved to Documents/Qortal Go/Documents/report (1).pdf',
      })
    );
  });

  it('says why a save failed', async () => {
    mocks.downloadFromLocation.mockResolvedValue({
      success: false,
      error: 'disk full',
    });
    save();
    await waitFor(() =>
      expect(mocks.setInfoSnack).toHaveBeenCalledWith({
        type: 'error',
        message: 'disk full',
      })
    );
  });
});
