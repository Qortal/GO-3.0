import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reticulumChannelToOpen } from './ChatGroup';
import componentSource from './ChatGroup.tsx?raw';
import {
  clearChatDraft,
  getChatDraft,
  groupChannelDraftKey,
  groupDraftKey,
  setChatDraft,
} from '../../utils/chatPersistence';
import { queueChatShareFor, resetChatShareInbox } from './share/chatShareInbox';

const ME = 'QMjCNsctvWLoDdPSRpHn6TF2j96iDr9YWm';

describe('reticulumChannelToOpen', () => {
  beforeEach(() => {
    localStorage.clear();
  });
  afterEach(() => {
    resetChatShareInbox();
  });

  it('opens General when the group has no draft', () => {
    expect(reticulumChannelToOpen(ME, 12)).toBe('general');
  });

  it('opens the channel the draft was started in', () => {
    setChatDraft(ME, groupChannelDraftKey(12, 'ch-dev'), '<p>half done</p>');
    expect(reticulumChannelToOpen(ME, 12)).toBe('ch-dev');
    expect(reticulumChannelToOpen(ME, '12')).toBe('ch-dev');
    // Other groups are not affected.
    expect(reticulumChannelToOpen(ME, 13)).toBe('general');
  });

  it('opens the channel typed in last when several hold a draft', () => {
    setChatDraft(ME, groupChannelDraftKey(12, 'ch-dev'), '<p>dev</p>');
    setChatDraft(ME, groupChannelDraftKey(12, 'general'), '<p>general</p>');
    expect(reticulumChannelToOpen(ME, 12)).toBe('general');
    setChatDraft(ME, groupChannelDraftKey(12, 'ch-dev'), '<p>dev 2</p>');
    expect(reticulumChannelToOpen(ME, 12)).toBe('ch-dev');
  });

  it('leaves the channel to a tapped notification', () => {
    setChatDraft(ME, groupChannelDraftKey(12, 'ch-dev'), '<p>half done</p>');
    expect(reticulumChannelToOpen(ME, 12, 'ch-news')).toBe('general');
  });

  it('leaves the channel to a share waiting for the group', () => {
    setChatDraft(ME, groupChannelDraftKey(12, 'ch-dev'), '<p>half done</p>');
    queueChatShareFor(groupDraftKey(12), {
      text: 'shared',
      files: Promise.resolve([]),
      notices: [],
    });
    expect(reticulumChannelToOpen(ME, 12)).toBe('general');
  });

  it('opens General without an account or a group', () => {
    setChatDraft(ME, groupChannelDraftKey(12, 'ch-dev'), '<p>half done</p>');
    expect(reticulumChannelToOpen('', 12)).toBe('general');
    expect(reticulumChannelToOpen(ME, null)).toBe('general');
    expect(reticulumChannelToOpen(ME, '')).toBe('general');
  });
});

describe('emptying the group composer', () => {
  const KEY = groupChannelDraftKey(12, 'general');

  beforeEach(() => localStorage.clear());

  /** ChatGroup's own clearEditorContent, lifted out with the TS AST. */
  const clearEditorContent = (editing: boolean) => {
    const source = ts.createSourceFile(
      'ChatGroup.tsx',
      componentSource,
      ts.ScriptTarget.Latest,
      true,
      ts.ScriptKind.TSX
    );
    let found: ts.Expression | undefined;
    const visit = (node: ts.Node) => {
      if (
        ts.isVariableDeclaration(node) &&
        node.name.getText(source) === 'clearEditorContent'
      ) {
        found = node.initializer;
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
    const shown = { html: '<p>text of the edited message</p>' };
    const chain = {
      clearContent: () => {
        shown.html = '';
        return chain;
      },
      focus: () => chain,
      run: () => true,
    };
    const scope = {
      clearChatDraft,
      clearTimeout,
      composerDraftKey: KEY,
      composerHasSendableText: Boolean,
      editLoadTimerRef: { current: null },
      editorRef: {
        current: {
          chain: () => chain,
          commands: {
            clearContent: chain.clearContent,
            setContent: (html: string) => {
              shown.html = html;
            },
          },
          getText: () => shown.html,
        },
      },
      getChatDraft,
      measureComposerRef: { current: vi.fn() },
      myAddress: ME,
      onEditMessageRef: { current: editing ? { signature: 'old' } : null },
      resetComposerMeasure: vi.fn(),
      saveDraftRef: { current: { cancel: vi.fn(), flush: vi.fn() } },
      setComposerHasText: vi.fn(),
      setFormattingTrayResetKey: vi.fn(),
      setMessageSize: vi.fn(),
    };
    runInNewContext(
      ts.transpileModule(`(${found?.getText(source)})`, {
        compilerOptions: { target: ts.ScriptTarget.ES2020 },
      }).outputText,
      scope
    )();
    return shown.html;
  };

  it('puts the draft back when it was an edit that ended', () => {
    setChatDraft(ME, KEY, '<p>half done</p>');
    expect(clearEditorContent(true)).toBe('<p>half done</p>');
    expect(getChatDraft(ME, KEY)).toBe('<p>half done</p>');
  });

  it('drops the draft when the message itself was sent or thrown away', () => {
    setChatDraft(ME, KEY, '<p>half done</p>');
    expect(clearEditorContent(false)).toBe('');
    expect(getChatDraft(ME, KEY)).toBe('');
  });
});
