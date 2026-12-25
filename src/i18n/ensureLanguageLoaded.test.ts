import { expect, it } from 'vitest';
import i18n, { ensureLanguageLoaded } from './i18n';

it('waits for a language that is already loading', async () => {
  void ensureLanguageLoaded('fi');
  expect(i18n.hasResourceBundle('fi', 'core')).toBe(false);

  await ensureLanguageLoaded('fi');
  expect(i18n.hasResourceBundle('fi', 'core')).toBe(true);
});
