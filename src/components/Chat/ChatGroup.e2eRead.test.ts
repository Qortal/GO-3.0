import { runInNewContext } from 'node:vm';
import ts from 'typescript';
import { describe, expect, it, vi } from 'vitest';
import componentSource from './ChatGroup.tsx?raw';
import { editedItemFields } from './editTimes';
import { normalizeReticulumChatHtmlContent } from './reticulumMessageHtml';
import { reticulumPostDeliveryItemFields } from './reticulumPostDeliveryState';
import { mergeReticulumPayloadWithVerifiedEnvelope } from '../../utils/reticulumEventEnvelope';
import {
  reticulumGroupPayloadText,
  reticulumPayloadState,
} from '../../utils/reticulumOpenedPayload';
import {
  isE2eEnvelope,
  parseE2eEnvelope,
} from '../../../electron/src/reticulum-e2e';
import { groupEnvelopeScopeOf } from './groupE2eScope';

// ChatGroup's own conversion callback, lifted out of the component so the
// test runs the code that ships without mounting the component's
// transports, editors and providers.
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
  expect(found).toHaveLength(1);
  return found[0];
};

const SEALED =
  '{"e2e":1,"s":"g","kn":1,"kf":"0123456789abcdef","n":"AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA","c":"AAAAAAAAAAAAAAAAAAAAAA=="}';

const converter = ({
  groupEncrypts = true,
}: {
  groupEncrypts?: boolean;
} = {}) => {
  const applyChannelMetadata = vi.fn(async () => ({ success: true }));
  const refreshReticulumChannels = vi.fn(async () => true);
  const noteReticulumGroupSealedEvent = vi.fn();
  const initializer = declarationOf('convertReticulumEventToChatItem')
    .initializer as ts.CallExpression;
  const convert = runInNewContext(
    ts.transpileModule(`(${initializer.arguments[0].getText(source)})`, {
      compilerOptions: { target: ts.ScriptTarget.ES2020 },
    }).outputText,
    {
      appliedReticulumChannelMetadataEventIdsRef: { current: new Set() },
      DEFAULT_RETICULUM_CHANNEL_ID: 'general',
      editedItemFields,
      groupEnvelopeScopeOf,
      isE2eEnvelope,
      isPrivate: true,
      isReticulumChannelAdmin: false,
      isReticulumHiddenAuthor: () => false,
      mergeReticulumPayloadWithVerifiedEnvelope,
      myAddress: 'Qreader',
      myName: 'Reader',
      normalizeReticulumChannelName: (value: string) =>
        String(value || '')
          .trim()
          .toLowerCase(),
      normalizeReticulumChatHtmlContent,
      noteReticulumGroupSealedEvent,
      parseE2eEnvelope,
      refreshReticulumChannels,
      reticulumAllChannelsForSelectedGroup: [],
      RETICULUM_CHANNEL_READ_MODE_ADMINS: 'admins',
      reticulumChatEnabled: true,
      reticulumGroupEncryptsRef: { current: groupEncrypts },
      reticulumGroupPayloadText,
      reticulumMemberNameByAddress: new Map(),
      reticulumPayloadState,
      reticulumPostDeliveryItemFields,
      secretKeyRef: { current: null },
      selectedGroup: 42,
      selectedReticulumChannelId: 'general',
      window: { reticulumChat: { applyChannelMetadata } },
    }
  );
  return {
    convert,
    applyChannelMetadata,
    refreshReticulumChannels,
    noteReticulumGroupSealedEvent,
  };
};

const groupEvent = (overrides: Record<string, unknown> = {}) => ({
  eventId: 'event-1',
  groupId: 42,
  channelId: 'general',
  authorAddress: 'Qauthor',
  timestamp: 100,
  eventType: 'message',
  encryptedPayload: JSON.stringify({ messageText: '<p>plain text</p>' }),
  payloadState: 'plain',
  ...overrides,
});

describe('ChatGroup reading end-to-end envelopes', () => {
  it('shows the text the engine opened, without the "Not encrypted" mark', async () => {
    const { convert, noteReticulumGroupSealedEvent } = converter();
    const item = await convert(
      groupEvent({
        encryptedPayload: SEALED,
        payloadState: 'opened',
        openedPayload: JSON.stringify({ messageText: '<p>opened text</p>' }),
      })
    );
    expect(item).toMatchObject({
      text: '<p>opened text</p>',
      reticulumPayloadState: 'opened',
      payloadState: 'opened',
      isNotEncrypted: false,
      // Replies, edits, reactions and deletes of it are sealed the same way.
      e2eScope: 'g',
    });
    expect(item.reticulumPayloadPending).toBeUndefined();
    // A sealed event tells the chat that this group encrypts.
    expect(noteReticulumGroupSealedEvent).toHaveBeenCalledWith(42);
  });

  it('hands on when a message was edited, also while it waits for its key', async () => {
    const { convert } = converter();
    const edited = { editTimestamps: [300, 200] };
    await expect(convert(groupEvent(edited))).resolves.toMatchObject({
      editTimestamps: [200, 300],
    });
    await expect(
      convert(
        groupEvent({
          ...edited,
          encryptedPayload: SEALED,
          payloadState: 'waiting_key',
        })
      )
    ).resolves.toMatchObject({ editTimestamps: [200, 300] });
    expect(await convert(groupEvent())).not.toHaveProperty('isEdit');
  });

  it('shows an envelope that is not open as waiting, never as its raw text', async () => {
    const { convert } = converter();
    for (const payloadState of ['waiting_key', 'unreadable']) {
      const item = await convert(
        groupEvent({ encryptedPayload: SEALED, payloadState })
      );
      expect(item).toMatchObject({
        signature: 'event-1',
        text: '',
        messageText: '',
        reticulumPayloadPending: payloadState,
        reticulumPayloadState: payloadState,
        isNotEncrypted: false,
      });
      expect(JSON.stringify(item.decryptedData)).toBe('{}');
    }
  });

  it('never shows an envelope as text when the copy claims it is plain', async () => {
    const { convert } = converter();
    const item = await convert(
      groupEvent({ encryptedPayload: SEALED, payloadState: 'plain' })
    );
    expect(item).toMatchObject({
      text: '',
      reticulumPayloadPending: 'waiting_key',
    });
  });

  it('marks a plain message as not encrypted only in a group that encrypts', async () => {
    const { convert, noteReticulumGroupSealedEvent } = converter();
    const item = await convert(groupEvent());
    expect(item).toMatchObject({
      text: '<p>plain text</p>',
      reticulumPayloadState: 'plain',
      payloadState: 'plain',
      isNotEncrypted: true,
      e2eScope: null,
    });
    expect(noteReticulumGroupSealedEvent).not.toHaveBeenCalled();
    const quiet = await converter({ groupEncrypts: false }).convert(
      groupEvent()
    );
    expect(quiet).toMatchObject({ isNotEncrypted: false });
  });

  it('applies edits, reactions and settings only once they open', async () => {
    const { convert, applyChannelMetadata } = converter();
    for (const eventType of ['edit', 'reaction_add', 'channel_update']) {
      expect(
        await convert(
          groupEvent({
            eventType,
            targetEventId: 'event-0',
            encryptedPayload: SEALED,
            payloadState: 'waiting_key',
          })
        )
      ).toBeNull();
    }
    expect(applyChannelMetadata).not.toHaveBeenCalled();

    // Opened settings are applied by the engine from its own stored copy.
    await convert(
      groupEvent({
        eventId: 'settings-1',
        eventType: 'channel_update',
        encryptedPayload: SEALED,
        payloadState: 'opened',
        openedPayload: JSON.stringify({ name: 'renamed' }),
      })
    );
    expect(applyChannelMetadata).toHaveBeenCalledWith('settings-1');
  });

  it('still lets a delete waiting for its key apply from its signed target', async () => {
    const { convert } = converter();
    const item = await convert(
      groupEvent({
        eventId: 'delete-1',
        eventType: 'delete',
        targetEventId: 'event-0',
        encryptedPayload: SEALED,
        payloadState: 'waiting_key',
      })
    );
    expect(item).toMatchObject({
      eventType: 'delete',
      chatReference: 'event-0',
    });
    expect(item.reticulumPayloadPending).toBeUndefined();
  });
});
