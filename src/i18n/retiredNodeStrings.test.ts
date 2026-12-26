import { describe, expect, it } from 'vitest';

type Core = Record<string, Record<string, string>>;

const CORE = import.meta.glob('./locales/*/core.json', {
  eager: true,
  import: 'default',
}) as Record<string, Core>;

describe('the texts about an address that is no longer a Qortal node', () => {
  it('are in every language, with the address in the note', () => {
    expect(Object.keys(CORE)).toHaveLength(12);
    const english = CORE['./locales/en/core.json'].retired_node;
    for (const [path, core] of Object.entries(CORE)) {
      const texts = core.retired_node;
      expect(texts?.moved, path).toContain('{{host}}');
      expect(texts?.refused?.trim(), path).toBeTruthy();
      if (path.includes('/en/')) continue;
      expect(texts.moved, path).not.toBe(english.moved);
      expect(texts.refused, path).not.toBe(english.refused);
    }
  });
});
