/**
 * Domains that once served Qortal nodes and now belong to someone else. GO
 * never contacts them on its own and doesn't take them as a node address.
 */
const RETIRED_NODE_DOMAINS = ['qortalnodes.live'];

/** The host of a node address on a retired domain, or null for any other. */
export function retiredNodeHost(url: unknown): string | null {
  if (typeof url !== 'string') return null;
  const address = url.trim();
  let host: string;
  try {
    host = new URL(/^https?:/i.test(address) ? address : `https://${address}`)
      .hostname;
  } catch {
    return null;
  }
  host = host.toLowerCase().replace(/\.$/, '');
  return RETIRED_NODE_DOMAINS.some(
    (domain) => host === domain || host.endsWith(`.${domain}`)
  )
    ? host
    : null;
}

export const isRetiredNodeUrl = (url: unknown): boolean =>
  retiredNodeHost(url) !== null;
