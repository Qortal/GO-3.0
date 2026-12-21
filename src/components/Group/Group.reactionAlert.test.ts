import { createContext, runInContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import componentSource from './Group.tsx?raw';
import { createReticulumBackgroundEventTracker } from './reticulumBackgroundIndex';
import { reticulumVisibleSearchTextFromPayload } from './reticulumSearchText';
import { reticulumGroupPayloadText } from '../../utils/reticulumOpenedPayload';

// Group's reaction alert ("X reacted 👍 to your post in Group"), lifted out
// of the component so the test runs the code that ships without mounting
// the chat page.
const source = ts.createSourceFile(
  'Group.tsx',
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
  expect(found).toHaveLength(1);
  return found[0];
};

const compile = (node: ts.Node, context: object) =>
  runInContext(
    ts.transpileModule(`(${node.getText(source)})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2020 },
    }).outputText,
    context
  );

/** The function a `useCallback(fn, deps)` declaration wraps. */
const callbackOf = (name: string) =>
  (declarationOf(name).initializer as ts.CallExpression).arguments[0];

// An end-to-end envelope (scope `g`): what `encryptedPayload` holds for every
// event in a group that encrypts. The engine adds the opened text beside it.
const SEALED =
  '{"e2e":1,"s":"g","kn":1,"kf":"0123456789abcdef","n":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","c":"AAAAAAAAAAAAAAAAAAAAAA=="}';

const opened = (payload: unknown) => ({
  encryptedPayload: SEALED,
  payloadState: 'opened',
  openedPayload: JSON.stringify(payload),
});
const waitingKey = { encryptedPayload: SEALED, payloadState: 'waiting_key' };

const reaction = (overrides: Record<string, unknown> = {}) => ({
  eventId: 'reaction-1',
  eventType: 'reaction_add',
  groupId: 42,
  channelId: 'general',
  authorAddress: 'Qreactor',
  authorPrimaryName: 'Alice',
  targetEventId: 'post-1',
  timestamp: 200,
  encryptedPayload: JSON.stringify({ content: '👍' }),
  ...overrides,
});

const post = (overrides: Record<string, unknown> = {}) => ({
  eventId: 'post-1',
  eventType: 'message',
  groupId: 42,
  channelId: 'general',
  authorAddress: 'Qme',
  timestamp: 100,
  encryptedPayload: JSON.stringify({ messageText: '<p>Lunch at noon?</p>' }),
  ...overrides,
});

/** The alert Group sends for a reaction to the reader's post `parent`. */
const alertFor = async (event: object, parent: object) => {
  const executeEvent = vi.fn();
  const context = createContext({
    console,
    executeEvent,
    getEffectiveNotificationSettings: async () => ({
      notifyOnReactions: true,
    }),
    getGroupNotificationStore: async () => null,
    globalNotifFormRef: { current: {} },
    isScopeMuted: () => false,
    memberGroupsRef: { current: [{ groupId: 42, groupName: 'Sealed group' }] },
    myAddressRef: { current: 'Qme' },
    reticulumGroupPayloadText,
    reticulumNotificationSenderName: async (backgroundEvent: {
      authorPrimaryName?: string;
    }) => backgroundEvent.authorPrimaryName || '',
    reticulumVisibleSearchTextFromPayload,
    window: {
      reticulumChat: {
        getMessageWindowAroundEvent: async () => [parent],
      },
    },
  });
  (context as Record<string, unknown>).reticulumReactionFromEvent = compile(
    declarationOf('reticulumReactionFromEvent').initializer!,
    context
  );
  const record = compile(
    callbackOf('recordReticulumReactionNotification'),
    context
  );
  await record(event);
  return executeEvent.mock.calls
    .filter(([name]) => name === 'q-chat-reaction-notification')
    .map(([, detail]) => detail);
};

/** Group's live-event handler, with the reaction alert itself stubbed. */
const liveEventHandler = () => {
  const recordReticulumReactionNotification = vi.fn(async () => {});
  const context = createContext({
    console,
    myAddressRef: { current: 'Qme' },
    processReticulumBackgroundIndexEvent: vi.fn(async () => {}),
    recordReticulumMentionNotification: vi.fn(),
    recordReticulumReactionNotification,
    reticulumBackgroundEventTracker: createReticulumBackgroundEventTracker(),
    reticulumGroupPayloadText,
    scheduleReticulumChatSummariesRefresh: vi.fn(),
    window: { reticulumChat: {} },
  });
  const process = compile(
    callbackOf('processReticulumBackgroundEvent'),
    context
  );
  return {
    onLiveEvent: (event: object) =>
      process(event, { recordMentionNotification: true }),
    recordReticulumReactionNotification,
  };
};

describe('reaction alerts in a group that encrypts', () => {
  it('names the emoji and the post from their opened text, never the envelope', async () => {
    const alerts = await alertFor(
      reaction(opened({ content: '🎉' })),
      post(opened({ messageText: '<p>Lunch at noon?</p>' }))
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      groupId: 42,
      eventId: 'post-1',
      groupName: 'Sealed group',
      senderName: 'Alice',
      reactionEmoji: '🎉',
      messageText: 'Lunch at noon?',
    });
  });

  it('names the emoji while the post reacted to still waits for its key', async () => {
    const alerts = await alertFor(
      reaction(opened({ content: '🎉' })),
      post(waitingKey)
    );
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({ reactionEmoji: '🎉', messageText: '' });
  });

  it('sends no alert for a reaction that cannot be read yet', async () => {
    expect(await alertFor(reaction(waitingKey), post())).toEqual([]);
  });

  it('alerts once, for the opened copy, when the sealed copy came first', async () => {
    const { onLiveEvent, recordReticulumReactionNotification } =
      liveEventHandler();
    await onLiveEvent(reaction(waitingKey));
    expect(recordReticulumReactionNotification).not.toHaveBeenCalled();

    // The key arrives; the engine sends the same reaction again, opened.
    const openedCopy = reaction(opened({ content: '🎉' }));
    await onLiveEvent(openedCopy);
    await onLiveEvent(openedCopy);
    expect(recordReticulumReactionNotification).toHaveBeenCalledTimes(1);
    expect(recordReticulumReactionNotification).toHaveBeenCalledWith(
      openedCopy
    );
  });
});

describe('reaction alerts in a plain group', () => {
  it('reads the emoji and the post as they are', async () => {
    const alerts = await alertFor(reaction(), post());
    expect(alerts).toHaveLength(1);
    expect(alerts[0]).toMatchObject({
      reactionEmoji: '👍',
      messageText: 'Lunch at noon?',
    });
  });

  it('alerts once per reaction', async () => {
    const { onLiveEvent, recordReticulumReactionNotification } =
      liveEventHandler();
    await onLiveEvent(reaction());
    await onLiveEvent(reaction());
    expect(recordReticulumReactionNotification).toHaveBeenCalledTimes(1);
  });
});
