import { describe, expect, it } from 'vitest';

// Selling QORT on a public node is refused in the user's own language, and
// the questions about the trade proxy, which GO no longer uses, are gone.

type Locale = {
  message: { error: Record<string, string> };
  permission: Record<string, string>;
};

const QUESTION = import.meta.glob('./locales/*/question.json', {
  eager: true,
  import: 'default',
}) as Record<string, Locale>;
const EN = QUESTION['./locales/en/question.json'];

describe('the strings for trading on a public node', () => {
  it('name the node that refuses a sale, in every language', () => {
    expect(Object.keys(QUESTION)).toHaveLength(12);
    for (const [path, { message }] of Object.entries(QUESTION)) {
      const text = message.error.sell_order_public_node;
      expect(text, path).toContain('{{host}}');
      if (path !== './locales/en/question.json')
        expect(text, path).not.toBe(EN.message.error.sell_order_public_node);
    }
  });

  it('no longer ask to send a key to the trade proxy', () => {
    for (const [path, { permission }] of Object.entries(QUESTION)) {
      expect(permission, path).not.toHaveProperty('foreign_key_proxy_confirm');
      expect(permission, path).not.toHaveProperty('foreign_key_proxy_warning');
    }
  });
});
