import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import componentSource from './ChatGroup.tsx?raw';

// The channel and category dialogs' name errors (no name, a name another
// channel or category has) go through i18next, under the keys Hub uses. Read from
// ChatGroup's own code with the TS AST, as ChatGroup.channelAudience.test.ts
// does.
const source = ts.createSourceFile(
  'ChatGroup.tsx',
  componentSource,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX
);

const callbackOf = (name: string, scope: Record<string, unknown>) => {
  const found: ts.VariableDeclaration[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  expect(found, name).toHaveLength(1);
  const initializer = found[0].initializer as ts.CallExpression;
  expect(initializer.expression.getText(source)).toBe('useCallback');
  return runInNewContext(
    ts.transpileModule(`(${initializer.arguments[0].getText(source)})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2020 },
    }).outputText,
    scope
  );
};

const t = (key: string) => `t:${key}`;
const helpers = {
  normalizeReticulumDisplayName: (value: string) => String(value).trim(),
  reticulumDisplayNameKey: (value: string) => String(value).toLowerCase(),
  reticulumChannelsForSelectedGroup: [
    { channelId: 'general', name: 'general' },
    { channelId: 'ch-dev', name: 'Dev' },
  ],
  t,
};

describe('channel and category name errors', () => {
  it('in the create dialog', async () => {
    const setNewReticulumChannelError = vi.fn();
    const create = (name: string) =>
      callbackOf('createReticulumChannel', {
        ...helpers,
        isCreatingReticulumChannel: false,
        newReticulumChannelName: name,
        setNewReticulumChannelError,
      })();

    await create('   ');
    expect(setNewReticulumChannelError).toHaveBeenLastCalledWith(
      't:group:chat_group.channel_placeholder'
    );
    await create('dev');
    expect(setNewReticulumChannelError).toHaveBeenLastCalledWith(
      't:group:chat_group.channel_exists'
    );
  });

  it('in the settings dialog', async () => {
    const setReticulumChannelError = vi.fn();
    const save = (name: string) =>
      callbackOf('saveReticulumChannelSettings', {
        ...helpers,
        editingReticulumChannel: { channelId: 'ch-new', name: 'new' },
        reticulumChannelName: name,
        setReticulumChannelError,
      })();

    await save('');
    expect(setReticulumChannelError).toHaveBeenLastCalledWith(
      't:group:chat_group.channel_placeholder'
    );
    await save('DEV');
    expect(setReticulumChannelError).toHaveBeenLastCalledWith(
      't:group:chat_group.channel_exists'
    );
  });

  it('in the category dialog', async () => {
    const setReticulumCategoryError = vi.fn();
    const save = (name: string) =>
      callbackOf('saveReticulumCategory', {
        ...helpers,
        editingReticulumCategory: null,
        reticulumCategoryName: name,
        reticulumDefaultCategoryUi: {
          categoryId: 'cat-qchat-default',
          name: 'Channels',
        },
        reticulumCategoriesForSelectedGroup: [
          { categoryId: 'cat-news', name: 'News' },
        ],
        setReticulumCategoryError,
      })();

    await save('  ');
    expect(setReticulumCategoryError).toHaveBeenLastCalledWith(
      't:group:chat_group.category_placeholder'
    );
    await save('news');
    expect(setReticulumCategoryError).toHaveBeenLastCalledWith(
      't:group:chat_group.category_exists'
    );
    await save('CHANNELS');
    expect(setReticulumCategoryError).toHaveBeenLastCalledWith(
      't:group:chat_group.category_exists'
    );
    expect(setReticulumCategoryError).toHaveBeenCalledTimes(3);
  });
});
