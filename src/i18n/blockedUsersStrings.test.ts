import { describe, expect, it } from 'vitest';

// Blocking works on any node since the list is kept on the phone: the strings
// that said otherwise are gone, and the new ones are there in every language.

type Locale = Record<string, Record<string, Record<string, string>>>;

const locales = import.meta.glob('./locales/*/{auth,core,group}.json', {
  eager: true,
  import: 'default',
}) as Record<string, Locale>;
const files = (namespace: string) =>
  Object.entries(locales).filter(([path]) =>
    path.endsWith(`${namespace}.json`)
  );

describe('the strings about blocking', () => {
  it('say in every language that the list is kept on the phone', () => {
    expect(files('group')).toHaveLength(12);
    const descriptions = new Set<unknown>();
    for (const [path, group] of files('group')) {
      const dashboard = group.dashboard as unknown as Record<string, string>;
      for (const key of ['blocked_on_phone_title', 'block_someone'])
        expect(dashboard[key], `${path} ${key}`).toBeTruthy();
      expect(dashboard.blocked_own_node_title, path).toBeTruthy();
      for (const key of ['blocked_on_phone_desc', 'blocked_own_node_desc']) {
        expect(dashboard[key], path).toContain('GO');
        descriptions.add(dashboard[key]);
      }
      expect(dashboard, path).not.toHaveProperty('blocked_public_node_title');
      expect(dashboard, path).not.toHaveProperty('blocked_public_node_desc');
    }
    expect(descriptions.size).toBe(24);
  });

  it('name the person asked about, and an unblock that failed', () => {
    expect(files('auth')).toHaveLength(12);
    for (const [path, auth] of files('auth')) {
      expect(auth.message.generic['block_person'], path).toContain('{{name}}');
      expect(auth.message.error['unblock_user'], path).toBeTruthy();
      expect(auth.message.success['blocked_name'], path).toContain('{{name}}');
    }
  });

  it('no longer say that a public node cannot block', () => {
    expect(files('core')).toHaveLength(12);
    for (const [path, core] of files('core')) {
      expect(core.account_lookup, path).not.toHaveProperty(
        'tooltip_block_public_node'
      );
    }
  });
});
