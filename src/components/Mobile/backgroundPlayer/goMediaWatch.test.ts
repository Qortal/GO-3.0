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
 * android/app/src/main/res/raw/go_media_watch.js: the script GO injects into
 * every frame to report audio and video to the native background player.
 */
const SCRIPT = readFileSync(
  resolve(
    __dirname,
    '../../../../android/app/src/main/res/raw/go_media_watch.js'
  ),
  'utf8'
);

type Sent = Record<string, unknown>;

const posted: string[] = [];
let commandListener: ((event: { data: string }) => void) | null = null;
const playStub = vi.fn(() => Promise.resolve());
// The page's pause(), under GO's own (which drops a held start first).
const pauseStub = vi.fn();
const requestFullscreenStub = vi.fn(() => Promise.resolve());

function sent(): Sent[] {
  return posted.map((raw) => JSON.parse(raw) as Sent);
}

function lastState(id?: string): Sent | undefined {
  return sent()
    .filter((m) => m.t === 'p' && (!id || m.id === id))
    .pop();
}

function fakeMedia(
  el: HTMLMediaElement,
  props: Partial<Record<string, unknown>>
): void {
  const values: Record<string, unknown> = {
    paused: true,
    ended: false,
    duration: 180,
    currentTime: 0,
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

function setMedia(el: HTMLMediaElement, props: Record<string, unknown>) {
  for (const [key, value] of Object.entries(props)) {
    (el as unknown as Record<string, unknown>)[key] = value;
  }
}

function command(c: string, id: unknown, extra: Record<string, unknown> = {}) {
  commandListener?.({ data: JSON.stringify({ c, id, ...extra }) });
}

describe('go_media_watch.js', () => {
  beforeAll(() => {
    HTMLMediaElement.prototype.play = playStub as never;
    HTMLMediaElement.prototype.pause = pauseStub as never;
    (window as unknown as Record<string, unknown>).goMediaWatch = {
      postMessage: (data: string) => posted.push(data),
      addEventListener: (
        type: string,
        fn: (event: { data: string }) => void
      ) => {
        if (type === 'message') commandListener = fn;
      },
    };
    // jsdom has no full screen: a stand-in the script can wrap.
    (
      Element.prototype as unknown as Record<string, unknown>
    ).requestFullscreen = requestFullscreenStub;
    // Same as a document-start script: runs in the page's own world.
    new Function(SCRIPT)();
  });

  beforeEach(() => {
    // A page's media-session title belongs to that test's player only.
    (
      navigator as unknown as { mediaSession: { metadata: unknown } }
    ).mediaSession.metadata = null;
    posted.length = 0;
    requestFullscreenStub.mockClear();
    document.body.innerHTML = '';
  });

  it('takes the channel away from the page', () => {
    expect('goMediaWatch' in window).toBe(false);
    expect(commandListener).toBeTypeOf('function');
  });

  describe('when its frame unloads', () => {
    /**
     * The script in a frame of its own, as GO injects it into each frame:
     * what it says on unload depends on all that frame did before, so no
     * other test's players count.
     */
    function freshFrame() {
      const iframe = document.createElement('iframe');
      document.body.appendChild(iframe);
      const win = iframe.contentWindow as unknown as Window & {
        eval(code: string): unknown;
        Event: typeof Event;
      };
      const out: string[] = [];
      (win as unknown as Record<string, unknown>).goMediaWatch = {
        postMessage: (data: string) => out.push(data),
        addEventListener: () => undefined,
      };
      win.eval(SCRIPT);
      return {
        win,
        doc: iframe.contentDocument as Document,
        sent: () => out.map((raw) => JSON.parse(raw) as Sent),
      };
    }

    it('says nothing when the frame had no media', () => {
      const frame = freshFrame();
      frame.win.dispatchEvent(new frame.win.Event('pagehide'));
      expect(frame.sent()).toEqual([]);
    });

    it('says goodbye after its last player left', async () => {
      const frame = freshFrame();
      const el = frame.doc.createElement('video');
      frame.doc.body.appendChild(el);
      fakeMedia(el, { paused: false, videoWidth: 640 });
      el.dispatchEvent(new frame.win.Event('playing'));
      const id = frame
        .sent()
        .filter((m) => m.t === 'p')
        .pop()?.id;
      expect(id).toBeTruthy();
      // The app takes the video out to load the next one, then is closed.
      el.remove();
      setMedia(el, { paused: true });
      el.dispatchEvent(new frame.win.Event('pause'));
      await new Promise((r) => setTimeout(r, 5));
      expect(frame.sent().pop()).toMatchObject({ t: 'g', id });
      frame.win.dispatchEvent(new frame.win.Event('pagehide'));
      expect(frame.sent().pop()).toMatchObject({ t: 'u' });
    });
  });

  it('reports audible media that plays, with a title from its file name', () => {
    const el = document.createElement('audio');
    document.body.appendChild(el);
    fakeMedia(el, {
      currentSrc: 'http://localhost:3000/music/Night_Drive.mp3',
      currentTime: 12,
      paused: false,
    });
    el.dispatchEvent(new Event('playing'));
    const state = lastState();
    expect(state).toMatchObject({
      v: 1,
      t: 'p',
      st: 'playing',
      k: 'audio',
      ok: true,
      ti: 'Night Drive',
      d: 180,
      p: 12,
      sk: true,
    });
    expect(typeof state?.f).toBe('string');
  });

  it('leaves muted, silent and short sounds out of the notification', () => {
    const muted = document.createElement('video');
    document.body.appendChild(muted);
    fakeMedia(muted, { muted: true, paused: false, videoWidth: 640 });
    muted.dispatchEvent(new Event('playing'));
    expect(lastState()).toMatchObject({ ok: false, k: 'video' });

    const blip = document.createElement('audio');
    document.body.appendChild(blip);
    fakeMedia(blip, { duration: 1.2, paused: false });
    blip.dispatchEvent(new Event('playing'));
    expect(lastState()).toMatchObject({ ok: false });

    const quiet = document.createElement('audio');
    document.body.appendChild(quiet);
    fakeMedia(quiet, { volume: 0, paused: false });
    quiet.dispatchEvent(new Event('playing'));
    expect(lastState()).toMatchObject({ ok: false });
  });

  it('counts a live stream as media', () => {
    const el = document.createElement('audio');
    document.body.appendChild(el);
    fakeMedia(el, { duration: Infinity, paused: false });
    el.dispatchEvent(new Event('playing'));
    expect(lastState()).toMatchObject({ ok: true, d: -2, sk: false });
  });

  it('a <video> with no picture counts as audio', () => {
    const el = document.createElement('video');
    document.body.appendChild(el);
    fakeMedia(el, { paused: false, videoWidth: 0, readyState: 4 });
    el.dispatchEvent(new Event('playing'));
    expect(lastState()).toMatchObject({ k: 'audio', ok: true });
  });

  it('runs Play, Pause and seeks GO sends', () => {
    const el = document.createElement('audio');
    document.body.appendChild(el);
    fakeMedia(el, { paused: false, currentTime: 40 });
    el.pause = vi.fn();
    el.dispatchEvent(new Event('playing'));
    const id = lastState()?.id;

    command('pause', id);
    expect(el.pause).toHaveBeenCalledTimes(1);

    playStub.mockClear();
    command('play', id);
    expect(playStub).toHaveBeenCalledTimes(1);

    command('seek', id, { to: 500 });
    // Never past the end.
    expect(el.currentTime).toBe(179.75);
    setMedia(el, { currentTime: 40 });
    command('skip', id, { by: -10 });
    expect(el.currentTime).toBe(30);
    command('skip', id, { by: -100 });
    expect(el.currentTime).toBe(0);
  });

  it('ignores commands for players it does not know and bad JSON', () => {
    expect(() => command('pause', 'nope')).not.toThrow();
    expect(() => commandListener?.({ data: '{not json' })).not.toThrow();
  });

  it('sends only real changes, not every clock tick', () => {
    const el = document.createElement('audio');
    document.body.appendChild(el);
    fakeMedia(el, { paused: false, currentTime: 1 });
    el.dispatchEvent(new Event('playing'));
    const before = sent().length;
    setMedia(el, { currentTime: 2 });
    el.dispatchEvent(new Event('timeupdate'));
    el.dispatchEvent(new Event('durationchange'));
    expect(sent().length).toBe(before);
    setMedia(el, { paused: true });
    el.dispatchEvent(new Event('pause'));
    return new Promise<void>((done) => {
      setTimeout(() => {
        expect(lastState()).toMatchObject({ st: 'paused' });
        done();
      }, 5);
    });
  });

  it('a playing element taken out of the page is gone, not paused', async () => {
    const el = document.createElement('audio');
    document.body.appendChild(el);
    fakeMedia(el, { paused: false });
    el.dispatchEvent(new Event('playing'));
    const id = lastState()?.id;
    el.remove();
    setMedia(el, { paused: true });
    el.dispatchEvent(new Event('pause'));
    await new Promise((r) => setTimeout(r, 5));
    expect(sent().pop()).toMatchObject({ t: 'g', id });
  });

  it('finds players that never join the page (new Audio())', () => {
    const audio = new Audio();
    fakeMedia(audio, { paused: false });
    void audio.play();
    audio.dispatchEvent(new Event('playing'));
    expect(lastState()).toMatchObject({ st: 'playing', ok: true });
  });

  it('takes the title, artist and Next from navigator.mediaSession', () => {
    const el = document.createElement('audio');
    document.body.appendChild(el);
    fakeMedia(el, { paused: false });
    el.dispatchEvent(new Event('playing'));
    const id = lastState()?.id;
    const Meta = (
      window as unknown as { MediaMetadata: new (init: object) => object }
    ).MediaMetadata;
    const next = vi.fn();
    navigator.mediaSession.setActionHandler('nexttrack', next);
    navigator.mediaSession.metadata = new Meta({
      title: 'Song A',
      artist: 'Band B',
      album: 'Album C',
    }) as MediaMetadata;
    expect(lastState(id as string)).toMatchObject({
      ti: 'Song A',
      ar: 'Band B',
      al: 'Album C',
      nx: true,
      pv: false,
    });
    command('next', id);
    expect(next).toHaveBeenCalledWith({ action: 'nexttrack' });
    navigator.mediaSession.setActionHandler('nexttrack', null);
    expect(lastState(id as string)).toMatchObject({ nx: false });
  });

  it('uses the page’s own play / pause handlers like a browser does', () => {
    const el = document.createElement('audio');
    document.body.appendChild(el);
    fakeMedia(el, { paused: false });
    el.pause = vi.fn();
    el.dispatchEvent(new Event('playing'));
    const id = lastState()?.id;
    const onPause = vi.fn();
    navigator.mediaSession.setActionHandler('pause', onPause);
    command('pause', id);
    expect(onPause).toHaveBeenCalledTimes(1);
    expect(el.pause).not.toHaveBeenCalled();
    navigator.mediaSession.setActionHandler('pause', null);
    command('pause', id);
    expect(el.pause).toHaveBeenCalledTimes(1);
  });

  it('names a blob: player from its box, as Torq plays its music', () => {
    document.body.innerHTML =
      '<span data-testid="audio-title">Not this one</span>' +
      '<div data-audio-player="true"><audio></audio>' +
      '<div data-testid="audio-title"><div><span>Bob Sinclar  World\n Hold On</span></div></div>' +
      '<span data-testid="audio-publisher">Simon James</span></div>';
    const el = document.querySelector('audio') as HTMLMediaElement;
    fakeMedia(el, {
      currentSrc: 'blob:http://localhost:3000/fc9e2d78-8b36-489c',
      paused: false,
    });
    el.dispatchEvent(new Event('playing'));
    expect(lastState()).toMatchObject({
      ok: true,
      ti: 'Bob Sinclar World Hold On',
      ar: 'Simon James',
    });
  });

  it('takes no name from a box that holds two players', () => {
    document.body.innerHTML =
      '<div data-audio-player="true"><audio id="a"></audio><audio id="b"></audio>' +
      '<span data-testid="audio-title">Whose?</span>' +
      '<span data-testid="audio-publisher">Someone</span></div>';
    const el = document.getElementById('a') as HTMLMediaElement;
    fakeMedia(el, {
      currentSrc: 'blob:http://localhost:3000/x',
      paused: false,
    });
    el.dispatchEvent(new Event('playing'));
    expect(lastState()).toMatchObject({ ok: true, ti: '', ar: '' });
  });

  it('keeps the element’s own name before its box’s', () => {
    document.body.innerHTML =
      '<div data-audio-player="true"><audio title="Own name"></audio>' +
      '<span data-testid="audio-title">Box name</span></div>';
    const el = document.querySelector('audio') as HTMLMediaElement;
    fakeMedia(el, {
      currentSrc: 'blob:http://localhost:3000/y',
      paused: false,
    });
    el.dispatchEvent(new Event('playing'));
    expect(lastState()).toMatchObject({ ti: 'Own name' });
  });

  describe('full screen', () => {
    const shapes = () => sent().filter((m) => m.t === 'fs');

    it('says a tall video is portrait before asking for full screen', async () => {
      const box = document.createElement('div');
      const video = document.createElement('video');
      box.appendChild(video);
      document.body.appendChild(box);
      fakeMedia(video, { videoWidth: 720, videoHeight: 1280, paused: false });
      await box.requestFullscreen();
      expect(shapes()).toEqual([expect.objectContaining({ o: 'portrait' })]);
      expect(requestFullscreenStub).toHaveBeenCalledTimes(1);
    });

    it('says a wide video is landscape', async () => {
      const video = document.createElement('video');
      document.body.appendChild(video);
      fakeMedia(video, { videoWidth: 1920, videoHeight: 1080 });
      await video.requestFullscreen();
      expect(shapes()).toEqual([expect.objectContaining({ o: 'landscape' })]);
    });

    it('says nothing while the video has no size yet, or there is none', async () => {
      const box = document.createElement('div');
      const video = document.createElement('video');
      box.appendChild(video);
      document.body.appendChild(box);
      fakeMedia(video, { videoWidth: 0, videoHeight: 0 });
      await box.requestFullscreen();
      await document.body.requestFullscreen();
      expect(shapes()).toEqual([]);
      expect(requestFullscreenStub).toHaveBeenCalledTimes(2);
    });

    it('picks the playing video when there are several', async () => {
      const box = document.createElement('div');
      const preview = document.createElement('video');
      const main = document.createElement('video');
      box.append(preview, main);
      document.body.appendChild(box);
      fakeMedia(preview, { videoWidth: 1920, videoHeight: 1080 });
      fakeMedia(main, { videoWidth: 1080, videoHeight: 1920, paused: false });
      await box.requestFullscreen();
      expect(shapes()).toEqual([expect.objectContaining({ o: 'portrait' })]);
    });

    it('tells again once full screen has started', () => {
      const video = document.createElement('video');
      document.body.appendChild(video);
      fakeMedia(video, { videoWidth: 1080, videoHeight: 1920 });
      Object.defineProperty(document, 'fullscreenElement', {
        configurable: true,
        get: () => video,
      });
      try {
        document.dispatchEvent(new Event('fullscreenchange'));
      } finally {
        delete (document as unknown as Record<string, unknown>)
          .fullscreenElement;
      }
      expect(shapes()).toEqual([expect.objectContaining({ o: 'portrait' })]);
    });
  });

  it('says goodbye when the frame unloads', () => {
    const el = document.createElement('audio');
    document.body.appendChild(el);
    fakeMedia(el, { paused: false });
    el.dispatchEvent(new Event('playing'));
    window.dispatchEvent(new Event('pagehide'));
    expect(sent().pop()).toMatchObject({ t: 'u' });
  });

  describe('loading the next file', () => {
    const ONE = 'http://localhost:3000/music/one.mp3';
    const TWO = 'http://localhost:3000/music/two.mp3';
    const tick = () => new Promise((r) => setTimeout(r, 5));

    // Q-Share plays a whole album through one element it never adds to the page.
    function playingAlbum(): HTMLAudioElement {
      const el = new Audio();
      fakeMedia(el, { currentSrc: ONE, paused: false, error: null });
      el.setAttribute('src', ONE);
      void el.play();
      el.dispatchEvent(new Event('playing'));
      return el;
    }

    // A new src, then play(): the element empties and has no length yet.
    function nextTrack(
      el: HTMLMediaElement,
      props: Record<string, unknown> = {}
    ) {
      el.setAttribute('src', TWO);
      setMedia(el, {
        duration: NaN,
        readyState: 0,
        currentTime: 0,
        currentSrc: TWO,
        ...props,
      });
      el.dispatchEvent(new Event('emptied'));
    }

    it('keeps a playing player while it loads its next file', () => {
      const el = playingAlbum();
      const id = lastState()?.id;
      nextTrack(el);
      expect(lastState()).toMatchObject({ id, ok: true, st: 'buffering' });
      setMedia(el, { duration: 200, readyState: 4 });
      el.dispatchEvent(new Event('durationchange'));
      expect(lastState()).toMatchObject({
        id,
        ok: true,
        st: 'playing',
        d: 200,
      });
    });

    it('also right after a track ended', async () => {
      const el = playingAlbum();
      setMedia(el, { paused: true, ended: true });
      el.dispatchEvent(new Event('pause'));
      el.dispatchEvent(new Event('ended'));
      await tick();
      expect(lastState()).toMatchObject({ ok: true, st: 'ended' });
      setMedia(el, { paused: false, ended: false });
      nextTrack(el);
      expect(lastState()).toMatchObject({ ok: true, st: 'buffering' });
    });

    it('lets it go when the next file fails, is taken away or pauses', async () => {
      const failed = playingAlbum();
      nextTrack(failed);
      setMedia(failed, { error: { code: 4 } });
      failed.dispatchEvent(new Event('error'));
      expect(lastState()).toMatchObject({ ok: false });

      const emptied = playingAlbum();
      nextTrack(emptied);
      emptied.removeAttribute('src');
      emptied.dispatchEvent(new Event('waiting'));
      expect(lastState()).toMatchObject({ ok: false });

      const paused = playingAlbum();
      nextTrack(paused);
      setMedia(paused, { paused: true });
      paused.dispatchEvent(new Event('pause'));
      await tick();
      expect(lastState()).toMatchObject({ ok: false, st: 'paused' });
    });

    it('does not hold a player that was paused', () => {
      const el = playingAlbum();
      setMedia(el, { paused: true });
      el.dispatchEvent(new Event('pause'));
      return tick().then(() => {
        nextTrack(el, { paused: true });
        expect(lastState()).toMatchObject({ ok: false, st: 'paused' });
      });
    });

    it('gives up when play() never comes or the file takes too long', () => {
      vi.useFakeTimers();
      try {
        const silent = playingAlbum();
        const silentId = lastState()?.id;
        // The new src paused it, and the page never calls play().
        nextTrack(silent, { paused: true });
        expect(lastState(silentId as string)).toMatchObject({
          ok: true,
          st: 'buffering',
        });
        vi.advanceTimersByTime(1100);
        expect(lastState(silentId as string)).toMatchObject({
          ok: false,
          st: 'paused',
        });

        const slow = playingAlbum();
        const slowId = lastState()?.id;
        nextTrack(slow);
        vi.advanceTimersByTime(29_000);
        expect(lastState(slowId as string)).toMatchObject({ ok: true });
        vi.advanceTimersByTime(1100);
        expect(lastState(slowId as string)).toMatchObject({ ok: false });
      } finally {
        vi.useRealTimers();
      }
    });
  });

  describe('holding a start for vivo’s music card', () => {
    const flush = () => new Promise((r) => setTimeout(r, 0));

    function player(props: Record<string, unknown> = {}) {
      const el = document.createElement('audio');
      document.body.appendChild(el);
      fakeMedia(el, { currentSrc: 'blob:http://localhost:3000/z', ...props });
      return el;
    }

    beforeEach(() => {
      playStub.mockClear();
      command('card', undefined, { hold: true });
    });

    afterEach(() => {
      command('card', undefined, { hold: false });
      vi.useRealTimers();
    });

    it('plays at once on other phones', () => {
      command('card', undefined, { hold: false });
      void player().play();
      expect(playStub).toHaveBeenCalledTimes(1);
      expect(sent().some((m) => m.hs === true)).toBe(false);
    });

    it('tells GO it starts and plays when GO says go', async () => {
      const el = player();
      let done = false;
      void el.play().then(() => {
        done = true;
      });
      expect(playStub).not.toHaveBeenCalled();
      const state = lastState();
      expect(state).toMatchObject({ hs: true, st: 'buffering', ok: true });
      // A second play() meanwhile is the same start.
      void el.play();
      command('go', state?.id);
      await flush();
      expect(playStub).toHaveBeenCalledTimes(1);
      expect(done).toBe(true);
      // A stray go does nothing.
      command('go', state?.id);
      expect(playStub).toHaveBeenCalledTimes(1);
    });

    it('plays anyway when GO never answers', () => {
      vi.useFakeTimers();
      void player().play();
      vi.advanceTimersByTime(1199);
      expect(playStub).not.toHaveBeenCalled();
      vi.advanceTimersByTime(1);
      expect(playStub).toHaveBeenCalledTimes(1);
    });

    it('drops the start when the page pauses meanwhile', async () => {
      const el = player();
      let error: unknown = null;
      el.play().catch((e) => {
        error = e;
      });
      const id = lastState()?.id;
      el.pause();
      await flush();
      expect((error as { name?: string })?.name).toBe('AbortError');
      expect(lastState()).toMatchObject({ st: 'paused', hs: false });
      command('go', id);
      expect(playStub).not.toHaveBeenCalled();
    });

    it('drops the start when the page takes the player out meanwhile', async () => {
      const el = player();
      let error: unknown = null;
      el.play().catch((e) => {
        error = e;
      });
      const id = lastState()?.id;
      // The page closed its player (Back) while the start was held.
      el.remove();
      command('go', id);
      await flush();
      expect(playStub).not.toHaveBeenCalled();
      expect((error as { name?: string })?.name).toBe('AbortError');
    });

    it('also when GO never answers', () => {
      vi.useFakeTimers();
      const el = player();
      el.play().catch(() => undefined);
      el.remove();
      vi.advanceTimersByTime(1200);
      expect(playStub).not.toHaveBeenCalled();
    });

    it('still plays a held player that was never in the page (new Audio())', async () => {
      const el = document.createElement('audio');
      fakeMedia(el, { currentSrc: 'blob:http://localhost:3000/z' });
      void el.play();
      command('go', lastState()?.id);
      await flush();
      expect(playStub).toHaveBeenCalledTimes(1);
    });

    it('does not hold what GO would not show', () => {
      void player({ muted: true }).play();
      void player({ duration: 2 }).play();
      expect(playStub).toHaveBeenCalledTimes(2);
    });

    it('GO can switch the hold on in the script itself (vivo)', () => {
      // GoMediaHub replaces exactly this line (MediaPlayerPolicy.watchScriptFor).
      expect(SCRIPT.split('var CARD_HOLD_AT_START = false;')).toHaveLength(2);
    });

    describe('a start before the file’s length is known (Q-Tube)', () => {
      const QDN_VIDEO =
        'http://localhost:12391/arbitrary/VIDEO/Ben/qtube_vid_x';

      function loadingVideo(
        props: Record<string, unknown> = {},
        src = QDN_VIDEO
      ) {
        const el = document.createElement('video');
        el.setAttribute('src', src);
        document.body.appendChild(el);
        fakeMedia(el, {
          currentSrc: src,
          duration: NaN,
          readyState: 0,
          videoWidth: 640,
          ...props,
        });
        return el;
      }

      function autoplayVideo(props: Record<string, unknown> = {}) {
        const el = loadingVideo(props);
        el.autoplay = true;
        return el;
      }

      function metadataIn(el: HTMLMediaElement, duration: number) {
        setMedia(el, { duration, readyState: 1 });
        el.dispatchEvent(new Event('loadedmetadata'));
      }

      it('a QDN video is shown to GO while it loads, and plays on GO’s go', async () => {
        const el = loadingVideo();
        el.setAttribute('preload', 'metadata');
        let done = false;
        void el.play().then(() => {
          done = true;
        });
        expect(playStub).not.toHaveBeenCalled();
        // Shown now, before its length: once the length is in, Q-Tube jumps
        // to where it was left, which starts GO's sound output.
        const state = lastState();
        expect(state).toMatchObject({ hs: true, ok: true, st: 'buffering' });
        // The file loads on meanwhile, as it would while playing.
        expect(el.getAttribute('preload')).toBe('auto');
        command('go', state?.id);
        await flush();
        expect(playStub).toHaveBeenCalledTimes(1);
        await flush();
        expect(done).toBe(true);
        expect(el.getAttribute('preload')).toBe('metadata');
        // Its length later starts nothing again.
        metadataIn(el, 600);
        expect(playStub).toHaveBeenCalledTimes(1);
      });

      it('another file waits for its length, then is held as any start', async () => {
        const el = loadingVideo({}, 'blob:http://localhost:3000/z');
        void el.play();
        expect(lastState()).toMatchObject({ ok: false, hs: false });
        metadataIn(el, 600);
        const state = lastState();
        expect(state).toMatchObject({ hs: true, ok: true });
        expect(playStub).not.toHaveBeenCalled();
        command('go', state?.id);
        await flush();
        expect(playStub).toHaveBeenCalledTimes(1);
        await flush();
        expect(el.hasAttribute('preload')).toBe(false);
      });

      it('another short file plays at once once its length is in', () => {
        const el = loadingVideo({}, 'blob:http://localhost:3000/z');
        void el.play();
        metadataIn(el, 2);
        expect(playStub).toHaveBeenCalledTimes(1);
      });

      it('drops the start when the page pauses meanwhile', async () => {
        const el = loadingVideo();
        let error: unknown = null;
        el.play().catch((e) => {
          error = e;
        });
        const id = lastState()?.id;
        el.pause();
        await flush();
        expect((error as { name?: string })?.name).toBe('AbortError');
        expect(lastState()).toMatchObject({ st: 'paused', hs: false });
        command('go', id);
        metadataIn(el, 600);
        expect(playStub).not.toHaveBeenCalled();
        expect(el.hasAttribute('preload')).toBe(false);
      });

      it('drops the start when the page takes the player out meanwhile', async () => {
        const el = loadingVideo();
        let error: unknown = null;
        el.play().catch((e) => {
          error = e;
        });
        const id = lastState()?.id;
        el.remove();
        command('go', id);
        await flush();
        expect(playStub).not.toHaveBeenCalled();
        expect((error as { name?: string })?.name).toBe('AbortError');
      });

      it('also when its length comes after it was taken out', async () => {
        const el = loadingVideo({}, 'blob:http://localhost:3000/z');
        el.play().catch(() => undefined);
        el.remove();
        metadataIn(el, 2);
        await flush();
        expect(playStub).not.toHaveBeenCalled();
      });

      it('plays anyway when GO never answers and the length never comes', () => {
        vi.useFakeTimers();
        const el = loadingVideo();
        void el.play();
        vi.advanceTimersByTime(19_999);
        expect(playStub).not.toHaveBeenCalled();
        vi.advanceTimersByTime(1);
        expect(playStub).toHaveBeenCalledTimes(1);
      });

      it('plays at once on other phones', () => {
        command('card', undefined, { hold: false });
        void loadingVideo().play();
        expect(playStub).toHaveBeenCalledTimes(1);
      });

      it('an autoplay video is started as it begins loading, held the same way', async () => {
        const el = autoplayVideo();
        el.dispatchEvent(new Event('loadstart'));
        // The browser must not start it on its own before GO posts.
        expect(el.autoplay).toBe(false);
        // video.js plays it too as it starts loading: the same start.
        void el.play();
        expect(playStub).not.toHaveBeenCalled();
        const state = lastState();
        expect(state).toMatchObject({ hs: true, ok: true, st: 'buffering' });
        command('go', state?.id);
        await flush();
        expect(playStub).toHaveBeenCalledTimes(1);
        await flush();
        // The page's own attribute is back once it started.
        expect(el.autoplay).toBe(true);
      });

      it('leaves autoplay to the browser on other phones, and when muted', () => {
        const muted = autoplayVideo({ muted: true });
        muted.dispatchEvent(new Event('loadstart'));
        expect(muted.autoplay).toBe(true);
        command('card', undefined, { hold: false });
        const el = autoplayVideo();
        el.dispatchEvent(new Event('loadstart'));
        expect(el.autoplay).toBe(true);
        expect(playStub).not.toHaveBeenCalled();
        expect(sent().some((m) => m.hs === true)).toBe(false);
      });

      it('an autoplay start the page pauses stays paused, attribute back', async () => {
        const el = autoplayVideo();
        el.dispatchEvent(new Event('loadstart'));
        el.pause();
        await flush();
        expect(el.autoplay).toBe(true);
        metadataIn(el, 2337);
        expect(playStub).not.toHaveBeenCalled();
      });

      it('a file that fails gets the browser’s own play(), attribute back', async () => {
        const el = autoplayVideo();
        el.dispatchEvent(new Event('loadstart'));
        el.dispatchEvent(new Event('error'));
        expect(playStub).toHaveBeenCalledTimes(1);
        await flush();
        expect(el.autoplay).toBe(true);
      });

      it('keeps a playing player through its next file while play() waits (Q-Share)', () => {
        vi.useFakeTimers();
        const el = document.createElement('audio');
        el.setAttribute('src', 'blob:http://localhost:3000/one');
        document.body.appendChild(el);
        fakeMedia(el, { currentSrc: el.src, paused: false, duration: 180 });
        el.dispatchEvent(new Event('playing'));
        expect(lastState()).toMatchObject({ st: 'playing', ok: true });
        // The next song: a new src (the element pauses, no length yet), then play().
        el.setAttribute('src', 'blob:http://localhost:3000/two');
        setMedia(el, {
          currentSrc: el.src,
          paused: true,
          duration: NaN,
          readyState: 0,
        });
        el.dispatchEvent(new Event('emptied'));
        void el.play();
        // Past the 1 s GO gives play() to come: it came, GO only holds it.
        vi.advanceTimersByTime(1_100);
        expect(lastState()).toMatchObject({ st: 'buffering', ok: true });
        // GO keeps its player and says go: the song plays as soon as it can.
        command('go', lastState()?.id);
        expect(playStub).toHaveBeenCalledTimes(1);
      });
    });
  });

  describe('Howler.js', () => {
    type Opts = Record<string, unknown>;
    const w = window as unknown as Record<string, unknown>;

    it('asks Howler for its HTML5 mode for a QDN media file only', () => {
      const seen: Opts[] = [];
      function Howl(this: { init: (o: Opts) => unknown }, o: Opts) {
        this.init(o);
      }
      Howl.prototype.init = function (o: Opts) {
        seen.push(o);
        return this;
      };
      // Howler's UMD build ends with window.Howl = Howl.
      w.Howl = Howl;
      expect(w.Howl).toBe(Howl);
      // GO hears of this frame, to tell it about calls.
      expect(sent().filter((m) => m.t === 'h')).toHaveLength(1);
      // Its spatial plugin wraps init after that: still asked.
      const inner = Howl.prototype.init;
      Howl.prototype.init = function (o: Opts) {
        return inner.call(this, o);
      };
      const make = (o: Opts) => new (w.Howl as new (o: Opts) => unknown)(o);
      make({ src: '/arbitrary/AUDIO/Hermes/earbump_song_x', format: ['mp3'] });
      make({ src: ['/arbitrary/APP/Game/default?filepath=click.mp3'] });
      make({ src: ['/render/APP/Game/click.mp3'] });
      make({ src: ['/arbitrary/AUDIO/Me/fx'], sprite: { hit: [0, 300] } });
      make({ src: ['data:audio/mp3;base64,AAAA'] });
      const page = { src: ['/arbitrary/AUDIO/Me/b'] };
      make(page);
      expect(seen.map((o) => o.html5)).toEqual([
        true,
        undefined,
        undefined,
        undefined,
        undefined,
        true,
      ]);
      expect(seen[0]).toMatchObject({ format: ['mp3'] });
      // The page's own options are left as they were.
      expect('html5' in page).toBe(false);
    });

    it('sends GO’s buttons through Howler for the sounds it plays', () => {
      for (const action of ['play', 'pause', 'seekto', 'seekforward']) {
        navigator.mediaSession.setActionHandler(
          action as MediaSessionAction,
          null
        );
      }
      // Howler's HTML5 audio is not in the page.
      const el = document.createElement('audio');
      fakeMedia(el, {
        currentSrc: 'http://localhost:3000/arbitrary/AUDIO/Me/song',
        paused: false,
        currentTime: 30,
      });
      const howl = {
        _sounds: [{ _node: el, _id: 1001 }],
        play: vi.fn(),
        pause: vi.fn(),
        seek: vi.fn(),
      };
      w.Howler = { _howls: [howl] };
      void el.play();
      el.dispatchEvent(new Event('playing'));
      const id = lastState()?.id;
      const elementPause = pauseStub;
      const before = elementPause.mock.calls.length;
      command('pause', id);
      expect(howl.pause).toHaveBeenCalledWith(1001);
      expect(elementPause.mock.calls.length).toBe(before);
      command('play', id);
      expect(howl.play).toHaveBeenCalledWith(1001);
      command('seek', id, { to: 50 });
      expect(howl.seek).toHaveBeenLastCalledWith(50, 1001);
      command('skip', id, { by: 10 });
      expect(howl.seek).toHaveBeenLastCalledWith(40, 1001);
      delete w.Howler;
    });

    it('starts a song a call paused, which Howler thinks still plays', () => {
      const el = document.createElement('audio');
      fakeMedia(el, {
        currentSrc: 'http://localhost:3000/music/song.mp3',
        paused: false,
      });
      const sound = { _node: el, _id: 7, _paused: false };
      const howl = {
        _sounds: [sound],
        play: vi.fn(),
        pause: vi.fn(),
        seek: vi.fn(),
      };
      w.Howler = { _howls: [howl] };
      void el.play();
      el.dispatchEvent(new Event('playing'));
      const id = lastState()?.id;
      // The call took the audio focus: the element paused, Howler never heard.
      setMedia(el, { paused: true });
      playStub.mockClear();
      command('play', id);
      expect(playStub).toHaveBeenCalledTimes(1);
      expect(howl.play).not.toHaveBeenCalled();
      // Paused through Howler: Howler plays it.
      sound._paused = true;
      playStub.mockClear();
      command('play', id);
      expect(howl.play).toHaveBeenCalledWith(7);
      expect(playStub).not.toHaveBeenCalled();
      delete w.Howler;
    });

    it('leaves songs in Web Audio while a GO call is up', () => {
      const seen: Opts[] = [];
      function Howl(this: { init: (o: Opts) => unknown }, o: Opts) {
        this.init(o);
      }
      Howl.prototype.init = function (o: Opts) {
        seen.push(o);
        return this;
      };
      w.Howl = Howl;
      const make = (o: Opts) => new (w.Howl as new (o: Opts) => unknown)(o);
      command('call', undefined, { on: true });
      make({ src: '/arbitrary/AUDIO/Me/in-call' });
      command('call', undefined, { on: false });
      make({ src: '/arbitrary/AUDIO/Me/after-call' });
      expect(seen.map((o) => o.html5)).toEqual([undefined, true]);
    });
  });
});
