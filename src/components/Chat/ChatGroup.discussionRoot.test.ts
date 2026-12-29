import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { act, renderHook, waitFor } from '@testing-library/react';
import { useEffect, useRef, useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import componentSource from './ChatGroup.tsx?raw';
import { groupSendingPlace } from './files/sendChatFile';
import {
  finishWaitingFiles,
  handOverWaitingFiles,
  markNotSent,
  mediaOf,
} from './files/waitingFiles';
import { groupEnvelopeScopeOf } from './groupE2eScope';
import { readDiscussionEvents } from './reticulumDiscussionActions';
import {
  discussionAnswerScope,
  discussionFirstEventId,
  discussionThreadScope,
} from './reticulumDiscussionRoot';

// A discussion opened from one of its replies: its first message is the one
// its replies are counted under and answered to. ChatGroup's own code, lifted
// with the TS AST (as ChatGroup.threadReplyAdminsOnly.test.ts does), around
// an engine that returns the whole discussion for any message in it.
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

const compile = (name: string) => {
  const initializer = declarationOf(name).initializer as ts.Expression;
  const hook = ts.isCallExpression(initializer)
    ? initializer.expression.getText(source)
    : '';
  const lifted = ['useCallback', 'useMemo'].includes(hook)
    ? (initializer as ts.CallExpression).arguments[0]
    : initializer;
  return {
    isMemo: hook === 'useMemo',
    code: ts.transpileModule(`(${lifted.getText(source)})`, {
      compilerOptions: {
        jsx: ts.JsxEmit.React,
        target: ts.ScriptTarget.ES2020,
      },
      fileName: 'expression.tsx',
    }).outputText,
  };
};
const compiled = new Map<string, ReturnType<typeof compile>>();

const lift = (name: string, scope: Record<string, unknown>) => {
  if (!compiled.has(name)) compiled.set(name, compile(name));
  const { code, isMemo } = compiled.get(name);
  const value = runInNewContext(code, scope);
  return isMemo ? value() : value;
};

type Message = {
  eventId: string;
  replyToEventId?: string;
  e2eScope?: string;
  discussionRootId?: string;
};

const discussionRootId = 'first';
const FIRST: Message = { eventId: 'first', discussionRootId };
const REPLY: Message = {
  eventId: 'reply',
  replyToEventId: 'first',
  discussionRootId,
};
const ANSWER: Message = {
  eventId: 'answer',
  replyToEventId: 'reply',
  discussionRootId,
};

const item = (message: Message) => ({
  signature: message.eventId,
  repliedTo: message.replyToEventId,
  e2eScope: message.e2eScope,
});

const openFrom = async (
  opened: Message,
  {
    discussion = [FIRST, REPLY, ANSWER],
    loaded = [opened],
    replyCounts = { first: 2 },
  }: {
    discussion?: Message[];
    loaded?: Message[];
    replyCounts?: Record<string, number>;
  } = {}
) => {
  const read = vi.fn(async (_eventId: string) => discussion);
  const publish = vi.fn(async (_event: Record<string, unknown>) => ({
    success: true,
  }));
  const shown: boolean[] = [];
  let finishDelete: (done: boolean) => void = () => undefined;
  const deleted = new Promise<boolean>((resolve) => {
    finishDelete = resolve;
  });
  const view = renderHook(
    ({ counts }: { counts: Record<string, number> }) => {
      const [rootId, setRootId] = useState('');
      const [messages, setMessages] = useState<unknown[]>([]);
      const [loading, setLoading] = useState(false);
      const [openedFrom, setOpenedFrom] = useState('');
      const [openedScope, setOpenedScope] = useState<string | null>(null);
      const sequence = useRef(0);
      const shownRootId = useRef(rootId);
      shownRootId.current = rootId;
      const scope: Record<string, unknown> = {
        canWriteSelectedReticulumChannel: true,
        console,
        convertReticulumEventToChatItem: async (message: Message) =>
          item(message),
        discussionAnswerScope,
        discussionFirstEventId,
        discussionThreadScope,
        finishWaitingFiles,
        groupSendingPlace,
        handOverWaitingFiles,
        markNotSent,
        mediaOf,
        readDiscussionEvents,
        isChatSenderBlocked: () => false,
        isReticulumHiddenAuthor: () => false,
        getReticulumDiscussionMessages: read,
        groupEnvelopeScopeOf,
        buildReticulumMessageExpiryPayload: () => ({}),
        isSending: false,
        isSendingRef: { current: false },
        MAX_SIZE_MESSAGE: 4000,
        messages: loaded.map(item),
        myAddress: 'Qme',
        publishReticulumGroupChatEvent: publish,
        resolveMentionedAddresses: () => [],
        resolveMentionTargets: () => ({}),
        reticulumChatEnabled: true,
        reticulumDiscussionFiles: [],
        reticulumDiscussionIndex: {
          replyCounts: counts,
          rootByEventId: Object.fromEntries(
            Object.keys(counts).map((id) => [id, id])
          ),
        },
        reticulumDiscussionLoadSequenceRef: sequence,
        reticulumDiscussionMessages: messages,
        reticulumDiscussionOpenedScope: openedScope,
        reticulumDiscussionRootId: rootId,
        reticulumDiscussionRootIdRef: shownRootId,
        setInfoSnack: vi.fn(),
        setIsReticulumDiscussionLoading: setLoading,
        setIsSending: vi.fn(),
        setOpenSnack: vi.fn(),
        setReticulumDiscussionFiles: vi.fn(),
        setReticulumDiscussionMessages: setMessages,
        setReticulumDiscussionOpenedFrom: setOpenedFrom,
        setReticulumDiscussionOpenedScope: setOpenedScope,
        setReticulumDiscussionReactions: vi.fn(),
        setReticulumDiscussionReplyTo: vi.fn(),
        setReticulumDiscussionRootId: setRootId,
        selectedGroup: 7,
        selectedReticulumChannelExpiryDurationMs: null,
        stopReticulumTyping: vi.fn(),
        t: (key: string) => key,
        TextEncoder,
        uid: { rnd: () => 'id' },
      };
      const load = lift('loadReticulumDiscussion', scope) as (
        id: string,
        showLoading?: boolean
      ) => Promise<void>;
      const replyCount = lift(
        'activeReticulumDiscussionReplyCount',
        scope
      ) as number;
      scope.loadReticulumDiscussion = load;
      scope.reticulumDiscussionThreadScope = lift(
        'reticulumDiscussionThreadScope',
        scope
      );
      // As ChatGroup's own effect: read again for another count.
      useEffect(() => {
        if (rootId) void load(rootId);
        // eslint-disable-next-line react-hooks/exhaustive-deps
      }, [replyCount, rootId]);
      // What the window shows in each render: nothing but its spinner until
      // the discussion is there.
      if (rootId && !loading) shown.push(messages.length > 0);
      return {
        answer: lift('sendReticulumDiscussionReply', scope) as (
          draft: Record<string, unknown>
        ) => Promise<boolean>,
        // Its message is taken out of the discussion by the engine.
        remove: lift('deleteReticulumDiscussionMessage', {
          ...scope,
          closeReticulumDiscussion: () => setRootId(''),
          onDelete: () => deleted,
        }) as (message: unknown) => Promise<void>,
        rootId,
        openedFrom,
        messages: messages as Array<{ signature: string }>,
        open: lift('openReticulumDiscussion', scope) as (
          message: unknown
        ) => void,
        replyCount,
        settled: Boolean(rootId) && !loading,
      };
    },
    { initialProps: { counts: replyCounts } }
  );
  act(() => view.result.current.open(item(opened)));
  await waitFor(() => expect(view.result.current.settled).toBe(true));
  return {
    answerWith: async (messageText: string, to?: Message, part = 0) => {
      const answers = to && item(to);
      await act(async () => {
        await view.result.current.answer({
          messageText,
          answers,
          ...(part === 0 ? { replyTo: answers } : {}),
        });
      });
      const [event] = publish.mock.lastCall as [Record<string, unknown>];
      return {
        repliedTo: JSON.parse(String(event.payload)).repliedTo,
        replyToEventId: event.replyToEventId,
        targetScope: event.targetScope,
      };
    },
    finishDelete: () => act(async () => finishDelete(true)),
    publish,
    read,
    shown,
    view,
  };
};

describe('a discussion opened from a reply', () => {
  it.each([
    ['its first message', FIRST],
    ['a reply', REPLY],
    ['an answer to a reply', ANSWER],
  ])(
    'counts and answers under its first message, from %s',
    async (_from, m) => {
      const { answerWith, shown, view } = await openFrom(m);
      expect(view.result.current.replyCount).toBe(2);
      expect(
        view.result.current.messages.map((message) => message.signature)
      ).toEqual(['first', 'reply', 'answer']);
      // Never an empty window in between.
      expect(shown).not.toContain(false);
      await expect(answerWith('Yes')).resolves.toMatchObject({
        repliedTo: 'first',
        replyToEventId: 'first',
      });
    }
  );

  it.each([
    ['the reply it was opened from', REPLY, 'reply'],
    ['no message in it when that was the first one', FIRST, ''],
  ])('opens at %s', async (_where, message, at) => {
    const { view } = await openFrom(message);
    expect(view.result.current.openedFrom).toBe(at);
  });

  it('is read again when a reply comes in', async () => {
    const { read, view } = await openFrom(REPLY);
    read.mockClear();
    view.rerender({ counts: { first: 3 } });
    await waitFor(() => expect(read).toHaveBeenCalledWith('first'));
    await waitFor(() => expect(view.result.current.settled).toBe(true));
  });

  it('knows its first message also once that was deleted', async () => {
    const { answerWith, view } = await openFrom(ANSWER, {
      discussion: [REPLY, ANSWER],
    });
    expect(view.result.current.replyCount).toBe(2);
    await expect(answerWith('Yes')).resolves.toMatchObject({
      replyToEventId: 'first',
    });
  });

  it('keeps its first message when that and the oldest reply are deleted', async () => {
    const { answerWith, read, view } = await openFrom(REPLY);
    read.mockResolvedValue([ANSWER]);
    view.rerender({ counts: { first: 1 } });
    await waitFor(() =>
      expect(view.result.current.messages).toEqual([item(ANSWER)])
    );
    expect(view.result.current.replyCount).toBe(1);
    await expect(answerWith('Yes')).resolves.toMatchObject({
      replyToEventId: 'first',
    });
  });

  it('stays on the reply when the engine has no more of it', async () => {
    const { answerWith, view } = await openFrom(REPLY, {
      discussion: [],
      replyCounts: {},
    });
    expect(view.result.current.messages).toEqual([]);
    await expect(answerWith('Yes')).resolves.toMatchObject({
      replyToEventId: 'reply',
    });
  });
});

describe('a discussion that is read again', () => {
  it('keeps what it shows when the reading fails', async () => {
    const { read, view } = await openFrom(FIRST);
    const logged = vi.spyOn(console, 'error').mockReturnValue(undefined);
    read.mockRejectedValue(new Error('busy'));
    view.rerender({ counts: { first: 3 } });
    await waitFor(() => expect(logged).toHaveBeenCalled());
    logged.mockRestore();
    expect(view.result.current.messages).toHaveLength(3);
  });

  it.each([
    ['its first message', FIRST],
    ['a reply', REPLY],
  ])(
    'leaves the next one alone when %s was deleted late',
    async (_which, message) => {
      const next: Message = { eventId: 'next' };
      const { finishDelete, read, view } = await openFrom(FIRST);
      let removing: Promise<void>;
      act(() => {
        removing = view.result.current.remove(item(message));
      });
      read.mockResolvedValue([next]);
      act(() => view.result.current.open(item(next)));
      await waitFor(() =>
        expect(view.result.current.messages).toEqual([item(next)])
      );
      read.mockClear();
      await finishDelete();
      await act(() => removing);
      expect(view.result.current.rootId).toBe('next');
      expect(view.result.current.messages).toEqual([item(next)]);
      expect(read).not.toHaveBeenCalled();
    }
  );

  it('leaves the next one alone when an answer went out late', async () => {
    const next: Message = { eventId: 'next' };
    const { publish, read, view } = await openFrom(FIRST);
    let finish: (result: { success: boolean }) => void = () => undefined;
    publish.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    let answering: Promise<boolean>;
    act(() => {
      answering = view.result.current.answer({ messageText: 'Yes' });
    });
    await waitFor(() => expect(publish).toHaveBeenCalled());
    read.mockResolvedValue([next]);
    act(() => view.result.current.open(item(next)));
    await waitFor(() =>
      expect(view.result.current.messages).toEqual([item(next)])
    );
    read.mockClear();
    await act(async () => finish({ success: true }));
    await expect(answering).resolves.toBe(true);
    expect(read).not.toHaveBeenCalled();
  });
});

describe('who an answer in a discussion opened from a reply is for', () => {
  const sealed = (message: Message, e2eScope: string) => ({
    ...message,
    e2eScope,
  });

  it.each([
    ['loaded in the channel', [FIRST, REPLY]],
    ['not loaded in the channel', [REPLY]],
  ])('is the readers of its first message, %s', async (_where, loaded) => {
    const scopes = { first: 'a', reply: 'g' };
    const withScope = (message: Message) =>
      sealed(message, scopes[message.eventId]);
    const { answerWith } = await openFrom(withScope(REPLY), {
      discussion: [FIRST, REPLY].map(withScope),
      loaded: loaded.map(withScope),
    });
    await expect(answerWith('Yes')).resolves.toMatchObject({
      targetScope: 'a',
    });
  });

  it('is the admins when it was opened from an admins-only reply', async () => {
    const { answerWith } = await openFrom(sealed(REPLY, 'a'), {
      discussion: [sealed(FIRST, 'g'), sealed(REPLY, 'a')],
    });
    await expect(answerWith('Yes')).resolves.toMatchObject({
      targetScope: 'a',
    });
  });

  it('is the admins when it answers an admins-only reply', async () => {
    const { answerWith } = await openFrom(FIRST, {
      discussion: [FIRST, sealed(REPLY, 'a')],
    });
    await expect(answerWith('Yes', sealed(REPLY, 'a'))).resolves.toEqual({
      repliedTo: 'reply',
      replyToEventId: 'reply',
      targetScope: 'a',
    });
  });

  it('stays the admins for every part of a long answer to one', async () => {
    const { answerWith } = await openFrom(FIRST, {
      discussion: [FIRST, sealed(REPLY, 'a')],
    });
    await expect(answerWith('two', sealed(REPLY, 'a'), 1)).resolves.toEqual({
      repliedTo: 'first',
      replyToEventId: 'first',
      targetScope: 'a',
    });
  });

  it('is never everyone when it answers a sealed reply', async () => {
    const { answerWith } = await openFrom(FIRST, {
      discussion: [FIRST, sealed(REPLY, 'g')],
    });
    await expect(answerWith('Yes', sealed(REPLY, 'g'))).resolves.toMatchObject({
      targetScope: 'g',
    });
  });

  it('is that of its oldest reply once its first message is gone', async () => {
    const { answerWith } = await openFrom(ANSWER, {
      discussion: [sealed(REPLY, 'a'), ANSWER],
    });
    await expect(answerWith('Yes')).resolves.toMatchObject({
      targetScope: 'a',
    });
  });
});
