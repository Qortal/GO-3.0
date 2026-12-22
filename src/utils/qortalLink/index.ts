import { QORTAL_PROTOCOL } from '../../constants/constants';

export function convertQortalLinks(inputHtml: string) {
  // Regular expression to match 'qortal://...' URLs.
  // This will stop at the first whitespace, comma, or HTML tag
  const regex = /(qortal:\/\/[^\s,<]+)/g;

  // Replace matches in inputHtml with formatted anchor tag
  const outputHtml = inputHtml.replace(regex, function (match) {
    return `<a href="${match}" class="qortal-link">${match}</a>`;
  });

  return outputHtml;
}

/**
 * A name, or an identifier, as it goes into a qortal:// link GO shows or
 * copies. GO reads a page link, and any link in a page's text, without the
 * `.`, `!` or `)` a sentence leaves after it ("…/Q-Blog," still opens), and a
 * page's text ends a link at a quote. encodeURIComponent leaves those as they
 * are, so a name ending in one lost it, and one with a quote was cut there.
 * So `!'()*` are escaped too, as RFC 3986 asks of a URI component, and a dot
 * at the end; a dot inside, as in "v2.0", stays. Readers decode them back.
 */
export function encodeQortalLinkName(name: string): string {
  const encoded = encodeURIComponent(name).replace(
    /[!'()*]/g,
    (mark) => `%${mark.charCodeAt(0).toString(16).toUpperCase()}`
  );
  let end = encoded.length;
  while (end > 0 && encoded[end - 1] === '.') end -= 1;
  return encoded.slice(0, end) + '%2E'.repeat(encoded.length - end);
}

/**
 * Whether a fragment's own query names an identifier: "#/post?identifier=x".
 * With no "?" before the "#" the reader takes that query for the link's
 * (parseQortalLink), so a link to such a route puts the resource's own
 * identifier, or a bare "?" for none, before the "#".
 */
export function fragmentNamesIdentifier(fragment: string): boolean {
  const queryAt = fragment.indexOf('?');
  if (queryAt === -1) return false;
  return Boolean(
    new URLSearchParams(fragment.slice(queryAt + 1)).get('identifier')
  );
}

type QortalResourceLinkInput = {
  service?: string;
  name?: string;
  path?: string;
  identifier?: string;
};

export function buildQortalResourceLink({
  service,
  name,
  path = '',
  identifier,
}: QortalResourceLinkInput): string {
  const encodedName = encodeQortalLinkName(name || '');
  // A tab opened from a link keeps the path the reader gives (`video/abc`,
  // no leading '/'): without one the name ran into it, naming another app.
  const normalizedPath = path && !/^[/?#]/.test(path) ? `/${path}` : path || '';
  const identifierSuffix = identifier
    ? `${normalizedPath.includes('?') ? '&' : '?'}identifier=${encodeQortalLinkName(identifier)}`
    : '';
  // A page with a query and a fragment ("page?q=1#top"): the identifier goes
  // at the end of the query, before the fragment, where the reader takes it.
  // A hash route's goes after the route ("#/route?identifier=x").
  const queryAt = normalizedPath.indexOf('?');
  const hashAt = normalizedPath.indexOf('#');
  if (identifierSuffix && queryAt !== -1 && hashAt > queryAt) {
    return `${QORTAL_PROTOCOL}${service}/${encodedName}${normalizedPath.slice(0, hashAt)}${identifierSuffix}${normalizedPath.slice(hashAt)}`;
  }
  // A hash route whose own query names an identifier ("#/post?identifier=x"):
  // after the route the reader would take that one for the resource's.
  if (
    hashAt !== -1 &&
    queryAt > hashAt &&
    fragmentNamesIdentifier(normalizedPath.slice(hashAt))
  ) {
    const query = identifier
      ? `?identifier=${encodeQortalLinkName(identifier)}`
      : '?';
    return `${QORTAL_PROTOCOL}${service}/${encodedName}${normalizedPath.slice(0, hashAt)}${query}${normalizedPath.slice(hashAt)}`;
  }

  return `${QORTAL_PROTOCOL}${service}/${encodedName}${normalizedPath}${identifierSuffix}`;
}
