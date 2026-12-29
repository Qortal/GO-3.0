import { useState } from 'react';
import { createTheme, ThemeProvider } from '@mui/material';
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../i18n/i18n';
import { ChatFileTray } from './ChatFileTray';
import { groupSendingPlace } from './sendChatFile';
import {
  handOverWaitingFiles,
  markNotSent,
  newWaitingFile,
  type WaitingChatFile,
} from './waitingFiles';

vi.mock('../reticulumImagePreparation', () => ({
  compressReticulumImageFile: async (file: File) => file,
  convertReticulumGifFile: async () => null,
  isReticulumGifFile: async () => false,
}));
vi.mock('./chatFileLook', () => ({
  isMovingPicture: async () => false,
  LARGEST_WITHOUT_SMALL: 150_000,
  makeChatFileLook: async (file: File) =>
    file.type.startsWith('video/')
      ? {
          durationMs: 65_000,
          small: { base64: 'c3RpbGw=', height: 360, width: 640 },
        }
      : {},
}));

let finishImport: ((result: unknown) => void) | null = null;

beforeEach(() => {
  finishImport = null;
  (window as any).reticulumResources = {
    getPathForFile: (file: File) => `here/${file.name}`,
    importFilePath: () =>
      new Promise((done) => {
        finishImport = done;
      }),
  };
});
afterEach(cleanup);

const waiting = (name: string, type = 'application/pdf', isImage = false) =>
  newWaitingFile(new File(['contents'], name, { type }), { isImage });

const onSendAgain = vi.fn();
let shown: WaitingChatFile[] = [];
const Harness = ({
  initial,
  isForEdit = false,
  isSending = false,
}: {
  initial: WaitingChatFile[];
  isForEdit?: boolean;
  isSending?: boolean;
}) => {
  const [files, setFiles] = useState(initial);
  shown = files;
  return (
    <ThemeProvider theme={createTheme()}>
      <ChatFileTray
        files={files}
        isForEdit={isForEdit}
        isSending={isSending}
        onChange={setFiles}
        onSendAgain={onSendAgain}
      />
    </ThemeProvider>
  );
};
const show = async (props: Parameters<typeof Harness>[0]) => {
  const view = render(<Harness {...props} />);
  await act(async () => {
    await new Promise((done) => setTimeout(done, 10));
  });
  return view;
};
const names = () => shown.map((file) => file.source.name);
const tiles = () => screen.getAllByRole('listitem');

describe('ChatFileTray', () => {
  it('shows nothing without files', async () => {
    const { container } = await show({ initial: [] });
    expect(container).toBeEmptyDOMElement();
  });

  it('shows a file with its name and size, and a video by its picture', async () => {
    await show({
      initial: [waiting('plan.pdf'), waiting('trip.mp4', 'video/mp4')],
    });
    const [plan, trip] = tiles();
    expect(plan).toHaveTextContent('plan.pdf');
    expect(plan).toHaveTextContent('8 B');
    expect(trip.querySelector('img')).toHaveAttribute(
      'src',
      'data:image/webp;base64,c3RpbGw='
    );
    expect(trip).toHaveTextContent('1:05');
  });

  it('gives a video its place before its picture is there', async () => {
    render(<Harness initial={[waiting('trip.mp4', 'video/mp4')]} />);
    expect(tiles()[0]).not.toHaveTextContent('trip.mp4');
    expect(tiles()[0].querySelector('img')).toBeNull();
    await waitFor(() => expect(tiles()[0].querySelector('img')).not.toBeNull());
  });

  it('takes one out', async () => {
    const [first, second] = [waiting('a.pdf'), waiting('b.pdf')];
    await show({ initial: [first, second] });
    fireEvent.click(screen.getByRole('button', { name: 'Remove a.pdf' }));
    expect(names()).toEqual(['b.pdf']);
    expect(first.isTakenOut).toBe(true);
    expect(second.isTakenOut).toBe(false);
  });

  it('moves one with the arrow keys, but not while they are sent', async () => {
    const initial = [waiting('a.pdf'), waiting('b.pdf'), waiting('c.pdf')];
    const view = await show({ initial });
    fireEvent.keyDown(tiles()[0], { key: 'ArrowLeft' });
    expect(names()).toEqual(['a.pdf', 'b.pdf', 'c.pdf']);
    fireEvent.keyDown(tiles()[0], { key: 'ArrowRight' });
    expect(names()).toEqual(['b.pdf', 'a.pdf', 'c.pdf']);
    expect(tiles()[1]).toHaveAccessibleName(/^a\.pdf, 2 of 3\./);
    view.rerender(<Harness initial={initial} isSending />);
    fireEvent.keyDown(tiles()[0], { key: 'ArrowRight' });
    expect(names()).toEqual(['b.pdf', 'a.pdf', 'c.pdf']);
  });

  it('sends pictures as they are, or as pictures again', async () => {
    await show({
      initial: [
        waiting('a.png', 'image/png', true),
        waiting('b.png', 'image/png', true),
        waiting('plan.pdf'),
      ],
    });
    fireEvent.click(
      screen.getByRole('button', { name: 'Send as original files' })
    );
    expect(shown.map((file) => file.isImage)).toEqual([false, false, false]);
    // Now they are files with a name, like any other.
    expect(tiles()[0]).toHaveTextContent('a.png');
    fireEvent.click(
      await screen.findByRole('button', { name: 'Send as pictures' })
    );
    expect(shown.map((file) => file.isImage)).toEqual([true, true, false]);
  });

  it('offers no such choice without a picture', async () => {
    await show({ initial: [waiting('plan.pdf')] });
    expect(screen.queryByText('Send as original files')).toBeNull();
    cleanup();
    // Nor for an edit, which only takes a picture.
    await show({
      initial: [waiting('a.png', 'image/png', true)],
      isForEdit: true,
    });
    expect(tiles()).toHaveLength(1);
    expect(screen.queryByText('Send as original files')).toBeNull();
  });

  it('shows that one is on its way, and leaves it out on Cancel', async () => {
    const file = waiting('big.zip', 'application/zip');
    await show({ initial: [file], isSending: true });
    let handedOver: unknown[] | null = null;
    await act(async () => {
      void handOverWaitingFiles(
        [file],
        groupSendingPlace(7, 'Qme'),
        ((key: string) => key) as any
      ).then((result) => {
        handedOver = result;
      });
      await new Promise((done) => setTimeout(done, 10));
    });
    expect(screen.getByRole('progressbar', { name: 'Sending' })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: "Don't send big.zip" }));
    expect(names()).toEqual([]);
    await act(async () => {
      finishImport!({ manifest: { fileHash: 'h' }, success: true });
    });
    await waitFor(() => expect(handedOver).toEqual([]));
  });

  it('offers no Cancel once the message is on its way', async () => {
    const file = waiting('plan.pdf');
    await show({ initial: [file], isSending: true });
    await act(async () => {
      const handingOver = handOverWaitingFiles(
        [file],
        groupSendingPlace(7, 'Qme'),
        ((key: string) => key) as any
      );
      await new Promise((done) => setTimeout(done, 10));
      finishImport!({ manifest: { fileHash: 'h' }, success: true });
      await handingOver;
    });
    expect(tiles()[0]).toHaveTextContent('Sending');
    expect(within(tiles()[0]).queryByRole('button')).toBeNull();
  });

  it('says that one failed and sends again', async () => {
    const file = waiting('plan.pdf');
    const video = waiting('trip.mp4', 'video/mp4');
    await show({ initial: [file, video] });
    act(() => {
      for (const one of [file, video]) {
        one.status = { ...one.status, state: 'sending' };
      }
      markNotSent([file, video], ((key: string) => `said ${key}`) as any);
    });
    const [tile, picture] = tiles();
    expect(tile).toHaveTextContent('said group:chat_files.tray.not_sent');
    expect(picture).toHaveTextContent('said group:chat_files.tray.not_sent');
    fireEvent.click(within(tile).getByRole('button', { name: 'Try again' }));
    expect(onSendAgain).toHaveBeenCalledTimes(1);
  });

  it('gets one ready again that could not be, and sends nothing', async () => {
    onSendAgain.mockClear();
    const file = waiting('plan.pdf');
    await show({ initial: [file] });
    act(() => {
      file.status = { ...file.status, state: 'failed', error: 'No memory' };
      file.listeners.forEach((listener) => listener());
    });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(file.status.state).toBe('ready'));
    expect(onSendAgain).not.toHaveBeenCalled();
  });
});
