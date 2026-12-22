/**
 * The frame's side of GO's long-press menu inside Q-Apps and websites.
 *
 * QappPressPlugin.java runs it at document start in every frame GO's WebView
 * loads, with a channel object (a WebMessageListener) that the script takes
 * and removes from the page before any of the page's own scripts run, and a
 * secret native made for this run of GO. So a page can't post to the
 * channel: native takes no report without the secret.
 *
 * A long press (or a mouse's right-click) fires the page's contextmenu
 * event. When nothing on the page took it (an app with a long-press menu of
 * its own cancels it, and keeps its own), and the press is on a link, a
 * picture, a video, a sound, or a Qortal name or address, the script cancels
 * the event (so Android's own text tools don't open over GO's menu) and
 * reports what is there. On anything else, plain text included, it does
 * nothing, and Android's text selection works as before. Native only passes
 * a report on while a real finger (or mouse button) is pressing there
 * (QappPressWatch.java), so a page can't open the menu by itself.
 *
 * What it finds comes from the page, so GO checks every part of it
 * (qappMenuItems.ts). Native may then ask the frame to read a file the
 * report named (a blob: or data: one, or one from the app's own node) or the
 * pressed video's current frame, which the script sends back in chunks.
 *
 * The finding follows Hub's right-click menu (qapp-menu-guest.ts).
 *
 * It is serialised into the frame, so it must stay self-contained: no
 * imports, no closures over module scope.
 */

/** What the frame script starts with: the same in every frame. */
export type QappPressFrameConfig = {
  /** The channel object's name on the frame's window. */
  channel: string;
  /** GO's own page: no menu in its own frames. */
  topOrigin: string;
  /** The longest link reported. */
  maxLink: number;
  /** The longest picture, video or sound address reported. */
  maxMediaSrc: number;
  /** The longest text selected by the press that is reported. */
  maxSelection: number;
  /** Bytes in one chunk of a file read for native. */
  chunkBytes: number;
  /** Chunks sent before native has written any of them. */
  inFlight: number;
};

/** What a frame reports about a press (checked again in GO). */
export type QappPressReport = {
  /** The press, in the frame's own CSS pixels. */
  x: number;
  y: number;
  link: string | null;
  /** The name the link pressed gives its file (<a download="…">). */
  download: string | null;
  picture: { src: string; loaded: boolean } | null;
  video: {
    src: string;
    stream: boolean;
    hasAudio: boolean | null;
    error: boolean;
    /** It shows a picture (a frame to copy or save). */
    frame: boolean;
  } | null;
  audio: { src: string; stream: boolean; error: boolean } | null;
  name: { kind: 'name' | 'address'; value: string } | null;
  /** Text the long press selected (a word, on a name written as text). */
  selection: string;
};

export function qappPressFrame(
  config: QappPressFrameConfig,
  nonce: string
): void {
  const w = window as any;
  // The page's scripts run after this one and may put their own JSON or
  // String in place: what the secret goes through is taken now.
  const toJson = JSON.stringify;
  const fromJson = JSON.parse;
  const toText = String;
  let bridge: any = null;
  try {
    bridge = w[config.channel];
  } catch {
    bridge = null;
  }
  if (!bridge || typeof bridge.postMessage !== 'function') return;
  try {
    delete w[config.channel];
  } catch {
    // Not configurable: it stays. Native takes nothing without the secret.
  }
  let ownOrigin = '';
  try {
    ownOrigin = String(w.location.origin);
  } catch {
    return;
  }
  // GO's own page and its frames have menus of their own.
  if (ownOrigin === config.topOrigin) return;
  const doc: Document = w.document;
  if (!doc || typeof w.addEventListener !== 'function') return;

  const MAX_LINK = config.maxLink;
  const MAX_MEDIA_SRC = config.maxMediaSrc;
  const MAX_SELECTION = config.maxSelection;
  const CHUNK_BYTES = Math.max(1024, config.chunkBytes);
  const IN_FLIGHT = Math.max(1, config.inFlight);
  /** A video frame bigger than 4K is read smaller. */
  const MAX_FRAME_PIXELS = 3840 * 2160;
  /** How long a read waits for native to take its chunks. */
  const ACK_WAIT_MS = 30_000;
  /**
   * A picture or video under the element pressed counts when it fills at
   * least this much of the nearest element holding both (see sameFrame).
   */
  const FRAME_SHARE = 0.5;
  /** Where apps put a link on an element that isn't an <a>. */
  const LINK_ATTRIBUTES = [
    'data-qortal-link',
    'data-qortal-href',
    'data-url',
    'data-href',
    'data-link',
    'data-clipboard-text',
  ];
  const WHOLE_LINK = /^(qortal:\/\/|https?:\/\/)\S+$/i;
  const LINK_IN_TEXT = /(?:qortal:\/\/|https?:\/\/)[^\s<>"'`]+/gi;
  const AFTER_LINK = /[),.;:!?'"\]]+$/;
  /** Links GO's menu has items for. */
  const MENU_LINK = /^(qortal:\/\/|https?:\/\/|blob:|data:)/i;
  /** Where an app puts the Qortal name or address an element stands for. */
  const NAME_ATTRIBUTES: [string, 'name' | 'address'][] = [
    ['data-qortal-name', 'name'],
    ['data-qortal-address', 'address'],
  ];
  const MAX_NAME_VALUE = 200;
  /** The longest download name of a link reported. */
  const MAX_DOWNLOAD_NAME = 1_000;
  /** A name's profile picture, /arbitrary/THUMBNAIL/<name>/qortal_avatar. */
  const AVATAR_PATH = /^\/arbitrary\/THUMBNAIL\/([^/]+)\/qortal_avatar$/;
  /** How many elements out a name's profile picture is looked for in. */
  const NAME_HOLDERS = 4;
  /** Pictures read at most for their names, over the whole way out. */
  const MAX_AVATARS_READ = 500;
  /** Where a person's picture goes even when none is loaded. */
  const AVATAR_PLACES = '[data-avatar], .MuiAvatar-root';
  /** Pieces of text read at most to tell whether a part writes its own. */
  const MAX_TEXTS_READ = 500;
  /** Elements that mark part of a word: text on either side is one word. */
  const HIGHLIGHTS = 'b, strong, em, i, mark, u';
  /** An address written as text: Q and 33 more base58 characters. */
  const ADDRESS_IN_TEXT =
    /(?<![1-9A-HJ-NP-Za-km-z])Q[1-9A-HJ-NP-Za-km-z]{33}(?![1-9A-HJ-NP-Za-km-z])/g;
  const ADDRESS = /^Q[1-9A-HJ-NP-Za-km-z]{33}$/;
  /** What a word goes on with: a name inside a longer word isn't that name. */
  const WORD_CHARACTER = /[\p{L}\p{N}\p{M}_-]/u;
  /** An element's own text longer than this is no label for a name. */
  const MAX_LABEL_TEXT = 80;
  /** Text read around the press for a link or name written there. */
  const TEXT_AROUND = 2_000;
  const TEXT_NODE = 3;
  const DOCUMENT_FRAGMENT_NODE = 11;
  /** NodeFilter.SHOW_TEXT. */
  const SHOW_TEXT = 4;
  /** Characters a name can't have in GO's lookup. */
  const NOT_IN_NAMES = /[/\\?#%;]/;

  const post = (message: Record<string, unknown>) => {
    try {
      // No prototype, so no toJSON the page put on Object.prototype sees it.
      bridge.postMessage(
        toJson({ __proto__: null, ...message, v: 1, n: nonce })
      );
    } catch {
      // Reporting must never break the app.
    }
  };

  const oneLine = (text: unknown) =>
    typeof text === 'string' ? text.replace(/\s+/g, ' ').trim() : '';

  const characterBefore = (text: string, index: number): string => {
    if (index <= 0) return '';
    const low = text.charCodeAt(index - 1);
    if (low >= 0xdc00 && low <= 0xdfff && index >= 2) {
      const high = text.charCodeAt(index - 2);
      if (high >= 0xd800 && high <= 0xdbff) return text.slice(index - 2, index);
    }
    return text.charAt(index - 1);
  };

  const characterAt = (text: string, index: number): string => {
    const code = text.codePointAt(index);
    return code === undefined ? '' : String.fromCodePoint(code);
  };

  /** Where a name is written in a text as a whole word, not inside one. */
  const wordsOf = (
    text: string,
    name: string,
    before = '',
    after = ''
  ): number[] => {
    const found: number[] = [];
    if (!name) return found;
    for (
      let from = text.indexOf(name);
      from >= 0;
      from = text.indexOf(name, from + 1)
    ) {
      const to = from + name.length;
      const left = from === 0 ? before : characterBefore(text, from);
      const right = to === text.length ? after : characterAt(text, to);
      if (!WORD_CHARACTER.test(left) && !WORD_CHARACTER.test(right)) {
        found.push(from);
      }
    }
    return found;
  };

  const utf8Length = (text: string) => {
    try {
      return new w.TextEncoder().encode(text).length as number;
    } catch {
      return text.length;
    }
  };

  /** A name or address GO may take (GO checks it fully). */
  const plausible = (found: { kind: string; value: string } | null) => {
    if (!found) return null;
    const value = found.value;
    if (found.kind === 'address') return ADDRESS.test(value) ? found : null;
    const bytes = utf8Length(value);
    if (bytes < 3 || bytes > 40 || NOT_IN_NAMES.test(value)) return null;
    return value === value.trim() ? found : null;
  };

  const inEditableArea = (element: Element): boolean => {
    for (let node: Element | null = element; node; node = node.parentElement) {
      const value = node.getAttribute('contenteditable');
      if (value !== null) return value.toLowerCase() !== 'false';
    }
    return false;
  };

  /** A field whose text the user types (or picks). */
  const isField = (element: Element) =>
    ['input', 'textarea', 'select'].includes(element.localName) ||
    inEditableArea(element);

  /** The element an element is in, across a shadow root. */
  const holderOf = (node: Element): Element | null => {
    if (node.parentElement) return node.parentElement;
    const root = node.getRootNode();
    return root.nodeType === DOCUMENT_FRAGMENT_NODE
      ? ((root as ShadowRoot).host ?? null)
      : null;
  };

  type Box = { left: number; top: number; right: number; bottom: number };
  const boxOf = (element: Element): Box => {
    const rect = element.getBoundingClientRect();
    return {
      left: rect.left,
      top: rect.top,
      right: rect.left + rect.width,
      bottom: rect.top + rect.height,
    };
  };
  const holds = (box: Box, x: number, y: number) =>
    x >= box.left && x < box.right && y >= box.top && y < box.bottom;
  const clipsOverflow = (style: CSSStyleDeclaration) =>
    [style.overflow, style.overflowX, style.overflowY]
      .join(' ')
      .split(/\s+/)
      .some((value) => value !== '' && value !== 'visible');

  type Media = HTMLImageElement | HTMLVideoElement | HTMLAudioElement;
  const isMedia = (node: unknown): node is Media =>
    node instanceof w.HTMLImageElement ||
    node instanceof w.HTMLVideoElement ||
    node instanceof w.HTMLAudioElement;
  const isPicture = (node: unknown): node is HTMLImageElement =>
    node instanceof w.HTMLImageElement;
  const isVideo = (node: unknown): node is HTMLVideoElement =>
    node instanceof w.HTMLVideoElement;
  const pageEdge = (node: Element) =>
    node === doc.body || node === doc.documentElement;

  // The press being looked at, and the video it was on (for its frame).
  let point = { x: 0, y: 0 };
  let pressedVideo: HTMLVideoElement | null = null;

  /**
   * Whether a picture or video in the element pressed that doesn't take the
   * finger (an image viewer's) is shown at the point.
   */
  const shownIn = (target: Element, media: Media, x: number, y: number) => {
    if (!holds(boxOf(media), x, y)) return false;
    const own = w.getComputedStyle(media);
    if (own.pointerEvents !== 'none') return false;
    if (own.visibility === 'hidden' || own.visibility === 'collapse') {
      return false;
    }
    for (let node: Element | null = media; node; node = holderOf(node)) {
      const style = node === media ? own : w.getComputedStyle(node);
      if (Number.parseFloat(style.opacity) === 0) return false;
      const cutOff =
        node !== media &&
        !pageEdge(node) &&
        clipsOverflow(style) &&
        !holds(boxOf(node), x, y);
      if (cutOff) return false;
      if (node === target) break;
    }
    return true;
  };

  const chainOf = (node: Element): Element[] => {
    const chain: Element[] = [];
    for (
      let current: Element | null = node;
      current;
      current = holderOf(current)
    ) {
      chain.push(current);
    }
    return chain;
  };

  /**
   * Whether the element pressed and a picture or video under it are in the
   * same small frame (a player with its play button, a thumbnail with a
   * layer on it), not a dialog or a bar drawn over the page.
   */
  const sameFrame = (target: Element, media: Media) => {
    const around = new Set(chainOf(target));
    const holder = chainOf(media).find((node) => around.has(node));
    if (!holder || pageEdge(holder)) return false;
    const frame = boxOf(holder);
    const own = boxOf(media);
    const frameArea = (frame.right - frame.left) * (frame.bottom - frame.top);
    const ownArea = (own.right - own.left) * (own.bottom - own.top);
    return frameArea > 0 && ownArea >= frameArea * FRAME_SHARE;
  };

  /**
   * The picture, video or sound pressed: the one the element is in (a
   * player's own controls); else one that doesn't take the finger, shown at
   * the point inside the element (an image viewer's picture); else one
   * under the element, in the same small frame (a paused video under its
   * play button). A picture found with a video there (its poster) gives way
   * to the video.
   */
  const mediaUnder = (target: Element): Media | null => {
    const own = target.closest('video, audio, img');
    if (isMedia(own)) return own;
    const { x, y } = point;
    const inside = [...target.querySelectorAll('img, video')].filter(
      (node): node is Media => isMedia(node) && shownIn(target, node, x, y)
    );
    const fromPoint =
      typeof doc.elementsFromPoint === 'function'
        ? doc.elementsFromPoint(x, y)
        : [];
    const under = fromPoint.filter(
      (node): node is Media =>
        (isPicture(node) || isVideo(node)) && sameFrame(target, node)
    );
    const found = [...inside.reverse(), ...under];
    return found.find((media) => isVideo(media)) ?? found[0] ?? null;
  };

  const srcOf = (media: Media) =>
    (media as HTMLImageElement).currentSrc || (media as any).src || '';

  /** Whether a blob: address can be read whole (not a MediaSource's). */
  const readable = async (src: string) => {
    if (!src.startsWith('blob:')) return true;
    try {
      const response = await w.fetch(src);
      await response.body?.cancel();
      return true;
    } catch {
      return false;
    }
  };

  /** Seconds of a video played with no sound decoded that make it silent. */
  const SILENT_AFTER_S = 1;

  const playedFor = (media: HTMLMediaElement) => {
    let seconds = 0;
    try {
      const ranges = media.played;
      for (let at = 0; at < ranges.length; at += 1) {
        seconds += ranges.end(at) - ranges.start(at);
      }
    } catch {
      return 0;
    }
    return seconds;
  };

  /**
   * Whether a video has sound, from what the WebView decoded of it: true
   * once any sound was, false once it played a while with a picture and no
   * sound, else null (not known yet).
   */
  const soundOf = (video: HTMLVideoElement): boolean | null => {
    const heard = (video as any).webkitAudioDecodedByteCount;
    const seen = (video as any).webkitVideoDecodedByteCount;
    if (typeof heard !== 'number') return null;
    if (heard > 0) return true;
    const silent =
      typeof seen === 'number' &&
      seen > 0 &&
      playedFor(video) >= SILENT_AFTER_S;
    return silent ? false : null;
  };

  const mediaInfo = async (media: HTMLVideoElement | HTMLAudioElement) => {
    const current = media.currentSrc || '';
    const src = current.length > MAX_MEDIA_SRC ? '' : current;
    const stream = src
      ? !(await readable(src))
      : media.srcObject != null || !!current;
    return { src, stream, error: media.error != null };
  };

  /** A link on the element (an attribute), or written as text there. */
  const linkAt = (target: Element): string | null => {
    for (let node: Element | null = target; node; node = holderOf(node)) {
      for (const name of LINK_ATTRIBUTES) {
        const value = node.getAttribute(name)?.trim() ?? '';
        if (value.length <= MAX_LINK && WHOLE_LINK.test(value)) return value;
      }
    }
    const caret = (doc as any).caretRangeFromPoint?.(point.x, point.y);
    const node = caret?.startContainer;
    if (!caret || node?.nodeType !== TEXT_NODE) return null;
    const start = Math.max(0, caret.startOffset - TEXT_AROUND);
    const text = (node as Text).data.slice(
      start,
      caret.startOffset + TEXT_AROUND
    );
    const offset = caret.startOffset - start;
    for (const match of text.matchAll(LINK_IN_TEXT)) {
      const link = match[0].replace(AFTER_LINK, '');
      const from = match.index ?? 0;
      if (offset >= from && offset <= from + link.length) {
        return link.length <= MAX_LINK ? link : null;
      }
    }
    return null;
  };

  /**
   * The link of the <a> (or <area>) pressed, when it has one, and the name
   * it gives the file it links to.
   */
  const anchorLink = (
    target: Element
  ): { href: string; download: string | null } | null => {
    const anchor = target.closest('a[href], area[href]');
    if (!anchor) return null;
    const href = (anchor as HTMLAnchorElement).href;
    if (typeof href !== 'string' || href.length > MAX_LINK) return null;
    const given = anchor.getAttribute('download');
    const download =
      given !== null && given.length <= MAX_DOWNLOAD_NAME
        ? oneLine(given)
        : null;
    return { href, download };
  };

  /** The name a picture is the profile picture of (from the app's node). */
  const avatarNameOf = (image: HTMLImageElement): string | null => {
    let url: URL;
    try {
      url = new URL(srcOf(image));
    } catch {
      return null;
    }
    if (url.origin !== ownOrigin) return null;
    const match = AVATAR_PATH.exec(url.pathname);
    if (!match) return null;
    try {
      return decodeURIComponent(match[1]);
    } catch {
      return null;
    }
  };

  const isShown = (node: Element) => {
    const check = (node as any).checkVisibility;
    return (
      typeof check !== 'function' ||
      check.call(node, { checkOpacity: true, checkVisibilityCSS: true })
    );
  };

  /** Whether a part of the page writes text of its own that shows. */
  const writesText = (part: Element): boolean => {
    const walker = doc.createTreeWalker(part, SHOW_TEXT);
    let read = 0;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      read += 1;
      if (read > MAX_TEXTS_READ) return true;
      if (!(node as Text).data.trim()) continue;
      const holder = node.parentElement;
      if (!holder) continue;
      const place = holder.closest(AVATAR_PLACES);
      if (place && part.contains(place)) continue;
      if (isShown(holder)) return true;
    }
    return false;
  };

  type NameAt = { kind: 'name' | 'address'; value: string };
  type Picked = { name: NameAt; whole: boolean };

  /**
   * The name of a profile picture beside an element that `pick` takes: of
   * the pictures in the element, or in the nearest element it is in that
   * holds any (one person's row, card or header, not a list of people),
   * NAME_HOLDERS out at most. Pictures in content under the element (a
   * post's card below its author) don't end the search; past such content
   * only a name that is the element's whole text counts.
   */
  const nameNear = (
    start: Element,
    pick: (names: string[]) => Picked | null
  ): NameAt | null => {
    let read = 0;
    let node: Element | null = start;
    let inner: Element | null = null;
    let kept: NameAt | null = null;
    let passed = false;
    for (let level = 0; node && level <= NAME_HOLDERS; level += 1) {
      if (pageEdge(node)) break;
      const names = new Set<string>();
      let beside = !!inner && node.matches(AVATAR_PLACES) && isShown(node);
      let under = false;
      let afterInner = false;
      for (const part of inner ? [...node.children] : [node]) {
        if (part === inner) {
          afterInner = true;
          continue;
        }
        const images = [
          ...(part.matches('img') ? [part] : []),
          ...part.querySelectorAll('img'),
        ];
        const places = [
          ...(part.matches(AVATAR_PLACES) ? [part] : []),
          ...part.querySelectorAll(AVATAR_PLACES),
        ];
        if (!images.length && !places.length) continue;
        const content = afterInner && writesText(part);
        for (const image of images) {
          read += 1;
          if (read > MAX_AVATARS_READ) return kept;
          const name = avatarNameOf(image as HTMLImageElement);
          if (!name) continue;
          names.add(name);
          if (content) under = true;
          else beside = true;
        }
        if (places.some(isShown)) {
          if (content) under = true;
          else beside = true;
        }
      }
      const found = names.size ? pick([...names]) : null;
      if (found?.whole) return found.name;
      if (found && !passed) kept = found.name;
      if (beside) return kept;
      if (under) passed = true;
      inner = node;
      node = holderOf(node);
    }
    return kept;
  };

  const isBox = (node: Element) => {
    const display = w.getComputedStyle(node).display;
    return display !== '' && display !== 'inline' && display !== 'contents';
  };

  const lineBoxOf = (node: Node): Element | null => {
    let holder = node.parentElement;
    while (holder && !isBox(holder)) holder = holder.parentElement;
    return holder;
  };

  const onePiece = (first: Text, second: Text) =>
    lineBoxOf(first) === lineBoxOf(second) &&
    [first.parentElement, second.parentElement].some((holder) =>
      holder?.matches(HIGHLIGHTS)
    );

  const characterBeside = (text: Text, before: boolean): string => {
    const box = lineBoxOf(text);
    if (!box) return '';
    const walker = doc.createTreeWalker(box, SHOW_TEXT);
    walker.currentNode = text;
    for (let step = 0; step < 50; step += 1) {
      const node = (
        before ? walker.previousNode() : walker.nextNode()
      ) as Text | null;
      if (!node) return '';
      if (!node.data) continue;
      if (!onePiece(text, node)) return '';
      return before
        ? characterBefore(node.data, node.data.length)
        : characterAt(node.data, 0);
    }
    return '';
  };

  /**
   * A name or address written in a text where the finger is: an address,
   * or the name of a profile picture in the row or header holding both.
   */
  const nameAtCaret = (
    target: Element,
    text: Text,
    caretOffset: number
  ): NameAt | null => {
    const data = text.data;
    const start = Math.max(0, caretOffset - TEXT_AROUND);
    const end = Math.min(data.length, caretOffset + TEXT_AROUND);
    const around = data.slice(start, end);
    const offset = caretOffset - start;
    for (const match of around.matchAll(ADDRESS_IN_TEXT)) {
      const from = match.index ?? 0;
      if (offset >= from && offset <= from + match[0].length) {
        return { kind: 'address', value: match[0] };
      }
    }
    const before =
      start === 0 ? characterBeside(text, true) : characterBefore(data, start);
    const after =
      end === data.length
        ? characterBeside(text, false)
        : characterAt(data, end);
    const alone = !WORD_CHARACTER.test(before) && !WORD_CHARACTER.test(after);
    const whole = oneLine(data).replace(/^@/, '').toLowerCase();
    return nameNear(target, (names) => {
      if (alone && data.length <= MAX_LABEL_TEXT * 4) {
        const exact = names.find((name) => name.toLowerCase() === whole);
        if (exact) return { name: { kind: 'name', value: exact }, whole: true };
      }
      const written = names
        .filter((name) =>
          wordsOf(around, name, before, after).some(
            (from) => offset >= from && offset <= from + name.length
          )
        )
        .sort((a, b) => b.length - a.length);
      return written.length
        ? { name: { kind: 'name', value: written[0] }, whole: false }
        : null;
    });
  };

  /** The element's own text when short (a label), on one line. */
  const labelTextOf = (element: Element): string => {
    const walker = doc.createTreeWalker(element, SHOW_TEXT);
    let text = '';
    let read = 0;
    let last: Text | null = null;
    for (let node = walker.nextNode(); node; node = walker.nextNode()) {
      const piece = node as Text;
      read += piece.data.length;
      if (read > MAX_LABEL_TEXT * 4) return '';
      const holder = piece.parentElement;
      if (holder && isField(holder)) continue;
      if (last && !onePiece(last, piece)) text += ' ';
      text += piece.data;
      last = piece;
    }
    const line = oneLine(text);
    return line.length > MAX_LABEL_TEXT ? '' : line;
  };

  /**
   * A name or address the element pressed stands for, when the finger isn't
   * on its own text: its own short text, when that is an address, or names
   * one profile picture beside it.
   */
  const nameInLabel = (target: Element): NameAt | null => {
    const text = labelTextOf(target);
    if (!text) return null;
    const bare = text.replace(/^@/, '');
    const addresses = bare.match(ADDRESS_IN_TEXT);
    if (addresses?.length === 1 && addresses[0] === bare) {
      return { kind: 'address', value: bare };
    }
    return nameNear(target, (names) => {
      const exact = names.find(
        (name) => name.toLowerCase() === bare.toLowerCase()
      );
      if (exact) return { name: { kind: 'name', value: exact }, whole: true };
      const written = names
        .map((name) => ({ name, at: wordsOf(text, name) }))
        .filter(({ at }) => at.length > 0);
      const inLonger = (name: string, from: number) =>
        written.some(
          (other) =>
            other.name.length > name.length &&
            other.at.some(
              (start) =>
                start <= from && from + name.length <= start + other.name.length
            )
        );
      const own = written.filter(({ name, at }) =>
        at.some((from) => !inLonger(name, from))
      );
      return own.length === 1
        ? { name: { kind: 'name', value: own[0].name }, whole: false }
        : null;
    });
  };

  const nameInText = (target: Element): NameAt | null => {
    const caret = (doc as any).caretRangeFromPoint?.(point.x, point.y);
    const node = caret?.startContainer;
    if (node?.nodeType === TEXT_NODE && node.parentElement === target) {
      return nameAtCaret(target, node as Text, caret.startOffset);
    }
    return nameInLabel(target);
  };

  const markedOn = (node: Element): NameAt | null => {
    for (const [attribute, kind] of NAME_ATTRIBUTES) {
      const value = node.getAttribute(attribute)?.trim() ?? '';
      if (value && value.length <= MAX_NAME_VALUE) return { kind, value };
    }
    return null;
  };

  /**
   * The Qortal name or address shown at the press, the nearest first: a
   * profile picture pressed, one the app puts on the element, one written as
   * text there, one the app puts on an element it is in.
   */
  const nameAt = (target: Element, media: Media | null): NameAt | null => {
    if (isPicture(media)) {
      const avatar = avatarNameOf(media);
      if (avatar) return { kind: 'name', value: avatar };
    }
    const found = markedOn(target) ?? nameInText(target);
    if (found) return found;
    for (let node = holderOf(target); node; node = holderOf(node)) {
      const marked = markedOn(node);
      if (marked) return marked;
    }
    return null;
  };

  const selectedText = (): string => {
    try {
      const selection = w.getSelection?.();
      if (!selection || selection.isCollapsed) return '';
      const text = String(selection.toString());
      return text.length > MAX_SELECTION ? '' : text;
    } catch {
      return '';
    }
  };

  const onPress = (event: MouseEvent) => {
    if (!event || event.isTrusted !== true || event.defaultPrevented) return;
    let target: Element | null = null;
    try {
      const first =
        typeof event.composedPath === 'function'
          ? event.composedPath()[0]
          : event.target;
      if (first instanceof w.Element) target = first as Element;
      else if (first instanceof w.Node) {
        target = (first as Node).parentElement;
      }
    } catch {
      target = null;
    }
    if (!target) return;
    try {
      // Typing has Android's own tools.
      if (isField(target)) return;
      point = { x: event.clientX, y: event.clientY };
      const anchored = anchorLink(target);
      const linked = anchored?.href ?? linkAt(target);
      const link = linked && MENU_LINK.test(linked) ? linked : null;
      const download = link && anchored ? anchored.download : null;
      const media = mediaUnder(target);
      const name = plausible(nameAt(target, media));
      if (!link && !media && !name) return;
      // GO's menu instead of Android's text tools.
      event.preventDefault();
      pressedVideo = isVideo(media) ? media : null;
      const selection = selectedText();
      // The word the press selected is in the menu ("Copy"): Android's own
      // text bar would only cover it.
      if (selection) {
        try {
          w.getSelection?.()?.removeAllRanges();
        } catch {
          // The selection stays; the menu works the same.
        }
      }
      const at = { x: Math.round(point.x), y: Math.round(point.y) };
      void (async () => {
        const report: Record<string, unknown> = {
          t: 'press',
          ...at,
          link,
          download,
          picture: null,
          video: null,
          audio: null,
          name,
          selection,
        };
        if (isPicture(media)) {
          const src = srcOf(media);
          report.picture = {
            src: src.length > MAX_MEDIA_SRC ? '' : src,
            loaded: media.complete && media.naturalWidth > 0,
          };
        } else if (isVideo(media)) {
          report.video = {
            ...(await mediaInfo(media)),
            hasAudio: soundOf(media),
            // HAVE_CURRENT_DATA: a frame is there to draw.
            frame: media.readyState >= 2 && media.videoWidth > 0,
          };
        } else if (media) {
          report.audio = await mediaInfo(media as HTMLAudioElement);
        }
        post(report);
      })();
    } catch {
      // A page this can't read gets Android's own long press.
    }
  };

  // ── Reading a file for native ──────────────────────────────────────────

  type Read = {
    sent: number;
    acked: number;
    cancelled: boolean;
    wake: (() => void) | null;
  };
  const reads = new Map<string, Read>();

  const toBase64 = (bytes: Uint8Array) => {
    let text = '';
    for (let at = 0; at < bytes.length; at += 0x8000) {
      text += String.fromCharCode.apply(
        null,
        Array.from(bytes.subarray(at, at + 0x8000))
      );
    }
    return w.btoa(text) as string;
  };

  const waitForAck = (read: Read) =>
    new Promise<boolean>((resolve) => {
      const timer = w.setTimeout(() => {
        read.wake = null;
        resolve(false);
      }, ACK_WAIT_MS);
      read.wake = () => {
        w.clearTimeout(timer);
        read.wake = null;
        resolve(true);
      };
    });

  /** Sends a file's bytes in chunks, at most IN_FLIGHT ahead of native. */
  const sendBytes = async (
    id: string,
    read: Read,
    chunks: AsyncIterable<Uint8Array>,
    type: string,
    binary: boolean,
    max: number
  ) => {
    let size = 0;
    for await (const chunk of chunks) {
      for (let at = 0; at < chunk.length; at += CHUNK_BYTES) {
        if (read.cancelled) return;
        const piece = chunk.subarray(at, at + CHUNK_BYTES);
        size += piece.length;
        if (size > max) {
          post({ t: 'fail', id, e: 'too-big' });
          return;
        }
        while (read.sent - read.acked >= IN_FLIGHT) {
          if (!(await waitForAck(read))) {
            post({ t: 'fail', id, e: 'timeout' });
            return;
          }
          if (read.cancelled) return;
        }
        read.sent += 1;
        if (binary) bridge.postMessage(piece.slice().buffer);
        else post({ t: 'b', id, d: toBase64(piece) });
      }
    }
    post({ t: 'end', id, size, type });
  };

  async function* blobChunks(blob: Blob) {
    yield new Uint8Array(await blob.arrayBuffer());
  }

  async function* bodyChunks(response: Response) {
    const reader = response.body?.getReader();
    if (!reader) {
      yield new Uint8Array(await response.arrayBuffer());
      return;
    }
    for (;;) {
      const { done, value } = await reader.read();
      if (done) return;
      if (value?.length) yield value as Uint8Array;
    }
  }

  /** A file the frame may read for native: its own, or a blob: or data:. */
  const readableUrl = (url: unknown): url is string => {
    if (typeof url !== 'string' || !url || url.length > MAX_MEDIA_SRC) {
      return false;
    }
    if (/^data:/i.test(url)) return true;
    try {
      const parsed = new URL(url);
      if (parsed.protocol === 'blob:') return parsed.origin === ownOrigin;
      return (
        (parsed.protocol === 'http:' || parsed.protocol === 'https:') &&
        parsed.origin === ownOrigin
      );
    } catch {
      return false;
    }
  };

  /** The pressed video's current frame as a PNG. */
  const videoFramePng = (): Promise<Blob | null> =>
    new Promise((resolve) => {
      const video = pressedVideo;
      if (!video?.isConnected || video.readyState < 2) {
        resolve(null);
        return;
      }
      try {
        const width = video.videoWidth;
        const height = video.videoHeight;
        if (!width || !height) {
          resolve(null);
          return;
        }
        const scale = Math.min(
          1,
          Math.sqrt(MAX_FRAME_PIXELS / (width * height))
        );
        const canvas = doc.createElement('canvas');
        canvas.width = Math.max(1, Math.round(width * scale));
        canvas.height = Math.max(1, Math.round(height * scale));
        const context = canvas.getContext('2d');
        if (!context) {
          resolve(null);
          return;
        }
        context.drawImage(video, 0, 0, canvas.width, canvas.height);
        canvas.toBlob((blob) => resolve(blob), 'image/png');
      } catch {
        // A video from elsewhere can't be read.
        resolve(null);
      }
    });

  const startRead = async (message: Record<string, unknown>) => {
    const id = typeof message.id === 'string' ? message.id : '';
    if (!id || reads.has(id)) return;
    const read: Read = { sent: 0, acked: 0, cancelled: false, wake: null };
    reads.set(id, read);
    const binary = message.bin === true;
    const max =
      typeof message.max === 'number' && message.max > 0 ? message.max : 0;
    try {
      if (message.c === 'frame') {
        const png = await videoFramePng();
        if (!png) {
          post({ t: 'fail', id, e: 'no-frame' });
          return;
        }
        await sendBytes(id, read, blobChunks(png), 'image/png', binary, max);
        return;
      }
      if (!readableUrl(message.url)) {
        post({ t: 'fail', id, e: 'refused' });
        return;
      }
      const response: Response = await w.fetch(message.url);
      if (!response.ok) {
        post({ t: 'fail', id, e: `http-${response.status}` });
        return;
      }
      const type = response.headers.get('content-type') || '';
      await sendBytes(id, read, bodyChunks(response), type, binary, max);
    } catch {
      post({ t: 'fail', id, e: 'read' });
    } finally {
      reads.delete(id);
    }
  };

  const onCommand = (event: { data: unknown }) => {
    let message: Record<string, unknown>;
    try {
      message = fromJson(toText(event?.data));
    } catch {
      return;
    }
    if (!message || message.n !== nonce) return;
    const read =
      typeof message.id === 'string' ? reads.get(message.id) : undefined;
    switch (message.c) {
      case 'read':
      case 'frame':
        void startRead(message);
        break;
      case 'ack':
        if (read && typeof message.k === 'number') {
          read.acked = Math.max(read.acked, message.k);
          read.wake?.();
        }
        break;
      case 'cancel':
        if (read) {
          read.cancelled = true;
          read.wake?.();
        }
        break;
      default:
        break;
    }
  };

  // The press is looked at last, after the page's own listeners, its
  // window's included: a listener on the window runs after the ones added
  // there before it, and the page adds its own after this script ran. So on
  // its way down each press moves this one to the end.
  w.addEventListener(
    'contextmenu',
    () => {
      w.removeEventListener('contextmenu', onPress, false);
      w.addEventListener('contextmenu', onPress, false);
    },
    true
  );
  if (typeof bridge.addEventListener === 'function') {
    bridge.addEventListener('message', onCommand);
  } else {
    bridge.onmessage = onCommand;
  }
}

/** The channel object's name (QappPressPlugin.CHANNEL_OBJECT). */
export const QAPP_PRESS_CHANNEL = 'goQappPress';

/**
 * The script's source and its settings, for QappPressPlugin.install. Native
 * puts the call together with its secret: (source)(config, secret).
 */
export function buildQappPressFrameSource(topOrigin: string): {
  source: string;
  config: QappPressFrameConfig;
} {
  return {
    source: qappPressFrame.toString(),
    config: {
      channel: QAPP_PRESS_CHANNEL,
      topOrigin,
      maxLink: 4_096,
      maxMediaSrc: 1_000_000,
      maxSelection: 2_000,
      chunkBytes: 256 * 1024,
      inFlight: 8,
    },
  };
}
