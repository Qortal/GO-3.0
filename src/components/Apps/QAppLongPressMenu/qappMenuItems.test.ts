import { describe, expect, it, vi } from 'vitest';

// src/test/setup.ts stubs asmcrypto out; address checks need the real SHA-256.
vi.mock('asmcrypto.js/asmcrypto.all.js', async (importOriginal) =>
  importOriginal()
);
import publicKeyToAddressUntyped from '../../../utils/generateWallet/publicKeyToAddress';
import type { QappPressReport } from './qappPressFrame';
import {
  appFromFrameUrl,
  browserLink,
  cleanLabel,
  copyableLink,
  frameFileName,
  copyableText,
  hubLink,
  isLinkedFile,
  lookUpFor,
  lookUpName,
  m4aFileName,
  menuItemsFor,
  openableLink,
  pictureEmbedLink,
  readPressReport,
  savableUrl,
  saveFileName,
  targetUrl,
  type QAppMenuEntry,
  type QAppPressApp,
} from './qappMenuItems';

// eslint-disable-next-line @typescript-eslint/no-explicit-any
const publicKeyToAddress = publicKeyToAddressUntyped as any;

const NODE = 'http://127.0.0.1:12391';
const NOW = new Date(2026, 10, 20, 15, 49, 7);
const APP: QAppPressApp = {
  nodeOrigin: NODE,
  appName: 'Opened-App',
  service: 'APP',
};
const ADDRESS = String(
  publicKeyToAddress(Uint8Array.from({ length: 32 }, (_, i) => i * 7))
);

const report = (parts: Partial<QappPressReport> = {}): QappPressReport => ({
  x: 10,
  y: 20,
  link: null,
  download: null,
  picture: null,
  video: null,
  audio: null,
  name: null,
  selection: '',
  ...parts,
});

const actions = (groups: QAppMenuEntry[][]) =>
  groups.map((group) => group.map((entry) => entry.action));

describe('what the menu may save and copy', () => {
  it("saves blob:, data: and the app's own node's files only", () => {
    expect(savableUrl(`${NODE}/arbitrary/IMAGE/Publisher/pic-1`, NODE)).toBe(
      true
    );
    expect(savableUrl(`blob:${NODE}/0f8a`, NODE)).toBe(true);
    expect(savableUrl('data:image/png;base64,AAAA', NODE)).toBe(true);
    for (const url of [
      'blob:http://127.0.0.1:9999/0f8a',
      'http://127.0.0.1:9999/pic.png',
      'https://example.org/pic.png',
      'data:text/html,<p>x</p>',
      'javascript:alert(1)',
      'file:///etc/hosts',
      'content://media/external/images/1',
      'not a url',
      undefined,
    ]) {
      expect(savableUrl(url, NODE)).toBe(false);
    }
  });

  it("offers to save a link's file, not a page of the app", () => {
    expect(isLinkedFile(`${NODE}/arbitrary/FILE/Publisher/doc-1`, NODE)).toBe(
      true
    );
    expect(isLinkedFile(`blob:${NODE}/0f8a`, NODE)).toBe(true);
    expect(isLinkedFile(`${NODE}/render/APP/Opened-App/page`, NODE)).toBe(
      false
    );
    expect(isLinkedFile('https://example.org/file.zip', NODE)).toBe(false);
  });

  it('copies links into apps as qortal:// links, others as they are', () => {
    expect(
      copyableLink(`${NODE}/render/APP/Opened-App/video/1?t=3#top`, NODE)
    ).toBe('qortal://APP/Opened-App/video/1?t=3#top');
    expect(copyableLink(`${NODE}/render/WEBSITE/Publisher%20Site`, NODE)).toBe(
      'qortal://WEBSITE/Publisher%20Site'
    );
    // A private app's preview: its address carries the secret that opens it.
    expect(copyableLink(`${NODE}/render/hash/abc`, NODE)).toBeNull();
    expect(copyableLink('https://example.org/a', NODE)).toBe(
      'https://example.org/a'
    );
    expect(copyableLink('qortal://APP/Opened-App', NODE)).toBe(
      'qortal://APP/Opened-App'
    );
    for (const link of [
      'javascript:alert(1)',
      'data:text/plain,hi',
      `blob:${NODE}/0f8a`,
      'file:///etc/hosts',
      'https://example.org/a\u202eb',
      '',
    ]) {
      expect(copyableLink(link, NODE)).toBeNull();
    }
  });

  // A link in a page is read against the page's address, which carries the
  // parameters GO adds to it (AppViewer, GoWidgetFrame): "#/threads" on a
  // site GO shows becomes <node>/render/…/?theme=dark&lang=en&identifier=#/threads.
  const page = (rest: string, goQuery = 'theme=dark&lang=en&identifier=') => {
    const at = rest.indexOf('#');
    const before = at === -1 ? rest : rest.slice(0, at);
    const fragment = at === -1 ? '' : rest.slice(at);
    const join = before.includes('?') ? '&' : '?';
    return `${NODE}/render/${before}${join}${goQuery}${fragment}`;
  };

  it.each([
    [
      'a hash route',
      page('WEBSITE/Powered-By-Qortal/#/threads'),
      'qortal://WEBSITE/Powered-By-Qortal/#/threads',
    ],
    [
      'a page of the site',
      page('APP/Q-Blog/post/1'),
      'qortal://APP/Q-Blog/post/1',
    ],
    [
      "the page's own query, as it was written",
      page('APP/Q-Blog/search?q=a%20b&tag=x+y'),
      'qortal://APP/Q-Blog/search?q=a%20b&tag=x+y',
    ],
    [
      "the page's own query and fragment",
      page('APP/Q-Blog/page?q=1#top'),
      'qortal://APP/Q-Blog/page?q=1#top',
    ],
    [
      'a real identifier',
      page('WEBSITE/Site/#/threads', 'theme=light&lang=de&identifier=blog-2'),
      'qortal://WEBSITE/Site/?identifier=blog-2#/threads',
    ],
    [
      'a page loaded again by Refresh or a back step',
      page(
        'APP/Q-Blog/post/1#c2',
        'theme=dark&lang=en&identifier=&time=1766000000000&isManualNavigation=false'
      ),
      'qortal://APP/Q-Blog/post/1#c2',
    ],
    [
      "a widget's page",
      page(
        'APP/Widget-App',
        'theme=dark&lang=en&identifier=&goWidget=1&time=3'
      ),
      'qortal://APP/Widget-App',
    ],
    [
      "the page's own parameters named as GO's",
      page('APP/Q-Blog/x?theme=light&lang=de&time=90'),
      'qortal://APP/Q-Blog/x?theme=light&lang=de&time=90',
    ],
    [
      "the page's own parameters after GO's",
      page('APP/Q-Blog/x', 'theme=dark&lang=en&identifier=&page=2'),
      'qortal://APP/Q-Blog/x?page=2',
    ],
    [
      'a hash route whose own query has an identifier, kept in the route',
      page('APP/Q-Blog/#/post?identifier=abc'),
      'qortal://APP/Q-Blog/?#/post?identifier=abc',
    ],
    [
      'a hash route whose own query has an identifier, and a real one',
      page(
        'APP/Q-Blog/#/post?identifier=abc',
        'theme=dark&lang=en&identifier=v1'
      ),
      'qortal://APP/Q-Blog/?identifier=v1#/post?identifier=abc',
    ],
    [
      "a hash route's own query, whatever it holds",
      page('WEBSITE/Site/#/search?theme=x&identifier='),
      'qortal://WEBSITE/Site/#/search?theme=x&identifier=',
    ],
  ])("copies and opens %s without GO's parameters", (_, url, link) => {
    expect(copyableLink(url, NODE)).toBe(link);
    expect(openableLink(url, NODE)).toBe(link);
  });

  // A link's own query ("?lang=de") takes the place of the page's, GO's
  // parameters with it: what is left is the link's own.
  it.each([
    [`${NODE}/render/WEBSITE/Site/?lang=de`, 'qortal://WEBSITE/Site/?lang=de'],
    [
      `${NODE}/render/APP/Q-Tube/video/abc?time=90`,
      'qortal://APP/Q-Tube/video/abc?time=90',
    ],
    [
      `${NODE}/render/WEBSITE/Site/?theme=light&lang=de`,
      'qortal://WEBSITE/Site/?theme=light&lang=de',
    ],
  ])("keeps the link's own query in %s", (url, link) => {
    expect(copyableLink(url, NODE)).toBe(link);
    expect(openableLink(url, NODE)).toBe(link);
  });

  it('copies the text a press selected without what could hide in it', () => {
    expect(copyableText('  Publisher\u202e Name ')).toBe('Publisher  Name');
    expect(copyableText('   ')).toBeNull();
    expect(copyableText(42)).toBeNull();
  });
});

describe('file names', () => {
  const name = (url: string) =>
    saveFileName({ url, appName: 'Opened-App', now: NOW });

  it('names what has no name after the app and the time', () => {
    expect(name(`blob:${NODE}/0f8a`)).toBe('Opened-App 2026-11-20 15-49-07');
    expect(name('data:image/png;base64,AAAA')).toBe(
      'Opened-App 2026-11-20 15-49-07.png'
    );
  });

  it("uses a QDN file's download name, path, identifier or publisher", () => {
    expect(name(`${NODE}/arbitrary/IMAGE/Publisher/pic-1`)).toBe('pic-1');
    expect(name(`${NODE}/arbitrary/IMAGE/Publisher/default`)).toBe('Publisher');
    expect(name(`${NODE}/arbitrary/IMAGE/Publisher`)).toBe('Publisher');
    expect(
      name(`${NODE}/arbitrary/WEBSITE/Publisher/default/img/a%20b.webp`)
    ).toBe('a b.webp');
    expect(
      name(
        `${NODE}/arbitrary/FILE/Publisher/doc-1?attachment=true&attachmentFilename=notes.txt`
      )
    ).toBe('notes.txt');
  });

  it("uses a link's own download name first", () => {
    const linked = (suggested: string | null) =>
      saveFileName({
        url: `blob:${NODE}/0f8a`,
        appName: 'Opened-App',
        now: NOW,
        suggested,
      });
    expect(linked('invoice.pdf')).toBe('invoice.pdf');
    expect(linked('../../bills/invoice.pdf')).not.toMatch(/[/\\]/);
    expect(linked('  ')).toBe('Opened-App 2026-11-20 15-49-07');
    expect(linked(null)).toBe('Opened-App 2026-11-20 15-49-07');
  });

  it('never names a file with a folder in it', () => {
    expect(name(`${NODE}/arbitrary/FILE/Publisher/..%2F..%2Fx`)).not.toMatch(
      /[/\\]/
    );
  });
});

describe('links and names the menu hands on', () => {
  it('opens links into Q-Apps and websites, nothing else', () => {
    expect(openableLink(`${NODE}/render/APP/Opened-App/video/1`, NODE)).toBe(
      'qortal://APP/Opened-App/video/1'
    );
    expect(openableLink('qortal://WEBSITE/Publisher%20Site', NODE)).toBe(
      'qortal://WEBSITE/Publisher%20Site'
    );
    for (const link of [
      'qortal://use-group/action-join/groupid-1',
      'qortal://use-embed/IMAGE?name=Publisher&identifier=pic-1',
      'qortal://use-app-page/APP/Opened-App',
      'qortal://',
      'qortal:///APP/x',
      `${NODE}/arbitrary/FILE/Publisher/doc-1`,
      'https://example.org/a',
      'javascript:alert(1)',
      `qortal://APP/${'x'.repeat(5000)}`,
    ]) {
      expect(openableLink(link, NODE)).toBeNull();
    }
  });

  it("opens an app's page and a group's link with GO's own opener", () => {
    for (const link of [
      'qortal://use-app-page/APP/Opened-App',
      'qortal://use-group/action-join/groupid-7',
    ]) {
      expect(hubLink(link, NODE)).toBe(link);
    }
    for (const link of [
      'qortal://use-embed/IMAGE?name=Publisher&identifier=pic-1',
      'qortal://APP/Opened-App',
      'qortal://use-app-page/',
      'https://example.org/a',
    ]) {
      expect(hubLink(link, NODE)).toBeNull();
    }
  });

  it('opens web links to other sites in the browser, nothing hiding where they go', () => {
    expect(browserLink('https://example.org/a?b=1#c', NODE)).toBe(
      'https://example.org/a?b=1#c'
    );
    for (const link of [
      `${NODE}/arbitrary/FILE/Publisher/doc-1`,
      'https://user:secret@example.org/',
      'https://trusted.example@example.org/',
      'javascript:alert(1)',
      'intent://scan/#Intent;scheme=zxing;end',
      'qortal://APP/Opened-App',
    ]) {
      expect(browserLink(link, NODE)).toBeNull();
    }
  });

  it('copies a QDN picture as the link Q-Chat shows as the picture', () => {
    expect(
      pictureEmbedLink(`${NODE}/arbitrary/IMAGE/Publisher/pic-1`, NODE)
    ).toBe(
      'qortal://use-embed/IMAGE?name=Publisher&identifier=pic-1&service=IMAGE'
    );
    for (const url of [
      `${NODE}/arbitrary/IMAGE/Publisher`,
      `${NODE}/arbitrary/IMAGE/Publisher/default`,
      `${NODE}/arbitrary/VIDEO/Publisher/vid-1`,
      `${NODE}/arbitrary/IMAGE/Pub\u202eName/pic-1`,
      'http://127.0.0.1:9999/arbitrary/IMAGE/Publisher/pic-1',
      `blob:${NODE}/0f8a`,
    ]) {
      expect(pictureEmbedLink(url, NODE)).toBeNull();
    }
  });

  it('takes a name an app gives as it is, nothing that changes the lookup', () => {
    expect(lookUpName('Publisher Name')).toBe('Publisher Name');
    expect(lookUpName('Wow!')).toBe('Wow!');
    for (const value of [
      ' Publisher',
      'ab',
      'x'.repeat(41),
      'a/b',
      'name?x',
      'name#x',
      'name;x',
      '50%',
      'a\u202eb',
      'a\u200bb',
      'Publisher\u00a0Name',
      'two\nlines',
      'too  spaced',
      '...',
      42,
      null,
    ]) {
      expect(lookUpName(value)).toBeNull();
    }
  });

  it('looks up an address only when its check holds', () => {
    expect(isAddress(ADDRESS)).toBe(ADDRESS);
    const changed = `${ADDRESS.slice(0, 9)}${ADDRESS[9] === 'a' ? 'b' : 'a'}${ADDRESS.slice(10)}`;
    expect(isAddress(changed)).toBeNull();
    expect(
      lookUpFor(report({ name: { kind: 'name', value: 'Publisher' } }))
    ).toBe('Publisher');
    expect(lookUpFor(report())).toBeNull();
  });

  it('shows no text from a page that could turn the menu around', () => {
    expect(cleanLabel('Pub\u202eName')).toBe('Pub Name');
    expect(cleanLabel('x'.repeat(61))).toBe('');
    expect(cleanLabel(42)).toBe('');
  });
});

const isAddress = (value: string) =>
  lookUpFor(report({ name: { kind: 'address', value } }));

describe('readPressReport', () => {
  it('takes a report with every part checked', () => {
    expect(
      readPressReport({
        t: 'press',
        x: 3,
        y: 'no',
        link: 'qortal://APP/Opened-App',
        download: 'notes.txt',
        picture: { src: `${NODE}/arbitrary/IMAGE/P/p`, loaded: 'yes' },
        video: { src: 7 },
        audio: { src: `blob:${NODE}/1`, stream: true, error: false },
        name: { kind: 'other', value: 'Publisher' },
        selection: 'word',
        extra: 'ignored',
      })
    ).toEqual({
      x: 3,
      y: 0,
      link: 'qortal://APP/Opened-App',
      download: 'notes.txt',
      picture: { src: `${NODE}/arbitrary/IMAGE/P/p`, loaded: false },
      video: null,
      audio: { src: `blob:${NODE}/1`, stream: true, error: false },
      name: { kind: 'name', value: 'Publisher' },
      selection: 'word',
    });
  });

  it('refuses what is no press report, and leaves out what is too long', () => {
    expect(readPressReport(null)).toBeNull();
    expect(readPressReport('press')).toBeNull();
    expect(readPressReport({ t: 'end' })).toBeNull();
    const long = readPressReport({
      t: 'press',
      link: `https://example.org/${'x'.repeat(5000)}`,
      download: 'x'.repeat(1001),
      selection: 'x'.repeat(2001),
    });
    expect(long?.link).toBeNull();
    expect(long?.download).toBeNull();
    expect(long?.selection).toBe('');
  });
});

describe('menuItemsFor', () => {
  const abilities = { copyPictures: true, soundM4a: true };

  it('offers save and copy for a picture from the node', () => {
    const groups = menuItemsFor(
      report({
        picture: {
          src: `${NODE}/arbitrary/IMAGE/Publisher/pic-1`,
          loaded: true,
        },
      }),
      APP,
      abilities
    );
    expect(actions(groups)).toEqual([
      ['savePicture', 'copyPicture', 'copyPictureLink'],
    ]);
  });

  it("doesn't offer to copy a picture where Android's clipboard takes none", () => {
    const groups = menuItemsFor(
      report({ picture: { src: `blob:${NODE}/1`, loaded: true } }),
      APP,
      { copyPictures: false, soundM4a: true }
    );
    expect(actions(groups)).toEqual([['savePicture']]);
  });

  it('offers nothing for a picture from elsewhere', () => {
    const groups = menuItemsFor(
      report({ picture: { src: 'https://example.org/a.png', loaded: true } }),
      APP,
      abilities
    );
    expect(groups).toEqual([]);
  });

  it('shows a streamed video or sound as not savable, with the reason', () => {
    const video = menuItemsFor(
      report({
        video: {
          src: `blob:${NODE}/1`,
          stream: true,
          hasAudio: true,
          error: false,
          frame: true,
        },
      }),
      APP,
      abilities
    );
    expect(video).toEqual([
      [
        { action: 'saveVideo', disabled: true, reason: 'streamed' },
        { action: 'copyVideoFrame' },
        { action: 'saveVideoFrame' },
      ],
    ]);
    const sound = menuItemsFor(
      report({ audio: { src: '', stream: false, error: false } }),
      APP,
      abilities
    );
    expect(sound).toEqual([
      [{ action: 'saveSound', disabled: true, reason: 'streamed' }],
    ]);
  });

  it('offers to save a video and a sound from the node', () => {
    const src = `${NODE}/arbitrary/VIDEO/Publisher/vid-1`;
    expect(
      actions(
        menuItemsFor(
          report({
            video: {
              src,
              stream: false,
              hasAudio: true,
              error: false,
              frame: true,
            },
          }),
          APP,
          abilities
        )
      )
    ).toEqual([
      ['saveVideo', 'saveSoundM4a', 'copyVideoFrame', 'saveVideoFrame'],
    ]);
    expect(
      actions(
        menuItemsFor(
          report({ audio: { src, stream: false, error: false } }),
          APP,
          abilities
        )
      )
    ).toEqual([['saveSound']]);
  });

  it("offers a video's sound as M4A, unless the page knows it is silent", () => {
    const src = `${NODE}/arbitrary/VIDEO/Publisher/vid-1`;
    // A video that failed to load: no frame items to get in the way.
    const video = (hasAudio: boolean | null) =>
      report({
        video: { src, stream: false, hasAudio, error: true, frame: true },
      });
    expect(menuItemsFor(video(null), APP, abilities)).toEqual([
      [{ action: 'saveVideo' }, { action: 'saveSoundM4a', hint: 'm4a' }],
    ]);
    expect(actions(menuItemsFor(video(false), APP, abilities))).toEqual([
      ['saveVideo'],
    ]);
    expect(
      actions(
        menuItemsFor(video(true), APP, { copyPictures: true, soundM4a: false })
      )
    ).toEqual([['saveVideo']]);
    expect(targetUrl('saveSoundM4a', video(true))).toBe(src);
  });

  it("offers a video's frame once it shows one, copied where the clipboard takes pictures", () => {
    const video = (error: boolean, frame = true) =>
      report({
        video: {
          src: `blob:${NODE}/1`,
          stream: false,
          hasAudio: false,
          error,
          frame,
        },
      });
    expect(actions(menuItemsFor(video(false), APP, abilities))).toEqual([
      ['saveVideo', 'copyVideoFrame', 'saveVideoFrame'],
    ]);
    expect(
      actions(
        menuItemsFor(video(false), APP, {
          copyPictures: false,
          soundM4a: true,
        })
      )
    ).toEqual([['saveVideo', 'saveVideoFrame']]);
    expect(actions(menuItemsFor(video(true), APP, abilities))).toEqual([
      ['saveVideo'],
    ]);
    // Not loaded yet, or not drawn: no picture to copy.
    expect(actions(menuItemsFor(video(false, false), APP, abilities))).toEqual([
      ['saveVideo'],
    ]);
  });

  it("names a video's frame after the app and the time", () => {
    expect(frameFileName('Opened-App', NOW)).toBe(
      'Opened-App 2026-11-20 15-49-07.png'
    );
  });

  it("names a video's sound after the video", () => {
    expect(m4aFileName('clip.mp4')).toBe('clip.m4a');
    expect(m4aFileName('Talk.WEBM')).toBe('Talk.m4a');
    expect(m4aFileName('vid-1')).toBe('vid-1.m4a');
    expect(m4aFileName('Opened-App 2026-11-20 15-49-07')).toBe(
      'Opened-App 2026-11-20 15-49-07.m4a'
    );
    expect(m4aFileName('.mp4')).toBe('sound.m4a');
  });

  it('offers the link items a link allows, and opens each kind its way', () => {
    const items = (link: string) =>
      actions(menuItemsFor(report({ link }), APP, abilities));
    expect(items(`${NODE}/render/APP/Other-App`)).toEqual([
      ['openLink', 'copyLink'],
    ]);
    expect(items('qortal://use-group/action-join/groupid-7')).toEqual([
      ['openQortalLink', 'copyLink'],
    ]);
    expect(items('https://example.org/a')).toEqual([
      ['openWebLink', 'copyLink'],
    ]);
    expect(items(`${NODE}/arbitrary/FILE/Publisher/doc-1`)).toEqual([
      ['saveLinkedFile', 'copyLink'],
    ]);
    expect(items('javascript:alert(1)')).toEqual([]);
  });

  it('puts the name first, then the link, the picture and the text', () => {
    const groups = menuItemsFor(
      report({
        name: { kind: 'name', value: 'Publisher' },
        link: 'qortal://APP/Publisher',
        picture: { src: `blob:${NODE}/1`, loaded: true },
        selection: 'Publisher',
      }),
      APP,
      abilities
    );
    expect(actions(groups)).toEqual([
      ['lookUp'],
      ['openLink', 'copyLink'],
      ['savePicture', 'copyPicture'],
      ['copy'],
    ]);
    expect(groups[0][0].label).toBe('Publisher');
  });

  it('acts on the address of the item chosen', () => {
    const pressed = report({
      link: `${NODE}/arbitrary/FILE/P/doc`,
      picture: { src: `blob:${NODE}/pic`, loaded: true },
      video: {
        src: `blob:${NODE}/vid`,
        stream: false,
        hasAudio: true,
        error: false,
        frame: true,
      },
      audio: { src: `blob:${NODE}/aud`, stream: false, error: false },
    });
    expect(targetUrl('saveLinkedFile', pressed)).toBe(
      `${NODE}/arbitrary/FILE/P/doc`
    );
    expect(targetUrl('copyPicture', pressed)).toBe(`blob:${NODE}/pic`);
    expect(targetUrl('saveVideo', pressed)).toBe(`blob:${NODE}/vid`);
    expect(targetUrl('saveSound', pressed)).toBe(`blob:${NODE}/aud`);
    expect(targetUrl('copy', pressed)).toBe('');
  });
});

describe('appFromFrameUrl', () => {
  it('reads the app a frame shows from its address on the node', () => {
    expect(
      appFromFrameUrl(`${NODE}/render/APP/Opened%20App/page?theme=dark`)
    ).toEqual({ nodeOrigin: NODE, appName: 'Opened App', service: 'APP' });
    expect(appFromFrameUrl(`${NODE}/render/hash/abc?secret=1`)).toEqual({
      nodeOrigin: NODE,
      appName: '',
      service: '',
    });
    expect(appFromFrameUrl('about:blank')).toBeNull();
    expect(appFromFrameUrl('not a url')).toBeNull();
  });
});
