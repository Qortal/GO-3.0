import { validateAddress } from './validateAddress';
import { hasInvisibleCharacters } from './hasInvisibleCharacters';
import { executeEvent } from './events';
import { rawNow } from './goClock';
import { isPendingDeepLinkFresh } from '../lib/appLock';
import { parseQortalLink } from './qortalLink/parseQortalLink';
import { openQortalLink } from './qortalLink/openQortalLink';
import { parseQortalUseGroupLink } from './qortalGroupLinks';
import { WEB_GATEWAY_HOST } from './webGatewayLink';
import {
  isLookupSafeName,
  isValidPaymentAddress,
  parseDecimalAmount,
} from '../transactions/paymentSafety';

/**
 * Parsing + routing for scanned QR codes and `qortal://` / `qort:` deep links.
 *
 * Two things can arrive here:
 *   1. A PAYMENT target — open the Send-QORT screen pre-filled with recipient
 *      (+ optional amount) so the user only has to confirm with their password.
 *   2. Any other qortal:// link GO reads (parseQortalLink.ts): a QDN
 *      resource/app link (`qortal://SERVICE/name/...`) or an app's page
 *      (`qortal://use-app-page/...`), opened the way a chat link opens
 *      (openQortalLink.ts), or a group's link, which opens the group's join
 *      window. Payments are read first, so a bare `qortal://<address>` stays
 *      a payment and is never a WEBSITE.
 *
 * Supported payment forms (case-insensitive scheme):
 *   • qortal://pay?recipient=<address|name>&amount=<qort>   ← recommended standard
 *   • qortal://send?to=<address|name>&amount=<qort>          (alias)
 *   • qort:<address>?amount=<qort>                           (BIP21-style)
 *   • qortal://<address>                                     (bare address after scheme)
 *   • <address>                                              (bare address, e.g. scanned QR)
 *
 * Recognized amount aliases: amount, qty, qort. Recognized recipient aliases:
 * recipient, address, to, r. A recipient may be a raw Qortal address OR a
 * registered name (names can't be validated offline, so query-param recipients
 * are accepted as-is; bare/ambiguous inputs must be a valid address).
 *
 * Qortal gateway web links are also accepted: an https(s) URL on a known Qortal
 * gateway host is translated to the equivalent `qortal://` deep link and routed
 * through the exact same pipeline, so tapping e.g.
 *   https://qortal.link/WEBSITE/REON   →  qortal://WEBSITE/REON
 * opens the resource in the apps view (and gateway payment links open Send).
 */

type ParsedPaymentTarget =
  | { kind: 'payment'; recipient: string; amount?: number }
  | { kind: 'appLink'; link: string }
  | { kind: 'joinGroup'; groupId: string }
  | { kind: 'none' };

/** Parse qortal://use-group/action-join/groupid-<id> style action links. */
function parseUseGroupJoinLink(rawInput: string): string | null {
  const input = (rawInput || '').trim();
  if (!input) return null;
  let rest = input;
  if (/^https?:\/\//i.test(rest)) {
    const gateway = gatewayHttpsToQortalLink(rest);
    if (!gateway) return null;
    rest = gateway;
  }
  rest = rest.replace(/^(qortal:\/\/)/i, '').replace(/^(qortal:)/i, '');
  if (!rest.toLowerCase().startsWith('use-')) return null;
  try {
    const parts = rest.split('/');
    parts.shift(); // use-group
    const actionPart = parts.length > 0 ? parts[0] : '';
    const action = actionPart.includes('-')
      ? actionPart.split('-').slice(1).join('-')
      : actionPart;
    parts.shift();
    const idPart = parts.length > 0 ? parts[0] : '';
    // groupid-810 → 810 (also tolerate bare numeric id)
    const idMatch = idPart.match(/^(?:groupid-)?(\d+)$/i);
    const groupId = idMatch?.[1] || null;
    if (action.toLowerCase() === 'join' && groupId) return groupId;
  } catch {
    return null;
  }
  return null;
}

const AMOUNT_KEYS = ['amount', 'qty', 'qort', 'value'];
const RECIPIENT_KEYS = ['recipient', 'address', 'to', 'r'];

// A plain decimal with at most 8 places ("1,5" is read as "1.5"). "1e3",
// "0x10", "Infinity" and the like are dropped rather than read as a number;
// the Send screen then asks for the amount.
const parseAmount = (raw: string | null | undefined): number | undefined => {
  if (!raw) return undefined;
  try {
    return parseDecimalAmount(String(raw).trim().replace(',', '.')).value;
  } catch {
    return undefined;
  }
};

/**
 * A recipient from a link: a valid account or AT address, or text that can
 * be a registered name. Anything else (paths, control characters, "..", a
 * name with invisible characters, which the Send screen refuses anyway) is
 * not a payment target.
 */
const isAcceptableRecipient = (recipient: string): boolean =>
  isValidPaymentAddress(recipient) ||
  (isLookupSafeName(recipient) && !hasInvisibleCharacters(recipient));

const readParam = (
  params: URLSearchParams,
  keys: string[]
): string | undefined => {
  for (const key of keys) {
    const direct = params.get(key);
    if (direct) return direct;
    // case-insensitive fallback
    for (const [k, v] of params.entries()) {
      if (k.toLowerCase() === key && v) return v;
    }
  }
  return undefined;
};

const paymentFromQuery = (query: string): ParsedPaymentTarget => {
  const params = new URLSearchParams(query);
  const recipient = (readParam(params, RECIPIENT_KEYS) || '').trim();
  const amount = parseAmount(readParam(params, AMOUNT_KEYS));
  if (!recipient || !isAcceptableRecipient(recipient)) return { kind: 'none' };
  return { kind: 'payment', recipient, ...(amount ? { amount } : {}) };
};

/** Split "target?query" into its parts (query optional). */
const splitQuery = (input: string): { base: string; query: string } => {
  const idx = input.indexOf('?');
  if (idx === -1) return { base: input, query: '' };
  return { base: input.slice(0, idx), query: input.slice(idx + 1) };
};

/**
 * Known Qortal gateway hosts whose https(s) web links mirror QDN `qortal://`
 * deep links. Matched case-insensitively; a leading `www.` is ignored and any
 * `*.qortal.link` subdomain is treated as part of the gateway family.
 *
 * `qortal.name` is the one GO writes web links for (webGatewayLink.ts).
 *
 * Kept intentionally to the gateways: `*.qortal.org` hosts are API/core nodes
 * whose paths are REST endpoints (not `SERVICE/name` render paths), so blindly
 * rewriting them to `qortal://` would mis-route. Add a specific qortal.org
 * gateway host here if one is ever stood up.
 */
const GATEWAY_HOSTS = new Set<string>([
  'qortal.link',
  'hub.qortal.link',
  'go.qortal.link',
  'ext-node.qortal.link',
  WEB_GATEWAY_HOST,
]);

const isGatewayHost = (host: string): boolean => {
  const h = (host || '')
    .trim()
    .toLowerCase()
    .replace(/^www\./, '');
  if (!h) return false;
  if (GATEWAY_HOSTS.has(h)) return true;
  // Any qortal.link subdomain belongs to the QDN gateway family.
  return h === 'qortal.link' || h.endsWith('.qortal.link');
};

/**
 * Translate a Qortal gateway https(s) URL into the equivalent `qortal://` deep
 * link: drop the scheme + gateway host, keep the remaining path + query + hash,
 * and prepend `qortal://`. Returns null when the input is not an http(s) URL on
 * a recognized gateway host (or resolves to the gateway root with nothing to
 * open), so the caller can fall through to the normal parsing paths.
 *
 *   https://qortal.link/WEBSITE/REON?foo=1  →  qortal://WEBSITE/REON?foo=1
 */
export function gatewayHttpsToQortalLink(rawInput: string): string | null {
  const input = (rawInput || '').trim();
  if (!/^https?:\/\//i.test(input)) return null;
  let url: URL;
  try {
    url = new URL(input);
  } catch {
    return null;
  }
  if (!isGatewayHost(url.hostname)) return null;
  const path = url.pathname.replace(/^\/+/, '');
  const rest = `${path}${url.search}${url.hash}`;
  // Gateway root (no resource/path) — nothing meaningful to open.
  if (!rest || !/[^/]/.test(rest)) return null;
  return `qortal://${rest}`;
}

export function parsePaymentTarget(rawInput: string): ParsedPaymentTarget {
  let input = (rawInput || '').trim();
  if (!input) return { kind: 'none' };

  // Qortal gateway web link → equivalent qortal:// deep link, then parse it
  // exactly like a native link (resource opens in apps view, ?pay opens Send).
  const gatewayLink = gatewayHttpsToQortalLink(input);
  if (gatewayLink) input = gatewayLink;

  const lower = input.toLowerCase();

  // qortal://pay?... or qortal://send?...
  if (lower.startsWith('qortal://pay') || lower.startsWith('qortal://send')) {
    const { query } = splitQuery(input);
    return paymentFromQuery(query);
  }

  // qortal://use-group/action-join/groupid-<id>
  const joinGroupId = parseUseGroupJoinLink(input);
  if (joinGroupId) {
    return { kind: 'joinGroup', groupId: joinGroupId };
  }

  // qortal://...  — either a bare address or a QDN resource/app link.
  if (lower.startsWith('qortal://')) {
    const rest = input.slice('qortal://'.length);
    const { base, query } = splitQuery(rest);
    // Bare address directly after the scheme (no path segment).
    if (base && !base.includes('/') && validateAddress(base.trim())) {
      const params = new URLSearchParams(query);
      const amount = parseAmount(readParam(params, AMOUNT_KEYS));
      return {
        kind: 'payment',
        recipient: base.trim(),
        ...(amount ? { amount } : {}),
      };
    }
    // Otherwise any link GO opens: a resource/app link, an app's page, or a
    // group's calendar link.
    if (parseQortalLink(input)) {
      return { kind: 'appLink', link: input };
    }
    return { kind: 'none' };
  }

  // BIP21-style single-colon schemes: qortal:<recipient>?amount=.. or
  // qort:<recipient>?amount=.. (this is what many payment gateways encode,
  // e.g. qortal:QUxbm...?amount=5). Also tolerates qortal:pay?... /
  // qortal:?recipient=.. shapes. Recipient may be an address or a name.
  if (lower.startsWith('qortal:') || lower.startsWith('qort:')) {
    const rest = input
      .slice(input.indexOf(':') + 1)
      .replace(/^\/+/, '')
      .trim();
    const { base, query } = splitQuery(rest);
    const baseLower = base.trim().toLowerCase();
    if (!base || baseLower === 'pay' || baseLower === 'send') {
      return paymentFromQuery(query);
    }
    const params = new URLSearchParams(query);
    const amount = parseAmount(readParam(params, AMOUNT_KEYS));
    const recipient = base.trim();
    if (!isAcceptableRecipient(recipient)) return { kind: 'none' };
    return { kind: 'payment', recipient, ...(amount ? { amount } : {}) };
  }

  // Bare Qortal address (e.g. the raw text encoded in a payment-gateway QR).
  const { base, query } = splitQuery(input);
  if (validateAddress(base.trim())) {
    const params = new URLSearchParams(query);
    const amount = parseAmount(readParam(params, AMOUNT_KEYS));
    return {
      kind: 'payment',
      recipient: base.trim(),
      ...(amount ? { amount } : {}),
    };
  }

  return { kind: 'none' };
}

// ── Pending request (cold-launch / pre-auth) ────────────────────────────────
// A deep link can arrive before the authenticated app UI is mounted (app opened
// from cold by an external QR scanner). We stash the parsed payment so App can
// replay it once the Send overlay is available.

type PendingPayment = { recipient: string; amount?: number };
let pendingPayment: PendingPayment | null = null;
let pendingJoinGroupId: string | null = null;
// When the waiting join-group link arrived. The lock screen holds the link's
// event, so the Send overlay hook may never see it arrive. Waiting links go by
// the phone's own clock: GO may correct its time while one waits.
let pendingJoinGroupAt: number | null = null;

export const getPendingPaymentRequest = (): PendingPayment | null =>
  pendingPayment;

export const clearPendingPaymentRequest = (): void => {
  pendingPayment = null;
};

export const getPendingJoinGroupRequest = (): string | null =>
  pendingJoinGroupId;

/** When the waiting join-group link arrived (rawNow), if one waits. */
export const getPendingJoinGroupArrivedAt = (): number | null =>
  pendingJoinGroupAt;

export const clearPendingJoinGroupRequest = (): void => {
  pendingJoinGroupId = null;
  pendingJoinGroupAt = null;
};

// A link to a Q-App, a website or an app's page opens inside the signed-in
// screens. One that comes before they are up (a cold launch, the login
// screen) waits here for them.
let opensAppLinks = false;
let pendingAppLink: { link: string; at: number } | null = null;

/**
 * The signed-in screens are up: links to Q-Apps, websites and app pages open
 * from now on, and at once the one that waits, unless it has gone stale.
 * Returns what to call when those screens are gone.
 */
export const startOpeningAppLinks = (): (() => void) => {
  const waiting = pendingAppLink;
  pendingAppLink = null;
  opensAppLinks = true;
  if (waiting && isPendingDeepLinkFresh(waiting.at, rawNow())) {
    void openQortalLink(waiting.link);
  }
  return () => {
    opensAppLinks = false;
  };
};

/** A group's link opens its join window, and waits for a cold launch. */
const openGroupJoinLink = (groupId: string) => {
  pendingJoinGroupId = groupId;
  pendingJoinGroupAt = rawNow();
  executeEvent('globalActionJoinGroup', { groupId });
};

/**
 * Route a scanned/deep-linked string: open the pre-filled Send screen for
 * payments, open the Join Group dialog for a group's links (join or calendar
 * event), or open any other qortal:// link GO reads (a QDN resource, an app's
 * page). Returns true when the input was recognized and handled.
 */
export function handleQortalDeepLink(rawInput: string): boolean {
  const parsed = parsePaymentTarget(rawInput);
  // The newest link is the one the user wants.
  if (parsed.kind !== 'none') pendingAppLink = null;
  if (parsed.kind === 'payment') {
    pendingPayment = { recipient: parsed.recipient, amount: parsed.amount };
    // Fire immediately in case the app is already authenticated + mounted.
    executeEvent('openPaymentInternal', {
      address: parsed.recipient,
      amount: parsed.amount,
    });
    return true;
  }
  if (parsed.kind === 'joinGroup') {
    openGroupJoinLink(parsed.groupId);
    return true;
  }
  if (parsed.kind === 'appLink') {
    // A calendar event's link from outside GO (another app, a QR code) goes
    // the way of its group's join link: it waits behind the lock screen and
    // for a cold launch, then opens the group for a member and the join
    // window for anyone else. The event itself opens through
    // openGroupMessage, which the lock screen doesn't hold.
    const groupLink = parseQortalUseGroupLink(parsed.link);
    if (groupLink) {
      openGroupJoinLink(String(groupLink.groupId));
      return true;
    }
    // Anything else opens now, behind the lock screen's gate
    // (appLockEventGate) if GO is locked, or right after the login.
    if (opensAppLinks) void openQortalLink(parsed.link);
    else pendingAppLink = { link: parsed.link, at: rawNow() };
    return true;
  }
  return false;
}
