/**
 * What GO's long-press menu inside a Q-App or website offers, from what the
 * frame reported (qappPressFrame.ts). The report comes from the page, so
 * every part of it is checked here: only files from the app's own node (or
 * the frame's own blob: and data: ones) are saved, a name is looked up only
 * when it can be a Qortal name, links open only as GO opens links.
 *
 * The rules follow Hub's right-click menu (qapp-context-menu.ts), without its
 * desktop items: Android's own text tools do the editing, a phone's WebView
 * has no picture in picture, and there is no dev tools to inspect with.
 */
import { isValidQortalAddress } from '../../../encryption/addressKeyCheck';
import { hasInvisibleCharacters } from '../../../utils/hasInvisibleCharacters';
import { fragmentNamesIdentifier } from '../../../utils/qortalLink';
import { cleanFileName } from '../../../utils/receivedFileName';
import type { QappPressReport } from './qappPressFrame';

export type QAppMenuAction =
  | 'lookUp'
  | 'openLink'
  | 'openQortalLink'
  | 'openWebLink'
  | 'saveLinkedFile'
  | 'copyLink'
  | 'savePicture'
  | 'copyPicture'
  | 'copyPictureLink'
  | 'saveVideo'
  | 'saveSound'
  | 'saveSoundM4a'
  | 'copyVideoFrame'
  | 'saveVideoFrame'
  | 'copy';

export type QAppMenuEntry = {
  action: QAppMenuAction;
  disabled?: boolean;
  /** Why an item can't be used: the app plays it in parts, or it hasn't loaded. */
  reason?: 'streamed';
  /** A second line under the item. */
  hint?: 'm4a';
  /** The name or address to look up. */
  label?: string;
};

/** The Q-App or website pressed, as GO opened it. */
export type QAppPressApp = {
  /** The node the app runs from: only its own files are saved. */
  nodeOrigin: string;
  /** The app's name, for saved files that have no name of their own. */
  appName: string;
  service: string;
};

/** What the menu can do on this phone. */
export type QAppMenuAbilities = {
  /** Pictures can go on Android's clipboard. */
  copyPictures: boolean;
  /** A video's sound can be saved as M4A. */
  soundM4a: boolean;
};

/** The longest link taken (Hub's MAX_LINK). */
export const MAX_LINK = 4_096;
/** The longest picture, video or sound address taken. */
export const MAX_MEDIA_SRC = 1_000_000;
/** The longest selected text copied. */
const MAX_SELECTION = 2_000;
/** The longest download name of a link taken. */
const MAX_DOWNLOAD_NAME = 1_000;
/** A label from the page shown at most this long. */
const MAX_LABEL = 60;
/** A Qortal name is 3 to 40 bytes long. */
const MIN_NAME_BYTES = 3;
const MAX_NAME_BYTES = 40;

// Control characters, and the ones that turn text around.
const UNSAFE_CHARACTERS =
  // eslint-disable-next-line no-control-regex
  /[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g;
const UNSAFE_CHARACTER = new RegExp(UNSAFE_CHARACTERS.source);
/** GO's lookup puts a name into the node's address as it is. */
const NOT_IN_LOOKUPS = /[/\\?#%;]/;
/** Space other than a plain one: shown as a plain one, it's another name. */
const OTHER_SPACE = /[^\S ]/;
/** Pictures Q-Chat shows from a qortal://use-embed/IMAGE link. */
const PICTURE_SERVICES = new Set(['IMAGE', 'THUMBNAIL', 'QCHAT_IMAGE']);
const SERVICE = /^[A-Z][A-Z0-9_]*$/;
const PLAIN_EXTENSION = /\.[a-z0-9]{1,8}$/i;

const MIME_EXTENSIONS: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/gif': '.gif',
  'image/webp': '.webp',
  'image/avif': '.avif',
  'image/svg+xml': '.svg',
  'image/bmp': '.bmp',
  'video/mp4': '.mp4',
  'video/webm': '.webm',
  'audio/mpeg': '.mp3',
  'audio/mp4': '.m4a',
  'audio/ogg': '.ogg',
  'audio/wav': '.wav',
};

const utf8Length = (text: string) => new TextEncoder().encode(text).length;

const parseUrl = (value: string): URL | null => {
  try {
    return new URL(value);
  } catch {
    return null;
  }
};

/** Text from a page for the menu: no control or direction characters. */
export function cleanLabel(value: unknown, max = MAX_LABEL): string {
  if (typeof value !== 'string') return '';
  const clean = value
    .replace(UNSAFE_CHARACTERS, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return [...clean].length > max ? '' : clean;
}

const text = (value: unknown, max: number): string | null =>
  typeof value === 'string' && value.length <= max ? value : null;

/** The frame's report as GO takes it: every part checked, or null. */
export function readPressReport(raw: unknown): QappPressReport | null {
  if (!raw || typeof raw !== 'object') return null;
  const report = raw as Record<string, unknown>;
  if (report.t !== 'press') return null;
  const number = (value: unknown) =>
    typeof value === 'number' && Number.isFinite(value) ? value : 0;
  const object = (value: unknown) =>
    value && typeof value === 'object'
      ? (value as Record<string, unknown>)
      : null;
  const picture = object(report.picture);
  const video = object(report.video);
  const audio = object(report.audio);
  const name = object(report.name);
  const nameKind = name?.kind === 'address' ? 'address' : 'name';
  const nameValue = text(name?.value, 200);
  return {
    x: number(report.x),
    y: number(report.y),
    link: text(report.link, MAX_LINK) || null,
    download: text(report.download, MAX_DOWNLOAD_NAME) || null,
    picture:
      picture && text(picture.src, MAX_MEDIA_SRC) !== null
        ? { src: picture.src as string, loaded: picture.loaded === true }
        : null,
    video:
      video && text(video.src, MAX_MEDIA_SRC) !== null
        ? {
            src: video.src as string,
            stream: video.stream === true,
            hasAudio:
              typeof video.hasAudio === 'boolean' ? video.hasAudio : null,
            error: video.error === true,
            frame: video.frame === true,
          }
        : null,
    audio:
      audio && text(audio.src, MAX_MEDIA_SRC) !== null
        ? {
            src: audio.src as string,
            stream: audio.stream === true,
            error: audio.error === true,
          }
        : null,
    name: nameValue ? { kind: nameKind, value: nameValue } : null,
    selection: text(report.selection, MAX_SELECTION) ?? '',
  };
}

/**
 * A file the menu may save: a picture, video or sound data: one, the
 * frame's own blob: one, or one from the app's own node. Anything else
 * (another site, a service on the phone) isn't fetched for the page.
 */
export function savableUrl(url: unknown, nodeOrigin: string): boolean {
  if (typeof url !== 'string' || !url || url.length > MAX_MEDIA_SRC) {
    return false;
  }
  if (/^data:(image|video|audio)\//i.test(url)) return true;
  const parsed = parseUrl(url);
  if (!parsed) return false;
  if (!['blob:', 'http:', 'https:'].includes(parsed.protocol)) return false;
  return parsed.origin === nodeOrigin;
}

/** A link worth "Save linked file": a file, not a page of the app. */
export function isLinkedFile(url: unknown, nodeOrigin: string): boolean {
  if (!savableUrl(url, nodeOrigin)) return false;
  const value = url as string;
  if (/^(blob|data):/i.test(value)) return true;
  return new URL(value).pathname.startsWith('/arbitrary/');
}

/**
 * What GO adds to an app's address on the node (AppViewer, GoWidgetFrame),
 * as one run after the page's own query: theme, lang and identifier, then a
 * Refresh's `time`, a back step's `isManualNavigation` or a widget's
 * `goWidget`. The identifier is GO's too when empty; a real one names the
 * resource and stays.
 */
const GO_RENDER_RUN = ['theme', 'lang', 'identifier'];
const GO_RENDER_EXTRAS = new Set(['time', 'isManualNavigation', 'goWidget']);

const decodeQueryPart = (part: string): string => {
  const spaced = part.replace(/\+/g, ' ');
  try {
    return decodeURIComponent(spaced);
  } catch {
    return spaced;
  }
};

/** A parameter's name, from "key=value" as written in a query. */
const queryKey = (pair: string): string => {
  const at = pair.indexOf('=');
  return decodeQueryPart(at === -1 ? pair : pair.slice(0, at));
};

/**
 * A page's query without GO's parameters. A link in a page is read against
 * the page's address, so "#/threads" there carries them; a link with a query
 * of its own ("?lang=de") has replaced them. Only GO's run is left out: the
 * page's own parameters stay as they were written, also ones with the same
 * names as GO's.
 */
const withoutGoRenderParams = (search: string): string => {
  const pairs = search.replace(/^\?/, '').split('&');
  const keys = pairs.map(queryKey);
  // The last such run: GO adds its own after the page's.
  let start = keys.length - GO_RENDER_RUN.length;
  while (
    start >= 0 &&
    GO_RENDER_RUN.some((key, at) => keys[start + at] !== key)
  ) {
    start -= 1;
  }
  if (start < 0) return search;
  let end = start + GO_RENDER_RUN.length;
  while (end < keys.length && GO_RENDER_EXTRAS.has(keys[end])) end += 1;
  const identifier = pairs[start + GO_RENDER_RUN.indexOf('identifier')];
  const realIdentifier = /=./.test(identifier);
  const kept = [
    ...pairs.slice(0, start),
    ...(realIdentifier ? [identifier] : []),
    ...pairs.slice(end),
  ].filter((pair) => pair !== '');
  return kept.length ? `?${kept.join('&')}` : '';
};

/**
 * The text "Copy link" copies: a link into a Q-App or website as the
 * qortal:// link GO opens (the node's own address works on this phone
 * only), without what GO adds to an app's address; other web and qortal://
 * links as they are, anything else not at all.
 */
export function copyableLink(url: unknown, nodeOrigin: string): string | null {
  if (typeof url !== 'string' || !url || url.length > MAX_LINK) return null;
  if (UNSAFE_CHARACTER.test(url)) return null;
  if (/^qortal:\/\//i.test(url)) return url;
  const parsed = parseUrl(url);
  if (!parsed) return null;
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.origin === nodeOrigin) {
    const segments = parsed.pathname.split('/');
    // A private app's preview: its address carries the secret that opens it.
    if (segments[1] === 'render' && segments[2] === 'hash') return null;
    if (
      segments[1] === 'render' &&
      SERVICE.test(segments[2] ?? '') &&
      segments[3]
    ) {
      const query = withoutGoRenderParams(parsed.search);
      // With no query before it, a hash route's own is read as the link's:
      // "#/post?identifier=x" would name the resource x.
      const bare = !query && fragmentNamesIdentifier(parsed.hash) ? '?' : '';
      return `qortal://${segments.slice(2).join('/')}${query || bare}${parsed.hash}`;
    }
  }
  return url;
}

/** A link "Open link in new tab" opens: a Q-App or website, as qortal://. */
export function openableLink(url: unknown, nodeOrigin: string): string | null {
  const link = copyableLink(url, nodeOrigin);
  if (!link || !/^qortal:\/\//i.test(link)) return null;
  const rest = link.replace(/^qortal:\/\//i, '');
  if (!/^[^/?#\s]/.test(rest) || /^use-/i.test(rest)) return null;
  return link;
}

/** A qortal:// link GO's link opener takes: an app's page or a group's link. */
export function hubLink(url: unknown, nodeOrigin: string): string | null {
  const link = copyableLink(url, nodeOrigin);
  if (!link) return null;
  return /^qortal:\/\/use-(app-page|group)\/[^\s]/i.test(link) ? link : null;
}

/**
 * A web link "Open link in browser" opens: http(s) to another site, with no
 * name and password in it (a way to disguise where a link goes).
 */
export function browserLink(url: unknown, nodeOrigin: string): string | null {
  if (typeof url !== 'string' || !url || url.length > MAX_LINK) return null;
  const parsed = parseUrl(url);
  if (!parsed) return null;
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (!parsed.hostname || parsed.username || parsed.password) return null;
  if (parsed.origin === nodeOrigin) return null;
  return parsed.href;
}

/**
 * "Copy picture as Qortal link": a picture on QDN, as the
 * qortal://use-embed/IMAGE link Q-Chat shows as the picture.
 */
export function pictureEmbedLink(
  url: unknown,
  nodeOrigin: string
): string | null {
  if (typeof url !== 'string' || !url) return null;
  const parsed = parseUrl(url);
  if (!parsed) return null;
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  if (parsed.origin !== nodeOrigin) return null;
  // ['', 'arbitrary', service, name, identifier]
  const segments = parsed.pathname.split('/');
  if (segments.length !== 5 || segments[1] !== 'arbitrary') return null;
  const service = segments[2];
  if (!PICTURE_SERVICES.has(service)) return null;
  let name: string;
  let identifier: string;
  try {
    name = decodeURIComponent(segments[3]);
    identifier = decodeURIComponent(segments[4]);
  } catch {
    return null;
  }
  if (!name.trim() || !identifier.trim()) return null;
  if (['default', 'null'].includes(identifier.toLowerCase())) return null;
  if (UNSAFE_CHARACTER.test(name) || UNSAFE_CHARACTER.test(identifier)) {
    return null;
  }
  return (
    'qortal://use-embed/IMAGE' +
    `?name=${encodeURIComponent(name)}` +
    `&identifier=${encodeURIComponent(identifier)}` +
    `&service=${service}`
  );
}

/** Whether a name has something in it the menu can't show as it is. */
const hidesSomething = (name: string) =>
  UNSAFE_CHARACTER.test(name) ||
  OTHER_SPACE.test(name) ||
  hasInvisibleCharacters(name);

/** A Qortal name as an app gives it, or null when it can't be one. */
export function lookUpName(value: unknown): string | null {
  if (typeof value !== 'string' || value !== value.trim()) return null;
  const bytes = utf8Length(value);
  if (bytes < MIN_NAME_BYTES || bytes > MAX_NAME_BYTES) return null;
  if (hidesSomething(value) || NOT_IN_LOOKUPS.test(value)) return null;
  if (/\s{2,}/.test(value) || /^\.+$/.test(value)) return null;
  return value;
}

/** The name or address the report found, checked; else null. */
export function lookUpFor(report: QappPressReport): string | null {
  const found = report.name;
  if (!found) return null;
  if (found.kind === 'address') {
    return isValidQortalAddress(found.value) ? found.value : null;
  }
  return lookUpName(found.value);
}

const stamp = (now: Date) => {
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())} ` +
    `${pad(now.getHours())}-${pad(now.getMinutes())}-${pad(now.getSeconds())}`
  );
};

const decode = (part: string) => {
  try {
    return decodeURIComponent(part);
  } catch {
    return part;
  }
};

/**
 * The name a save is stored under: the link's own download name, the file's
 * name on QDN (its path, or its identifier, else its publisher's name), or
 * "<app> <date and time>" for what has no name (a picture the app
 * decrypted). Without a type in the name native adds the one the file comes
 * with.
 */
export function saveFileName({
  url,
  appName,
  now,
  suggested,
}: {
  url: string;
  appName: string;
  now: Date;
  /** The link's download name (<a download>), for its linked file. */
  suggested?: string | null;
}): string {
  const fallback = `${cleanFileName(appName) || 'Qortal'} ${stamp(now)}`;
  const given = cleanFileName(suggested);
  if (given) return given;
  if (/^data:/i.test(url)) {
    const mime = /^data:([^;,]+)/i.exec(url)?.[1]?.toLowerCase() ?? '';
    return `${fallback}${MIME_EXTENSIONS[mime] ?? ''}`;
  }
  const parsed = parseUrl(url);
  if (!parsed || parsed.protocol === 'blob:') return fallback;
  const attachmentName = cleanFileName(
    parsed.searchParams.get('attachmentFilename') ?? ''
  );
  if (attachmentName) return attachmentName;
  const segments = parsed.pathname.split('/').filter(Boolean).map(decode);
  if (segments[0] === 'arbitrary' && segments.length >= 3) {
    // /arbitrary/<SERVICE>/<name>[/<identifier>[/<file path>]]
    const filePart = segments.length > 4 ? segments[segments.length - 1] : '';
    if (filePart && PLAIN_EXTENSION.test(filePart)) {
      return cleanFileName(filePart) || fallback;
    }
    const identifier = segments[3];
    const base =
      identifier && !['default', 'null'].includes(identifier.toLowerCase())
        ? identifier
        : segments[2];
    return cleanFileName(base) || fallback;
  }
  const last = segments[segments.length - 1] ?? '';
  if (PLAIN_EXTENSION.test(last)) return cleanFileName(last) || fallback;
  return fallback;
}

/** The name a video's frame is saved under: "<app> <date and time>.png". */
export function frameFileName(appName: string, now: Date): string {
  return saveFileName({ url: 'data:image/png,', appName, now });
}

/** Types a video's name may end in, taken off for its sound's name. */
const VIDEO_EXTENSION = /\.(mp4|m4v|webm|mkv|mov|avi|3gp|ogv|ts)$/i;

/** The name a video's sound is saved under: "clip.mp4" gives "clip.m4a". */
export function m4aFileName(videoName: string): string {
  const stem = videoName.replace(VIDEO_EXTENSION, '').trim();
  return `${stem || 'sound'}.m4a`;
}

/** The selected text "Copy" copies: on one line, nothing hidden. */
export function copyableText(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const clean = value.replace(UNSAFE_CHARACTERS, ' ').trim();
  return clean ? clean : null;
}

/**
 * The menu for a press, in groups: what to look up, the link, the picture,
 * video or sound, the text the press selected.
 */
export function menuItemsFor(
  report: QappPressReport,
  app: QAppPressApp,
  abilities: QAppMenuAbilities
): QAppMenuEntry[][] {
  const groups: QAppMenuEntry[][] = [];
  const origin = app.nodeOrigin;
  const name = lookUpFor(report);
  if (name) groups.push([{ action: 'lookUp', label: cleanLabel(name) }]);
  const link = report.link ?? '';
  if (link) {
    const group: QAppMenuEntry[] = [];
    if (openableLink(link, origin)) group.push({ action: 'openLink' });
    else if (hubLink(link, origin)) group.push({ action: 'openQortalLink' });
    else if (browserLink(link, origin)) group.push({ action: 'openWebLink' });
    if (isLinkedFile(link, origin)) group.push({ action: 'saveLinkedFile' });
    if (copyableLink(link, origin)) group.push({ action: 'copyLink' });
    groups.push(group);
  }
  if (report.picture) {
    const src = report.picture.src;
    const group: QAppMenuEntry[] = [];
    if (savableUrl(src, origin)) {
      group.push({ action: 'savePicture' });
      if (abilities.copyPictures) group.push({ action: 'copyPicture' });
    }
    if (pictureEmbedLink(src, origin))
      group.push({ action: 'copyPictureLink' });
    groups.push(group);
  } else if (report.video) {
    const video = report.video;
    const group: QAppMenuEntry[] = [];
    if (!video.src || video.stream) {
      // Fed in parts by the app (MediaSource), or not loaded: no file.
      group.push({ action: 'saveVideo', disabled: true, reason: 'streamed' });
    } else if (savableUrl(video.src, origin)) {
      group.push({ action: 'saveVideo' });
      // A video the page knows to be silent has no sound to save.
      if (abilities.soundM4a && video.hasAudio !== false) {
        group.push({ action: 'saveSoundM4a', hint: 'm4a' });
      }
    }
    // The picture on screen, once there is one: a streamed video has one too.
    if (!video.error && video.frame) {
      if (abilities.copyPictures) group.push({ action: 'copyVideoFrame' });
      group.push({ action: 'saveVideoFrame' });
    }
    groups.push(group);
  } else if (report.audio) {
    const audio = report.audio;
    if (!audio.src || audio.stream) {
      groups.push([
        { action: 'saveSound', disabled: true, reason: 'streamed' },
      ]);
    } else if (savableUrl(audio.src, origin)) {
      groups.push([{ action: 'saveSound' }]);
    }
  }
  if (copyableText(report.selection)) groups.push([{ action: 'copy' }]);
  return groups.filter((group) => group.length > 0);
}

/** The address of what an item acts on: the link, or the media's. */
export function targetUrl(
  action: QAppMenuAction,
  report: QappPressReport
): string {
  switch (action) {
    case 'saveLinkedFile':
      return report.link ?? '';
    case 'savePicture':
    case 'copyPicture':
      return report.picture?.src ?? '';
    case 'saveVideo':
    case 'saveSoundM4a':
      return report.video?.src ?? '';
    case 'saveSound':
      return report.audio?.src ?? '';
    default:
      return '';
  }
}

/**
 * The app a frame shows, from its address on the node:
 * /render/<SERVICE>/<name>[/…]. A private app's preview (/render/hash) and
 * anything else has no name GO knows.
 */
export function appFromFrameUrl(url: string): QAppPressApp | null {
  const parsed = parseUrl(url);
  if (!parsed) return null;
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
  const segments = parsed.pathname.split('/');
  const service =
    segments[1] === 'render' && SERVICE.test(segments[2] ?? '')
      ? segments[2]
      : '';
  const appName = service && segments[3] ? decode(segments[3]) : '';
  return {
    nodeOrigin: parsed.origin,
    appName: cleanLabel(appName, 80),
    service,
  };
}
