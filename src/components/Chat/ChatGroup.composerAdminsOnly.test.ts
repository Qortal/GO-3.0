import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { createStore } from 'jotai';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
import { decideGroupSend } from './groupE2eSendPolicy';
import { groupEnvelopeScopeOf, groupEventScope } from './groupE2eScope';
import { previewGroupSend } from './groupE2eSend';

// The composer's "Admins only" mark: where the message would be sealed with
// the admin key (a channel only admins read, or a reply to or edit of an
// admins-only message) and can be now, the placeholder says it goes to the
// admins and the wider layout shows the chip beside the send controls.
// ChatGroup's own code, lifted with the TS AST and run with the real send
// policy, scope rules and key registry (as ChatGroup.e2eSend.test.ts does).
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

/** A hook's function (useCallback / useMemo), else the initializer's value. */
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

const keyOf = (fill: number) => {
  const bytes = new Uint8Array(32).fill(fill);
  bytes[0] = 3;
  return bytes;
};

const holdKey = (scope: 'g' | 'a', keyNumber: number, fill: number) => {
  const key = keyOf(fill);
  setGroupSendingKey({
    account: ME,
    groupId: GROUP,
    scope,
    key: { keyNumber, fingerprint: keyFingerprint(key), key },
  });
};

const covered = (over: Partial<GroupKeyStateInfo> = {}): GroupKeyStateInfo => ({
  state: 'covered',
  marked: true,
  keyNumber: 3,
  ...over,
});

type Composer = {
  channel?: { channelId: string; readMode?: string };
  reply?: { e2eScope?: string } | null;
  edit?: { e2eScope?: string } | null;
  adminKey?: GroupKeyStateInfo | null;
  reticulumChatEnabled?: boolean;
};

const composer = ({
  channel = { channelId: 'ch-room', readMode: 'members' },
  reply = null,
  edit = null,
  adminKey = covered({ keyNumber: 1 }),
  reticulumChatEnabled = true,
}: Composer = {}) => {
  const keyState = adminKey ? { g: covered(), a: adminKey } : { g: covered() };
  const decideGroupSendNow = lift('decideGroupSendNow', {
    decideGroupSend,
    groupE2eKeyStatesAtom,
    groupSendInputsRef: {
      current: { account: ME, groupId: GROUP, isPrivate: true, keyState },
    },
    groupsPropertiesAtom,
    isHubLocked: () => false,
    jotaiStore: createStore(),
    myAddress: ME,
    qchatE2eGroupSend: true,
    qortalLandGroupIsPrivate,
    Date,
    String,
  });
  const reticulumComposerScope = lift('reticulumComposerScope', {
    groupEnvelopeScopeOf,
    groupEventScope,
    onEditMessage: edit,
    replyMessage: reply,
    selectedReticulumChannel: channel,
    selectedReticulumChannelId: channel.channelId,
  });
  const reticulumComposerAdminsOnly = lift('reticulumComposerAdminsOnly', {
    decideGroupSendNow,
    Number,
    previewGroupSend,
    reticulumChatEnabled,
    reticulumComposerScope,
    selectedGroup: GROUP,
  });
  return { scope: reticulumComposerScope, reticulumComposerAdminsOnly };
};

/** The editor's placeholder, as ChatGroup's composer works it out. */
const placeholderFor = (
  reticulumComposerAdminsOnly: boolean,
  canWriteSelectedReticulumChannel = true
) => {
  const attributes = findAll(
    (node) =>
      ts.isJsxAttribute(node) &&
      node.name.getText(source) === 'placeholder' &&
      node.getText(source).includes('reticulumComposerAdminsOnly')
  ) as ts.JsxAttribute[];
  expect(attributes).toHaveLength(1);
  return evaluate((attributes[0].initializer as ts.JsxExpression).expression!, {
    canWriteSelectedReticulumChannel,
    reticulumChatEnabled: true,
    reticulumComposerAdminsOnly,
    t: (key: string) => key,
  });
};

/** Whether the composer's chip shows, on a phone or in the wider layout. */
const chipShown = (reticulumComposerAdminsOnly: boolean, isMobile: boolean) => {
  const expressions = (
    findAll(
      (node) =>
        ts.isJsxExpression(node) &&
        !!node.expression &&
        node.getText(source).includes('<AdminsOnlyBadge variant="chip"') &&
        node.getText(source).includes('reticulumComposerAdminsOnly')
    ) as ts.JsxExpression[]
  ).filter((node) => !node.getText(source).slice(1).includes('{'));
  expect(expressions).toHaveLength(1);
  return Boolean(
    evaluate(expressions[0].expression!, {
      AdminsOnlyBadge: () => null,
      isMobile,
      React: { createElement: () => ({}) },
      reticulumChatEnabled: true,
      reticulumComposerAdminsOnly,
    })
  );
};

beforeEach(() => {
  holdKey('g', 3, 11);
  holdKey('a', 1, 22);
});

afterEach(() => dropGroupSendingKeys());

describe('the composer in a group that encrypts', () => {
  it.each([
    [
      'a channel only admins read',
      { channel: { channelId: 'ch-admins', readMode: 'admins' } },
    ],
    ['a reply to an admins-only message', { reply: { e2eScope: 'a' } }],
    ['an edit of an admins-only message', { edit: { e2eScope: 'a' } }],
  ])('says a message in %s goes to the admins', (_, over) => {
    const view = composer(over);
    expect(view.scope).toBe('a');
    expect(view.reticulumComposerAdminsOnly).toBe(true);
    expect(placeholderFor(view.reticulumComposerAdminsOnly)).toBe(
      'group:chat_e2e.composer_admins_only'
    );
    expect(chipShown(view.reticulumComposerAdminsOnly, false)).toBe(true);
  });

  it('keeps the phone composer to the placeholder: no chip beside it', () => {
    const view = composer({ reply: { e2eScope: 'a' } });
    expect(chipShown(view.reticulumComposerAdminsOnly, true)).toBe(false);
  });

  it('says nothing of admins for a message everyone in the group reads', () => {
    const view = composer({ reply: { e2eScope: 'g' } });
    expect(view.scope).toBe('g');
    expect(view.reticulumComposerAdminsOnly).toBe(false);
    expect(placeholderFor(false)).toBe('group:chat_group.message_placeholder');
    expect(chipShown(false, false)).toBe(false);
  });

  it('says nothing while the admin key is missing (the send waits instead)', () => {
    dropGroupSendingKeys();
    holdKey('g', 3, 11);
    const view = composer({
      channel: { channelId: 'ch-admins', readMode: 'admins' },
      adminKey: { state: 'no_key', marked: true } as GroupKeyStateInfo,
    });
    expect(view.scope).toBe('a');
    expect(view.reticulumComposerAdminsOnly).toBe(false);
  });

  it('says nothing with Q-Chat off, and keeps the read-only placeholder', () => {
    const view = composer({
      channel: { channelId: 'ch-admins', readMode: 'admins' },
      reticulumChatEnabled: false,
    });
    expect(view.reticulumComposerAdminsOnly).toBe(false);
    expect(placeholderFor(true, false)).toBe(
      'group:chat_group.admins_only_write'
    );
  });
});
