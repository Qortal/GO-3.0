import { describe, expect, it, vi } from 'vitest';
import {
  QDN_DESCRIPTION_MAX_BYTES,
  QDN_TITLE_MAX_BYTES,
  fitEdit,
  limitQdnDescription,
  limitQdnTag,
  limitQdnTitle,
  truncateUtf16Length,
  truncateUtf8Bytes,
  utf8ByteLength,
} from './qdnMetadataLimits';

const bytes = (value: string) => new TextEncoder().encode(value).length;

describe('utf8ByteLength', () => {
  it('counts like TextEncoder', () => {
    for (const value of ['', 'Qortal', 'Привет', '日本語', 'ü', 'a😀b', '🇵🇱']) {
      expect(utf8ByteLength(value)).toBe(bytes(value));
    }
  });
});

describe('truncateUtf8Bytes', () => {
  it('leaves text that fits alone', () => {
    expect(truncateUtf8Bytes('Q-Minter Guide', 80)).toBe('Q-Minter Guide');
    expect(truncateUtf8Bytes('', 80)).toBe('');
  });

  it('cuts by bytes, not characters', () => {
    const cyrillic = 'Ж'.repeat(80);
    expect(truncateUtf8Bytes(cyrillic, 80)).toBe('Ж'.repeat(40));

    const cjk = '漢'.repeat(80);
    expect(truncateUtf8Bytes(cjk, 80)).toBe('漢'.repeat(26));
  });

  it('never breaks a character in half', () => {
    // 79 ASCII bytes + a 2-byte letter: the letter doesn't fit and goes.
    expect(truncateUtf8Bytes(`${'a'.repeat(79)}Ж`, 80)).toBe('a'.repeat(79));
    // An emoji is 4 bytes and 2 UTF-16 units: kept whole or not at all.
    expect(truncateUtf8Bytes(`${'a'.repeat(77)}😀`, 80)).toBe('a'.repeat(77));
    expect(truncateUtf8Bytes(`${'a'.repeat(76)}😀`, 80)).toBe(
      `${'a'.repeat(76)}😀`
    );
  });

  it('always fits the limit', () => {
    for (const value of [
      'Ж'.repeat(200),
      '日本'.repeat(99),
      '😀x'.repeat(60),
    ]) {
      expect(bytes(truncateUtf8Bytes(value, 240))).toBeLessThanOrEqual(240);
    }
  });
});

describe('truncateUtf16Length', () => {
  it('keeps tags of up to 20 units as they are', () => {
    expect(truncateUtf16Length('Node Management', 20)).toBe('Node Management');
    expect(truncateUtf16Length('x'.repeat(20), 20)).toBe('x'.repeat(20));
  });

  it('cuts longer ones without splitting an emoji', () => {
    expect(truncateUtf16Length('x'.repeat(25), 20)).toBe('x'.repeat(20));
    expect(truncateUtf16Length(`${'x'.repeat(19)}😀`, 20)).toBe('x'.repeat(19));
  });

  it('drops a half emoji left by an earlier cut', () => {
    expect(truncateUtf16Length('ab\ud83d', 20)).toBe('ab');
  });
});

describe('the QDN limits', () => {
  it('match what Core keeps', () => {
    expect(bytes(limitQdnTitle('Ж'.repeat(100)))).toBe(QDN_TITLE_MAX_BYTES);
    expect(bytes(limitQdnDescription('Ж'.repeat(200)))).toBe(
      QDN_DESCRIPTION_MAX_BYTES
    );
    expect(limitQdnTag('a'.repeat(30))).toHaveLength(20);
  });
});

describe('characters made of several code points', () => {
  it('are kept whole or dropped whole, never cut in half', () => {
    // A flag is 2 code points, 4 UTF-16 units.
    expect(limitQdnTag(`${'x'.repeat(17)}🇵🇱`)).toBe('x'.repeat(17));
    expect(limitQdnTag(`${'x'.repeat(16)}🇵🇱`)).toBe(`${'x'.repeat(16)}🇵🇱`);
    expect(limitQdnDescription(`${'a'.repeat(236)}🇵🇱`)).toBe('a'.repeat(236));
    // A thumb with its skin tone, 8 bytes.
    expect(limitQdnTitle(`${'a'.repeat(76)}👍🏽`)).toBe('a'.repeat(76));
    expect(limitQdnTitle(`${'a'.repeat(72)}👍🏽`)).toBe(`${'a'.repeat(72)}👍🏽`);
    // A family joined by zero-width joiners, 18 bytes.
    expect(limitQdnTitle(`${'a'.repeat(66)}👨‍👩‍👧`)).toBe('a'.repeat(66));
    // A heart with its emoji form selector, and an e with a combining accent.
    expect(limitQdnTitle(`${'a'.repeat(77)}❤️`)).toBe('a'.repeat(77));
    expect(limitQdnTitle(`${'a'.repeat(78)}e\u0301`)).toBe('a'.repeat(78));
  });

  it('fall back to whole code points without Intl.Segmenter', async () => {
    vi.resetModules();
    vi.stubGlobal(
      'Intl',
      Object.create(Intl, { Segmenter: { value: undefined } })
    );
    try {
      const limits = await import('./qdnMetadataLimits');
      expect(limits.limitQdnTitle('Ж'.repeat(80))).toBe('Ж'.repeat(40));
      expect(limits.limitQdnTitle(`${'a'.repeat(77)}😀`)).toBe('a'.repeat(77));
      expect(limits.limitQdnTag(`${'x'.repeat(19)}😀`)).toBe('x'.repeat(19));
      expect(limits.limitQdnTag('ab\ud83d')).toBe('ab');
    } finally {
      vi.unstubAllGlobals();
      vi.resetModules();
    }
  });
});

describe('fitEdit', () => {
  it('leaves an edit that fits alone', () => {
    expect(fitEdit('abc', 'abXc', limitQdnTitle)).toEqual({
      text: 'abXc',
      caret: null,
    });
  });

  it('cuts what was typed or pasted, never the text already there', () => {
    const full = `${'Ж'.repeat(39)}Я`;
    expect(fitEdit(full, `Hi ${full}`, limitQdnTitle)).toEqual({
      text: full,
      caret: 0,
    });
    expect(
      fitEdit(
        'Ж'.repeat(30),
        `${'Ж'.repeat(10)}${'Ё'.repeat(12)}${'Ж'.repeat(20)}`,
        limitQdnTitle
      )
    ).toEqual({
      text: `${'Ж'.repeat(10)}${'Ё'.repeat(10)}${'Ж'.repeat(20)}`,
      caret: 20,
    });
  });

  it('cuts at the end when the text goes there', () => {
    expect(fitEdit('Ж'.repeat(40), 'Ж'.repeat(41), limitQdnTitle)).toEqual({
      text: 'Ж'.repeat(40),
      caret: 40,
    });
    expect(fitEdit('', 'Ж'.repeat(80), limitQdnTitle)).toEqual({
      text: 'Ж'.repeat(40),
      caret: 40,
    });
  });

  it('replaces a selection with as much of the new text as fits', () => {
    // Letters 11-20 of a full title selected, 12 letters typed over them.
    expect(
      fitEdit(
        'Ж'.repeat(40),
        `${'Ж'.repeat(10)}${'Ё'.repeat(12)}${'Ж'.repeat(20)}`,
        limitQdnTitle
      )
    ).toEqual({
      text: `${'Ж'.repeat(10)}${'Ё'.repeat(10)}${'Ж'.repeat(20)}`,
      caret: 20,
    });
  });

  it('never splits a character where the edit starts', () => {
    // 😀 and 😁 share their first UTF-16 unit.
    expect(
      fitEdit(`${'a'.repeat(76)}😀`, `${'a'.repeat(76)}😁x`, limitQdnTitle)
    ).toEqual({ text: `${'a'.repeat(76)}😁`, caret: 78 });
    // 🇵🇱 and 🇵🇸 share their first code point.
    expect(
      fitEdit(`${'x'.repeat(16)}🇵🇱`, `${'x'.repeat(16)}🇵🇸y`, limitQdnTag)
    ).toEqual({ text: `${'x'.repeat(16)}🇵🇸`, caret: 20 });
  });

  it('works the same for a tag, by UTF-16 units', () => {
    expect(fitEdit('x'.repeat(18), `ab${'x'.repeat(18)}`, limitQdnTag)).toEqual(
      { text: `ab${'x'.repeat(18)}`, caret: null }
    );
    expect(
      fitEdit('x'.repeat(18), `abc${'x'.repeat(18)}`, limitQdnTag)
    ).toEqual({ text: `ab${'x'.repeat(18)}`, caret: 2 });
  });
});
