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
import { threadReplyE2eState } from './groupE2eUi';
import {
  discussionAnswerScope,
  discussionThreadScope,
} from './reticulumDiscussionRoot';

// The thread dialog's "Admins only" reply box: a reply its send seals with
// the admin key (in a channel only admins read, or under an admins-only
// message, as sendReticulumDiscussionReply works it out) and can seal now
// is handed to the dialog as admins only. ChatGroup's own code, lifted with
// the TS AST and run with the real send policy, scope rules and key
// registry (as ChatGroup.composerAdminsOnly.test.ts does).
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

type Thread = {
  channel?: { channelId: string; readMode?: string };
  root?: Record<string, unknown> | null;
  rootId?: string;
  adminKey?: GroupKeyStateInfo | null;
  reticulumChatEnabled?: boolean;
  replyTo?: Record<string, unknown> | null;
};

const threadMarks = ({
  channel = { channelId: 'ch-room', readMode: 'members' },
  root = { signature: 'root-1', e2eScope: 'g' },
  rootId = 'root-1',
  adminKey = covered({ keyNumber: 1 }),
  reticulumChatEnabled = true,
  replyTo = null,
}: Thread = {}) => {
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
  const isReticulumDiscussionAdminsOnly = lift(
    'isReticulumDiscussionAdminsOnly',
    {
      decideGroupSendNow,
      groupE2eEncrypts: true,
      groupEventScope,
      isReticulumChannelAdmin: true,
      Number,
      previewGroupSend,
      qchatE2eGroupSend: true,
      reticulumChatEnabled,
      selectedGroup: GROUP,
      selectedReticulumChannel: channel,
      selectedReticulumChannelId: channel.channelId,
      threadReplyE2eState,
    }
  );
  return {
    reply: lift('reticulumDiscussionReplyAdminsOnly', {
      discussionAnswerScope,
      isReticulumDiscussionAdminsOnly,
      reticulumDiscussionReplyTo: replyTo,
      reticulumDiscussionRootId: rootId,
      reticulumDiscussionThreadScope: lift('reticulumDiscussionThreadScope', {
        discussionThreadScope,
        messages: [
          { signature: 'other', e2eScope: 'g' },
          ...(root ? [root] : []),
        ],
        reticulumDiscussionMessages: [],
        reticulumDiscussionOpenedScope: null,
        reticulumDiscussionRootId: rootId,
      }),
    }),
    edit: lift('isReticulumDiscussionEditAdminsOnly', {
      groupEnvelopeScopeOf,
      isReticulumDiscussionAdminsOnly,
    }) as (message: unknown) => boolean,
  };
};
const replyAdminsOnly = (thread?: Thread) => threadMarks(thread).reply;

beforeEach(() => {
  holdKey('g', 3, 11);
  holdKey('a', 1, 22);
});

afterEach(() => dropGroupSendingKeys());

describe('a thread reply in a group that encrypts', () => {
  it('goes to the admins in a channel only admins read', () => {
    expect(
      replyAdminsOnly({
        channel: { channelId: 'ch-admins', readMode: 'admins' },
      })
    ).toBe(true);
  });

  it('goes to the admins under an admins-only message', () => {
    expect(
      replyAdminsOnly({ root: { signature: 'root-1', e2eScope: 'a' } })
    ).toBe(true);
    // The send finds a root kept by its id alone too.
    expect(replyAdminsOnly({ root: { id: 'root-1', e2eScope: 'a' } })).toBe(
      true
    );
  });

  it('goes to everyone under a message everyone reads', () => {
    expect(replyAdminsOnly()).toBe(false);
    expect(replyAdminsOnly({ root: null })).toBe(false);
  });

  it('goes to the admins when it answers an admins-only reply', () => {
    expect(replyAdminsOnly({ replyTo: { e2eScope: 'a' } })).toBe(true);
    expect(replyAdminsOnly({ replyTo: { e2eScope: 'g' } })).toBe(false);
  });

  it('is told apart from an edit, which keeps its own readers', () => {
    const marks = threadMarks({ replyTo: { e2eScope: 'a' } });
    expect(marks.edit({ e2eScope: 'g' })).toBe(false);
    expect(threadMarks().edit({ e2eScope: 'a' })).toBe(true);
  });

  it('says nothing while the admin key is missing (the send waits instead)', () => {
    dropGroupSendingKeys();
    holdKey('g', 3, 11);
    expect(
      replyAdminsOnly({
        channel: { channelId: 'ch-admins', readMode: 'admins' },
        adminKey: { state: 'no_key', marked: true } as GroupKeyStateInfo,
      })
    ).toBe(false);
  });

  it('says nothing with no thread open, or with Q-Chat off', () => {
    const admins = { channelId: 'ch-admins', readMode: 'admins' };
    expect(replyAdminsOnly({ channel: admins, rootId: '' })).toBe(false);
    expect(
      replyAdminsOnly({ channel: admins, reticulumChatEnabled: false })
    ).toBe(false);
  });
});

describe("ChatGroup's thread dialog", () => {
  it('is handed whether a reply or an edit goes to the admins', () => {
    const dialogs = findAll(
      (node) =>
        ts.isJsxSelfClosingElement(node) &&
        node.tagName.getText(source) === 'ReticulumDiscussionDialog'
    ) as ts.JsxSelfClosingElement[];
    expect(dialogs).toHaveLength(1);
    const handed = (name: string) =>
      (
        dialogs[0].attributes.properties.find(
          (property) =>
            ts.isJsxAttribute(property) &&
            property.name.getText(source) === name
        ) as ts.JsxAttribute | undefined
      )?.initializer?.getText(source);
    expect(handed('adminsOnly')).toBe('{reticulumDiscussionReplyAdminsOnly}');
    expect(handed('editAdminsOnly')).toBe(
      '{isReticulumDiscussionEditAdminsOnly}'
    );
  });
});
