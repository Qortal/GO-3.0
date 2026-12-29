import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { filePreviewAddress } from '../../../../electron/src/reticulum-chat-file-preview';
import { TINY_WEBP } from './chatFileFixtures';
import { isMovingPicture, makeChatFileLook } from './chatFileLook';
import { drawChatFileLook, sizeWithin } from './chatFileLookDrawing';

const worker = vi.hoisted(() => ({
  answer: null as null | ((data: { withSmall: boolean }) => unknown),
  asked: [] as { picture: unknown; withSmall: boolean }[],
  ended: 0,
  running: 0,
}));

vi.mock('./chatFileLook.worker?worker', () => ({
  default: class {
    onmessage: ((event: { data: unknown }) => void) | null = null;
    onerror: (() => void) | null = null;
    constructor() {
      worker.running += 1;
    }
    postMessage(data: { picture: unknown; withSmall: boolean }) {
      worker.asked.push(data);
      if (!worker.answer) return;
      const answer = worker.answer(data);
      setTimeout(() => this.onmessage?.({ data: answer }), 5);
    }
    terminate() {
      worker.running -= 1;
      worker.ended += 1;
    }
  },
}));

const bytesOf = (text: string) =>
  Uint8Array.from(atob(text), (c) => c.charCodeAt(0));

beforeEach(() => {
  Object.assign(worker, {
    answer: () => ({ height: 9, preview: 'x', width: 16 }),
    asked: [],
    ended: 0,
    running: 0,
  });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('makeChatFileLook', () => {
  const picture = (size: number) =>
    new File([new Uint8Array(size)], 'a.png', { type: 'image/png' });

  it('draws a picture in a worker, with a small one when it is large', async () => {
    expect(await makeChatFileLook(picture(10))).toEqual({
      height: 9,
      preview: 'x',
      width: 16,
    });
    await makeChatFileLook(picture(200_000));
    expect(worker.asked.map(({ withSmall }) => withSmall)).toEqual([
      false,
      true,
    ]);
    expect(worker.ended).toBe(2);
  });

  it('makes no small one of a moving picture', async () => {
    const start = new Uint8Array(200_000);
    start.set([...'RIFF....WEBPVP8X'].map((char) => char.charCodeAt(0)));
    start[20] = 2;
    await makeChatFileLook(new File([start], 'a.webp', { type: 'image/webp' }));
    expect(worker.asked[0].withSmall).toBe(false);
    expect(await isMovingPicture(new Blob(['GIF89a']))).toBe(true);
    expect(await isMovingPicture(new Blob([bytesOf(TINY_WEBP)]))).toBe(false);
  });

  it('makes one after the other', async () => {
    let most = 0;
    worker.answer = () => {
      most = Math.max(most, worker.running);
      return {};
    };
    await Promise.all([1, 2, 3].map(() => makeChatFileLook(picture(10))));
    expect(worker.asked).toHaveLength(3);
    expect(most).toBe(1);
  });

  it('makes none for a file that was taken out before its turn', async () => {
    let isWanted = true;
    const [, second] = await Promise.all([
      makeChatFileLook(picture(10)).then(() => {
        isWanted = false;
      }),
      makeChatFileLook(picture(10), () => isWanted),
    ]);
    expect(second).toEqual({});
    expect(worker.asked).toHaveLength(1);
  });

  it('says nothing about other files, and when it can not be made', async () => {
    expect(
      await makeChatFileLook(
        new File(['x'], 'a.zip', { type: 'application/zip' })
      )
    ).toEqual({});
    expect(worker.asked).toEqual([]);

    vi.useFakeTimers();
    worker.answer = null;
    const made = makeChatFileLook(picture(10));
    await vi.advanceTimersByTimeAsync(10_001);
    expect(await made).toEqual({});
    expect(worker.running).toBe(0);
    // And the next one is not held up.
    worker.answer = () => ({ width: 1 });
    const next = makeChatFileLook(picture(10));
    await vi.advanceTimersByTimeAsync(10);
    expect(await next).toEqual({ width: 1 });
  });

  describe('of a video', () => {
    const film = new File(['x'], 'a.mp4', { type: 'video/mp4' });
    const play = ({ duration = 0, isReadable = true, width = 0 }) => {
      const times: number[] = [];
      vi.stubGlobal('createImageBitmap', async () => ({ frame: true }));
      Object.assign(URL, {
        createObjectURL: () => 'blob:film',
        revokeObjectURL: vi.fn(),
      });
      const media = HTMLMediaElement.prototype;
      vi.spyOn(media, 'load').mockImplementation(() => {});
      vi.spyOn(media, 'src', 'set').mockImplementation(function (this: any) {
        setTimeout(() =>
          this.dispatchEvent(new Event(isReadable ? 'loadedmetadata' : 'error'))
        );
      });
      vi.spyOn(media, 'duration', 'get').mockReturnValue(duration);
      vi.spyOn(HTMLVideoElement.prototype, 'videoWidth', 'get').mockReturnValue(
        width
      );
      vi.spyOn(media, 'currentTime', 'set').mockImplementation(function (
        this: any,
        time: number
      ) {
        times.push(time);
        setTimeout(() => this.dispatchEvent(new Event('seeked')));
      });
      return times;
    };

    it('takes the picture at a tenth of it, at most at one second', async () => {
      const times = play({ duration: 5, width: 640 });
      expect(await makeChatFileLook(film)).toEqual({
        durationMs: 5000,
        height: 9,
        preview: 'x',
        width: 16,
      });
      expect(worker.asked[0]).toMatchObject({
        picture: { frame: true },
        withSmall: true,
      });
      vi.restoreAllMocks();
      times.push(...play({ duration: 90, width: 640 }));
      const later = play({ duration: 90, width: 640 });
      await makeChatFileLook(film);
      expect(times).toEqual([0.5]);
      expect(later).toEqual([1]);
      expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:film');
    });

    it('knows only its length when its picture can not be read', async () => {
      play({ duration: 5 });
      expect(await makeChatFileLook(film)).toEqual({ durationMs: 5000 });
      vi.restoreAllMocks();
      play({ isReadable: false });
      expect(await makeChatFileLook(film)).toEqual({});
      vi.restoreAllMocks();
      play({ duration: Infinity });
      expect(await makeChatFileLook(film)).toEqual({});
    });
  });
});

describe('drawChatFileLook', () => {
  it('draws a small one and from it the tiny one, on grey', async () => {
    const canvases: { fill: string; from: unknown; size: number[] }[] = [];
    vi.stubGlobal(
      'OffscreenCanvas',
      class {
        fill = '';
        from: unknown = null;
        constructor(
          readonly width: number,
          readonly height: number
        ) {
          canvases.push(this as never);
        }
        getContext = () => ({
          drawImage: (from: unknown) => {
            this.from = from;
          },
          fillRect: () => {},
          set fillStyle(value: string) {
            canvases[canvases.length - 1].fill = value;
          },
        });
        convertToBlob = async () => ({
          arrayBuffer: async () => bytesOf(TINY_WEBP).buffer,
        });
      }
    );
    const picture = { height: 2160, width: 3840 } as ImageBitmap;
    const look = await drawChatFileLook(picture, true);
    expect(look).toMatchObject({
      height: 2160,
      small: { base64: TINY_WEBP, height: 360, width: 640 },
      width: 3840,
    });
    expect(filePreviewAddress({ preview: look.preview })).toBe(
      `data:image/webp;base64,${TINY_WEBP}`
    );
    expect(canvases).toMatchObject([
      { fill: '', from: picture, height: 360, width: 640 },
      { fill: '#808080', from: canvases[0], height: 18, width: 32 },
    ]);
    expect((await drawChatFileLook(picture, false)).small).toBeUndefined();
  });

  it('never draws larger than it is, nor thinner than a pixel', () => {
    expect(sizeWithin(20, 10, 32)).toEqual({ height: 10, width: 20 });
    expect(sizeWithin(10_000, 3, 32)).toEqual({ height: 1, width: 32 });
  });
});
