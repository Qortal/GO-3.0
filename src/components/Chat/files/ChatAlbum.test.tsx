import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import '../../../i18n/i18n';
import {
  chatFileEntry,
  chatFileMessage,
  hashOf,
  smallEntry,
  TINY_PREVIEW,
} from './chatFileFixtures';

const viewer = vi.hoisted(() => ({ props: null as any }));
vi.mock('../ReticulumImageViewer', () => ({
  ReticulumImageViewer: (props: any) => {
    viewer.props = props;
    return <button onClick={props.onClose}>close</button>;
  },
}));

import { reticulumImageRequestGate } from '../reticulumImageRequestGate';
import { ChatAlbum } from './ChatAlbum';

/** What is on this device, and what others are asked for. */
const here = new Set<string>();
const requestResource = vi.fn(async (..._asked: any[]) => ({ success: true }));
const requestDirectResource = vi.fn(async (..._asked: any[]) => ({
  success: true,
}));
let listeners: ((payload: any) => void)[] = [];
const tell = (payload: any) =>
  act(async () => listeners.forEach((listener) => listener(payload)));
const arrive = (letter: string) => {
  here.add(hashOf(letter));
  return tell({ complete: true, fileHash: hashOf(letter) });
};

beforeEach(() => {
  here.clear();
  listeners = [];
  viewer.props = null;
  vi.clearAllMocks();
  for (const letter of 'abcdef0') {
    reticulumImageRequestGate.clear(`7:${hashOf(letter)}:one`);
    reticulumImageRequestGate.clear(`7:${hashOf(letter)}:two`);
  }
  vi.stubGlobal('reticulumResources', {
    getStatus: async (hash: string) => ({
      complete: here.has(hash),
      success: true,
    }),
    getUrl: async (hash: string) => ({ success: true, url: `file:${hash[0]}` }),
  });
  vi.stubGlobal('reticulumChat', {
    onResource: (listener: (payload: any) => void) => {
      listeners.push(listener);
      return () => {
        listeners = listeners.filter((one) => one !== listener);
      };
    },
    requestDirectResource,
    requestResource,
  });
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const picture = (signature: string, letter: string, more: object = {}) =>
  chatFileMessage(signature, {
    images: [chatFileEntry(letter, { mimeType: 'image/webp', ...more })],
  });
const video = (signature: string, letter: string, more: object = {}) =>
  chatFileMessage(signature, {
    attachments: [chatFileEntry(letter, { mimeType: 'video/mp4', ...more })],
  });
const show = (...messages: any[]) =>
  render(<ChatAlbum messages={messages} myAddress="Qme" />).container;
const tile = (container: HTMLElement, letter: string) =>
  container.querySelector<HTMLElement>(`[data-chat-file="${hashOf(letter)}"]`)!;
const shownIn = (container: HTMLElement, letter: string) =>
  tile(container, letter).querySelector('img')?.getAttribute('src') ?? null;
const askedFor = () =>
  requestResource.mock.calls.map(([groupId, manifest, eventId]) => [
    groupId,
    manifest.fileHash[0],
    eventId,
  ]);

describe('the pictures of an album', () => {
  it('fetch their small ones, and themselves only when there is none', async () => {
    const container = show(
      picture('one', 'a', {
        metadata: { groupId: 7, small: smallEntry('b') },
        sizeBytes: 3_000_000,
      }),
      picture('two', 'c')
    );
    await waitFor(() =>
      expect(askedFor()).toEqual([
        [7, 'b', 'one'],
        [7, 'c', 'two'],
      ])
    );
    await arrive('b');
    await waitFor(() => expect(shownIn(container, 'a')).toBe('file:b'));
    await arrive('c');
    await waitFor(() => expect(shownIn(container, 'c')).toBe('file:c'));
    expect(requestResource).toHaveBeenCalledTimes(2);
  });

  it('are not fetched whole when a small one shows them', async () => {
    const container = show(
      picture('one', 'a', {
        metadata: { groupId: 7, small: smallEntry('b') },
        sizeBytes: 400_000,
      }),
      picture('two', 'c')
    );
    await arrive('b');
    await waitFor(() => expect(shownIn(container, 'a')).toBe('file:b'));
    await waitFor(() => expect(requestResource).toHaveBeenCalledTimes(2));
    expect(askedFor()).not.toContainEqual([7, 'a', 'one']);
  });

  it('show the tiny one from the message until then', async () => {
    const container = show(
      picture('one', 'a', { metadata: { groupId: 7, preview: TINY_PREVIEW } }),
      picture('two', 'c')
    );
    expect(shownIn(container, 'a')).toMatch(/^data:image\/webp;base64,/);
    expect(shownIn(container, 'c')).toBeNull();
    await arrive('a');
    await waitFor(() => expect(shownIn(container, 'a')).toBe('file:a'));
  });

  it('ask again on a tap when nobody had it', async () => {
    requestResource.mockResolvedValueOnce({ success: false });
    const container = show(picture('one', 'a'), picture('two', 'c'));
    const again = await screen.findByRole('button', {
      name: 'Photo 1 of 2: Try again',
    });
    fireEvent.click(again);
    await waitFor(() =>
      expect(askedFor().filter(([, letter]) => letter === 'a')).toHaveLength(2)
    );
    await arrive('a');
    await waitFor(() => expect(shownIn(container, 'a')).toBe('file:a'));
    expect(screen.getByRole('button', { name: 'Photo 1 of 2' })).toBeTruthy();
  });

  it('are given up when nothing comes for a while', async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    show(picture('one', 'a'), picture('two', 'c'));
    await waitFor(() => expect(requestResource).toHaveBeenCalledTimes(2));
    await act(() => vi.advanceTimersByTimeAsync(12_100));
    const again = screen.getAllByRole('button', { name: /Try again$/ });
    expect(again).toHaveLength(2);
    // Well within the time in which nobody is asked twice by itself.
    fireEvent.click(again[0]);
    await waitFor(() =>
      expect(askedFor().filter(([, letter]) => letter === 'a')).toHaveLength(2)
    );
  });

  it('are asked for again when they are shown anew after a no', async () => {
    requestResource.mockResolvedValueOnce({ success: false });
    show(picture('one', 'a'), picture('two', 'c'));
    await screen.findByRole('button', { name: 'Photo 1 of 2: Try again' });
    cleanup();
    show(picture('one', 'a'), picture('two', 'c'));
    await waitFor(() =>
      expect(askedFor().filter(([, letter]) => letter === 'a')).toHaveLength(2)
    );
  });

  it('wait for a tap when they are big and came without a small one', async () => {
    const container = show(
      picture('one', 'a', { sizeBytes: 5_000_000 }),
      picture('two', 'c')
    );
    await waitFor(() => expect(askedFor()).toEqual([[7, 'c', 'two']]));
    const big = screen.getByRole('button', { name: 'Photo 1 of 2, 4.8 MB' });
    fireEvent.click(big);
    await waitFor(() => expect(askedFor()).toContainEqual([7, 'a', 'one']));
    await arrive('a');
    await waitFor(() => expect(viewer.props?.src).toBe('file:a'));
    expect(shownIn(container, 'a')).toBe('file:a');
  });

  it('are asked of the other person in a direct chat', async () => {
    const direct = {
      ...picture('one', 'a'),
      groupId: undefined,
      recipientAddress: 'Qme',
      reticulumChat: false,
      reticulumDirect: true,
      sender: 'Qauthor',
    };
    show(direct, { ...direct, signature: 'two' });
    await waitFor(() => expect(requestDirectResource).toHaveBeenCalled());
    expect(requestDirectResource.mock.calls[0]).toMatchObject([
      'Qme',
      'Qauthor',
      { fileHash: hashOf('a') },
      'one',
    ]);
    expect(requestResource).not.toHaveBeenCalled();
  });
});

describe('a tap in an album', () => {
  it('opens a picture large, with the others beside it', async () => {
    here.add(hashOf('a'));
    here.add(hashOf('c'));
    const container = show(picture('one', 'a'), picture('two', 'c'));
    fireEvent.click(tile(container, 'c'));
    await waitFor(() => expect(viewer.props).toBeTruthy());
    expect(viewer.props).toMatchObject({
      gallery: { index: 1 },
      src: 'file:c',
    });
    expect(
      viewer.props.gallery.items.map((item: any) => item.messageKey)
    ).toEqual(['one', 'two']);
    fireEvent.click(screen.getByText('close'));
    expect(screen.queryByText('close')).toBeNull();
  });

  it('is on a tile of one colour, with a sign for what it is', async () => {
    const container = show(video('one', 'a'), picture('two', 'c'));
    const sign = (letter: string, icon: string) =>
      tile(container, letter).querySelector(`[data-testid="${icon}"]`);
    await waitFor(() =>
      expect(sign('a', 'DownloadRoundedIcon')).not.toBeNull()
    );
    expect(sign('a', 'VideocamRoundedIcon')).toBeVisible();
    expect(sign('c', 'ImageRoundedIcon')).toBeVisible();
    const ground = (letter: string) =>
      getComputedStyle(tile(container, letter)).backgroundColor;
    expect(ground('a')).toBe(ground('c'));
  });

  it('fetches a video first, says how far it is, and then opens it', async () => {
    const container = show(
      picture('one', 'a'),
      video('two', 'c', {
        metadata: { durationMs: 74_000, groupId: 7 },
        sizeBytes: 9_000_000,
      })
    );
    const button = screen.getByRole('button', {
      name: 'Video 2 of 2, 1:14 · 8.6 MB',
    });
    await waitFor(() => expect(askedFor()).toEqual([[7, 'a', 'one']]));
    fireEvent.click(button);
    await waitFor(() => expect(askedFor()).toContainEqual([7, 'c', 'two']));
    await tell({ fileHash: hashOf('c'), progress: 0.4 });
    expect(
      tile(container, 'c')
        .querySelector('[role="progressbar"]')
        ?.getAttribute('aria-valuenow')
    ).toBe('40');
    await arrive('c');
    await waitFor(() => expect(viewer.props?.src).toBe('file:c'));
    expect(viewer.props.gallery.items[viewer.props.gallery.index].kind).toBe(
      'video'
    );
    expect(tile(container, 'c').getAttribute('aria-label')).toBe(
      'Video 2 of 2, 1:14'
    );
  });

  it('opens nothing by itself long after it', async () => {
    const container = show(picture('one', 'a'), video('two', 'c'));
    fireEvent.click(tile(container, 'c'));
    await waitFor(() => expect(askedFor()).toContainEqual([7, 'c', 'two']));
    const now = Date.now();
    vi.spyOn(Date, 'now').mockReturnValue(now + 11_000);
    await arrive('c');
    await waitFor(() =>
      expect(tile(container, 'c').querySelector('svg')).toBeTruthy()
    );
    expect(viewer.props).toBeNull();
    fireEvent.click(tile(container, 'c'));
    await waitFor(() => expect(viewer.props?.src).toBe('file:c'));
  });
});

describe('a picture alone', () => {
  it('shows its small one first and then itself', async () => {
    const container = show(
      picture('one', 'a', {
        metadata: { groupId: 7, small: smallEntry('b') },
      })
    );
    await arrive('b');
    await waitFor(() => expect(shownIn(container, 'a')).toBe('file:b'));
    expect(tile(container, 'a').querySelector('[role="progressbar"]')).toBe(
      null
    );
    await waitFor(() => expect(askedFor()).toContainEqual([7, 'a', 'one']));
    await arrive('a');
    await waitFor(() => expect(shownIn(container, 'a')).toBe('file:a'));
    expect(screen.getByRole('button', { name: 'Chat image' })).toBeTruthy();
  });
});
