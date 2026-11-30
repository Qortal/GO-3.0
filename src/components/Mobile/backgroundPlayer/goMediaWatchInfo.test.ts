import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import {
  afterEach,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';

/**
 * go_media_watch.js: the title and the cover of what plays, for apps that say
 * nothing about it (QDN, the file's tags, the player's box on the page).
 */
const SCRIPT = readFileSync(
  resolve(
    __dirname,
    '../../../../android/app/src/main/res/raw/go_media_watch.js'
  ),
  'utf8'
);

type Sent = Record<string, unknown>;
type Reply = {
  json?: unknown;
  length?: number;
  body?: Uint8Array;
  picture?: string;
  status?: number;
  hang?: boolean;
  chunk?: number;
};

const ORIGIN = window.location.origin;
const posted: string[] = [];
/** What the node answers, by the start of the address (longest match wins). */
let replies: Record<string, Reply> = {};
let asked: string[] = [];
let ranges: (string | undefined)[] = [];
let drawn: Blob[] = [];

const sent = () => posted.map((raw) => JSON.parse(raw) as Sent);
const lastState = () =>
  sent()
    .filter((m) => m.t === 'p')
    .pop();
const lastArt = () =>
  sent()
    .filter((m) => m.t === 'a')
    .pop();

async function settle(times = 30) {
  for (let i = 0; i < times; i++) await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
  for (let i = 0; i < times; i++) await Promise.resolve();
}

const fakeFetch = vi.fn((input: string, init?: RequestInit) => {
  const url = String(input).replace(ORIGIN, '');
  asked.push(url);
  const range = (init?.headers as Record<string, string> | undefined)?.Range;
  ranges.push(range && `${range} ${init?.cache}`);
  const key = Object.keys(replies)
    .filter((start) => url.startsWith(start))
    .sort((a, b) => b.length - a.length)[0];
  const reply = key ? replies[key] : { status: 404 };
  if (reply.hang) {
    return new Promise<never>((_, reject) => {
      init?.signal?.addEventListener('abort', () =>
        reject(new Error('aborted'))
      );
    });
  }
  const status = reply.status ?? 200;
  const bytes =
    reply.body ??
    new TextEncoder().encode(
      reply.picture ??
        (reply.json === undefined ? '' : JSON.stringify(reply.json))
    );
  const step = reply.chunk ?? Math.max(1, bytes.length);
  let at = 0;
  return Promise.resolve({
    ok: status < 400,
    status,
    headers: {
      get: (name: string) =>
        name === 'content-length' && reply.length ? String(reply.length) : null,
    },
    body: {
      getReader: () => ({
        read: () => {
          if (at >= bytes.length) {
            return Promise.resolve({ done: true, value: undefined });
          }
          const value = bytes.subarray(at, at + step);
          at += step;
          return Promise.resolve({ done: false, value });
        },
      }),
    },
  } as unknown as Response);
});

function fakeMedia(
  el: HTMLMediaElement,
  props: Partial<Record<string, unknown>>
): void {
  const values: Record<string, unknown> = {
    paused: false,
    ended: false,
    duration: 180,
    currentTime: 1,
    readyState: 4,
    muted: false,
    volume: 1,
    playbackRate: 1,
    seeking: false,
    currentSrc: '',
    videoWidth: 0,
    ...props,
  };
  for (const key of Object.keys(values)) {
    Object.defineProperty(el, key, {
      configurable: true,
      get: () => values[key],
      set: (v) => {
        values[key] = v;
      },
    });
  }
}

function play(
  tag: 'audio' | 'video',
  path: string,
  attributes: Record<string, string> = {},
  parent: Element = document.body
) {
  const el = document.createElement(tag);
  for (const [name, value] of Object.entries(attributes)) {
    el.setAttribute(name, value);
  }
  parent.appendChild(el);
  fakeMedia(el, {
    currentSrc: path.includes(':') ? path : ORIGIN + path,
    videoWidth: tag === 'video' ? 640 : 0,
  });
  el.dispatchEvent(new Event('playing'));
  return el;
}

/** A player the page loaded but did not start (preload="metadata"). */
function load(path: string, parent: Element = document.body) {
  const el = document.createElement('audio');
  parent.appendChild(el);
  fakeMedia(el, {
    paused: true,
    currentTime: 0,
    currentSrc: ORIGIN + path,
  });
  el.dispatchEvent(new Event('loadedmetadata'));
  return el;
}

function row(service: string, name: string, identifier: string, metadata = {}) {
  return { service, name, identifier, metadata };
}

// ── Audio files with tags ─────────────────────────────────────────────

const bytes = (text: string) => new TextEncoder().encode(text);
const be32 = (n: number) => [
  (n >>> 24) & 255,
  (n >>> 16) & 255,
  (n >>> 8) & 255,
  n & 255,
];
const le32 = (n: number) => be32(n).reverse();
const PICTURE = new Uint8Array(200).fill(7);

function concat(...parts: (ArrayLike<number> | string)[]) {
  const all = parts.flatMap((part) =>
    typeof part === 'string' ? [...bytes(part)] : Array.from(part)
  );
  return new Uint8Array(all);
}

function id3(frames: Uint8Array, version = 3) {
  const n = frames.length;
  return concat(
    'ID3',
    [version, 0, 0, (n >> 21) & 127, (n >> 14) & 127, (n >> 7) & 127, n & 127],
    frames
  );
}

function frame(id: string, body: Uint8Array) {
  return concat(id, be32(body.length), [0, 0], body);
}

function flacPictureBlock(picture: Uint8Array) {
  return concat(
    be32(3),
    be32(9),
    'image/png',
    be32(0),
    be32(0),
    be32(0),
    be32(0),
    be32(0),
    be32(picture.length),
    picture
  );
}

function vorbisComment(...comments: string[]) {
  return concat(
    le32(3),
    'lib',
    le32(comments.length),
    ...comments.map((c) => concat(le32(bytes(c).length), c))
  );
}

function oggPage(packet: Uint8Array) {
  const lacing: number[] = [];
  let left = packet.length;
  while (left >= 255) {
    lacing.push(255);
    left -= 255;
  }
  lacing.push(left);
  return concat('OggS', new Uint8Array(22), [lacing.length], lacing, packet);
}

/** A packet over several pages: 255 segments of 255 bytes at most each. */
function oggPages(packet: Uint8Array) {
  const pages: Uint8Array[] = [];
  const perPage = 255 * 255;
  for (let at = 0; at <= packet.length; at += perPage) {
    const part = packet.subarray(at, at + perPage);
    const lacing: number[] = [];
    let left = part.length;
    while (left >= 255 && lacing.length < 255) {
      lacing.push(255);
      left -= 255;
    }
    if (lacing.length < 255) lacing.push(left);
    pages.push(
      concat('OggS', new Uint8Array(22), [lacing.length], lacing, part)
    );
    if (part.length < perPage) break;
  }
  return pages;
}

function box(type: string, ...body: (ArrayLike<number> | string)[]) {
  const inner = concat(...body);
  return concat(
    be32(inner.length + 8),
    type.split('').map((c) => c.charCodeAt(0)),
    inner
  );
}

describe('go_media_watch.js: what plays', () => {
  beforeAll(() => {
    HTMLMediaElement.prototype.play = vi.fn(() => Promise.resolve()) as never;
    HTMLMediaElement.prototype.pause = vi.fn();
    HTMLCanvasElement.prototype.getContext = vi.fn(() => ({
      drawImage: vi.fn(),
      getImageData: () => ({ data: new Uint8ClampedArray(1024).fill(200) }),
    })) as never;
    HTMLCanvasElement.prototype.toDataURL = vi.fn(
      () => 'data:image/jpeg;base64,AAAA'
    );
    (globalThis as Record<string, unknown>).createImageBitmap = vi.fn(
      (blob: Blob) => {
        drawn.push(blob);
        return blob.size
          ? Promise.resolve({ width: 100, height: 100 })
          : Promise.reject(new Error('no picture'));
      }
    );
    window.fetch = fakeFetch as never;
    (window as unknown as Record<string, unknown>).goMediaWatch = {
      postMessage: (data: string) => posted.push(data),
      addEventListener: () => {},
    };
    new Function(SCRIPT)();
    // The page replaces fetch after GO's script took its own.
    window.fetch = (() => Promise.reject(new Error('page'))) as never;
  });

  beforeEach(() => {
    // Players of the test before are gone (metadata is for the only one).
    window.history.replaceState(null, '', '/render/APP/Torq');
    posted.length = 0;
    replies = {};
    asked = [];
    ranges = [];
    drawn = [];
  });

  afterEach(async () => {
    vi.useRealTimers();
    for (const el of Array.from(
      document.querySelectorAll<HTMLMediaElement>('audio,video')
    )) {
      el.remove();
      (el as unknown as Record<string, unknown>).paused = true;
      el.dispatchEvent(new Event('pause'));
    }
    await settle();
    document.body.innerHTML = '';
    if (navigator.mediaSession) navigator.mediaSession.metadata = null;
  });

  describe('title', () => {
    it('asks QDN for the title of a song or video', async () => {
      replies['/arbitrary/resources/search?service=AUDIO'] = {
        json: [
          row('AUDIO', 'Someone', 'enjoymusic_song_1', {
            title: 'Wanderers',
            description: 'title=Wanderers;author=The%20G;album=First',
          }),
        ],
      };
      play('audio', '/arbitrary/AUDIO/Someone/enjoymusic_song_1?async=true');
      await settle();
      expect(lastState()).toMatchObject({
        ti: 'Wanderers',
        ar: 'The G',
        al: 'First',
      });
      expect(asked.some((url) => url.includes('/metadata/'))).toBe(false);
    });

    it('ends quietly when the page is gone by the time the title comes', async () => {
      // The lookup answers after the page (or the test's document) went away:
      // reporting the title then throws, and nothing may be left unhandled.
      replies['/arbitrary/resources/search?service=AUDIO'] = {
        json: [row('AUDIO', 'Someone', 'enjoymusic_song_2', { title: 'Late' })],
      };
      const unhandled = vi.fn();
      process.on('unhandledRejection', unhandled);
      try {
        play('audio', '/arbitrary/AUDIO/Someone/enjoymusic_song_2?async=true');
        // As after the page is gone: reading the document throws.
        Object.defineProperty(document, 'title', {
          configurable: true,
          get: () => {
            throw new ReferenceError('document is not defined');
          },
        });
        await settle();
        await new Promise((r) => setTimeout(r, 20));
      } finally {
        delete (document as unknown as { title?: string }).title;
        process.off('unhandledRejection', unhandled);
      }
      expect(unhandled).not.toHaveBeenCalled();
    });

    it('takes the file name when the song has no title', async () => {
      replies['/arbitrary/resources/search?service=AUDIO'] = {
        json: [row('AUDIO', 'A3', 'qpodcasts-1')],
      };
      replies['/arbitrary/metadata/AUDIO/A3/qpodcasts-1'] = {
        json: { files: ['Declare_Your Independence.mp3'] },
      };
      play('audio', '/arbitrary/AUDIO/A3/qpodcasts-1');
      await settle();
      expect(lastState()).toMatchObject({ ti: 'Declare Your Independence' });
    });

    it('takes the file name before the title of a share (FILE)', async () => {
      replies['/arbitrary/metadata/FILE/Me/qshare_file_x_1'] = {
        json: { title: 'My 27 tracks', files: ['07_Night Drive.flac'] },
      };
      play('audio', '/arbitrary/FILE/Me/qshare_file_x_1');
      await settle();
      expect(lastState()).toMatchObject({ ti: '07 Night Drive' });
    });

    it('takes a share’s title when the file name only adds to it', async () => {
      replies['/arbitrary/metadata/FILE/Si/qshare_file_bob_Y0'] = {
        json: {
          title: 'Bob Sinclar World Hold On',
          files: ['Bob Sinclar World Hold On Official Video mp3.mp3'],
        },
      };
      play('audio', '/arbitrary/FILE/Si/qshare_file_bob_Y0?async=true');
      await settle();
      expect(lastState()).toMatchObject({ ti: 'Bob Sinclar World Hold On' });
    });

    it('asks Q-Tube’s document at once, not after the search', async () => {
      replies['/arbitrary/DOCUMENT/Me/qtube_vid_fast_metadata'] = {
        json: { title: 'Fast' },
      };
      // A poster comes first for the cover: only the title asks the document.
      replies['/pictures/fast.png'] = { picture: 'poster' };
      play('video', '/arbitrary/VIDEO/Me/qtube_vid_fast', {
        poster: '/pictures/fast.png',
      });
      expect(asked).toContain('/arbitrary/DOCUMENT/Me/qtube_vid_fast_metadata');
      expect(asked.some((url) => url.includes('service=VIDEO'))).toBe(true);
      await settle();
      expect(lastState()).toMatchObject({ ti: 'Fast' });
    });

    it('names the publisher when nobody named an artist', async () => {
      replies['/arbitrary/DOCUMENT/Unknown%20Future/qtube_vid_g_metadata'] = {
        json: { title: 'Ghostlight' },
      };
      play('video', '/arbitrary/VIDEO/Unknown%20Future/qtube_vid_g');
      await settle();
      expect(lastState()).toMatchObject({
        ti: 'Ghostlight',
        ar: 'Unknown Future',
      });
      // A file of the app itself names no publisher.
      play('audio', '/arbitrary/APP/Torq/default?filepath=click.mp3');
      await settle();
      expect(lastState()).toMatchObject({ ar: '' });
    });

    it('drops a file type left in a file name', async () => {
      replies['/arbitrary/metadata/FILE/Me/qshare_file_y_1'] = {
        json: { title: 'Album', files: ['Night_Drive_mp3.mp3'] },
      };
      play('audio', '/arbitrary/FILE/Me/qshare_file_y_1');
      await settle();
      expect(lastState()).toMatchObject({ ti: 'Night Drive' });
    });

    it('never takes a song’s file name over its title', async () => {
      replies['/arbitrary/resources/search?service=AUDIO'] = {
        json: [
          row('AUDIO', 'H', 'earbump_song_horror', { title: 'Horror Movie' }),
        ],
      };
      replies['/arbitrary/metadata/AUDIO/H/earbump_song_horror'] = {
        json: { title: 'Horror Movie', files: ['Horror_Movie.png'] },
      };
      play('audio', '/arbitrary/AUDIO/H/earbump_song_horror');
      await settle();
      expect(lastState()).toMatchObject({ ti: 'Horror Movie' });
    });

    it('takes a video’s title over a file name that says nothing', async () => {
      replies['/arbitrary/metadata/VIDEO/RT/clip-9'] = {
        json: { title: 'We are starting', files: ['ba5f86d156ae.mp4'] },
      };
      play('video', '/arbitrary/VIDEO/RT/clip-9');
      await settle();
      expect(lastState()).toMatchObject({ ti: 'We are starting' });
    });

    it('leaves out resources whose identifier only contains this one', async () => {
      replies['/arbitrary/resources/search?service=VIDEO'] = {
        json: [
          row('VIDEO', 'Me', 'clip-1-b', { title: 'Wrong one' }),
          row('VIDEO', 'Other', 'clip-1', { title: 'Not mine' }),
          row('VIDEO', 'ME', 'clip-1', { title: 'Right one' }),
        ],
      };
      play('video', '/arbitrary/VIDEO/me/clip-1');
      await settle();
      expect(lastState()).toMatchObject({ ti: 'Right one' });
    });

    it('reads the whole title of a Q-Tube video whose title was cut', async () => {
      const cut = 'x'.repeat(50);
      replies['/arbitrary/resources/search?service=VIDEO'] = {
        json: [row('VIDEO', 'Me', 'qtube_vid_a', { title: cut })],
      };
      replies['/arbitrary/DOCUMENT/Me/qtube_vid_a_metadata'] = {
        json: { title: `${cut} and the rest` },
      };
      play('video', '/arbitrary/VIDEO/Me/qtube_vid_a');
      await settle();
      const titles = sent()
        .filter((m) => m.t === 'p')
        .map((m) => m.ti);
      expect(titles).toContain(cut);
      expect(lastState()).toMatchObject({ ti: `${cut} and the rest` });
      // One read for the title and the thumbnail together.
      expect(
        asked.filter((url) => url.includes('qtube_vid_a_metadata'))
      ).toHaveLength(1);
    });

    it('keeps the app’s own title and asks nobody', async () => {
      const el = play('audio', '/arbitrary/AUDIO/Me/own-1', {
        'data-go-no-media-session': '',
      });
      const Meta = (
        window as unknown as { MediaMetadata: new (init: object) => object }
      ).MediaMetadata;
      navigator.mediaSession.metadata = new Meta({
        title: 'Track 1.mp3',
        artist: 'Band',
      }) as MediaMetadata;
      el.removeAttribute('data-go-no-media-session');
      el.dispatchEvent(new Event('playing'));
      await settle();
      expect(lastState()).toMatchObject({ ti: 'Track 1', ar: 'Band' });
      expect(asked.some((url) => url.includes('/metadata/'))).toBe(false);
      expect(asked.some((url) => url.includes('service=AUDIO'))).toBe(false);
    });

    it('uses the element’s label, not one that only names the player', async () => {
      play('audio', '/arbitrary/FILE/Me/labelled', {
        'aria-label': 'My Song.mp3',
      });
      expect(lastState()).toMatchObject({ ti: 'My Song' });
      for (const label of [
        'Audio player',
        'video',
        'Media Player',
        'HTML5 audio',
      ]) {
        play('audio', 'blob:http://localhost/1', { 'aria-label': label });
        expect(lastState()).toMatchObject({ ti: '' });
      }
      await settle();
    });

    it('only takes a name from an address that ends in a media file', async () => {
      play('audio', 'https://radio.example/stream.php');
      expect(lastState()).toMatchObject({ ti: '' });
      play('audio', 'https://site.example/My_Song.ogg');
      expect(lastState()).toMatchObject({ ti: 'My Song' });
      play('audio', `${ORIGIN}/_capacitor_file_/data/secret.mp3`);
      expect(lastState()).toMatchObject({ ti: '' });
      await settle();
      expect(asked.every((url) => !url.startsWith('https://'))).toBe(true);
    });

    it('gives private media no name and looks nothing up', async () => {
      play('audio', '/arbitrary/AUDIO/Me/private-1', {
        'data-media-private': '',
        'aria-label': 'secret.mp3',
      });
      await settle();
      expect(lastState()).toMatchObject({ ti: '', ar: '', al: '' });
      play('audio', '/arbitrary/AUDIO/Me/private-2', {
        'data-media-private': '',
      });
      await settle();
      expect(lastState()).toMatchObject({ ti: '' });
      expect(asked.filter((url) => !url.includes('qortal_avatar'))).toEqual([]);
    });

    it('asks nothing about media that is not on QDN', async () => {
      play('audio', 'blob:http://localhost/2');
      play('audio', '/arbitrary/AUDIO_PRIVATE/Me/x');
      play('video', 'https://site.example/clip.mp4');
      await settle();
      expect(asked.filter((url) => !url.includes('qortal_avatar'))).toEqual([]);
    });

    it('reads the tags in the file when QDN knows no title', async () => {
      replies['/arbitrary/AUDIO/Me/tagged-1'] = {
        body: concat(
          id3(
            concat(
              frame('TIT2', concat([3], 'Tagged title')),
              frame('TPE1', concat([1, 255, 254], [66, 0, 225, 0, 0, 0])),
              frame('TALB', concat([0], [67, 233]))
            )
          ),
          new Uint8Array(4096)
        ),
        chunk: 7,
      };
      play('audio', '/arbitrary/AUDIO/Me/tagged-1');
      await settle(400);
      expect(lastState()).toMatchObject({
        ti: 'Tagged title',
        ar: 'Bá',
        al: 'Cé',
      });
      // One request for the title and the picture, for the first part only.
      const reads = asked
        .map((url, i) => [url, ranges[i]])
        .filter(([url]) => url === '/arbitrary/AUDIO/Me/tagged-1');
      expect(reads).toEqual([
        // Not from the cache: it would wait for the player's own read.
        ['/arbitrary/AUDIO/Me/tagged-1', 'bytes=0-1048575 no-store'],
      ]);
    });

    it('never puts a late answer on the next track', async () => {
      let answer: (value: unknown) => void = () => {};
      const slow = new Promise((r) => {
        answer = r;
      });
      fakeFetch.mockImplementationOnce((input: string) => {
        asked.push(String(input));
        return slow as never;
      });
      const el = play('audio', '/arbitrary/AUDIO/Me/first-track');
      el.dispatchEvent(new Event('emptied'));
      (el as unknown as Record<string, unknown>).currentSrc =
        `${ORIGIN}/arbitrary/AUDIO/Me/second-track`;
      replies[
        '/arbitrary/resources/search?service=AUDIO&name=Me&identifier=second-track'
      ] = { json: [row('AUDIO', 'Me', 'second-track', { title: 'Second' })] };
      el.dispatchEvent(new Event('playing'));
      await settle();
      expect(lastState()).toMatchObject({ ti: 'Second' });
      const late = new TextEncoder().encode(
        JSON.stringify([row('AUDIO', 'Me', 'first-track', { title: 'First' })])
      );
      answer({
        ok: true,
        headers: { get: () => null },
        arrayBuffer: () => Promise.resolve(late.buffer),
      });
      await settle();
      expect(lastState()).toMatchObject({ ti: 'Second' });
    });

    it('goes on when the node does not answer', async () => {
      vi.useFakeTimers();
      replies['/arbitrary/metadata/FILE/Me/slow-1'] = { hang: true };
      replies['/arbitrary/resources/search?service=FILE'] = {
        json: [row('FILE', 'Me', 'slow-1', { title: 'From the list' })],
      };
      play('audio', '/arbitrary/FILE/Me/slow-1');
      await vi.advanceTimersByTimeAsync(4900);
      expect(lastState()).toMatchObject({ ti: '' });
      await vi.advanceTimersByTimeAsync(300);
      expect(lastState()).toMatchObject({ ti: 'From the list' });
    });

    it('asks twice at most for a title nobody knows', async () => {
      vi.useFakeTimers();
      const el = play('video', '/arbitrary/VIDEO/Me/unknown-1');
      for (let i = 0; i < 20; i++) {
        await vi.advanceTimersByTimeAsync(16_000);
        el.dispatchEvent(new Event('timeupdate'));
      }
      await vi.advanceTimersByTimeAsync(1000);
      expect(
        asked.filter((url) => url.startsWith('/arbitrary/metadata/'))
      ).toHaveLength(2);
    });
  });

  describe('cover', () => {
    it('remembers the poster a player takes away when it starts', async () => {
      const video = document.createElement('video');
      video.setAttribute('poster', '/pictures/poster.jpg');
      document.body.appendChild(video);
      fakeMedia(video, {
        currentSrc: `${ORIGIN}/arbitrary/VIDEO/Me/v1`,
        videoWidth: 640,
      });
      video.removeAttribute('poster');
      await settle();
      replies['/pictures/poster.jpg'] = { picture: 'poster' };
      video.dispatchEvent(new Event('playing'));
      await settle();
      expect(lastArt()?.ak).toMatch(/^poster:/);
      expect(asked).toContain('/pictures/poster.jpg');
    });

    it('drops that poster with the next video', async () => {
      const video = document.createElement('video');
      video.setAttribute('poster', '/pictures/one.jpg');
      document.body.appendChild(video);
      fakeMedia(video, {
        currentSrc: 'https://site.example/one',
        videoWidth: 640,
      });
      video.setAttribute('poster', '');
      await settle();
      (video as unknown as Record<string, unknown>).currentSrc =
        'https://site.example/two';
      video.dispatchEvent(new Event('playing'));
      await settle();
      expect(asked).not.toContain('/pictures/one.jpg');
    });

    it('takes the Q-Tube thumbnail without fetching its data: address', async () => {
      replies['/arbitrary/DOCUMENT/Me/qtube_vid_b_metadata'] = {
        json: {
          title: 'A video',
          videoImage: `data:image/webp;base64,${btoa('thumbnail')}`,
        },
      };
      play('video', '/arbitrary/VIDEO/Me/qtube_vid_b');
      await settle();
      expect(lastArt()?.ak).toMatch(/^found:/);
      expect(drawn[0]).toMatchObject({ size: 9, type: 'image/webp' });
      expect(asked.some((url) => url.startsWith('data:'))).toBe(false);
    });

    it('takes the THUMBNAIL with the song’s own identifier', async () => {
      replies['/arbitrary/resources/search?service=THUMBNAIL'] = {
        json: [row('THUMBNAIL', 'Torus', 'earbump_song_s')],
      };
      replies['/arbitrary/THUMBNAIL/Torus/earbump_song_s'] = {
        picture: 'cover',
      };
      play('audio', '/arbitrary/AUDIO/torus/earbump_song_s', {
        'data-title': 'Sverker',
      });
      await settle();
      expect(lastArt()?.ak).toMatch(/^found:/);
      expect(asked).toContain('/arbitrary/THUMBNAIL/Torus/earbump_song_s');
      // The audio file itself was not read: the cover was there already.
      expect(asked).not.toContain('/arbitrary/AUDIO/torus/earbump_song_s');
    });

    it('takes a share’s thumbnail only when the share holds this file', async () => {
      replies[
        '/arbitrary/resources/search?service=DOCUMENT&name=Me&identifier=qshare_file_mix_'
      ] = {
        json: [
          row('DOCUMENT', 'Me', 'qshare_file_mix_1_metadata'),
          row('DOCUMENT', 'Me', 'qshare_file_mix_2_metadata'),
        ],
      };
      replies['/arbitrary/DOCUMENT/Me/qshare_file_mix_1_metadata'] = {
        json: {
          files: [{ identifier: 'qshare_file_mix_OTHER' }],
          thumbnail: { service: 'THUMBNAIL', name: 'Me', identifier: 'wrong' },
        },
      };
      replies['/arbitrary/DOCUMENT/Me/qshare_file_mix_2_metadata'] = {
        json: {
          files: [{ identifier: 'qshare_file_mix_AB12' }],
          thumbnail: { service: 'THUMBNAIL', name: 'Me', identifier: 'right' },
        },
      };
      replies['/arbitrary/THUMBNAIL/Me/right'] = { picture: 'cover' };
      play('audio', '/arbitrary/FILE/Me/qshare_file_mix_AB12', {
        'aria-label': 'a.mp3',
      });
      await settle();
      expect(asked).toContain('/arbitrary/THUMBNAIL/Me/right');
      expect(asked).not.toContain('/arbitrary/THUMBNAIL/Me/wrong');
      expect(lastArt()?.ak).toMatch(/^found:/);
    });

    it('follows a share’s older qortal:// picture link', async () => {
      replies['/arbitrary/resources/search?service=DOCUMENT'] = {
        json: [row('DOCUMENT', 'Si Ja', 'qshare_file_bob_2_metadata')],
      };
      replies['/arbitrary/DOCUMENT/Si%20Ja/qshare_file_bob_2_metadata'] = {
        json: {
          files: [{ identifier: 'qshare_file_bob_1' }],
          videoImage: 'qortal://IMAGE/Si%20Ja/pic-1',
        },
      };
      replies['/arbitrary/IMAGE/Si%20Ja/pic-1'] = { picture: 'cover' };
      play('audio', '/arbitrary/FILE/Si%20Ja/qshare_file_bob_1', {
        'aria-label': 'a.mp3',
      });
      await settle();
      expect(asked).toContain('/arbitrary/IMAGE/Si%20Ja/pic-1');
      expect(lastArt()).toBeTruthy();
    });

    it('asks the node for nothing but a resource a document names', async () => {
      replies['/arbitrary/DOCUMENT/Me/qtube_vid_d_metadata'] = {
        json: { title: 'B', videoImage: '/admin/stop?x=1' },
      };
      play('video', '/arbitrary/VIDEO/Me/qtube_vid_d');
      await settle();
      expect(asked.some((url) => url.startsWith('/admin'))).toBe(false);
    });

    it('drops a document that is too big before reading it', async () => {
      replies['/arbitrary/DOCUMENT/Me/qtube_vid_e_metadata'] = {
        json: { title: 'C', videoImage: '/arbitrary/THUMBNAIL/Me/big' },
        length: 50 * 1024 * 1024,
      };
      replies['/arbitrary/DOCUMENT/Me/qtube_vid_f_metadata'] = {
        json: {
          title: 'D',
          videoImage: '/arbitrary/THUMBNAIL/Me/big',
          padding: 'x'.repeat(5 * 1024 * 1024),
        },
        chunk: 64 * 1024,
      };
      play('video', '/arbitrary/VIDEO/Me/qtube_vid_e');
      play('video', '/arbitrary/VIDEO/Me/qtube_vid_f');
      await settle(200);
      expect(asked).not.toContain('/arbitrary/THUMBNAIL/Me/big');
    });

    it('shows no picture of a private video', async () => {
      const video = play('video', 'blob:http://localhost/6', {
        'data-media-private': '',
        poster: '/pictures/private.jpg',
      });
      video.dispatchEvent(new Event('timeupdate'));
      await settle();
      expect(asked).toEqual([]);
      expect(lastArt()).toBeUndefined();
    });

    it('never puts the last track’s late cover on the next one', async () => {
      let answer: (value: unknown) => void = () => {};
      replies['/pictures/same.png'] = { status: 404 };
      replies[
        '/arbitrary/resources/search?service=THUMBNAIL&name=Me&identifier=one'
      ] = { json: [row('THUMBNAIL', 'Me', 'one')] };
      replies[
        '/arbitrary/resources/search?service=THUMBNAIL&name=Me&identifier=two'
      ] = { json: [row('THUMBNAIL', 'Me', 'two')] };
      replies['/arbitrary/THUMBNAIL/Me/two'] = { picture: 'two' };
      const Meta = (
        window as unknown as { MediaMetadata: new (init: object) => object }
      ).MediaMetadata;
      const el = play('audio', '/arbitrary/AUDIO/Me/one', {
        'data-title': 'x',
      });
      const original = fakeFetch.getMockImplementation()!;
      fakeFetch.mockImplementation((input: string, init?: RequestInit) => {
        if (String(input).endsWith('/arbitrary/THUMBNAIL/Me/one')) {
          asked.push('/arbitrary/THUMBNAIL/Me/one');
          return new Promise((r) => {
            answer = r;
          }) as never;
        }
        return original(input, init);
      });
      // The same artwork for every track, and it does not load.
      navigator.mediaSession.metadata = new Meta({
        title: 'T',
        artwork: [{ src: '/pictures/same.png' }],
      }) as MediaMetadata;
      await settle();
      expect(asked).toContain('/arbitrary/THUMBNAIL/Me/one');
      el.dispatchEvent(new Event('emptied'));
      (el as unknown as Record<string, unknown>).currentSrc =
        `${ORIGIN}/arbitrary/AUDIO/Me/two`;
      el.dispatchEvent(new Event('playing'));
      await settle();
      const cover = lastArt()?.ak;
      expect(cover).toMatch(/^found:/);
      const picture = new TextEncoder().encode('one');
      answer({
        ok: true,
        status: 200,
        headers: { get: () => null },
        arrayBuffer: () => Promise.resolve(picture.buffer),
      });
      await settle();
      expect(lastArt()?.ak).toBe(cover);
      fakeFetch.mockImplementation(original);
    });

    it('never fetches a picture a document keeps on another server', async () => {
      replies['/arbitrary/DOCUMENT/Me/qtube_vid_c_metadata'] = {
        json: { title: 'A', videoImage: 'https://tracker.example/pixel.png' },
      };
      play('video', '/arbitrary/VIDEO/Me/qtube_vid_c');
      await settle();
      expect(asked.some((url) => url.includes('tracker.example'))).toBe(false);
      expect(lastState()).toMatchObject({ ti: 'A' });
    });

    it('takes the picture inside the audio file', async () => {
      replies['/arbitrary/AUDIO/Me/pic-mp3'] = {
        body: id3(
          concat(
            frame(
              'APIC',
              concat([0], 'image/png', [0, 4], 'back', [0], [9, 9], PICTURE)
            ),
            frame('APIC', concat([0], 'image/png', [0, 3], [0], PICTURE))
          )
        ),
      };
      play('audio', '/arbitrary/AUDIO/Me/pic-mp3', { 'data-title': 'x' });
      await settle();
      expect(lastArt()?.ak).toMatch(/^tag:/);
      // The front cover, not the one before it.
      expect(drawn.pop()).toMatchObject({ size: 200, type: 'image/png' });
    });

    it('takes the cover of the player’s box on the page (Torq)', async () => {
      const card = document.createElement('div');
      card.innerHTML =
        '<img id="avatar" src="/pictures/author.jpg">' +
        '<div data-audio-player><img id="small" src="/pictures/icon.png">' +
        '<img id="cover" src="/pictures/cover.jpg"><p></p></div>';
      document.body.appendChild(card);
      const size = (id: string, px: number) => {
        const img = card.querySelector(`#${id}`)!;
        Object.defineProperty(img, 'naturalWidth', { value: px });
        Object.defineProperty(img, 'naturalHeight', { value: px });
      };
      size('avatar', 400);
      size('small', 24);
      size('cover', 160);
      replies['/pictures/cover.jpg'] = { picture: 'cover' };
      play(
        'audio',
        'blob:http://localhost/3',
        {},
        card.querySelector('[data-audio-player] p')!
      );
      await settle();
      expect(asked).toEqual(['/pictures/cover.jpg']);
      expect(lastArt()?.ak).toMatch(/^found:/);
    });

    it('never takes an icon of that box for the cover', async () => {
      const card = document.createElement('div');
      card.setAttribute('data-audio-player', '');
      card.innerHTML = '<img src="/pictures/icon.png">';
      document.body.appendChild(card);
      const img = card.querySelector('img')!;
      Object.defineProperty(img, 'naturalWidth', { value: 32 });
      Object.defineProperty(img, 'naturalHeight', { value: 32 });
      play('audio', 'blob:http://localhost/5', {}, card);
      await settle();
      expect(asked).toEqual(['/arbitrary/THUMBNAIL/Torq/qortal_avatar']);
    });

    it('ends at the Q-App’s avatar', async () => {
      replies['/arbitrary/THUMBNAIL/Torq/qortal_avatar'] = { picture: 'app' };
      play('audio', '/arbitrary/AUDIO/Me/bare-1');
      await settle();
      expect(lastArt()?.ak).toMatch(/^avatar:/);
    });

    it('puts the app’s own artwork first', async () => {
      const Meta = (
        window as unknown as { MediaMetadata: new (init: object) => object }
      ).MediaMetadata;
      replies['/pictures/app.png'] = { picture: 'app' };
      play('audio', 'blob:http://localhost/4');
      navigator.mediaSession.metadata = new Meta({
        title: 'T',
        artwork: [{ src: '/pictures/app.png', sizes: '512x512' }],
      }) as MediaMetadata;
      await settle();
      expect(lastArt()?.ak).toMatch(/^ms:/);
    });
  });

  describe('before it plays', () => {
    const SHARE = '/arbitrary/FILE/Me/qshare_file_pre_1';
    const shareReplies = () => {
      replies[`/arbitrary/metadata/FILE/Me/qshare_file_pre_1`] = {
        json: { title: 'Early Song', files: ['Early Song.mp3'] },
      };
      replies[
        '/arbitrary/resources/search?service=DOCUMENT&name=Me&identifier=qshare_file_pre_'
      ] = { json: [row('DOCUMENT', 'Me', 'qshare_file_pre_2_metadata')] };
      replies['/arbitrary/DOCUMENT/Me/qshare_file_pre_2_metadata'] = {
        json: {
          files: [{ identifier: 'qshare_file_pre_1' }],
          videoImage: 'qortal://IMAGE/Me/qshare_file_pre_1_thumb',
        },
      };
      replies['/arbitrary/IMAGE/Me/qshare_file_pre_1_thumb'] = {
        picture: 'cover',
      };
    };

    it('has the title and cover ready before it plays', async () => {
      shareReplies();
      const el = load(SHARE);
      await settle();
      await settle();
      expect(lastState()).toMatchObject({ st: 'paused', ti: 'Early Song' });
      const cover = lastArt()?.ak;
      expect(cover).toMatch(/^found:/);
      // The audio file itself is not read before it plays.
      expect(ranges.filter(Boolean)).toHaveLength(0);
      // It starts: the first report already has both, and looks no more.
      posted.length = 0;
      (el as unknown as Record<string, unknown>).paused = false;
      el.dispatchEvent(new Event('playing'));
      expect(lastState()).toMatchObject({
        st: 'playing',
        ti: 'Early Song',
        ak: cover,
        pd: false,
      });
      await settle();
      expect(sent().filter((m) => m.t === 'a')).toHaveLength(0);
    });

    it('tells GO to wait from its very first report before it plays', async () => {
      shareReplies();
      load(SHARE);
      const first = sent().find((m) => m.t === 'p');
      expect(first).toMatchObject({ st: 'paused', pd: true });
      await settle();
      await settle();
      expect(lastState()).toMatchObject({ ti: 'Early Song', pd: false });
    });

    it('says it is still looking until the title is in', async () => {
      shareReplies();
      play('audio', SHARE);
      expect(lastState()).toMatchObject({ st: 'playing', pd: true });
      await settle();
      await settle();
      expect(lastState()).toMatchObject({ ti: 'Early Song', pd: false });
    });

    it('reads the file’s own tags only once it plays', async () => {
      replies['/arbitrary/AUDIO/Me/untitled'] = {
        body: id3(frame('TIT2', concat([0], 'Tagged'))),
      };
      const el = load('/arbitrary/AUDIO/Me/untitled');
      await settle();
      await settle();
      expect(ranges.filter(Boolean)).toHaveLength(0);
      (el as unknown as Record<string, unknown>).paused = false;
      el.dispatchEvent(new Event('playing'));
      await settle();
      await settle();
      expect(ranges.filter(Boolean).length).toBeGreaterThan(0);
      expect(lastState()).toMatchObject({ ti: 'Tagged' });
    });

    it('looks up no more than six players ahead at a time', async () => {
      // A window of its own: earlier tests used some of it.
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(Date.now() + 120_000);
      replies['/arbitrary/resources/search?service=AUDIO'] = { json: [] };
      for (let i = 0; i < 9; i++) load(`/arbitrary/AUDIO/Feed/song_${i}`);
      await settle();
      const searched = new Set(
        asked
          .filter((url) => url.includes('service=AUDIO'))
          .map((url) => /identifier=([^&]+)/.exec(url)?.[1])
      );
      expect(searched.size).toBe(6);
    });
  });

  describe('tags', () => {
    async function tagsOfFile(id: string, body: Uint8Array) {
      replies[`/arbitrary/AUDIO/Me/${id}`] = { body, chunk: 50 };
      play('audio', `/arbitrary/AUDIO/Me/${id}`);
      await settle(400);
      return { state: lastState(), art: lastArt(), picture: drawn.pop() };
    }

    it('reads FLAC', async () => {
      const comment = vorbisComment('TITLE=Flac song', 'artist=Someone');
      const picture = flacPictureBlock(PICTURE);
      const size = (n: number) => [n >> 16, (n >> 8) & 255, n & 255];
      const {
        state,
        art,
        picture: drawnPicture,
      } = await tagsOfFile(
        'flac-1',
        concat(
          'fLaC',
          [4, ...size(comment.length)],
          comment,
          [6 | 128, ...size(picture.length)],
          picture,
          new Uint8Array(500)
        )
      );
      expect(state).toMatchObject({ ti: 'Flac song', ar: 'Someone' });
      expect(art?.ak).toMatch(/^tag:/);
      expect(drawnPicture).toMatchObject({ size: 200, type: 'image/png' });
    });

    it('reads Opus', async () => {
      const block = flacPictureBlock(PICTURE);
      const { state, art, picture } = await tagsOfFile(
        'opus-1',
        concat(
          oggPage(concat('OpusHead', new Uint8Array(11))),
          oggPage(
            concat(
              'OpusTags',
              vorbisComment(
                'TITLE=Opus song',
                'ARTIST=Other',
                `METADATA_BLOCK_PICTURE=${btoa(String.fromCharCode(...block))}`
              )
            )
          ),
          oggPage(new Uint8Array(300))
        )
      );
      expect(state).toMatchObject({ ti: 'Opus song', ar: 'Other' });
      expect(art?.ak).toMatch(/^tag:/);
      expect(picture).toMatchObject({ size: 200, type: 'image/png' });
    });

    it('reads M4A', async () => {
      const item = (type: string, kind: number, body: Uint8Array) =>
        box(type, box('data', be32(kind), be32(0), body));
      const { state, art, picture } = await tagsOfFile(
        'm4a-1',
        concat(
          box('ftyp', 'M4A ', be32(0)),
          box(
            'moov',
            box('mvhd', new Uint8Array(100)),
            box(
              'udta',
              box(
                'meta',
                be32(0),
                box('hdlr', new Uint8Array(25)),
                box(
                  'ilst',
                  item('©nam', 1, bytes('M4A song')),
                  item('©ART', 1, bytes('Third')),
                  item('covr', 14, PICTURE)
                )
              )
            )
          ),
          box('mdat', new Uint8Array(1000))
        )
      );
      expect(state).toMatchObject({ ti: 'M4A song', ar: 'Third' });
      expect(art?.ak).toMatch(/^tag:/);
      expect(picture).toMatchObject({ size: 200, type: 'image/png' });
    });

    it('reads a hostile comment block quickly', async () => {
      // 40,000 empty comments in 160 KB: searching the whole file for "="
      // in each of them took seconds (minutes for 1 MB) on the page's thread.
      const count = 40_000;
      const comments = new Uint8Array(4 + 3 + 4 + count * 4);
      comments.set(concat(le32(3), 'lib', le32(count)));
      const started = performance.now();
      const { state } = await tagsOfFile(
        'hostile-1',
        concat(
          oggPage(concat('OpusHead', new Uint8Array(11))),
          ...oggPages(concat('OpusTags', comments))
        )
      );
      expect(state).toMatchObject({ ti: '', st: 'playing' });
      expect(performance.now() - started).toBeLessThan(1500);
    });

    it('survives broken files', async () => {
      const broken = [
        concat('ID3', [3, 0, 0, 0, 0, 0, 40], 'TIT2', be32(9999), [0, 0, 3]),
        concat('ID3', [9, 0, 0, 0, 0, 0, 4], [1, 2, 3, 4]),
        concat('fLaC', [132, 255, 255, 255], new Uint8Array(40)),
        concat('OggS', new Uint8Array(22), [255], new Uint8Array(10)),
        concat(be32(16), 'ftypM4A ', be32(0), be32(0), 'moov'),
        concat('RIFF', new Uint8Array(40)),
        new Uint8Array(0),
      ];
      for (let i = 0; i < broken.length; i++) {
        const { state } = await tagsOfFile(`broken-${i}`, broken[i]);
        expect(state).toMatchObject({ ti: '', st: 'playing' });
      }
    });
  });
});
