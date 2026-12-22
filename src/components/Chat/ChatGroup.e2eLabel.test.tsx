import { render, screen, within } from '@testing-library/react';
import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createStore } from 'jotai';
import { afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import i18n from '../../i18n/i18n';
import componentSource from './ChatGroup.tsx?raw';
import { groupsPropertiesAtom } from '../../atoms/global';
import { groupE2eKeyStatesAtom } from '../../atoms/groupE2eKeys';
import { keyFingerprint } from '../../../electron/src/reticulum-e2e';
import {
  dropGroupSendingKeys,
  setGroupSendingKey,
} from '../../lib/reticulum/e2eGroupKeys';
import { qortalLandGroupIsPrivate } from '../QortalLand/useQortalLandGroupSend';
import type { GroupKeyStateInfo } from '../Group/groupE2eKeyLoader';
import { ReticulumPhoneChannelOpener } from './ChatGroup';
import { decideGroupSend, groupEncrypts } from './groupE2eSendPolicy';
import { groupComposerE2eState, previewGroupSend } from './groupE2eSend';

// "End-to-end encrypted" for a group chat: under the group's name in the
// channel list (the phone drawer and the desktop sidebar) and as a lock
// after the group's name in the phone header, shown when Hub's chat header
// would say it: a private group that encrypts, with the send switch on,
// unless this account waits for the group key or no key file was found.

beforeAll(async () => {
  await i18n.changeLanguage('en');
});

describe('the phone header group name', () => {
  const renderOpener = (encrypted?: boolean) =>
    render(
      <ReticulumPhoneChannelOpener
        channelName="general"
        encrypted={encrypted}
        groupName="Qortal Project"
        onToggle={vi.fn()}
        open={false}
      />
    );

  it('ends in the lock in a group that encrypts, and says so', () => {
    renderOpener(true);
    const opener = screen.getByRole('button', {
      name: 'Show channels, End-to-end encrypted',
    });
    const lock = within(opener).getByTestId('e2e-encrypted-label');
    expect(lock.getAttribute('data-variant')).toBe('icon');
    const name = within(opener).getByText('Qortal Project');
    // On the group name's line, after the name.
    expect(name.parentElement?.contains(lock)).toBe(true);
    expect(
      name.compareDocumentPosition(lock) & Node.DOCUMENT_POSITION_FOLLOWING
    ).toBeTruthy();
  });

  it('has no lock otherwise', () => {
    renderOpener();
    expect(screen.getByRole('button', { name: 'Show channels' })).toBeTruthy();
    expect(screen.queryByTestId('e2e-encrypted-label')).toBeNull();
  });
});

const source = ts.createSourceFile(
  'ChatGroup.tsx',
  componentSource,
  ts.ScriptTarget.Latest,
  true,
  ts.ScriptKind.TSX
);

const declarationOf = (name: string) => {
  const found: ts.VariableDeclaration[] = [];
  const visit = (node: ts.Node) => {
    if (ts.isVariableDeclaration(node) && node.name.getText(source) === name) {
      found.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  expect(found, name).toHaveLength(1);
  return found[0];
};

const evaluate = (node: ts.Node, scope: Record<string, unknown>) =>
  runInNewContext(
    ts.transpileModule(`(${node.getText(source)})`, {
      compilerOptions: {
        jsx: ts.JsxEmit.React,
        target: ts.ScriptTarget.ES2020,
      },
      fileName: 'expression.tsx',
    }).outputText,
    scope
  );

const lift = (name: string, scope: Record<string, unknown>) => {
  const initializer = declarationOf(name).initializer as ts.Expression;
  if (
    ts.isCallExpression(initializer) &&
    ['useCallback', 'useMemo'].includes(initializer.expression.getText(source))
  ) {
    const fn = evaluate(initializer.arguments[0], scope);
    return initializer.expression.getText(source) === 'useMemo' ? fn() : fn;
  }
  return evaluate(initializer, scope);
};

const findAll = (match: (node: ts.Node) => boolean) => {
  const found: ts.Node[] = [];
  const visit = (node: ts.Node) => {
    if (match(node)) found.push(node);
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
};

const ME = 'QmeAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA';
const GROUP = 1224;

const holdGroupKey = () => {
  const key = new Uint8Array(32).fill(11);
  key[0] = 3;
  setGroupSendingKey({
    account: ME,
    groupId: GROUP,
    scope: 'g',
    key: { keyNumber: 3, fingerprint: keyFingerprint(key), key },
  });
};

const info = (over: Partial<GroupKeyStateInfo> = {}): GroupKeyStateInfo => ({
  state: 'covered',
  marked: true,
  keyNumber: 3,
  ...over,
});

type Group = {
  isPrivate?: boolean | null;
  g?: GroupKeyStateInfo | null;
  reticulumChatEnabled?: boolean;
};

/** What ChatGroup works out for its header, with the real send policy. */
const showsEncrypted = ({
  isPrivate = true,
  g = info(),
  reticulumChatEnabled = true,
}: Group = {}) => {
  const groupKeyState = g ? { g } : null;
  const groupSendInputsRef = {
    current: {
      account: ME,
      groupId: GROUP,
      isPrivate,
      keyState: groupKeyState,
    },
  };
  const decideGroupSendNow = lift('decideGroupSendNow', {
    decideGroupSend,
    groupE2eKeyStatesAtom,
    groupSendInputsRef,
    groupsPropertiesAtom,
    isHubLocked: () => false,
    jotaiStore: createStore(),
    myAddress: ME,
    qchatE2eGroupSend: true,
    qortalLandGroupIsPrivate,
    Date,
    String,
  });
  const groupE2eEncrypts = lift('groupE2eEncrypts', {
    groupEncrypts,
    groupKeyState,
    isPrivate,
    qchatE2eGroupSend: true,
  });
  return lift('reticulumGroupShowsEncrypted', {
    decideGroupSendNow,
    groupComposerE2eState,
    groupE2eEncrypts,
    groupKeyState,
    isPrivate,
    isReticulumChannelAdmin: false,
    Number,
    previewGroupSend,
    qchatE2eGroupSend: true,
    reticulumChatEnabled,
    selectedGroup: GROUP,
  });
};

afterEach(() => dropGroupSendingKeys());

describe('whether a group chat says "End-to-end encrypted"', () => {
  it('says it in a private group that encrypts', () => {
    holdGroupKey();
    expect(showsEncrypted()).toBe(true);
  });

  it('keeps saying it while a send waits for something else (the key loading)', () => {
    // No sending key held yet: a send waits ("checking"), the group still
    // encrypts, so nothing goes plain and the header stays.
    expect(showsEncrypted()).toBe(true);
  });

  it('never says it in a public group, or one whose privacy is not known', () => {
    holdGroupKey();
    expect(showsEncrypted({ isPrivate: false })).toBe(false);
    expect(showsEncrypted({ isPrivate: null })).toBe(false);
  });

  it('never says it in a private group that does not encrypt yet', () => {
    holdGroupKey();
    expect(showsEncrypted({ g: info({ marked: false }) })).toBe(false);
  });

  it('never says it while this account waits for the group key, or no key file was found', () => {
    expect(showsEncrypted({ g: info({ state: 'not_covered' }) })).toBe(false);
    expect(showsEncrypted({ g: info({ state: 'no_key' }) })).toBe(false);
  });

  it('never says it with Q-Chat off', () => {
    holdGroupKey();
    expect(showsEncrypted({ reticulumChatEnabled: false })).toBe(false);
  });
});

describe("ChatGroup's use of it", () => {
  it('hands the phone header opener the answer', () => {
    const openers = findAll(
      (node) =>
        ts.isJsxSelfClosingElement(node) &&
        node.tagName.getText(source) === 'ReticulumPhoneChannelOpener'
    ) as ts.JsxSelfClosingElement[];
    expect(openers).toHaveLength(1);
    const prop = openers[0].attributes.properties.find(
      (attribute) =>
        ts.isJsxAttribute(attribute) &&
        attribute.name.getText(source) === 'encrypted'
    ) as ts.JsxAttribute | undefined;
    expect(
      (prop?.initializer as ts.JsxExpression | undefined)?.expression?.getText(
        source
      )
    ).toBe('reticulumGroupShowsEncrypted');
  });

  it('puts the line under the group name in the channel list', () => {
    const innermost = findAll(
      (node) =>
        ts.isJsxExpression(node) &&
        !!node.expression &&
        ts.isBinaryExpression(node.expression) &&
        node.expression.left.getText(source) ===
          'reticulumGroupShowsEncrypted' &&
        node.getText(source).includes('variant="line"')
    ) as ts.JsxExpression[];
    expect(innermost).toHaveLength(1);
    const shown = (value: boolean) =>
      evaluate(innermost[0].expression!, {
        E2eEncryptedLabel: () => null,
        React: { createElement: () => ({}) },
        reticulumGroupShowsEncrypted: value,
      });
    expect(Boolean(shown(true))).toBe(true);
    expect(Boolean(shown(false))).toBe(false);
    // Under the name the drawer measures for its tooltip.
    const nameBlock = innermost[0].parent;
    expect(nameBlock.getText(source)).toContain('ref={groupNameLabelRef}');
  });
});
