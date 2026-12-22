import { describe, expect, it } from 'vitest';
import { buildQortalResourceLink } from './index';
import { extractComponents } from './parseQortalLink';
import { splitTextLinks } from '../../components/Apps/AppPage/appPageLink';

// The link GO shows for an open tab (the top bar's address, Copy link) is
// read back by the same reader every other link goes through.
describe('Qortal link name round trips', () => {
  it.each(['Qortal Together', 'Q-Shop+', 'Café', 'literal%20name', '100%'])(
    'round trips %s through a copied link',
    (name) => {
      const copied = buildQortalResourceLink({
        service: 'APP',
        name,
        path: '/file/part',
        identifier: 'version+1',
      });
      expect(extractComponents(copied)).toEqual({
        service: 'APP',
        name,
        path: 'file/part',
        identifier: 'version+1',
      });
    }
  );

  it.each([
    'Publisher!',
    'Publisher v2.',
    'Publisher (QORT)',
    '....',
    "Publisher's Apps",
  ])("keeps %s whole in the top bar's link, also in a page's text", (name) => {
    const copied = buildQortalResourceLink({ service: 'APP', name });
    expect(extractComponents(copied)).toEqual({
      service: 'APP',
      name,
      identifier: undefined,
      path: '',
    });
    // A page's text reads links without the sentence's punctuation after
    // them, and ends one at a quote.
    const [link] = splitTextLinks(`Open ${copied}.`).filter(
      (part) => part.kind === 'link'
    );
    expect(extractComponents(link.value)?.name).toBe(name);
  });

  it.each(['v2.', 'build(2)', "it's"])(
    "keeps the identifier %s whole at the end of the top bar's link",
    (identifier) => {
      const copied = buildQortalResourceLink({
        service: 'WEBSITE',
        name: 'Opened-App',
        identifier,
      });
      expect(extractComponents(copied)?.identifier).toBe(identifier);
      const [link] = splitTextLinks(`Open ${copied}.`).filter(
        (part) => part.kind === 'link'
      );
      expect(extractComponents(link.value)?.identifier).toBe(identifier);
    }
  );

  it.each([
    ['video/abc', 'qortal://APP/Q-Tube/video/abc'],
    ['/video/abc', 'qortal://APP/Q-Tube/video/abc'],
    ['?v=abc', 'qortal://APP/Q-Tube?v=abc'],
    ['#/video/abc', 'qortal://APP/Q-Tube#/video/abc'],
  ])('joins the name and the path %s with one /', (path, expected) => {
    const copied = buildQortalResourceLink({
      service: 'APP',
      name: 'Q-Tube',
      path,
    });
    expect(copied).toBe(expected);
    expect(extractComponents(copied)?.name).toBe('Q-Tube');
  });

  it('round trips a path with no leading / (a tab opened from a link)', () => {
    const copied = buildQortalResourceLink({
      service: 'APP',
      name: 'Q-Tube',
      path: 'video/abc',
      identifier: 'v1',
    });
    expect(extractComponents(copied)).toEqual({
      service: 'APP',
      name: 'Q-Tube',
      path: 'video/abc',
      identifier: 'v1',
    });
  });

  it.each([
    ['page?q=1#top', 'qortal://APP/Q-Blog/page?q=1&identifier=v1#top'],
    ['#/post/1', 'qortal://APP/Q-Blog#/post/1?identifier=v1'],
    ['#/find?q=a', 'qortal://APP/Q-Blog#/find?q=a&identifier=v1'],
    ['page?q=1', 'qortal://APP/Q-Blog/page?q=1&identifier=v1'],
  ])('round trips the page %s with an identifier', (path, expected) => {
    const copied = buildQortalResourceLink({
      service: 'APP',
      name: 'Q-Blog',
      path,
      identifier: 'v1',
    });
    expect(copied).toBe(expected);
    expect(extractComponents(copied)).toEqual({
      service: 'APP',
      name: 'Q-Blog',
      path,
      identifier: 'v1',
    });
  });

  // How GO 0.0.21 and Hub 3.1 wrote a tab's link: the identifier after the
  // whole page. Such links are in chats already.
  const olderLink = (path: string, identifier: string) =>
    `qortal://APP/Q-Blog${path}${path.includes('?') ? '&' : '?'}identifier=${identifier}`;

  it.each(['/page?q=1#top', '/page#top', '#/post/1', '/page?q=1'])(
    'reads the page %s and its identifier from an older link',
    (path) => {
      expect(extractComponents(olderLink(path, 'v1'))).toEqual({
        service: 'APP',
        name: 'Q-Blog',
        path: path.replace(/^\//, ''),
        identifier: 'v1',
      });
    }
  );

  // A hash route's own query read as the link's would name another resource.
  it.each([
    [
      '#/post?identifier=abc',
      undefined,
      'qortal://APP/Q-Blog?#/post?identifier=abc',
    ],
    [
      '#/post?identifier=abc',
      'v1',
      'qortal://APP/Q-Blog?identifier=v1#/post?identifier=abc',
    ],
    [
      'page#/find?q=a&identifier=abc',
      undefined,
      'qortal://APP/Q-Blog/page?#/find?q=a&identifier=abc',
    ],
  ])(
    'round trips the hash route %s whose own query has an identifier (%s)',
    (path, identifier, expected) => {
      const copied = buildQortalResourceLink({
        service: 'APP',
        name: 'Q-Blog',
        path,
        identifier,
      });
      expect(copied).toBe(expected);
      expect(extractComponents(copied)).toEqual({
        service: 'APP',
        name: 'Q-Blog',
        path,
        identifier,
      });
    }
  );

  it('escapes the name the same way with a page or an identifier after it', () => {
    expect(
      buildQortalResourceLink({
        service: 'APP',
        name: 'Publisher (QORT)',
        path: '/post/1',
      })
    ).toBe('qortal://APP/Publisher%20%28QORT%29/post/1');
    expect(
      buildQortalResourceLink({
        service: 'WEBSITE',
        name: 'Publisher v2.',
        identifier: 'v2.',
      })
    ).toBe('qortal://WEBSITE/Publisher%20v2%2E?identifier=v2%2E');
    expect(
      buildQortalResourceLink({ service: 'WEBSITE', name: 'Notes v2.0' })
    ).toBe('qortal://WEBSITE/Notes%20v2.0');
  });
});
