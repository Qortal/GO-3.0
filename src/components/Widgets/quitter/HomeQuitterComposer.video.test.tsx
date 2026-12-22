import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { ThemeProvider, createTheme } from '@mui/material/styles';
import { I18nextProvider } from 'react-i18next';
import i18n from 'i18next';

vi.mock('../../../utils/events', () => ({
  executeEvent: vi.fn(),
  subscribeToEvent: vi.fn(),
  unsubscribeFromEvent: vi.fn(),
}));

vi.mock('../../../plugins/ShareReceiver', () => ({
  ShareReceiver: {
    setShareTarget: vi.fn(async () => undefined),
    getPendingShare: vi.fn(async () => []),
    consumeSharedFile: vi.fn(async () => undefined),
    addShareListener: vi.fn(async () => null),
  },
  isShareReceiverAvailable: () => false,
}));

vi.mock('./TorqTextEditor', () => ({
  TorqTextEditor: () => <textarea aria-label="post text" />,
}));

// The phone's encoder: probe answers for a 1080p HEVC clip, compress runs
// until cancelled, progress comes through the listener.
const native = vi.hoisted(() => ({
  progress: null as null | ((event: Record<string, unknown>) => void),
  probe: vi.fn(),
  compress: vi.fn(),
  cancel: vi.fn(async () => undefined),
  serveFile: vi.fn(),
}));
vi.mock('../../../plugins/VideoCompress', () => ({
  isNativeVideoCompressAvailable: () => true,
  VideoCompress: {
    probe: native.probe,
    compress: native.compress,
    cancel: native.cancel,
    addProgressListener: vi.fn(
      async (listener: (event: Record<string, unknown>) => void) => {
        native.progress = listener;
        return { remove: vi.fn(async () => undefined) };
      }
    ),
    serveFile: native.serveFile,
    stopServe: vi.fn(async () => undefined),
    stat: vi.fn(),
  },
}));

vi.mock('../../../qortal/qortal-requests', () => ({
  isRunningGateway: async () => true,
}));

vi.mock('./quitterPublish', async (importOriginal) => ({
  ...(await importOriginal<typeof import('./quitterPublish')>()),
  extractVideoThumbnailBase64: vi.fn(async () => ({
    duration: 60,
    videoImage: 'data:image/jpeg;base64,AAAA',
  })),
  extractVideoHoverFrames: vi.fn(async () => []),
}));

const shared = vi.hoisted(() => ({ media: null as unknown }));
vi.mock('./quitterShareIntake', () => ({
  QUITTER_SHARED_MEDIA_EVENT: 'quitterSharedMedia',
  takePendingQuitterShare: () => {
    const media = shared.media;
    shared.media = null;
    return media;
  },
}));

i18n.init({
  lng: 'en',
  fallbackLng: 'en',
  resources: {
    en: {
      group: {
        home_composer: {
          edit_video: 'edit video details',
          remove_video: 'remove video',
          post_to: 'post to {{app}}',
          publish_when_ready: 'publish when ready',
          open_app: 'open {{app}}',
          rev_aria: 'make a Rev in Torq',
          action_rev: 'Rev',
          editor: { title: 'edit video', done: 'done' },
          error: {
            compression_failed: 'video compression failed',
            video_output_invalid: 'the compressed video came out damaged',
          },
          status: {
            cancelled_retry: 'cancelled, publish again to retry',
            compressing_background: 'compressing in the background.',
            compressing_percent: 'compressing · {{percent}} %',
            uploading_while_compressing: 'uploading while it compresses',
            waiting_compression: 'waiting for video compression',
          },
          video: {
            big_hint:
              'over 100 MB, viewers wait. “Smaller, posts faster” would be about {{size}}.',
            big_hint_wait: 'over 100 MB, viewers wait.',
            dated_title: 'video {{date}}',
            stop: 'stop compressing',
            preset: {
              recommended: 'recommended for Torq',
              smaller: 'smaller, posts faster',
              smallest: 'smallest',
            },
            notification: { cancel: 'cancel' },
          },
        },
      },
      core: {
        action: { cancel: 'cancel', close: 'close', publish: 'publish' },
        video_publisher: {
          eta: { minutes: '{{minutes}} min left' },
          fields: { title: 'Title', characters: '{{count}} / {{max}}' },
          quality: { keep: 'Keep as is' },
          status: { probing: 'Reading the file…' },
        },
      },
    },
  },
  interpolation: { escapeValue: false },
});

import { getDefaultStore } from 'jotai';
import { userInfoAtom } from '../../../atoms/global';
import { HomeQuitterComposer } from './HomeQuitterComposer';
import { clearQuitterComposerSession } from './quitterComposerSession';

const MB = 1024 * 1024;
/** The camera's file name below, worded as the day it was filmed. */
const DATED_TITLE = `Video ${new Intl.DateTimeFormat('en', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
}).format(new Date(2026, 11, 21))}`;

const shareVideo = (size = 40 * MB) => {
  shared.media = {
    images: [],
    video: {
      nativePath: '/storage/DCIM/VID_20261221_101530.mp4',
      mimeType: 'video/mp4',
      size,
      fileName: 'VID_20261221_101530.mp4',
    },
  };
};

/** What native probe says about a 1080p clip. */
const clipProbe = (over: Record<string, unknown> = {}) => ({
  durationSec: 60,
  width: 1920,
  height: 1080,
  rotation: 0,
  bitRate: 5_500_000,
  videoBitRate: 5_300_000,
  audioBitRate: 128_000,
  frameRate: 30,
  container: 'video/mp4',
  videoMime: 'video/hevc',
  audioMime: 'audio/mp4a-latm',
  audioChannels: 2,
  sampleRate: 48_000,
  size: 40 * MB,
  encoder1080p: true,
  ...over,
});

/** Edit video details: pick a quality, then Done. */
const chooseQuality = async (name: RegExp) => {
  fireEvent.click(screen.getByRole('button', { name: 'Edit video details' }));
  fireEvent.click(await screen.findByRole('radio', { name }));
  fireEvent.click(screen.getByRole('button', { name: 'Done' }));
};

const renderComposer = () =>
  render(
    <ThemeProvider theme={createTheme()}>
      <I18nextProvider i18n={i18n}>
        <HomeQuitterComposer />
      </I18nextProvider>
    </ThemeProvider>
  );

beforeEach(() => {
  // The last test's compression is cancelled before the counts restart.
  clearQuitterComposerSession();
  native.progress = null;
  native.probe.mockReset();
  native.probe.mockResolvedValue(clipProbe());
  native.compress.mockReset();
  native.compress.mockImplementation(() => new Promise(() => undefined));
  native.cancel.mockClear();
  native.serveFile.mockReset();
  native.serveFile.mockImplementation(() => new Promise(() => undefined));
  localStorage.clear();
  getDefaultStore().set(userInfoAtom, { name: 'Alice' } as any);
});

describe('Home composer video, one tap', () => {
  it('attaches a shared video and compresses it without the editor', async () => {
    shareVideo();
    renderComposer();

    // No editor in the way: the card is on the post at once.
    expect(screen.queryByText('Edit video')).toBeNull();
    await waitFor(() => expect(native.compress).toHaveBeenCalledTimes(1));
    const options = native.compress.mock.calls[0][0];
    // HEVC never goes up as it is; Recommended's 720p numbers.
    expect(options).toMatchObject({
      path: '/storage/DCIM/VID_20261221_101530.mp4',
      shortSide: 720,
      videoBitRate: 2_200_000,
      audioBitRate: 128_000,
      notificationTitle: DATED_TITLE,
    });
    expect(options).not.toHaveProperty('passThroughAudio');
    expect(options.labels.cancel).toBe('Cancel');

    // The camera's file name became the day it was filmed.
    expect(screen.getByText(DATED_TITLE)).toBeInTheDocument();
    // A video with its default title and category is a post already.
    expect(
      screen.getByRole('button', { name: 'Publish when ready' })
    ).toBeEnabled();

    act(() => {
      native.progress?.({ progress: 40, state: 'compressing', etaSec: 90 });
    });
    expect(
      screen.getByText('Compressing · 40 % · 2 min left')
    ).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/quitter/i);
  });

  it('stops compressing from the card', async () => {
    shareVideo();
    renderComposer();
    await waitFor(() => expect(native.compress).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Stop compressing' }));

    expect(native.cancel).toHaveBeenCalled();
    expect(
      screen.getByText('Cancelled, publish again to retry')
    ).toBeInTheDocument();
    expect(
      screen.queryByRole('button', { name: 'Stop compressing' })
    ).toBeNull();
    // The video stays on the post; Publish starts the compression again.
    expect(screen.getByRole('button', { name: 'Publish' })).toBeEnabled();
  });

  it('edits the details in a window that takes 100-character titles', async () => {
    shareVideo();
    renderComposer();
    await waitFor(() => expect(native.compress).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Edit video details' }));
    const title = await screen.findByRole('textbox', { name: 'Title' });
    expect(title).toHaveValue(DATED_TITLE);
    fireEvent.change(title, { target: { value: 'x'.repeat(140) } });
    expect(title).toHaveValue('x'.repeat(100));
    expect(screen.getByText('100 / 100')).toBeInTheDocument();
  });

  it("restarts at a new quality without the old job's cancel reaching it", async () => {
    shareVideo();
    renderComposer();
    await waitFor(() => expect(native.compress).toHaveBeenCalledTimes(1));
    const firstJob = native.compress.mock.calls[0][0].jobId;

    await chooseQuality(/^Smaller, posts faster/);

    await waitFor(() => expect(native.compress).toHaveBeenCalledTimes(2));
    expect(native.cancel).toHaveBeenCalledTimes(1);
    const secondCall = native.compress.mock.calls[1][0];
    expect(secondCall).toMatchObject({ shortSide: 480 });
    expect(secondCall.jobId).not.toBe(firstJob);

    // The old job's late "canceled" (native's 400 ms timer) is not this one's.
    act(() => {
      native.progress?.({ progress: -1, state: 'canceled', jobId: firstJob });
    });
    expect(screen.queryByText('Cancelled, publish again to retry')).toBeNull();
    act(() => {
      native.progress?.({
        progress: 30,
        state: 'compressing',
        jobId: secondCall.jobId,
      });
    });
    expect(screen.getByText('Compressing · 30 %')).toBeInTheDocument();
  });

  it("says a compression failure in GO's words, not the encoder's", async () => {
    native.compress.mockRejectedValue(
      new Error('Compression failed on this device')
    );
    shareVideo();
    renderComposer();

    expect(await screen.findAllByText('Video compression failed')).not.toEqual(
      []
    );
    expect(screen.queryByText(/on this device/)).toBeNull();
  });

  it("says a damaged result in GO's words when Publish waits for it", async () => {
    let finish: (value: unknown) => void = () => undefined;
    native.compress.mockImplementation(
      () => new Promise((resolve) => (finish = resolve))
    );
    native.serveFile.mockResolvedValue({
      url: 'http://127.0.0.1:1/x',
      path: '/data/torq-video-web/out.mp4',
      size: 10,
    });
    shareVideo();
    renderComposer();
    await waitFor(() => expect(native.compress).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Publish when ready' }));
    await act(async () => {
      finish({
        path: '/data/torq-video-web/out.mp4',
        uri: 'content://out.mp4',
        size: 5 * MB,
        skipped: false,
        compressed: true,
      });
    });

    expect(
      await screen.findByText('The compressed video came out damaged')
    ).toBeInTheDocument();
    expect(screen.queryByText(/too small/)).toBeNull();
  });

  it('stops saying it compresses once Keep as is is chosen', async () => {
    // H.264 that plays as it is, but big enough to start at Recommended.
    native.probe.mockResolvedValue(clipProbe({ videoMime: 'video/avc' }));
    shareVideo();
    renderComposer();
    await waitFor(() => expect(native.compress).toHaveBeenCalledTimes(1));
    expect(
      screen.getByText('Compressing in the background.')
    ).toBeInTheDocument();

    await chooseQuality(/^Keep as is/);

    await waitFor(() =>
      expect(screen.queryByText('Compressing in the background.')).toBeNull()
    );
    expect(native.compress).toHaveBeenCalledTimes(1);
  });

  it('suggests Smaller only as a way down from a larger choice', async () => {
    // Half an hour of 1080p: Smallest is still over 100 MB.
    native.probe.mockResolvedValue(
      clipProbe({ durationSec: 1800, size: 1200 * MB })
    );
    shareVideo(1200 * MB);
    renderComposer();
    await waitFor(() => expect(native.compress).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Edit video details' }));
    fireEvent.click(await screen.findByRole('radio', { name: /^Smallest/ }));

    expect(screen.getByText('Over 100 MB, viewers wait.')).toBeInTheDocument();
    expect(screen.queryByText(/would be about/)).toBeNull();
  });

  it('offers Smaller with its size from Recommended', async () => {
    native.probe.mockResolvedValue(
      clipProbe({ durationSec: 1000, size: 700 * MB })
    );
    shareVideo(700 * MB);
    renderComposer();
    await waitFor(() => expect(native.compress).toHaveBeenCalled());

    fireEvent.click(screen.getByRole('button', { name: 'Edit video details' }));
    await screen.findByRole('radio', { name: /^Recommended for Torq/ });

    expect(screen.getByText(/would be about 1\d\d MB/)).toBeInTheDocument();
  });

  it('finishes reading a video when the composer remounts meanwhile', async () => {
    let answerProbe: (value: unknown) => void = () => undefined;
    native.probe.mockImplementation(
      () => new Promise((resolve) => (answerProbe = resolve))
    );
    shareVideo();
    const first = renderComposer();
    await waitFor(() => expect(native.probe).toHaveBeenCalled());
    first.unmount();

    renderComposer();
    expect(screen.getByText('Reading the file…')).toBeInTheDocument();
    await act(async () => {
      answerProbe(clipProbe());
    });

    await waitFor(() => expect(native.compress).toHaveBeenCalledTimes(1));
    expect(screen.queryByText('Reading the file…')).toBeNull();
    // This composer owns the compression: its ✕ stops it.
    fireEvent.click(screen.getByRole('button', { name: 'Stop compressing' }));
    expect(native.cancel).toHaveBeenCalled();
  });
});
