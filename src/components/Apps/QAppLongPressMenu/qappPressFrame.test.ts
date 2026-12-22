import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildQappPressFrameSource,
  QAPP_PRESS_CHANNEL,
} from './qappPressFrame';

const NONCE = 'secret-of-this-run';
const GO_ORIGIN = 'https://localhost';
const NODE = window.location.origin;

type Listener = (event: unknown) => void;

/** Listeners frames put on jsdom's window, taken off after each test. */
const onWindow: (() => void)[] = [];

/**
 * Runs the frame script the way QappPressPlugin.java does, in a frame of the
 * app's node: the channel object on the window, then (source)(config,
 * secret). Its listeners go on jsdom's window, so a press goes through the
 * page's own listeners in the browser's order; the script sees the press as
 * trusted (jsdom's own events never are) unless the test says otherwise.
 */
function runInFrame({
  origin = NODE,
  fetchImpl,
  channel = true,
}: {
  origin?: string;
  fetchImpl?: (url: string) => Promise<Response>;
  channel?: boolean;
} = {}) {
  const posted: unknown[] = [];
  let hasPress = false;
  let command: Listener | null = null;
  let trusted = true;
  let preventDefault = vi.fn();
  const bridge = {
    postMessage: (message: unknown) => posted.push(message),
    addEventListener: (type: string, listener: Listener) => {
      if (type === 'message') command = listener;
    },
  };
  /** The press as the script sees it. */
  const asSeen = (event: Event) =>
    new Proxy(event, {
      get(target, prop) {
        if (prop === 'isTrusted') return trusted;
        if (prop === 'preventDefault') {
          return () => {
            preventDefault();
            target.preventDefault();
          };
        }
        const value = Reflect.get(target, prop, target);
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  const wrapped = new Map<Listener, (event: Event) => void>();
  const wrap = (listener: Listener) => {
    let found = wrapped.get(listener);
    if (!found) {
      found = (event: Event) => listener(asSeen(event));
      wrapped.set(listener, found);
    }
    return found;
  };
  const own: Record<string | symbol, unknown> = channel
    ? { [QAPP_PRESS_CHANNEL]: bridge }
    : {};
  const frame = new Proxy(window, {
    get(target, prop) {
      if (prop in own) return own[prop];
      if (prop === 'addEventListener') {
        return (
          type: string,
          listener: Listener,
          options?: boolean | AddEventListenerOptions
        ) => {
          if (type !== 'contextmenu') return;
          hasPress = true;
          const listening = wrap(listener);
          window.addEventListener(type, listening, options);
          onWindow.push(() =>
            window.removeEventListener(type, listening, options)
          );
        };
      }
      if (prop === 'removeEventListener') {
        return (
          type: string,
          listener: Listener,
          options?: boolean | EventListenerOptions
        ) => {
          const listening = wrapped.get(listener);
          if (listening) window.removeEventListener(type, listening, options);
        };
      }
      if (prop === 'location') return { origin };
      if (prop === 'fetch' && fetchImpl) return fetchImpl;
      const value = Reflect.get(target, prop);
      return typeof value === 'function' && /^[a-z]/.test(String(prop))
        ? value.bind(target)
        : value;
    },
    has(target, prop) {
      return prop in own || prop in target;
    },
    deleteProperty(_target, prop) {
      delete own[prop];
      return true;
    },
  });
  const { source, config } = buildQappPressFrameSource(GO_ORIGIN);
  new Function(
    'window',
    `(${source})(${JSON.stringify(config)}, ${JSON.stringify(NONCE)});`
  )(frame);
  const messages = () =>
    posted
      .filter((message): message is string => typeof message === 'string')
      .map((message) => JSON.parse(message) as Record<string, unknown>);
  return {
    posted,
    messages,
    channelLeft: () => QAPP_PRESS_CHANNEL in own,
    /**
     * A long press on `target`: `trusted` false for one the page made up,
     * `prevented` for one the element's own listener cancels.
     */
    press: (
      target: Node,
      init: { trusted?: boolean; prevented?: boolean } = {}
    ) => {
      trusted = init.trusted ?? true;
      preventDefault = vi.fn();
      const cancel = (event: Event) => event.preventDefault();
      if (init.prevented) target.addEventListener('contextmenu', cancel);
      target.dispatchEvent(
        new MouseEvent('contextmenu', {
          bubbles: true,
          cancelable: true,
          composed: true,
          clientX: 10,
          clientY: 20,
        })
      );
      target.removeEventListener('contextmenu', cancel);
      return { preventDefault };
    },
    command: (message: Record<string, unknown>) =>
      command?.({ data: JSON.stringify({ n: NONCE, ...message }) }),
    rawCommand: (data: string) => command?.({ data }),
    hasPressListener: () => hasPress,
  };
}

/** A binary chunk (an ArrayBuffer of either realm). */
const isBuffer = (message: unknown) =>
  Object.prototype.toString.call(message) === '[object ArrayBuffer]';

/** Lets the script's async report and reads run. */
const settle = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
  await new Promise((resolve) => setTimeout(resolve, 0));
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

beforeEach(() => {
  document.body.innerHTML = '';
});

afterEach(() => {
  onWindow.splice(0).forEach((remove) => remove());
  vi.restoreAllMocks();
  delete (document as unknown as Record<string, unknown>).caretRangeFromPoint;
});

describe('Q-App long-press frame script', () => {
  it('takes the channel off the page before the page runs', () => {
    const frame = runInFrame();
    expect(frame.channelLeft()).toBe(false);
    expect(frame.hasPressListener()).toBe(true);
  });

  it('does nothing without the channel, or in GO’s own frames', () => {
    expect(runInFrame({ channel: false }).hasPressListener()).toBe(false);
    expect(runInFrame({ origin: GO_ORIGIN }).hasPressListener()).toBe(false);
  });

  it('reports a link pressed, with the secret, and keeps Android’s menu away', async () => {
    document.body.innerHTML =
      '<p><a href="qortal://APP/Q-Tube">Q-Tube <b id="in">now</b></a></p>';
    const frame = runInFrame();
    const event = frame.press(document.getElementById('in')!);
    await settle();
    expect(event.preventDefault).toHaveBeenCalled();
    const [report] = frame.messages();
    expect(report).toMatchObject({
      v: 1,
      n: NONCE,
      t: 'press',
      x: 10,
      y: 20,
      link: 'qortal://APP/Q-Tube',
      download: null,
      picture: null,
      video: null,
      name: null,
    });
  });

  it('reports the download name a link gives its file', async () => {
    document.body.innerHTML = `<a id="f" href="blob:${NODE}/f1" download=" invoice\n.pdf ">Invoice</a><a id="w" href="https://example.com">site</a>`;
    const frame = runInFrame();
    frame.press(document.getElementById('f')!);
    frame.press(document.getElementById('w')!);
    await settle();
    expect(frame.messages().map((message) => message.download)).toEqual([
      'invoice .pdf',
      null,
    ]);
  });

  it('leaves plain text to Android’s selection', async () => {
    document.body.innerHTML = '<p id="text">Just words here</p>';
    const frame = runInFrame();
    const event = frame.press(document.getElementById('text')!.firstChild!);
    await settle();
    expect(event.preventDefault).not.toHaveBeenCalled();
    expect(frame.posted).toHaveLength(0);
  });

  it('ignores a press the page made up, or one the app took for its own menu', async () => {
    document.body.innerHTML = '<a id="a" href="https://example.com">x</a>';
    const frame = runInFrame();
    const link = document.getElementById('a')!;
    expect(
      frame.press(link, { trusted: false }).preventDefault
    ).not.toHaveBeenCalled();
    expect(
      frame.press(link, { prevented: true }).preventDefault
    ).not.toHaveBeenCalled();
    await settle();
    expect(frame.posted).toHaveLength(0);
  });

  it('leaves the press to an app that cancels it on its window', async () => {
    document.body.innerHTML = '<a id="a" href="https://example.com">x</a>';
    const link = document.getElementById('a')!;
    // The page's own scripts run after the frame script.
    const frame = runInFrame();
    const ownMenu = vi.fn((event: Event) => event.preventDefault());
    window.addEventListener('contextmenu', ownMenu);
    try {
      expect(frame.press(link).preventDefault).not.toHaveBeenCalled();
    } finally {
      window.removeEventListener('contextmenu', ownMenu);
    }
    expect(ownMenu).toHaveBeenCalledTimes(1);
    await settle();
    expect(frame.posted).toHaveLength(0);
    // Once the app stops taking it, GO's menu opens again.
    expect(frame.press(link).preventDefault).toHaveBeenCalled();
    await settle();
    expect(frame.messages()).toHaveLength(1);
  });

  it('leaves fields to Android’s own text tools', async () => {
    document.body.innerHTML =
      '<div contenteditable="true"><a id="a" href="https://example.com">x</a></div><input id="i" data-qortal-name="Alice">';
    const frame = runInFrame();
    frame.press(document.getElementById('a')!);
    frame.press(document.getElementById('i')!);
    await settle();
    expect(frame.posted).toHaveLength(0);
  });

  it('skips links GO has nothing for', async () => {
    document.body.innerHTML = '<a id="a" href="mailto:a@b.c">mail</a>';
    const frame = runInFrame();
    expect(
      frame.press(document.getElementById('a')!).preventDefault
    ).not.toHaveBeenCalled();
  });

  it('reads a link an app puts on an element that is no <a>', async () => {
    document.body.innerHTML =
      '<div data-url="qortal://WEBSITE/Site"><span id="s">open</span></div>';
    const frame = runInFrame();
    frame.press(document.getElementById('s')!);
    await settle();
    expect(frame.messages()[0].link).toBe('qortal://WEBSITE/Site');
  });

  it('reports a name an app puts on an element or one it is in', async () => {
    document.body.innerHTML =
      '<div data-qortal-name="Alice"><span id="s">posted 2 h ago</span></div>';
    const frame = runInFrame();
    frame.press(document.getElementById('s')!);
    await settle();
    expect(frame.messages()[0].name).toEqual({ kind: 'name', value: 'Alice' });
  });

  it('reports the name of a profile picture pressed', async () => {
    document.body.innerHTML = `<img id="p" src="${NODE}/arbitrary/THUMBNAIL/Bob%20B/qortal_avatar">`;
    const frame = runInFrame();
    frame.press(document.getElementById('p')!);
    await settle();
    const [report] = frame.messages();
    expect(report.name).toEqual({ kind: 'name', value: 'Bob B' });
    expect(report.picture).toEqual({
      src: `${NODE}/arbitrary/THUMBNAIL/Bob%20B/qortal_avatar`,
      loaded: false,
    });
  });

  it('takes no profile picture from another site as a name', async () => {
    document.body.innerHTML =
      '<img id="p" src="https://elsewhere.example/arbitrary/THUMBNAIL/Bob/qortal_avatar">';
    const frame = runInFrame();
    frame.press(document.getElementById('p')!);
    await settle();
    expect(frame.messages()[0].name).toBeNull();
  });

  it('reads a name written beside its profile picture', async () => {
    document.body.innerHTML = `<div class="row"><img src="${NODE}/arbitrary/THUMBNAIL/Carol/qortal_avatar"><span id="n">Carol</span></div>`;
    const frame = runInFrame();
    const event = frame.press(document.getElementById('n')!);
    await settle();
    expect(event.preventDefault).toHaveBeenCalled();
    expect(frame.messages()[0].name).toEqual({ kind: 'name', value: 'Carol' });
  });

  it('reads an address written as an element’s whole text', async () => {
    const address = 'QdSnUy6sUiEnaN87dWmE92g1uQjrvPgrWG';
    document.body.innerHTML = `<span id="a">${address}</span>`;
    const frame = runInFrame();
    frame.press(document.getElementById('a')!);
    await settle();
    expect(frame.messages()[0].name).toEqual({
      kind: 'address',
      value: address,
    });
  });

  it('reads a name or a link at the finger in a longer text', async () => {
    document.body.innerHTML =
      '<p id="t">see https://example.com/page, it is good</p>';
    const text = document.getElementById('t')!.firstChild as Text;
    Object.assign(document, {
      caretRangeFromPoint: () => ({ startContainer: text, startOffset: 8 }),
    });
    const frame = runInFrame();
    frame.press(text);
    await settle();
    expect(frame.messages()[0].link).toBe('https://example.com/page');
  });

  it('reports the word the press selected, then lets it go for the menu', async () => {
    document.body.innerHTML = '<p>by <b id="n">Publisher</b> today</p>';
    const word = document.getElementById('n')!;
    const range = document.createRange();
    range.selectNodeContents(word);
    window.getSelection()!.removeAllRanges();
    window.getSelection()!.addRange(range);
    const frame = runInFrame();
    word.setAttribute('data-qortal-name', 'Publisher');
    frame.press(word.firstChild!);
    await settle();
    expect(frame.messages()[0]).toMatchObject({
      name: { kind: 'name', value: 'Publisher' },
      selection: 'Publisher',
    });
    expect(window.getSelection()!.isCollapsed).toBe(true);
  });

  it('takes no name that GO could not look up', async () => {
    document.body.innerHTML =
      '<div data-qortal-name="a/b"><span id="s">x</span></div>';
    const frame = runInFrame();
    expect(
      frame.press(document.getElementById('s')!).preventDefault
    ).not.toHaveBeenCalled();
  });

  it('says when a video plays from a stream that can’t be saved', async () => {
    document.body.innerHTML = '<video id="v"></video>';
    const video = document.getElementById('v') as HTMLVideoElement;
    Object.defineProperty(video, 'currentSrc', {
      value: `blob:${NODE}/1234`,
    });
    const frame = runInFrame({
      fetchImpl: () => Promise.reject(new TypeError('MediaSource')),
    });
    frame.press(video);
    await settle();
    expect(frame.messages()[0].video).toEqual({
      src: `blob:${NODE}/1234`,
      stream: true,
      error: false,
      hasAudio: null,
      // Not loaded: no picture yet.
      frame: false,
    });
  });

  it('says whether a video has sound, once it played long enough to tell', async () => {
    document.body.innerHTML = '<video id="v"></video>';
    const video = document.getElementById('v') as HTMLVideoElement;
    const decoded = { audio: 0, video: 0, played: 0 };
    Object.defineProperties(video, {
      currentSrc: { value: `${NODE}/arbitrary/VIDEO/Publisher/vid-1` },
      readyState: { value: 4 },
      videoWidth: { value: 640 },
      webkitAudioDecodedByteCount: { get: () => decoded.audio },
      webkitVideoDecodedByteCount: { get: () => decoded.video },
      played: {
        get: () =>
          decoded.played > 0
            ? { length: 1, start: () => 3, end: () => 3 + decoded.played }
            : { length: 0, start: () => 0, end: () => 0 },
      },
    });
    const frame = runInFrame({
      fetchImpl: async () => new Response('', { status: 200 }),
    });
    const hasAudio = async () => {
      frame.press(video);
      await settle();
      return (frame.messages().pop()!.video as { hasAudio: unknown }).hasAudio;
    };
    // Its first picture is in: its sound may not be yet.
    decoded.video = 9_000;
    expect(await hasAudio()).toBeNull();
    decoded.played = 0.5;
    expect(await hasAudio()).toBeNull();
    // A while of picture and no sound: a silent video.
    decoded.played = 1.5;
    expect(await hasAudio()).toBe(false);
    decoded.audio = 300;
    expect(await hasAudio()).toBe(true);
  });

  it('reports a sound pressed', async () => {
    document.body.innerHTML = `<audio id="a" controls></audio>`;
    const audio = document.getElementById('a') as HTMLAudioElement;
    Object.defineProperty(audio, 'currentSrc', {
      value: `${NODE}/arbitrary/AUDIO/Ann/song`,
    });
    const frame = runInFrame();
    frame.press(audio);
    await settle();
    expect(frame.messages()[0].audio).toEqual({
      src: `${NODE}/arbitrary/AUDIO/Ann/song`,
      stream: false,
      error: false,
    });
  });

  it('sends a file native asks for in chunks, waiting for native to keep up', async () => {
    const bytes = new Uint8Array(256 * 1024 * 10).fill(3);
    const frame = runInFrame({
      fetchImpl: async () =>
        new Response(bytes, { headers: { 'content-type': 'image/png' } }),
    });
    frame.command({
      c: 'read',
      id: 'r1',
      url: `blob:${NODE}/abc`,
      bin: true,
      max: 10_000_000,
    });
    await settle();
    // Eight chunks in flight, then it waits.
    expect(frame.posted.filter(isBuffer)).toHaveLength(8);
    frame.command({ c: 'ack', id: 'r1', k: 8 });
    await settle();
    const chunks = frame.posted.filter(isBuffer);
    expect(chunks).toHaveLength(10);
    expect(frame.messages().pop()).toMatchObject({
      t: 'end',
      id: 'r1',
      size: bytes.length,
      type: 'image/png',
      n: NONCE,
    });
  });

  it('sends base64 where native takes no binary messages', async () => {
    const frame = runInFrame({
      fetchImpl: async () => new Response(new Uint8Array([1, 2, 3])),
    });
    frame.command({
      c: 'read',
      id: 'r2',
      url: `blob:${NODE}/0f8a`,
      max: 100,
    });
    await settle();
    expect(frame.messages()).toEqual([
      expect.objectContaining({ t: 'b', id: 'r2', d: 'AQID' }),
      expect.objectContaining({ t: 'end', id: 'r2', size: 3 }),
    ]);
  });

  it('reads only its own blob: files, and nothing past the size asked', async () => {
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array(50)));
    const frame = runInFrame({ fetchImpl });
    const read = (id: string, url: string, max = 100) =>
      frame.command({ c: 'read', id, url, max });
    read('r3', 'blob:https://elsewhere.example/0f8a');
    // Native gets the node's files and data: ones itself.
    read('r4', `${NODE}/arbitrary/IMAGE/a/b`);
    read('r5', 'data:image/png;base64,AQID');
    read('r6', `blob:${NODE}/0f8a`, 10);
    await settle();
    expect(frame.messages()).toEqual([
      expect.objectContaining({ t: 'fail', id: 'r3', e: 'refused' }),
      expect.objectContaining({ t: 'fail', id: 'r4', e: 'refused' }),
      expect.objectContaining({ t: 'fail', id: 'r5', e: 'refused' }),
      expect.objectContaining({ t: 'fail', id: 'r6', e: 'too-big' }),
    ]);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });

  it('sends the pressed video’s frame as a PNG, no bigger than 4K', async () => {
    document.body.innerHTML = '<video id="v"></video>';
    const video = document.getElementById('v') as HTMLVideoElement;
    Object.defineProperties(video, {
      currentSrc: { value: `${NODE}/arbitrary/VIDEO/Publisher/vid-1` },
      readyState: { value: 2 },
      videoWidth: { value: 7680 },
      videoHeight: { value: 4320 },
    });
    const drawImage = vi.fn();
    const sizes: number[][] = [];
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(
      function (this: HTMLCanvasElement) {
        sizes.push([this.width, this.height]);
        return { drawImage } as unknown as CanvasRenderingContext2D;
      } as never
    );
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
      // jsdom's Blob has no arrayBuffer(); the WebView's has.
      (callback) =>
        callback({
          arrayBuffer: async () => new Uint8Array([137, 80, 78, 71]).buffer,
        } as Blob)
    );
    const frame = runInFrame({
      fetchImpl: async () => new Response('', { status: 200 }),
    });
    frame.press(video);
    await settle();
    expect(frame.messages()[0].video).toMatchObject({ frame: true });
    frame.command({ c: 'frame', id: 'f1', bin: true, max: 1_000_000 });
    await settle();
    expect(sizes).toEqual([[3840, 2160]]);
    expect(drawImage).toHaveBeenCalledWith(video, 0, 0, 3840, 2160);
    expect(frame.posted.filter(isBuffer)).toHaveLength(1);
    expect(frame.messages().pop()).toMatchObject({
      t: 'end',
      id: 'f1',
      size: 4,
      type: 'image/png',
    });
  });

  it('answers a video frame request with no video pressed as failed', async () => {
    const frame = runInFrame();
    frame.command({ c: 'frame', id: 'f1', max: 100 });
    await settle();
    expect(frame.messages()).toEqual([
      expect.objectContaining({ t: 'fail', id: 'f1', e: 'no-frame' }),
    ]);
  });

  it('keeps the secret from what the page puts in place of JSON and String', async () => {
    document.body.innerHTML = '<a id="a" href="https://example.com">x</a>';
    const frame = runInFrame({
      fetchImpl: async () => new Response(new Uint8Array([1, 2, 3])),
    });
    const read = JSON.stringify({
      n: NONCE,
      c: 'read',
      id: 'r9',
      url: `blob:${NODE}/x`,
      max: 10,
    });
    // What the page's own scripts, which run after the frame script, may do.
    const seen: unknown[] = [];
    const { parse, stringify } = JSON;
    const realString = globalThis.String;
    vi.spyOn(JSON, 'stringify').mockImplementation(((
      value: unknown,
      ...rest: never[]
    ) => {
      seen.push(value);
      return stringify(value, ...rest);
    }) as typeof JSON.stringify);
    vi.spyOn(JSON, 'parse').mockImplementation(((
      text: string,
      ...rest: never[]
    ) => {
      seen.push(text);
      return parse(text, ...rest);
    }) as typeof JSON.parse);
    Object.defineProperty(Object.prototype, 'toJSON', {
      configurable: true,
      value(this: unknown) {
        seen.push(this);
        return this;
      },
    });
    try {
      frame.press(document.getElementById('a')!);
      await settle();
      globalThis.String = Object.assign((value?: unknown) => {
        seen.push(value);
        return realString(value);
      }, realString) as StringConstructor;
      try {
        frame.rawCommand(read);
      } finally {
        globalThis.String = realString;
      }
      await settle();
    } finally {
      delete (Object.prototype as { toJSON?: unknown }).toJSON;
      vi.restoreAllMocks();
    }
    expect(frame.messages().map((message) => message.t)).toEqual([
      'press',
      'b',
      'end',
    ]);
    const leaked = seen.filter((value) =>
      typeof value === 'string'
        ? value.includes(NONCE)
        : (value as { n?: unknown } | null)?.n === NONCE
    );
    expect(leaked).toEqual([]);
  });

  it('takes no command without the secret', async () => {
    const fetchImpl = vi.fn(async () => new Response(new Uint8Array(1)));
    const frame = runInFrame({ fetchImpl });
    frame.rawCommand(
      JSON.stringify({ c: 'read', id: 'r5', url: 'data:,x', max: 10 })
    );
    await settle();
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(frame.posted).toHaveLength(0);
  });
});
