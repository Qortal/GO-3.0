import { describe, expect, it } from 'vitest';
import {
  buildTorqSearchDescription,
  cutAtWord,
  topSearchWords,
  torqSearchPlainText,
} from './torqSearchText';

const bytes = (value: string) => new TextEncoder().encode(value).length;

describe('buildTorqSearchDescription', () => {
  it('puts a short post after the keywords on its own line', () => {
    expect(buildTorqSearchDescription('~#qortal~', 'Hello Torq')).toBe(
      '~#qortal~\nHello Torq'
    );
    expect(buildTorqSearchDescription('', 'Hello Torq')).toBe('Hello Torq');
  });

  it('keeps the keywords alone when the post has no words', () => {
    expect(buildTorqSearchDescription('~#a~', '   ')).toBe('~#a~');
    expect(
      buildTorqSearchDescription('~#a~', 'https://example.com/x qortal://APP/Q')
    ).toBe('~#a~');
  });

  it('drops links and the keyword mark, and unwraps @{names}', () => {
    expect(
      torqSearchPlainText(
        'See https://x.io/a?b=1 and qortal://APP/Torq ~tag~ @{Jane Doe}\n ok'
      )
    ).toBe('See and tag @Jane Doe ok');
  });

  it('summarises a long post: marker, top words, excerpt cut at a word', () => {
    const text = `${'Bicycle repair workshop tonight. '.repeat(3)}${'We fix brakes, chains and gears for everyone in the village square near the old bakery. '.repeat(4)}`;
    const description = buildTorqSearchDescription('~#bikes~', text);
    expect(bytes(description)).toBeLessThanOrEqual(240);
    const [head, excerpt] = description.split('\n');
    expect(head.startsWith('~#bikes~,~+~,~k:')).toBe(true);
    expect(head.endsWith('~')).toBe(true);
    expect(text.startsWith(excerpt)).toBe(true);
    // The excerpt ends on a whole word.
    expect(text.charAt(excerpt.length)).toMatch(/\s/);
    // Words already in the excerpt are not repeated as keywords.
    expect(head).not.toContain('bicycle');
  });

  it('never cuts a character in half, with emoji and CJK', () => {
    const text = '日本語の文章とテキスト😀'.repeat(30);
    const description = buildTorqSearchDescription('', text);
    expect(bytes(description)).toBeLessThanOrEqual(240);
    expect(description).not.toContain('�');
    // No lone surrogate: every emoji kept is whole.
    for (const char of description) {
      expect(char.length === 1 && /[\uD800-\uDFFF]/.test(char)).toBe(false);
    }
  });

  it('gives up when the keywords leave too little room', () => {
    const keywords = `~${'x'.repeat(220)}~`;
    expect(buildTorqSearchDescription(keywords, 'some words here')).toBe(
      keywords
    );
  });
});

describe('topSearchWords', () => {
  it('keeps 4-digit numbers, drops shorter numbers and stopwords', () => {
    const words = topSearchWords('the 2026 summit had 300 guests', '', 100);
    expect(words.split(' ')).toEqual(
      expect.arrayContaining(['2026', 'summit', 'guests'])
    );
    expect(words).not.toContain('300');
    expect(words.split(' ')).not.toContain('the');
    expect(words.split(' ')).not.toContain('had');
  });

  it('takes two-character CJK words and leaves out what is excluded', () => {
    const words = topSearchWords('東京 東京 大阪 rain', 'rain', 100);
    expect(words.split(' ')[0]).toBe('東京');
    expect(words).toContain('大阪');
    expect(words).not.toContain('rain');
  });

  it('orders by count, then length, and fits the byte budget', () => {
    expect(topSearchWords('apple banana banana cherry', '', 100)).toBe(
      'banana cherry apple'
    );
    expect(topSearchWords('apple banana banana cherry', '', 6)).toBe('banana');
  });

  it('drops a word contained in a longer one', () => {
    expect(topSearchWords('cat catalog', '', 100)).toBe('catalog');
  });
});

describe('cutAtWord', () => {
  it('returns the text whole when it fits', () => {
    expect(cutAtWord('short text', 100)).toBe('short text');
  });

  it('drops a short cut-off last word', () => {
    expect(cutAtWord('hello wonderful world', 15)).toBe('hello');
  });
});
