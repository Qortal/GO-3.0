import { describe, expect, it } from 'vitest';

// The Explorer took the old User lookup's place, and the strings only User
// lookup used went with it, in every language.

type Locale = Record<string, Record<string, Record<string, string>>>;

const AUTH = import.meta.glob('./locales/*/auth.json', {
  eager: true,
  import: 'default',
}) as Record<string, Locale>;
const CORE = import.meta.glob('./locales/*/core.json', {
  eager: true,
  import: 'default',
}) as Record<string, Locale>;

describe('the strings only the old User lookup used', () => {
  it('are gone from every language', () => {
    expect(Object.keys(AUTH)).toHaveLength(12);
    expect(Object.keys(CORE)).toHaveLength(12);
    for (const [path, auth] of Object.entries(AUTH)) {
      const errors = auth.message.error;
      expect(errors, path).not.toHaveProperty('address_not_existing');
      expect(errors, path).not.toHaveProperty('name_not_registered');
    }
    for (const [path, core] of Object.entries(CORE)) {
      const lookup = core.account_lookup;
      for (const key of [
        'empty_title',
        'error_lookup_failed',
        'payments_title',
        'section_minting_progress',
      ])
        expect(lookup, path).not.toHaveProperty(key);
    }
  });
});
