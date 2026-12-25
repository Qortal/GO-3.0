import { describe, expect, it } from 'vitest';

type Core = { dm_alerts: Record<string, string> };

const CORE = import.meta.glob('./locales/*/core.json', {
  eager: true,
  import: 'default',
}) as Record<string, Core>;

const placeholders = (text: string) => text.match(/{{\w+}}/g) ?? [];

describe('direct message alert texts', () => {
  it('are translated in every language', () => {
    const english = CORE['./locales/en/core.json'].dm_alerts;
    expect(Object.keys(english)).toHaveLength(5);
    expect(Object.keys(CORE)).toHaveLength(12);
    for (const [path, core] of Object.entries(CORE)) {
      expect(Object.keys(core.dm_alerts), path).toEqual(Object.keys(english));
      for (const [key, text] of Object.entries(core.dm_alerts)) {
        expect(placeholders(text), `${path} ${key}`).toEqual(
          placeholders(english[key])
        );
        if (!path.includes('/en/')) {
          expect(text, `${path} ${key}`).not.toBe(english[key]);
        }
      }
    }
  });
});
