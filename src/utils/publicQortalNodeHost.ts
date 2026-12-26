import { API_ENDPOINTS, EXT_NODE_QORTAL_LINK } from '../constants/constants';

const PUBLIC_NODE_SUFFIXES = ['qortal.org', 'qortal.link', 'qortalnodes.live'];

/** The host of a node address, or '' when it can't be read. */
export const hostOf = (url: string): string => {
  try {
    return normalizeHost(new URL(url).hostname);
  } catch {
    return '';
  }
};

export const normalizeHost = (host: string): string =>
  host
    .trim()
    .toLowerCase()
    .replace(/^\[|\]$/g, '')
    .replace(/\.$/, '');

const PUBLIC_NODE_HOSTS = new Set(
  [EXT_NODE_QORTAL_LINK, ...API_ENDPOINTS.map(hostOf)].filter(Boolean)
);

/** A shared node that anyone may use: its operator sees what it is sent. */
export function isPublicQortalNodeHost(host: string): boolean {
  const h = normalizeHost(host);
  if (PUBLIC_NODE_HOSTS.has(h)) return true;
  return PUBLIC_NODE_SUFFIXES.some((s) => h === s || h.endsWith(`.${s}`));
}
