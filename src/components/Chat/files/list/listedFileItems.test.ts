import { describe, expect, it } from 'vitest';
import { type ReticulumChatFilesEntry } from '../../../../../electron/src/reticulum-chat-files';
import { linksOf } from './chatLinks';
import {
  countKinds,
  findListed,
  listedItemsOf,
  listedRows,
  tilesInRow,
  newestFirst,
  sendersOf,
} from './listedFileItems';

const resource = (fileName: string, mimeType: string) => ({
  fileHash: `hash-${fileName}`,
  fileName,
  mimeType,
  reticulumResource: true,
  sizeBytes: 1000,
});

const entry = (
  eventId: string,
  content: Partial<ReticulumChatFilesEntry>
): ReticulumChatFilesEntry => ({
  adminsOnly: false,
  attachments: [],
  authorAddress: 'Q-maple',
  channelId: 'general',
  eventId,
  expiresAt: null,
  images: [],
  text: null,
  timestamp: new Date(2026, 11, 20, 12).getTime(),
  ...content,
});

const GROUP = { groupId: 7, type: 'group' } as const;
const items = (...entries: ReticulumChatFilesEntry[]) =>
  entries.flatMap((each) => listedItemsOf(each, GROUP, 'Q-me'));

describe('the links of a message', () => {
  const urls = (text: unknown) => linksOf(text).map(({ url }) => url);

  it('are read as the chat shows them, each once', () => {
    expect(
      urls(
        '<p>See https://example.org/a, www.example.net. and <strong>https://example.org/a</strong></p><p>(qortal://APP/Opened-App/page/1)</p>'
      )
    ).toEqual([
      'https://example.org/a',
      'https://www.example.net/',
      'qortal://APP/Opened-App/page/1',
    ]);
  });

  it('say where they lead, whatever is written for them', () => {
    expect(
      linksOf('<p><a href="https://www.example.org/x%20y?z=1">the plan</a></p>')
    ).toEqual([
      {
        kind: 'web',
        path: '/x y?z=1',
        place: 'example.org',
        text: 'the plan',
        url: 'https://www.example.org/x%20y?z=1',
      },
    ]);
    expect(
      linksOf('<a href="https://example.org/">https://example.net</a>')[0]
    ).toMatchObject({ place: 'example.org', text: '' });
    expect(linksOf('qortal://APP/Some%20App/post/1')[0]).toMatchObject({
      kind: 'app',
      path: 'post/1',
      place: 'Some App',
    });
  });

  it('are nothing that only looks like one, and nothing in code', () => {
    expect(
      urls(
        '<pre><code>https://example.org/code</code></pre><p>http:// qortal:// qortal://use-embed/IMAGE?name=x <a href="javascript:alert(1)">no</a></p>'
      )
    ).toEqual([]);
    expect(urls(null)).toEqual([]);
  });

  it('keep a bracket that belongs to them', () => {
    expect(urls('https://example.org/Tea_(drink)')).toEqual([
      'https://example.org/Tea_(drink)',
    ]);
  });
});

describe('the list', () => {
  it('sorts everything a message brings by its kind', () => {
    const listed = items(
      entry('one', {
        attachments: [
          resource('walk.mp4', 'video/mp4'),
          resource('song.mp3', 'audio/mpeg'),
          resource('plan.pdf', 'application/pdf'),
          resource('scan.png', 'image/png'),
          resource('cat.gif', 'image/gif'),
        ],
        images: [
          resource('picture.webp', 'image/webp'),
          // Hub makes a GIF smaller before it goes.
          {
            ...resource('moving.webp', 'image/webp'),
            metadata: { originalMimeType: 'image/gif' },
          },
        ],
        text: 'https://example.org',
      })
    );
    expect(listed.map(({ kind }) => kind)).toEqual([
      'media',
      'gifs',
      'media',
      'sound',
      'files',
      'media',
      'gifs',
      'links',
    ]);
    expect(countKinds(listed)).toEqual({
      files: 1,
      gifs: 2,
      links: 1,
      media: 3,
      sound: 1,
    });
    expect(new Set(listed.map(({ key }) => key)).size).toBe(listed.length);
  });

  it('gives no name to a picture whose name says nothing', () => {
    const listed = items(
      entry('one', {
        attachments: [resource('picture.pdf', 'application/pdf')],
        images: [
          resource('picture.webp', 'image/webp'),
          resource('Rex.webp', 'image/webp'),
        ],
      })
    );
    const names = listed.map((item) => item.type === 'file' && item.file);
    expect(names.map((file) => file && file.fileName)).toEqual([
      '',
      'Rex.webp',
      'picture.pdf',
    ]);
  });

  it('knows where each file belongs, so that it can be fetched', () => {
    const [ofGroup] = items(
      entry('one', { attachments: [resource('plan.pdf', 'application/pdf')] })
    );
    expect(ofGroup.type === 'file' && ofGroup.file).toMatchObject({
      eventId: 'one',
      scope: { groupId: 7, type: 'group' },
    });
    const place = {
      myAddress: 'Q-me',
      peerAddress: 'Q-maple',
      type: 'direct',
    } as const;
    for (const authorAddress of ['Q-me', 'Q-maple']) {
      const [ofDirect] = listedItemsOf(
        entry('two', {
          attachments: [resource('plan.pdf', 'application/pdf')],
          authorAddress,
        }),
        place,
        'Q-me'
      );
      expect(ofDirect.type === 'file' && ofDirect.file.scope).toEqual({
        ...place,
      });
    }
  });

  it('finds by name, by link and by who sent it, and only of one person', () => {
    const listed = items(
      entry('one', { attachments: [resource('Plan B.pdf', 'text/plain')] }),
      entry('two', {
        attachments: [resource('plan c.pdf', 'text/plain')],
        authorAddress: 'Q-otter',
      }),
      entry('three', { text: 'https://example.org/plan' })
    );
    const names: Record<string, string> = {
      'Q-maple': 'Maple',
      'Q-otter': 'Otter',
    };
    const find = (query: string, person: string | null = null) =>
      findListed(listed, {
        nameOf: (address) => names[address],
        person,
        query,
      }).map(({ eventId }) => eventId);
    expect(find('')).toEqual(['one', 'two', 'three']);
    expect(find('  PLAN ')).toEqual(['one', 'two', 'three']);
    expect(find('plan pdf')).toEqual(['one', 'two']);
    expect(find('otter')).toEqual(['two']);
    expect(find('example.org')).toEqual(['three']);
    expect(find('', 'Q-otter')).toEqual(['two']);
    expect(find('b', 'Q-otter')).toEqual([]);
    expect(sendersOf(listed)).toEqual([
      { address: 'Q-maple', count: 2 },
      { address: 'Q-otter', count: 1 },
    ]);
  });

  it('puts the newest first, under months, some side by side', () => {
    const at = (month: number, day: number) =>
      new Date(2026, month, day, 12).getTime();
    const listed = newestFirst(
      items(
        entry('november', { text: 'www.example.org', timestamp: at(10, 30) }),
        ...[1, 2, 3, 4].map((day) =>
          entry(`december-${day}`, {
            text: 'www.example.org',
            timestamp: at(11, day),
          })
        ),
        entry('last-year', {
          text: 'www.example.org',
          timestamp: new Date(2025, 10, 30).getTime(),
        })
      )
    );
    const shape = listedRows(listed, 3).map((row) =>
      row.type === 'month'
        ? row.key
        : row.items.map(({ eventId }) => eventId).join(' ')
    );
    expect(shape).toEqual([
      'month-2026-11',
      'december-4 december-3 december-2',
      'december-1',
      'month-2026-10',
      'november',
      'month-2025-10',
      'last-year',
    ]);
  });

  it('keep their rows when a new one comes, so that they aren’t drawn anew', () => {
    const at = (day: number) => ({
      eventId: `d-${day}`,
      key: `d-${day}`,
      sentAt: new Date(2026, 11, day).getTime(),
    });
    const keysOf = (days: number[], perRow: number) =>
      listedRows(days.map(at) as any, perRow).map(({ key }) => key);
    const before = keysOf([6, 5, 4, 3, 2, 1], 3);
    expect(before).toHaveLength(3);
    expect(keysOf([7, 6, 5, 4, 3, 2, 1], 3).slice(0, 3)).toEqual(before);
    // Nor are those of the months before: 0 and less are days of November.
    const november = (days: number[]) =>
      keysOf(days, 3).filter((key) => key.includes('2026-10'));
    expect(november([4, 3, 2, 1, 0, -1])).toEqual(november([3, 2, 1, 0, -1]));
    // One under the other each has its own.
    expect(keysOf([2, 1], 1).slice(1)).toEqual(['d-2', 'd-1']);
  });

  it('stand more in a row the wider the panel is', () => {
    expect([260, 280, 370, 430, 470, 560].map(tilesInRow)).toEqual([
      3, 3, 3, 4, 4, 5,
    ]);
    // Over the whole chat each is larger.
    expect(tilesInRow(1000)).toBe(8);
  });
});
