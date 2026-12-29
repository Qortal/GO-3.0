import { parseQortalLink } from '../../../../utils/qortalLink/parseQortalLink';
import { normalizeReticulumChatHtmlContent } from '../../reticulumMessageHtml';

/** A link that stands in a message, read for the list of links. */
export type ChatLink = {
  /** What opens. */
  url: string;
  kind: 'web' | 'app' | 'group';
  /** What was written for it, when that is not the address itself. */
  text: string;
  /** Where it leads: a site's host, or the name of an app or a website. */
  place: string;
  /** The rest of the address, as people read it. */
  path: string;
};

// As they become links in the chat (MessageDisplay).
const LINKS = /\b(?:https?:\/\/|www\.)[^\s<]+|qortal:\/\/[^\s<]+/gi;

const readable = (address: string): string => {
  try {
    return decodeURI(address);
  } catch {
    return address;
  }
};

/** A sentence goes on after a link; a bracket belongs to it when it opens. */
const withoutSentence = (address: string): string => {
  let link = address.replace(/[.,;:!?'"\]]+$/, '');
  while (link.endsWith(')') && !link.includes('(')) {
    link = link.slice(0, -1).replace(/[.,;:!?'"\]]+$/, '');
  }
  return link;
};

const linkOf = (address: string, text = ''): ChatLink | null => {
  if (/^qortal:/i.test(address)) {
    const link = parseQortalLink(address);
    if (!link) return null;
    if (link.kind === 'group') {
      return { kind: 'group', path: '', place: '', text, url: link.link };
    }
    return {
      kind: 'app',
      path: link.kind === 'resource' ? readable(link.path) : '',
      place: link.name,
      text,
      url: link.link,
    };
  }
  try {
    const url = new URL(
      /^https?:/i.test(address) ? address : `https://${address}`
    );
    if (!/^https?:$/.test(url.protocol) || !url.hostname) return null;
    return {
      kind: 'web',
      path: readable(
        `${url.pathname === '/' ? '' : url.pathname}${url.search}${url.hash}`
      ),
      place: url.host.replace(/^www\./, ''),
      text,
      url: url.href,
    };
  } catch {
    return null;
  }
};

/** The links of a message, each once, in the order they stand in it. */
export function linksOf(written: unknown): ChatLink[] {
  if (!written) return [];
  const { body } = new DOMParser().parseFromString(
    normalizeReticulumChatHtmlContent(written),
    'text/html'
  );
  const found = new Map<string, ChatLink>();
  const add = (link: ChatLink | null) => {
    if (link && !found.has(link.url)) found.set(link.url, link);
  };
  const read = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      for (const [address] of (node.textContent ?? '').matchAll(LINKS)) {
        add(linkOf(withoutSentence(address)));
      }
      return;
    }
    if (node instanceof Element) {
      // Code is quoted, not linked.
      if (node.tagName === 'PRE' || node.tagName === 'CODE') return;
      const address =
        node.tagName === 'A' ? (node.getAttribute('href') ?? '').trim() : '';
      if (/^(https?|qortal):\/\//i.test(address)) {
        const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
        const isAddress = /^(https?:\/\/|www\.|qortal:\/\/)/i.test(text);
        add(linkOf(address, isAddress ? '' : text));
        return;
      }
    }
    node.childNodes.forEach(read);
  };
  read(body);
  return [...found.values()];
}
