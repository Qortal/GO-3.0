import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ handleSaveNodeInfo: vi.fn() }));

vi.mock('../../hooks/useAuth', () => ({ useAuth: () => auth }));
vi.mock('../../utils/privateNodeDraft', () => ({
  loadPrivateNodeDraft: vi.fn(async () => null),
  savePrivateNodeDraft: vi.fn(async () => undefined),
}));

import '../../i18n/i18n';
import { MobileNodeConnectionSettings } from './MobileNodeConnectionSettings';

const REFUSED =
  'This address no longer belongs to a Qortal node. Use another one.';

const listsSaved = () =>
  vi
    .mocked(window.sendMessage)
    .mock.calls.filter(([action]) => action === 'setCustomNodes');

const typeAddress = async (url: string) => {
  render(<MobileNodeConnectionSettings />);
  await act(async () => {});
  fireEvent.click(screen.getByText('Add private node'));
  fireEvent.change(screen.getByLabelText('Node URL'), {
    target: { value: url },
  });
  await act(async () => {
    fireEvent.click(screen.getByText('Save and use'));
  });
};

beforeEach(() => {
  auth.handleSaveNodeInfo.mockReset().mockResolvedValue(undefined);
  window.sendMessage = vi.fn(async (action: string) =>
    action === 'getCustomNodesFromStorage' ? [] : true
  ) as never;
});

afterEach(() => {
  delete window.sendMessage;
});

describe('adding a node', () => {
  it.each(['https://apinode.qortalnodes.live', 'apinode2.qortalnodes.live'])(
    'refuses %s, which is no longer a Qortal node, and keeps the editor open',
    async (url) => {
      await typeAddress(url);

      expect(screen.getByText(REFUSED)).toBeInTheDocument();
      expect(screen.getByLabelText('Node URL')).toHaveValue(url);
      expect(auth.handleSaveNodeInfo).not.toHaveBeenCalled();
      expect(listsSaved()).toEqual([]);

      // The message goes with the editor.
      fireEvent.click(screen.getByText('Cancel'));
      expect(screen.queryByText(REFUSED)).not.toBeInTheDocument();
    }
  );

  it('marks the node in use again after Cancel', async () => {
    render(<MobileNodeConnectionSettings />);
    await act(async () => {});
    const publicNode = () => screen.getByText('Public node').closest('button');
    const marked = () =>
      within(publicNode()).queryByTestId('RadioButtonCheckedRoundedIcon');
    expect(marked()).toBeInTheDocument();

    fireEvent.click(screen.getByText('Add private node'));
    fireEvent.click(screen.getByText('Cancel'));
    expect(marked()).toBeInTheDocument();
  });

  it('saves any other address and uses it', async () => {
    await typeAddress('http://192.168.1.5:12391/');

    const node = { url: 'http://192.168.1.5:12391', apikey: '', name: '' };
    expect(listsSaved()).toEqual([['setCustomNodes', [node]]]);
    expect(auth.handleSaveNodeInfo).toHaveBeenCalledWith(node);
    expect(screen.queryByText(REFUSED)).not.toBeInTheDocument();
    expect(screen.queryByLabelText('Node URL')).not.toBeInTheDocument();
  });
});
