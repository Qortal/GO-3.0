import { describe, expect, it } from 'vitest';
import { albumRows, albumsOf } from './albums';
import { chatFileEntry, chatFileMessage } from './chatFileFixtures';

const TOGETHER = 'a1b2c3d4e5';
const together = { id: TOGETHER, place: 0 };

const picture = (letter: string, more: Record<string, any> = {}) => ({
  message: <any>chatFileMessage(letter, {
    images: [
      chatFileEntry(letter, { metadata: { together }, mimeType: 'image/webp' }),
    ],
    text: '<p></p>',
    ...more,
  }),
  reactions: null as object | null,
});
const video = (letter: string) => ({
  message: chatFileMessage(letter, {
    attachments: [
      chatFileEntry(letter, { metadata: { together }, mimeType: 'video/mp4' }),
    ],
  }),
});

const albums = (
  rows: Parameters<typeof albumsOf>[0],
  isAnswered?: Parameters<typeof albumsOf>[2]
) => Object.fromEntries(albumsOf(rows, 'Qme', isAnswered));

describe('albumsOf', () => {
  it('puts pictures and videos sent at once with the first of them', () => {
    expect(
      albums([picture('a', { text: '<p>look</p>' }), picture('b'), video('c')])
    ).toEqual({ 0: [1, 2] });
  });

  it('keeps them together when the first is a reply', () => {
    const reply = picture('a', { repliedTo: 'other' });
    expect(albums([reply, picture('b')])).toEqual({ 0: [1] });
    expect(albums([reply, picture('b', { repliedTo: 'other' })])).toEqual({
      0: [1],
    });
  });

  it('leaves others where they are, also between them', () => {
    expect(
      albums([
        picture('a'),
        { message: chatFileMessage('x', { text: '<p>nice</p>' }) },
        picture('b'),
      ])
    ).toEqual({ 0: [2] });
  });

  it.each([
    ['another sender', { sender: 'Qother' }],
    ['words of its own', { text: '<p>and this</p>' }],
    [
      'words of its own, as a document',
      {
        messageText: {
          content: [
            { content: [{ text: 'hi', type: 'text' }], type: 'paragraph' },
          ],
          type: 'doc',
        },
      },
    ],
    ['an edit', { isEdit: true }],
    ['a reply to something else', { repliedTo: 'other' }],
    ['the line before unread messages', { divide: true }],
    ['a failure', { status: 'failed-permanent' }],
    ['another time', { timestamp: 1_700_000_000_000 + 11 * 60_000 }],
    ['content that is not open yet', { reticulumPayloadPending: true }],
  ])('lets one with %s stand for itself', (_name, more) => {
    expect(albums([picture('a'), picture('b', more)])).toEqual({});
  });

  it('lets one with reactions or answers stand for itself', () => {
    const second = picture('b');
    second.reactions = { '👍': [{}] };
    expect(albums([picture('a'), second])).toEqual({});
    expect(
      albums(
        [picture('a'), picture('b')],
        (message) => message.signature === 'b'
      )
    ).toEqual({});
  });

  it('goes on after one that stands for itself', () => {
    expect(
      albums([
        picture('a'),
        picture('b', { text: '<p>this one</p>' }),
        picture('c'),
      ])
    ).toEqual({ 1: [2] });
  });

  it('holds ten at the most', () => {
    const rows = Array.from('abcdef0123456', (letter) => picture(letter));
    expect(albums(rows)).toEqual({
      0: [1, 2, 3, 4, 5, 6, 7, 8, 9],
      10: [11, 12],
    });
  });

  it('takes no message that has several files or an unusable field', () => {
    const [first, second] = [picture('a'), picture('b')];
    second.message.images.push(first.message.images[0]);
    expect(albums([first, second])).toEqual({});
    const odd = (id: unknown) =>
      ['a', 'b'].map((letter) => ({
        message: chatFileMessage(letter, {
          images: [
            chatFileEntry(letter, {
              metadata: { together: { id } },
              mimeType: 'image/webp',
            }),
          ],
        }),
      }));
    expect(albums(odd('x'))).toEqual({});
    expect(albums(odd({}))).toEqual({});
    expect(albums(odd(undefined))).toEqual({});
  });

  it('takes no files that are not shown as pictures or videos', () => {
    const rows = ['a', 'b'].map((letter) => ({
      message: chatFileMessage(letter, {
        attachments: [chatFileEntry(letter, { metadata: { together } })],
      }),
    }));
    expect(albums(rows)).toEqual({});
    // Neither a picture that was sent as a file, nor one still encrypted.
    const picturesWith = (more: object) =>
      ['a', 'b'].map((letter) => ({
        message: chatFileMessage(letter, {
          [('encrypted' in more ? 'images' : 'attachments') as string]: [
            chatFileEntry(letter, {
              metadata: { together },
              mimeType: 'image/webp',
              ...more,
            }),
          ],
        }),
      }));
    expect(albums(picturesWith({}))).toEqual({});
    expect(albums(picturesWith({ encrypted: true }))).toEqual({});
  });
});

describe('albumRows', () => {
  it('gives two or three to a row and never one alone but in front', () => {
    expect(albumRows([1.5, 1.5])).toEqual([2]);
    expect(albumRows([1.5, 1.5, 1.5])).toEqual([1, 2]);
    expect(albumRows([0.7, 0.7, 0.7])).toEqual([3]);
    for (let count = 2; count <= 10; count += 1) {
      const rows = albumRows(Array(count).fill(1.5));
      expect(rows.reduce((sum, row) => sum + row, 0)).toBe(count);
      expect(rows.slice(1).every((row) => row > 1)).toBe(true);
    }
  });
});
